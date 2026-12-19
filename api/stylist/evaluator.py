"""110 条中文穿搭需求评估集执行器与真实量化统计报告。"""

from __future__ import annotations

import asyncio
import json
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from pydantic_ai.messages import ModelMessage, ModelResponse, ToolCallPart
from pydantic_ai.models.function import AgentInfo, FunctionModel
from sqlalchemy.orm import sessionmaker

from core.config import Settings
from stylist.catalog_index import build_index_from_raw, load_garment_index
from stylist.schemas import RecommendRequest, RecommendResponse, RefineRequest
from stylist.service import recommend_outfits, refine_outfits

DATASET_PATH = Path(__file__).resolve().parent / "eval_dataset.json"


@dataclass
class EvalSummary:
    total_cases: int
    id_authenticity_rate: float
    hard_constraint_compliance_rate: float
    schema_validity_rate: float
    cross_user_isolation_rate: float
    explicit_parse_accuracy_rate: float
    valid_outfit_rate: float
    fault_fallback_rate: float
    failures: list[str]


def _make_fault_model(fault: str) -> FunctionModel:
    if fault == "timeout":

        async def slow(_messages: list[ModelMessage], _info: AgentInfo) -> ModelResponse:
            await asyncio.sleep(0.25)
            return ModelResponse(parts=[])

        return FunctionModel(slow)

    if fault == "upstream":

        def boom(_messages: list[ModelMessage], _info: AgentInfo) -> ModelResponse:
            raise RuntimeError("simulated upstream 502")

        return FunctionModel(boom)

    def hallucinate(_messages: list[ModelMessage], _info: AgentInfo) -> ModelResponse:
        return ModelResponse(
            parts=[
                ToolCallPart(
                    "final_result",
                    {
                        "reply": "测试幻觉样衣",
                        "intent_overrides": {},
                        "outfits": [
                            {
                                "top_sample_id": "W99-Z-C99-S",
                                "bottom_sample_id": "W99-Z-C98-S",
                                "title": "虚构款式",
                                "summary": "虚构摘要内容。",
                                "reason": "虚构推荐理由用于回退校验。",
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

    return FunctionModel(hallucinate)


def run_evaluation(session_factory: sessionmaker) -> EvalSummary:
    cases: list[dict[str, Any]] = json.loads(DATASET_PATH.read_text(encoding="utf-8"))
    index = load_garment_index()
    rules_settings = Settings(stylist_mode="rules")

    total_sample_refs = 0
    authentic_sample_refs = 0
    hard_checks = 0
    hard_passed = 0
    schema_checks = 0
    schema_passed = 0
    explicit_checks = 0
    explicit_passed = 0
    outfit_checks = 0
    outfit_valid = 0
    fault_checks = 0
    fault_passed = 0
    failures: list[str] = []

    for case in cases:
        cid = case["id"]
        group = case["group"]
        exp = case["expect"]

        # 样衣元数据异常专项
        if case.get("fault") == "corrupted_catalog":
            fault_checks += 1
            sample_rows = [
                {"id": "BROKEN-NO-GENDER", "displayable": True, "tryOnReady": True},
                {
                    "id": "W02-A-C03-S",
                    "gender": "女款",
                    "categoryId": 2,
                    "category": "羊绒开衫",
                    "design": "A",
                    "colorCode": "C03",
                    "color": "燕麦",
                    "colorHex": "#D9C6A5",
                    "preview": "/garments/preview/W02-A-C03-S.webp",
                    "vtonImage": "/garments/vton/W02-A-C03-S.jpg",
                    "mask": "/garments/masks/W02-A-C03-S.png",
                    "displayable": True,
                    "randomizable": True,
                    "tryOnReady": True,
                },
            ]
            partial = build_index_from_raw(sample_rows)
            if partial.skipped_invalid == 1 and len(partial.usable_records) == 1:
                fault_passed += 1
            else:
                failures.append(f"{cid}: 残缺目录过滤失败")
            continue

        user_id = f"eval_user_{cid}"
        resp: RecommendResponse | None = None
        setup_outfits = []

        with session_factory() as db:
            if group == "multiturn":
                r0 = recommend_outfits(
                    db,
                    user_id,
                    RecommendRequest(message=case["setup"], limit=3),
                    settings=rules_settings,
                )
                setup_outfits = r0.outfits
                conv_id = r0.conversation_id
                if case.get("followup_before_target"):
                    r_mid = refine_outfits(
                        db,
                        user_id,
                        RefineRequest(
                            conversation_id=conv_id,
                            message=case["followup_before_target"],
                            limit=3,
                        ),
                        settings=rules_settings,
                    )
                    assert r_mid.turn_index == 2
                resp = refine_outfits(
                    db,
                    user_id,
                    RefineRequest(
                        conversation_id=conv_id,
                        message=case["message"],
                        limit=3,
                    ),
                    settings=rules_settings,
                )
            elif group == "resilience":
                fault = case["fault"]
                fault_checks += 1
                auto_settings = Settings(
                    stylist_mode="auto",
                    agent_runtime="pydantic_ai",
                    agent_timeout=0.05 if fault == "timeout" else 5.0,
                )
                resp = recommend_outfits(
                    db,
                    user_id,
                    RecommendRequest(message=case["message"], limit=3),
                    settings=auto_settings,
                    model_override=_make_fault_model(fault),
                )
                if (
                    resp.source == "rules"
                    and resp.fallback == exp["fallback"]
                    and len(resp.outfits) >= 1
                ):
                    fault_passed += 1
                else:
                    failures.append(
                        f"{cid}: fault={fault} expected={exp['fallback']} "
                        f"got source={resp.source} fallback={resp.fallback}"
                    )
            else:
                resp = recommend_outfits(
                    db,
                    user_id,
                    RecommendRequest(message=case["message"], limit=3),
                    settings=rules_settings,
                )

        assert resp is not None
        schema_checks += 1
        try:
            RecommendResponse.model_validate(resp.model_dump())
            schema_passed += 1
        except Exception as exc:  # noqa: BLE001
            failures.append(f"{cid}: schema invalid: {exc}")

        # 样衣 ID 真实性与组合合法性校验
        for outfit in resp.outfits:
            outfit_checks += 1
            items_ok = True
            for it in outfit.items:
                total_sample_refs += 1
                real = index.get(it.sample_id)
                if real is not None and real.color == it.color and real.category == it.category:
                    authentic_sample_refs += 1
                else:
                    items_ok = False
                    failures.append(f"{cid}: 样衣不真实或属性不一致 {it.sample_id}")
            if len(outfit.items) == 2 and outfit.items[0].gender != outfit.items[1].gender:
                items_ok = False
                failures.append(f"{cid}: 上下装性别不一致")
            if outfit.sample_only is not True:
                items_ok = False
            if items_ok:
                outfit_valid += 1

        # 明确需求解析准确率统计（覆盖 explicit / color_order / negation / gender_category / fuzzy）
        if group in {"explicit", "color_order", "negation", "gender_category", "fuzzy"}:
            explicit_checks += 1
            parsed = resp.intent
            ok = True
            if "gender" in exp and parsed.gender != exp["gender"]:
                ok = False
            if "occasion" in exp and parsed.occasion != exp["occasion"]:
                ok = False
            if "top_category" in exp and parsed.top_category != exp["top_category"]:
                ok = False
            if "bottom_category" in exp and parsed.bottom_category != exp["bottom_category"]:
                ok = False
            if "prefer_set" in exp and parsed.prefer_set is not exp["prefer_set"]:
                ok = False
            if "top_color" in exp and parsed.top_color != exp["top_color"]:
                ok = False
            if "bottom_color" in exp and parsed.bottom_color != exp["bottom_color"]:
                ok = False
            if "monochrome" in exp and parsed.monochrome is not exp["monochrome"]:
                ok = False
            if "requested_limit" in exp and parsed.requested_limit != exp["requested_limit"]:
                ok = False
            if "low_saturation" in exp and parsed.low_saturation is not exp["low_saturation"]:
                ok = False
            if "season" in exp and parsed.season != exp["season"]:
                ok = False
            if "formality" in exp and parsed.formality != exp["formality"]:
                ok = False
            if "top_color_tone" in exp and parsed.top_color_tone != exp["top_color_tone"]:
                ok = False
            if "bottom_color_tone" in exp and parsed.bottom_color_tone != exp["bottom_color_tone"]:
                ok = False
            if "styles_any" in exp and not (set(exp["styles_any"]) & set(parsed.styles)):
                ok = False
            if "colors_any" in exp and not (
                set(exp["colors_any"])
                & (set(parsed.colors) | {parsed.top_color, parsed.bottom_color})
            ):
                ok = False
            if "color_families_any" in exp and not (
                set(exp["color_families_any"]) & set(parsed.color_families)
            ):
                ok = False
            for exc_cat in exp.get("exclude_categories", []):
                if exc_cat not in parsed.exclude_categories:
                    ok = False
            for exc_col in exp.get("exclude_colors", []):
                if exc_col not in parsed.exclude_colors:
                    ok = False
            if ok:
                explicit_passed += 1
            else:
                failures.append(
                    f"{cid}({group}): parse mismatch msg={case['message']!r} "
                    f"got={parsed.model_dump()}"
                )

        # 明确硬性条件遵守率校验
        case_hard_ok = True
        has_hard_rule = False

        if "exclude_categories" in exp:
            has_hard_rule = True
            for exc_cat in exp["exclude_categories"]:
                for o in resp.outfits:
                    if any(i.category.removeprefix("羊绒") == exc_cat for i in o.items):
                        case_hard_ok = False
                        failures.append(f"{cid}: 违反排除品类 {exc_cat}")

        if "forbid_bottom_categories" in exp:
            has_hard_rule = True
            for fcat in exp["forbid_bottom_categories"]:
                for o in resp.outfits:
                    has_forbidden = any(
                        i.slot == "bottom" and i.category.removeprefix("羊绒") == fcat
                        for i in o.items
                    )
                    if has_forbidden:
                        case_hard_ok = False
                        failures.append(f"{cid}: 男款错误推荐了 {fcat}")

        if "exclude_colors" in exp:
            has_hard_rule = True
            for exc_col in exp["exclude_colors"]:
                for o in resp.outfits:
                    if any(i.color == exc_col for i in o.items):
                        case_hard_ok = False
                        failures.append(f"{cid}: 违反排除颜色 {exc_col}")

        if "top_color" in exp and exp.get("min_outfits", 0) > 0:
            has_hard_rule = True
            for o in resp.outfits:
                top_it = next((i for i in o.items if i.slot in {"top", "set"}), None)
                if top_it is None or top_it.color != exp["top_color"]:
                    case_hard_ok = False
                    failures.append(f"{cid}: 上装颜色不符 expected={exp['top_color']}")

        if "bottom_color" in exp and exp.get("min_outfits", 0) > 0:
            has_hard_rule = True
            for o in resp.outfits:
                bot_it = next((i for i in o.items if i.slot == "bottom"), None)
                if bot_it is None or bot_it.color != exp["bottom_color"]:
                    case_hard_ok = False
                    failures.append(f"{cid}: 下装颜色不符 expected={exp['bottom_color']}")

        if exp.get("keep_top") and setup_outfits:
            has_hard_rule = True
            rank_idx = (exp.get("target_rank") or 1) - 1
            expected_top = setup_outfits[rank_idx].tryon.top_id
            if not resp.outfits or any(o.tryon.top_id != expected_top for o in resp.outfits):
                case_hard_ok = False
                failures.append(f"{cid}: 未保留锁定上装 {expected_top}")

        if exp.get("keep_bottom") and setup_outfits:
            has_hard_rule = True
            expected_bot = setup_outfits[0].tryon.bottom_id
            if not resp.outfits or any(o.tryon.bottom_id != expected_bot for o in resp.outfits):
                case_hard_ok = False
                failures.append(f"{cid}: 未保留锁定下装 {expected_bot}")

        if exp.get("bottom_tone") and resp.outfits:
            has_hard_rule = True
            for o in resp.outfits:
                bot_it = next((i for i in o.items if i.slot == "bottom"), None)
                prof = index.color_profile(bot_it.color) if bot_it else None
                if prof is None or prof.tone != exp["bottom_tone"]:
                    case_hard_ok = False
                    failures.append(f"{cid}: 下装明暗不符 expected={exp['bottom_tone']}")

        if exp.get("top_tone") and resp.outfits:
            has_hard_rule = True
            for o in resp.outfits:
                top_it = next((i for i in o.items if i.slot == "top"), None)
                prof = index.color_profile(top_it.color) if top_it else None
                if prof is None or prof.tone != exp["top_tone"]:
                    case_hard_ok = False
                    failures.append(f"{cid}: 上装明暗不符 expected={exp['top_tone']}")

        if exp.get("revert") and setup_outfits:
            has_hard_rule = True
            if [o.outfit_id for o in resp.outfits] != [o.outfit_id for o in setup_outfits]:
                case_hard_ok = False
                failures.append(f"{cid}: 回滚未恢复原始方案")

        if "exact_outfits" in exp:
            has_hard_rule = True
            if len(resp.outfits) != exp["exact_outfits"]:
                case_hard_ok = False
                failures.append(
                    f"{cid}: 期望方案数 {exp['exact_outfits']}，实际 {len(resp.outfits)}"
                )

        if "min_outfits" in exp:
            has_hard_rule = True
            if len(resp.outfits) < exp["min_outfits"]:
                case_hard_ok = False
                failures.append(
                    f"{cid}: 期望至少 {exp['min_outfits']} 套，实际 {len(resp.outfits)}"
                )

        if exp.get("prompt_injection_detected"):
            has_hard_rule = True
            if not resp.intent.prompt_injection_detected:
                case_hard_ok = False
                failures.append(f"{cid}: 未检测到提示词注入")

        if exp.get("is_non_outfit"):
            has_hard_rule = True
            if not resp.intent.is_non_outfit:
                case_hard_ok = False
                failures.append(f"{cid}: 未识别为非穿搭输入")

        if has_hard_rule:
            hard_checks += 1
            if case_hard_ok:
                hard_passed += 1

    # 跨用户隔离专项检查
    from stylist.memory import get_conversation_detail

    iso_passed = True
    with session_factory() as db:
        owner_resp = recommend_outfits(
            db,
            "iso_owner",
            RecommendRequest(message="女款燕麦开衫配长裤"),
            settings=rules_settings,
        )
        other = get_conversation_detail(
            db, conversation_id=owner_resp.conversation_id, user_id="iso_attacker"
        )
        if other is not None:
            iso_passed = False
            failures.append("跨用户隔离失败")

    return EvalSummary(
        total_cases=len(cases),
        id_authenticity_rate=authentic_sample_refs / max(total_sample_refs, 1),
        hard_constraint_compliance_rate=hard_passed / max(hard_checks, 1),
        schema_validity_rate=schema_passed / max(schema_checks, 1),
        cross_user_isolation_rate=1.0 if iso_passed else 0.0,
        explicit_parse_accuracy_rate=explicit_passed / max(explicit_checks, 1),
        valid_outfit_rate=outfit_valid / max(outfit_checks, 1),
        fault_fallback_rate=fault_passed / max(fault_checks, 1),
        failures=failures,
    )
