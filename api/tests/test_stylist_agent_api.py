"""智能搭配 Agent 端到端、工具集、多轮记忆、跨用户隔离、重启恢复与迁移测试。"""

from __future__ import annotations

import asyncio
import json
import subprocess
import sys
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from pydantic_ai.messages import ModelMessage, ModelResponse, ToolCallPart
from pydantic_ai.models.function import AgentInfo, FunctionModel

from core.config import Settings
from core.database import Base
from main import create_app
from stylist.agent import create_stylist_agent
from stylist.catalog_index import load_garment_index
from stylist.engine import EffectiveCriteria
from stylist.schemas import RecommendRequest
from stylist.service import recommend_outfits
from stylist.tools import (
    REGISTERED_TOOL_DESCRIPTIONS,
    CompatibleItemsInput,
    ComposeOutfitsInput,
    PairCheckInput,
    SearchGarmentsInput,
    StylistToolDeps,
    ToolLoopError,
    tool_check_tryon_availability,
    tool_compose_outfits,
    tool_find_bound_sku,
    tool_find_compatible_items,
    tool_get_conversation_context,
    tool_get_garment_detail,
    tool_get_user_preferences,
    tool_parse_outfit_intent,
    tool_refine_outfit,
    tool_score_outfits,
    tool_search_garments,
    tool_validate_outfits,
)

ORIGIN = {"Origin": "http://testserver"}


def _make_app_client(db_path: Path, monkeypatch, settings: Settings | None = None) -> TestClient:
    cfg = settings or Settings(stylist_mode="rules")
    monkeypatch.setattr("stylist.agent_routes.get_settings", lambda: cfg)
    monkeypatch.setattr("stylist.routes.get_settings", lambda: cfg)
    monkeypatch.setattr("stylist.outfits.get_settings", lambda: cfg)
    app = create_app(f"sqlite:///{db_path}")
    Base.metadata.create_all(app.state.session_factory.kw["bind"])
    return TestClient(app)


def test_capabilities_and_no_route_conflict(tmp_path, monkeypatch):
    with _make_app_client(tmp_path / "cap.db", monkeypatch) as client:
        assert client.get("/api/v1/stylist/capabilities").status_code == 401
        assert client.post("/api/v1/sessions", json={}, headers=ORIGIN).status_code == 201

        cap = client.get("/api/v1/stylist/capabilities")
        assert cap.status_code == 200
        data = cap.json()
        assert data["runtime"] == "pydantic_ai"
        assert data["catalog"]["usable_records"] == 1000
        assert len(data["catalog"]["colors"]) == 21
        assert len(data["tools"]) == 12
        assert len(data["prompts"]) == 5

        # 原有 GET /stylist/{advice_id} 路由不受影响，查不存在的 advice 仍返回 404
        assert client.get("/api/v1/stylist/nonexistent-advice-id").status_code == 404


def test_agent_registers_only_audited_business_tools():
    """验证 Pydantic AI Agent 零系统工具污染，只注册 12 个羊绒搭配业务工具。"""
    agent = create_stylist_agent(mode="recommend")
    tool_names = set(agent._function_toolset.tools.keys())
    expected = {item["name"] for item in REGISTERED_TOOL_DESCRIPTIONS}
    assert tool_names == expected
    forbidden = {
        "bash",
        "shell",
        "exec",
        "read_file",
        "write_file",
        "run_sql",
        "http_get",
        "create_order",
    }
    assert tool_names.isdisjoint(forbidden)


