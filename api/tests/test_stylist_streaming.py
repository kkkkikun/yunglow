"""SSE 流式输出端到端测试（增量解析、规则流、Agent 工具流、异常回退、鉴权与隔离）。"""

from __future__ import annotations

import asyncio
import json

from fastapi.testclient import TestClient
from pydantic_ai.messages import ModelMessage
from pydantic_ai.models.function import AgentInfo, DeltaToolCall, FunctionModel

from core.config import Settings
from core.database import Base
from main import create_app
from stylist.catalog_index import load_garment_index
from stylist.schemas import RecommendResponse
from stylist.streaming import (
    IncrementalReplyExtractor,
    prepare_stream_session,
    stream_stylist_turn,
)

ORIGIN = {"Origin": "http://testserver"}


def _parse_sse(raw_text: str) -> list[tuple[str, dict]]:
    events: list[tuple[str, dict]] = []
    for block in raw_text.strip().split("\n\n"):
        if not block.strip():
            continue
        event_name = "message"
        data_lines: list[str] = []
        for line in block.splitlines():
            if line.startswith("event:"):
                event_name = line.removeprefix("event:").strip()
            elif line.startswith("data:"):
                data_lines.append(line.removeprefix("data:").strip())
        if data_lines:
            events.append((event_name, json.loads("\n".join(data_lines))))
    return events


def test_incremental_reply_extractor_handles_chunks_and_escapes():
    extractor = IncrementalReplyExtractor()
    chunks = [
        '{"reply": "你好，',
        '这\\n是\\"燕麦\\"\\u8272穿搭',
        '方案。", "outfits": []}',
    ]
    deltas = [extractor.feed(c) for c in chunks]
    assert "".join(deltas) == '你好，这\n是"燕麦"色穿搭方案。'
    assert extractor.accumulated == '你好，这\n是"燕麦"色穿搭方案。'
    assert extractor.feed("trailing") == ""


def test_sse_recommend_refine_and_isolation_over_http(tmp_path, monkeypatch):
    monkeypatch.setattr("stylist.agent_routes.get_settings", lambda: Settings(stylist_mode="rules"))
    app = create_app(f"sqlite:///{tmp_path / 'sse.db'}")
    Base.metadata.create_all(app.state.session_factory.kw["bind"])

    with TestClient(app) as client:
        # 未登录返回 401
        assert (
            client.post(
                "/api/v1/stylist/recommend/stream",
                json={"message": "通勤燕麦穿搭"},
                headers=ORIGIN,
            ).status_code
            == 401
        )
        assert client.post("/api/v1/sessions", json={}, headers=ORIGIN).status_code == 201

        # 1. 首轮流式推荐
        resp1 = client.post(
            "/api/v1/stylist/recommend/stream",
            json={
                "message": "明天上班，想穿得温柔一点，喜欢燕麦色，不要裙子",
                "limit": 3,
                "request_key": "sse-turn-1",
            },
            headers=ORIGIN,
        )
        assert resp1.status_code == 200
        assert resp1.headers["content-type"].startswith("text/event-stream")
        assert resp1.headers.get("x-accel-buffering") == "no"

        evs1 = _parse_sse(resp1.text)
        names1 = [name for name, _ in evs1]
        assert names1[0] == "meta"
        assert "status" in names1
        assert "reply_delta" in names1
        assert "result" in names1
        assert names1[-1] == "done"

        result_payload = next(data for name, data in evs1 if name == "result")
        validated = RecommendResponse.model_validate(result_payload)
        assert len(validated.outfits) == 3
        assert all(i.category != "羊绒裙装" for o in validated.outfits for i in o.items)
        # 拼接 reply_delta 与最终 result.reply 完全一致
        concat_reply = "".join(data["delta"] for name, data in evs1 if name == "reply_delta")
        assert concat_reply == validated.reply

        # 幂等重放
        resp1_dup = client.post(
            "/api/v1/stylist/recommend/stream",
            json={
                "message": "明天上班，想穿得温柔一点，喜欢燕麦色，不要裙子",
                "conversation_id": validated.conversation_id,
                "limit": 3,
                "request_key": "sse-turn-1",
            },
            headers=ORIGIN,
        )
        evs_dup = _parse_sse(resp1_dup.text)
        assert next(d for n, d in evs_dup if n == "done").get("replayed") is True
        assert next(d for n, d in evs_dup if n == "result")["message_id"] == validated.message_id

        # 2. 多轮流式微调
        second_top = validated.outfits[1].tryon.top_id
        resp2 = client.post(
            "/api/v1/stylist/refine/stream",
            json={
                "conversation_id": validated.conversation_id,
                "message": "第二套不错，上衣不变，裤子换成深色",
                "limit": 3,
            },
            headers=ORIGIN,
        )
        assert resp2.status_code == 200
        evs2 = _parse_sse(resp2.text)
        r2 = RecommendResponse.model_validate(next(d for n, d in evs2 if n == "result"))
        assert r2.turn_index == 2
        assert all(o.tryon.top_id == second_top for o in r2.outfits)

        # 3. 跨用户流式访问必须在开流前返回标准 HTTP 404
        assert client.delete("/api/v1/sessions", headers=ORIGIN).status_code == 204
        assert client.post("/api/v1/sessions", json={}, headers=ORIGIN).status_code == 201
        cross = client.post(
            "/api/v1/stylist/refine/stream",
            json={"conversation_id": validated.conversation_id, "message": "换成蓝色"},
            headers=ORIGIN,
        )
        assert cross.status_code == 404
        assert cross.json()["code"] == "NOT_FOUND"