def test_all_12_business_tools_and_loop_guard():
    index = load_garment_index()
    deps = StylistToolDeps(
        user_id="u_test",
        catalog_index=index,
        criteria=EffectiveCriteria(
            gender="女款",
            exclude_categories={"裙装"},
            occasion="通勤",
            styles=["温柔"],
        ),
        user_preferences={"colors": ["燕麦"], "styles": ["温柔"], "occasions": ["通勤"]},
        conversation_summary=[],
        previous_outfits=[],
        active_state={"gender": "女款", "excluded_categories": ["裙装"]},
        max_tool_calls=20,
    )

    parsed = tool_parse_outfit_intent(deps, "女款燕麦开衫不要裙子")
    assert "裙装" in parsed["exclude_categories"]

    searched = tool_search_garments(
        deps, SearchGarmentsInput(gender="女款", slot="top", colors=["燕麦"], limit=5)
    )
    assert searched["count"] >= 1
    sample_top = searched["items"][0]["sample_id"]

    detail = tool_get_garment_detail(deps, sample_top)
    assert detail["found"] is True
    assert len(detail["color_alternatives"]) >= 1

    compat = tool_find_compatible_items(deps, CompatibleItemsInput(sample_id=sample_top, limit=5))
    assert compat["found"] is True
    assert all(item["category"] != "羊绒裙装" for item in compat["compatible"])
    sample_bot = compat["compatible"][0]["sample_id"]

    composed = tool_compose_outfits(
        deps, ComposeOutfitsInput(gender="女款", include_colors=["燕麦"], limit=3)
    )
    assert composed["count"] == 3

    pair = PairCheckInput(top_sample_id=sample_top, bottom_sample_id=sample_bot)
    scored = tool_score_outfits(deps, [pair])
    assert scored["results"][0]["valid"] is True

    validated = tool_validate_outfits(deps, [pair])
    assert validated["all_valid"] is True

    invalid_val = tool_validate_outfits(deps, [PairCheckInput(top_sample_id="FAKE-ID-001")])
    assert invalid_val["all_valid"] is False

    refined = tool_refine_outfit(
        deps, base_top_id=sample_top, keep_top=True, bottom_tone="dark", limit=2
    )
    assert refined["count"] >= 1
    assert all(o["top"]["sample_id"] == sample_top for o in refined["outfits"])

    prefs = tool_get_user_preferences(deps)
    assert "燕麦" in prefs["colors"]

    ctx = tool_get_conversation_context(deps)
    assert ctx["active_state"]["gender"] == "女款"

    bound = tool_find_bound_sku(deps, sample_top)
    assert bound["has_bound_sku"] is False and bound["sample_only"] is True

    tryon = tool_check_tryon_availability(deps, [sample_top, sample_bot])
    assert tryon["all_ready"] is True

    # 循环熔断验证：连续 3 次完全相同调用必须触发 ToolLoopError
    loop_deps = StylistToolDeps(
        user_id="u_loop",
        catalog_index=index,
        criteria=EffectiveCriteria(),
        user_preferences={},
        conversation_summary=[],
        previous_outfits=[],
        active_state={},
        max_tool_calls=10,
    )
    tool_get_garment_detail(loop_deps, sample_top)
    tool_get_garment_detail(loop_deps, sample_top)
    with pytest.raises(ToolLoopError):
        tool_get_garment_detail(loop_deps, sample_top)


def test_pydantic_ai_agent_full_tool_loop_and_hallucination_guard(tmp_path):
    """通过 Pydantic AI FunctionModel 真实执行工具循环、结构化输出与幻觉拦截回退。"""
    app = create_app(f"sqlite:///{tmp_path / 'agent_loop.db'}")
    Base.metadata.create_all(app.state.session_factory.kw["bind"])
    settings = Settings(stylist_mode="auto", agent_runtime="pydantic_ai", agent_max_steps=6)

    # 1. 正常工具调用循环：compose_outfits -> validate_outfits -> final_result
    def good_agent_llm(messages: list[ModelMessage], info: AgentInfo) -> ModelResponse:
        if len(messages) == 1:
            return ModelResponse(
                parts=[
                    ToolCallPart(
                        "compose_outfits",
                        {
                            "gender": "女款",
                            "include_colors": ["燕麦"],
                            "occasion": "通勤",
                            "limit": 2,
                        },
                    )
                ]
            )
        # 从上一条 tool return 中取出真实样衣 ID
        tool_payload = None
        for part in messages[-1].parts:
            if hasattr(part, "content"):
                tool_payload = (
                    json.loads(part.content) if isinstance(part.content, str) else part.content
                )
        if len(messages) == 3 and isinstance(tool_payload, dict) and "outfits" in tool_payload:
            pairs = [
                {
                    "top_sample_id": o["top"]["sample_id"],
                    "bottom_sample_id": o["bottom"]["sample_id"] if o.get("bottom") else None,
                }
                for o in tool_payload["outfits"]
            ]
            return ModelResponse(parts=[ToolCallPart("validate_outfits", {"pairs": pairs})])

        # 找到之前 compose_outfits 返回的真实组合
        composed = None
        for msg in messages:
            for part in msg.parts:
                is_compose = getattr(part, "tool_name", None) == "compose_outfits"
                if is_compose and hasattr(part, "content"):
                    composed = (
                        json.loads(part.content) if isinstance(part.content, str) else part.content
                    )
        chosen = (composed or {}).get("outfits", [])[:2]
        outfits_payload = [
            {
                "top_sample_id": item["top"]["sample_id"],
                "bottom_sample_id": item["bottom"]["sample_id"] if item.get("bottom") else None,
                "title": f"燕麦柔和通勤{idx}",
                "summary": "燕麦色调柔和温润，兼顾职场得体与松弛舒适。",
                "reason": "选用低饱和度燕麦羊绒单品搭配协调下装，凸显温柔职场层次。",
                "hair": "自然低马尾",
                "makeup": "清透暖调裸妆",
                "accessories": "小巧金色耳扣",
                "shoes": "深棕色乐福鞋",
            }
            for idx, item in enumerate(chosen, start=1)
        ]
        return ModelResponse(
            parts=[
                ToolCallPart(
                    "final_result",
                    {
                        "reply": "已为您从真实样衣库组合 2 套燕麦系通勤穿搭。",
                        "intent_overrides": {},
                        "outfits": outfits_payload,
                        "suggestions": ["上衣不变，裤子换成深色", "再正式一点", "换成蓝色系"],
                        "warnings": [],
                    },
                )
            ]
        )

    with app.state.session_factory() as db:
        res = recommend_outfits(
            db,
            "user_agent_1",
            RecommendRequest(message="明天上班，想穿得温柔一点，喜欢燕麦色，不要裙子", limit=2),
            settings=settings,
            model_override=FunctionModel(good_agent_llm),
        )
    assert res.source == "model"
    assert res.fallback is None
    assert len(res.outfits) == 2
    assert "compose_outfits" in res.usage.tools_invoked
    assert "validate_outfits" in res.usage.tools_invoked
    assert all(i.category != "羊绒裙装" for o in res.outfits for i in o.items)

    # 2. 模型编造虚假样衣 ID 时，必须被强约束守卫拦截并自动回退规则引擎
    def hallucinating_llm(messages: list[ModelMessage], info: AgentInfo) -> ModelResponse:
        return ModelResponse(
            parts=[
                ToolCallPart(
                    "final_result",
                    {
                        "reply": "为您挑选了定制隐藏款。",
                        "intent_overrides": {},
                        "outfits": [
                            {
                                "top_sample_id": "W99-Z-C99-S",
                                "bottom_sample_id": "W99-Z-C98-S",
                                "title": "虚构款式",
                                "summary": "虚构方案摘要内容。",
                                "reason": "虚构推荐理由用于验证守卫拦截能力。",
                                "hair": "低马尾",
                                "makeup": "自然妆",
                                "accessories": "耳钉",
                                "shoes": "乐福鞋",
                            }
                        ],
                        "suggestions": [],
                        "warnings": [],
                    },
                )
            ]
        )

    with app.state.session_factory() as db:
        fb = recommend_outfits(
            db,
            "user_agent_1",
            RecommendRequest(message="女款燕麦开衫不要裙子", limit=2),
            settings=settings,
            model_override=FunctionModel(hallucinating_llm),
        )
    assert fb.source == "rules"
    assert fb.fallback == "invalid"
    assert len(fb.outfits) == 2
    index = load_garment_index()
    assert all(index.get(i.sample_id) is not None for o in fb.outfits for i in o.items)

    # 3. 模型超时时 100% 平滑回退
    async def slow_llm(messages: list[ModelMessage], info: AgentInfo) -> ModelResponse:
        await asyncio.sleep(0.5)
        return hallucinating_llm(messages, info)

    fast_timeout = Settings(stylist_mode="auto", agent_runtime="pydantic_ai", agent_timeout=0.05)
    with app.state.session_factory() as db:
        to_res = recommend_outfits(
            db,
            "user_agent_1",
            RecommendRequest(message="男款藏青大衣配长裤", limit=2),
            settings=fast_timeout,
            model_override=FunctionModel(slow_llm),
        )
    assert to_res.source == "rules"
    assert to_res.fallback == "timeout"
    assert len(to_res.outfits) == 2