def test_sse_pydantic_ai_real_stream_tools_and_fallback(tmp_path):
    """验证 Pydantic AI 真流式事件（tool_start -> tool_end -> reply_delta -> result）及异常回退。"""
    app = create_app(f"sqlite:///{tmp_path / 'sse_agent.db'}")
    Base.metadata.create_all(app.state.session_factory.kw["bind"])
    settings = Settings(stylist_mode="auto", agent_runtime="pydantic_ai")

    async def stream_llm(messages: list[ModelMessage], _info: AgentInfo):
        if len(messages) == 1:
            yield {
                0: DeltaToolCall(
                    "compose_outfits",
                    json.dumps(
                        {
                            "gender": "女款",
                            "include_colors": ["燕麦"],
                            "occasion": "通勤",
                            "limit": 2,
                        },
                        ensure_ascii=False,
                    ),
                )
            }
            return

        composed = None
        for msg in messages:
            for part in msg.parts:
                if getattr(part, "tool_name", None) == "compose_outfits" and hasattr(
                    part, "content"
                ):
                    composed = (
                        json.loads(part.content) if isinstance(part.content, str) else part.content
                    )
        chosen = (composed or {}).get("outfits", [])[:2]
        final_obj = {
            "reply": "为您挑选了两套温柔的燕麦色女款通勤方案。",
            "intent_overrides": {},
            "outfits": [
                {
                    "top_sample_id": item["top"]["sample_id"],
                    "bottom_sample_id": item["bottom"]["sample_id"] if item.get("bottom") else None,
                    "title": f"燕麦温柔通勤{i}",
                    "summary": "燕麦色调温和协调，适配职场日常。",
                    "reason": "选用低饱和度燕麦单品搭配同色或对比裤装，呈现克制优雅。",
                    "hair": "自然低马尾",
                    "makeup": "清透暖调裸妆",
                    "accessories": "金色小耳扣",
                    "shoes": "深棕色乐福鞋",
                }
                for i, item in enumerate(chosen, start=1)
            ],
            "suggestions": ["上衣不变，裤子换成深色"],
            "warnings": [],
        }
        raw = json.dumps(final_obj, ensure_ascii=False)
        # 故意按小片段切分，验证增量 reply_delta 真实逐片推送
        yield {0: DeltaToolCall("final_result", raw[:22])}
        for start in range(22, len(raw), 18):
            yield {0: DeltaToolCall(None, raw[start : start + 18])}

    async def run_good():
        conv_id, turn_idx, replayed = prepare_stream_session(
            session_factory=app.state.session_factory,
            user_id="stream_u1",
            message="女款通勤温柔燕麦不要裙子",
            conversation_id=None,
            request_key=None,
            is_refine_endpoint=False,
            settings=settings,
        )
        chunks = []
        async for chunk in stream_stylist_turn(
            session_factory=app.state.session_factory,
            user_id="stream_u1",
            message="女款通勤温柔燕麦不要裙子",
            conversation_id=conv_id,
            turn_index=turn_idx,
            replayed=replayed,
            limit=2,
            settings=settings,
            model_override=FunctionModel(stream_function=stream_llm),
        ):
            chunks.append(chunk)
        return _parse_sse("".join(chunks))

    evs = asyncio.run(run_good())
    names = [n for n, _ in evs]
    assert "tool_start" in names and "tool_end" in names
    assert names.count("reply_delta") >= 2
    assert any(d["tool"] == "compose_outfits" for n, d in evs if n == "tool_start")
    res = RecommendResponse.model_validate(next(d for n, d in evs if n == "result"))
    assert res.source == "model" and res.fallback is None
    assert len(res.outfits) == 2
    assert "".join(d["delta"] for n, d in evs if n == "reply_delta") == res.reply

    # 异常回退测试：流式超时自动在流内切回规则引擎并返回合法样衣
    async def slow_stream(_messages: list[ModelMessage], _info: AgentInfo):
        await asyncio.sleep(0.3)
        yield {0: DeltaToolCall("final_result", "{}")}

    async def run_timeout():
        fast = Settings(stylist_mode="auto", agent_runtime="pydantic_ai", agent_timeout=0.05)
        conv_id, turn_idx, replayed = prepare_stream_session(
            session_factory=app.state.session_factory,
            user_id="stream_u2",
            message="男款藏青大衣配长裤",
            conversation_id=None,
            request_key=None,
            is_refine_endpoint=False,
            settings=fast,
        )
        chunks = []
        async for chunk in stream_stylist_turn(
            session_factory=app.state.session_factory,
            user_id="stream_u2",
            message="男款藏青大衣配长裤",
            conversation_id=conv_id,
            turn_index=turn_idx,
            replayed=replayed,
            limit=2,
            settings=fast,
            model_override=FunctionModel(stream_function=slow_stream),
        ):
            chunks.append(chunk)
        return _parse_sse("".join(chunks))

    fb_evs = asyncio.run(run_timeout())
    assert any(n == "status" and d.get("stage") == "fallback" for n, d in fb_evs)
    fb_res = RecommendResponse.model_validate(next(d for n, d in fb_evs if n == "result"))
    assert fb_res.source == "rules" and fb_res.fallback == "timeout"
    idx = load_garment_index()
    assert all(idx.get(i.sample_id) is not None for o in fb_res.outfits for i in o.items)