def test_multi_turn_refinement_revert_idempotency_and_isolation(tmp_path, monkeypatch):
    """完整多轮对话、锁定上衣换深色裤、正式度微调、回滚、换色、幂等重放与跨用户隔离。"""
    db_path = tmp_path / "multiturn.db"
    with _make_app_client(db_path, monkeypatch) as client:
        assert client.post("/api/v1/sessions", json={}, headers=ORIGIN).status_code == 201

        # 写入用户长期画像偏好，验证会被纳入评分
        pref_resp = client.put(
            "/api/v1/me/profile",
            json={"colors": ["燕麦", "藏青"], "styles": ["温柔"], "occasions": ["通勤"]},
            headers=ORIGIN,
        )
        assert pref_resp.status_code == 200

        # 第 1 轮：首轮推荐
        r1 = client.post(
            "/api/v1/stylist/recommend",
            json={
                "message": "明天要去上班，想穿得温柔一点，喜欢燕麦色，不要裙子",
                "limit": 3,
                "request_key": "req-turn-1",
            },
            headers=ORIGIN,
        )
        assert r1.status_code == 200
        d1 = r1.json()
        conv_id = d1["conversation_id"]
        assert d1["turn_index"] == 1
        assert len(d1["outfits"]) == 3
        # 三套推荐必须有差异化（非同款重复）
        sigs = [(o["tryon"]["top_id"], o["tryon"]["bottom_id"]) for o in d1["outfits"]]
        assert len(set(sigs)) == 3
        assert all(i["category"] != "羊绒裙装" for o in d1["outfits"] for i in o["items"])

        # 幂等重放：相同 request_key 不新增轮次
        r1_dup = client.post(
            "/api/v1/stylist/recommend",
            json={
                "message": "明天要去上班，想穿得温柔一点，喜欢燕麦色，不要裙子",
                "conversation_id": conv_id,
                "limit": 3,
                "request_key": "req-turn-1",
            },
            headers=ORIGIN,
        )
        assert r1_dup.status_code == 200
        assert r1_dup.json()["message_id"] == d1["message_id"]

        # 第 2 轮：第二套不错，上衣不变，裤子换成深色
        second_outfit = d1["outfits"][1]
        second_top_id = second_outfit["tryon"]["top_id"]
        r2 = client.post(
            "/api/v1/stylist/refine",
            json={
                "conversation_id": conv_id,
                "message": "第二套不错，上衣不变，裤子换成深色",
                "limit": 3,
            },
            headers=ORIGIN,
        )
        assert r2.status_code == 200
        d2 = r2.json()
        assert d2["turn_index"] == 2
        assert len(d2["outfits"]) >= 1
        index = load_garment_index()
        for o in d2["outfits"]:
            assert o["tryon"]["top_id"] == second_top_id
            bot_id = o["tryon"]["bottom_id"]
            assert bot_id is not None
            bot_rec = index.get(bot_id)
            assert bot_rec is not None and bot_rec.short_category == "裤装"
            assert index.color_profile(bot_rec.color).tone == "dark"

        # 第 3 轮：再正式一点
        r3 = client.post(
            "/api/v1/stylist/refine",
            json={"conversation_id": conv_id, "message": "再正式一点", "limit": 3},
            headers=ORIGIN,
        )
        assert r3.status_code == 200
        d3 = r3.json()
        assert d3["active_context"]["formality"] == "formal"

        # 第 4 轮：还是之前那套好（恢复第 2 轮方案）
        r4 = client.post(
            "/api/v1/stylist/refine",
            json={"conversation_id": conv_id, "message": "还是之前那套好"},
            headers=ORIGIN,
        )
        assert r4.status_code == 200
        d4 = r4.json()
        assert [o["outfit_id"] for o in d4["outfits"]] == [o["outfit_id"] for o in d2["outfits"]]

        # 第 5 轮：查询单套详情 & 完整会话详情
        first_outfit_id = d1["outfits"][0]["outfit_id"]
        od = client.get(f"/api/v1/stylist/outfits/{first_outfit_id}")
        assert od.status_code == 200
        assert od.json()["outfit"]["outfit_id"] == first_outfit_id

        cd = client.get(f"/api/v1/stylist/conversations/{conv_id}")
        assert cd.status_code == 200
        assert cd.json()["turn_count"] == 4
        assert len(cd.json()["messages"]) == 8

        # 门店清场 / 切换新匿名用户：跨用户数据 100% 隔离（404）
        assert client.delete("/api/v1/sessions", headers=ORIGIN).status_code == 204
        assert client.post("/api/v1/sessions", json={}, headers=ORIGIN).status_code == 201
        assert client.get(f"/api/v1/stylist/conversations/{conv_id}").status_code == 404
        assert client.get(f"/api/v1/stylist/outfits/{first_outfit_id}").status_code == 404
        assert (
            client.post(
                "/api/v1/stylist/refine",
                json={"conversation_id": conv_id, "message": "换成蓝色"},
                headers=ORIGIN,
            ).status_code
            == 404
        )
        del_resp = client.delete(f"/api/v1/stylist/conversations/{conv_id}", headers=ORIGIN)
        assert del_resp.status_code == 404


def test_restart_persistence_and_delete_conversation(tmp_path, monkeypatch):
    """验证服务重启后同一会话仍可查询历史对话、单套方案并继续调整，并支持删除。"""
    db_path = tmp_path / "restart.db"
    with _make_app_client(db_path, monkeypatch) as client1:
        assert client1.post("/api/v1/sessions", json={}, headers=ORIGIN).status_code == 201
        session_cookie = client1.cookies.get("yunglow_session")
        assert session_cookie

        r1 = client1.post(
            "/api/v1/stylist/recommend",
            json={"message": "女款约会穿搭，藕粉色开衫", "limit": 2},
            headers=ORIGIN,
        )
        assert r1.status_code == 200
        conv_id = r1.json()["conversation_id"]
        outfit_id = r1.json()["outfits"][0]["outfit_id"]

    # 模拟后端进程重启：重新创建 FastAPI 实例连接同一 SQLite 文件
    with _make_app_client(db_path, monkeypatch) as client2:
        client2.cookies.set("yunglow_session", session_cookie)
        conv = client2.get(f"/api/v1/stylist/conversations/{conv_id}")
        assert conv.status_code == 200
        assert conv.json()["conversation_id"] == conv_id

        outfit = client2.get(f"/api/v1/stylist/outfits/{outfit_id}")
        assert outfit.status_code == 200

        r2 = client2.post(
            "/api/v1/stylist/refine",
            json={"conversation_id": conv_id, "message": "换成蓝色系看看"},
            headers=ORIGIN,
        )
        assert r2.status_code == 200
        assert r2.json()["turn_index"] == 2

        assert (
            client2.delete(f"/api/v1/stylist/conversations/{conv_id}", headers=ORIGIN).status_code
            == 204
        )
        assert client2.get(f"/api/v1/stylist/conversations/{conv_id}").status_code == 404


def test_alembic_migration_upgrade_downgrade_on_isolated_db(tmp_path):
    """验证 0009 迁移在干净隔离 SQLite 库上能完整 upgrade head、downgrade -1 并再次 upgrade。"""
    api_dir = Path(__file__).resolve().parents[1]
    iso_db = tmp_path / "alembic_iso.db"
    env = {
        **dict(__import__("os").environ),
        "DATABASE_URL": f"sqlite:///{iso_db}",
    }
    alembic_bin = Path(sys.executable).parent / "alembic"
    for cmd in (
        [str(alembic_bin), "upgrade", "head"],
        [str(alembic_bin), "downgrade", "-1"],
        [str(alembic_bin), "upgrade", "head"],
    ):
        proc = subprocess.run(
            cmd, cwd=api_dir, env=env, capture_output=True, text=True, check=False
        )
        assert proc.returncode == 0, proc.stderr + proc.stdout
