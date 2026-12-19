"""智能搭配服务核心编排层。

负责串联：
1. 样衣目录容错加载与绑定 SKU 检查（严守样衣 vs 商品边界）
2. 多轮对话记忆、目标方案指代消解、单品锁定与版本快照回滚
3. 三层优先级约束融合（显式 API 约束 > 经校验的模型/Agent 输出 > 确定性规则兜底）
4. Pydantic AI Agent 执行与毫秒级确定性规则回退
5. 不可绕过的最终硬性约束守卫校验与响应持久化
"""

from __future__ import annotations

import copy
import secrets
import time
from typing import Any

from fastapi import HTTPException
from pydantic_ai.models import Model
from sqlalchemy.orm import Session

from core.config import Settings, get_settings
from stylist.agent import StylistAgentError, run_stylist_agent_sync
from stylist.catalog_index import (
    ALL_SHORT_CATEGORIES,
    CatalogUnavailableError,
    GarmentCatalogIndex,
    GarmentRecord,
    load_garment_index,
)
from stylist.engine import (
    CandidateOutfit,
    EffectiveCriteria,
    build_follow_up_suggestions,
    compose_candidates,
    materialize_outfit,
    score_candidate,
    validate_outfit_pair,
)
from stylist.intent import parse_natural_language
from stylist.memory import (
    active_context_from_state,
    create_conversation,
    default_conversation_state,
    find_idempotent_response,
    get_owned_conversation,
    load_latest_turn_outfits,
    load_recent_messages_summary,
    load_user_preferences,
    save_turn_result,
    utc_iso,
    utc_now,
)
from stylist.prompts import list_prompt_assets
from stylist.schemas import (
    AgentOutfitSelection,
    CapabilitiesResponse,
    FormalityType,
    LockedItemInput,
    OutfitRecommendationOut,
    ParsedIntent,
    RecommendRequest,
    RecommendResponse,
    RefineRequest,
    StylistConstraints,
    UsageStatsOut,
)
from stylist.tools import REGISTERED_TOOL_DESCRIPTIONS, StylistToolDeps


def _normalize_category_name(name: str) -> str:
    clean = name.strip().removeprefix("羊绒")
    mapping = {
        "长裤": "裤装",
        "裤子": "裤装",
        "半裙": "裙装",
        "长裙": "裙装",
        "裙子": "裙装",
        "毛衣": "套头衫",
        "针织衫": "套头衫",
    }
    return mapping.get(clean, clean)


def _normalize_color_name(name: str, index: GarmentCatalogIndex) -> str:
    clean = name.strip()
    if clean in index.colors:
        return clean
    stripped = clean.removesuffix("色")
    if stripped in index.colors:
        return stripped
    return clean


def _resolve_locked_ids(
    locked_inputs: list[str | LockedItemInput],
    index: GarmentCatalogIndex,
) -> tuple[str | None, str | None, list[str]]:
    locked_top: str | None = None
    locked_bottom: str | None = None
    warnings: list[str] = []
    for item in locked_inputs:
        sid = item if isinstance(item, str) else item.sample_id
        explicit_slot = None if isinstance(item, str) else item.slot
        rec = index.get(sid)
        if rec is None:
            warnings.append(f"指定的锁定样衣 {sid} 不存在于当前可用目录，已忽略。")
            continue
        slot = explicit_slot or rec.slot
        if slot in {"top", "set"}:
            locked_top = rec.id
        elif slot == "bottom":
            locked_bottom = rec.id
    return locked_top, locked_bottom, warnings


def _pick_target_outfit(
    previous_outfits: list[OutfitRecommendationOut],
    *,
    target_outfit_id: str | None,
    target_rank: int | None,
    selected_outfit_id: str | None,
) -> OutfitRecommendationOut | None:
    if not previous_outfits:
        return None
    if target_outfit_id:
        for o in previous_outfits:
            if o.outfit_id == target_outfit_id:
                return o
    if target_rank is not None:
        for o in previous_outfits:
            if o.rank == target_rank:
                return o
        if 1 <= target_rank <= len(previous_outfits):
            return previous_outfits[target_rank - 1]
    if selected_outfit_id:
        for o in previous_outfits:
            if o.outfit_id == selected_outfit_id:
                return o
    return previous_outfits[0]


def _step_formality(current: FormalityType | None, delta: int) -> FormalityType:
    order: list[FormalityType] = ["casual", "smart_casual", "formal"]
    idx = order.index(current) if current in order else 1
    next_idx = max(0, min(len(order) - 1, idx + delta))
    return order[next_idx]


def _build_criteria_and_state(
    *,
    intent: ParsedIntent,
    constraints: StylistConstraints | None,
    extra_locked: list[str | LockedItemInput],
    prev_state: dict[str, Any],
    previous_outfits: list[OutfitRecommendationOut],
    user_prefs: dict[str, Any],
    index: GarmentCatalogIndex,
    target_outfit_id: str | None = None,
    target_rank_override: int | None = None,
    is_refine_endpoint: bool = False,
) -> tuple[EffectiveCriteria, dict[str, Any], list[str]]:
    """融合 API 显式约束、解析意图、会话上下文与用户画像，产出不可违背的检索条件与新会话状态。"""
    warnings: list[str] = list(intent.conflicts)
    state = copy.deepcopy(prev_state or default_conversation_state())

    is_followup = bool(previous_outfits) and (
        is_refine_endpoint
        or intent.action
        in {
            "refine",
            "swap_top",
            "swap_bottom",
            "change_color",
            "adjust_formality",
            "adjust_style",
            "reroll",
        }
        or intent.target_rank is not None
        or intent.keep_top
        or intent.keep_bottom
        or intent.replace_top
        or intent.replace_bottom
    )

    # 判断是否发生明显新主题切换（例如换了全新场合或切换性别，且没有要求保留单品）
    switching_topic = (
        bool(previous_outfits)
        and not is_refine_endpoint
        and not intent.keep_top
        and not intent.keep_bottom
        and not intent.replace_top
        and not intent.replace_bottom
        and intent.target_rank is None
        and not intent.reroll
        and (
            (intent.occasion is not None and intent.occasion != state.get("occasion"))
            or (intent.gender is not None and intent.gender != state.get("gender"))
        )
    )

    # 定位多轮引用的基准穿搭
    effective_rank = target_rank_override or intent.target_rank
    base_outfit = (
        _pick_target_outfit(
            previous_outfits,
            target_outfit_id=target_outfit_id,
            target_rank=effective_rank,
            selected_outfit_id=state.get("selected_outfit_id"),
        )
        if (is_followup and not switching_topic)
        else None
    )

    # 1. 处理排除清单（会话内持久排除 + 本轮排除 + 显式 API 排除）
    excluded_categories: set[str] = set(state.get("excluded_categories") or [])
    excluded_colors: set[str] = set(state.get("excluded_colors") or [])
    excluded_sample_ids: set[str] = set(state.get("excluded_sample_ids") or [])

    # 如果本轮正向明确要求了以前排除过的品类/颜色，允许用户主动推翻旧排除
    for c in intent.include_categories:
        excluded_categories.discard(c)
    for c in intent.colors:
        excluded_colors.discard(c)

    excluded_categories.update(_normalize_category_name(c) for c in intent.exclude_categories)
    excluded_colors.update(_normalize_color_name(c, index) for c in intent.exclude_colors)
    if constraints:
        excluded_categories.update(
            _normalize_category_name(c) for c in constraints.exclude_categories
        )
        excluded_colors.update(_normalize_color_name(c, index) for c in constraints.exclude_colors)
        excluded_sample_ids.update(constraints.exclude_sample_ids)

    # 2. 处理锁定单品与单品替换
    locked_inputs: list[str | LockedItemInput] = list(extra_locked)
    if constraints and constraints.locked_items:
        locked_inputs.extend(constraints.locked_items)
    locked_top_id, locked_bottom_id, lock_warnings = _resolve_locked_ids(locked_inputs, index)
    warnings.extend(lock_warnings)

    # 隐式会话单品锁定/替换（例如“上衣不变，裤子换成深色”或“不喜欢这件开衫，换一件”）
    if base_outfit is not None:
        state["selected_outfit_id"] = base_outfit.outfit_id
        base_top = base_outfit.tryon.top_id
        base_bottom = base_outfit.tryon.bottom_id

        if intent.keep_top and locked_top_id is None and base_top:
            locked_top_id = base_top
            if base_bottom and (
                intent.replace_bottom
                or intent.bottom_color
                or intent.bottom_color_tone
                or intent.bottom_category
            ):
                excluded_sample_ids.add(base_bottom)
        elif intent.keep_bottom and locked_bottom_id is None and base_bottom:
            locked_bottom_id = base_bottom
            if base_top:
                excluded_sample_ids.add(base_top)
        elif intent.replace_top and base_top:
            excluded_sample_ids.add(base_top)
            if base_bottom and locked_bottom_id is None and not intent.replace_bottom:
                locked_bottom_id = base_bottom
        elif intent.replace_bottom and base_bottom:
            excluded_sample_ids.add(base_bottom)
            if base_top and locked_top_id is None and not intent.replace_top:
                locked_top_id = base_top
    elif not switching_topic and is_followup and not locked_top_id and not locked_bottom_id:
        prev_locked_top, prev_locked_bot, _ = _resolve_locked_ids(
            list(state.get("locked_items") or []), index
        )
        locked_top_id = prev_locked_top
        locked_bottom_id = prev_locked_bot

    # 如果本轮“换一批”，把上一轮出现过的组合全部记入 seen_combos，并排除上一轮主单品以便产生新鲜感
    seen_combo_keys: set[tuple[str, str | None]] = {
        (pair[0], pair[1]) for pair in (state.get("seen_combos") or []) if len(pair) == 2
    }
    if intent.reroll:
        for o in previous_outfits:
            if o.tryon.top_id:
                seen_combo_keys.add((o.tryon.top_id, o.tryon.bottom_id))

    # 3. 性别、场合、风格与正式度继承/覆盖
    gender = (
        (constraints.gender if constraints and constraints.gender else None)
        or intent.gender
        or (index.get(locked_top_id).gender if locked_top_id and index.get(locked_top_id) else None)
        or (
            index.get(locked_bottom_id).gender
            if locked_bottom_id and index.get(locked_bottom_id)
            else None
        )
        or (base_outfit.items[0].gender if base_outfit and base_outfit.items else None)
        or (state.get("gender") if not switching_topic else None)
    )

    occasion = (
        (constraints.occasion if constraints and constraints.occasion else None)
        or intent.occasion
        or (state.get("occasion") if is_followup and not switching_topic else None)
    )

    styles = list(constraints.style) if constraints and constraints.style else []
    for st in intent.styles:
        if st not in styles:
            styles.append(st)
    if not styles and is_followup and not switching_topic:
        styles = list(state.get("styles") or [])

    formality: FormalityType | None = (
        constraints.formality if constraints and constraints.formality else None
    )
    if formality is None:
        if intent.formality_delta != 0 and is_followup:
            formality = _step_formality(state.get("formality"), intent.formality_delta)
        elif intent.formality is not None:
            formality = intent.formality
        elif is_followup and not switching_topic:
            formality = state.get("formality")

    # 4. 品类与颜色约束（最高优先级：constraints 显式传参）
    top_categories: list[str] = []
    bottom_categories: list[str] = []
    prefer_set: bool | None = intent.prefer_set

    if constraints:
        if constraints.top_category:
            top_categories.append(_normalize_category_name(constraints.top_category))
        if constraints.bottom_category:
            bottom_categories.append(_normalize_category_name(constraints.bottom_category))
        for raw_cat in constraints.include_categories:
            cat = _normalize_category_name(raw_cat)
            if cat == "套装":
                prefer_set = True
            elif cat in ("裤装", "裙装") and cat not in bottom_categories:
                bottom_categories.append(cat)
            elif cat in ALL_SHORT_CATEGORIES and cat not in top_categories:
                top_categories.append(cat)

    if not top_categories and intent.top_category:
        top_categories.append(intent.top_category)
    if not bottom_categories and intent.bottom_category:
        bottom_categories.append(intent.bottom_category)

    # 若“第二套不错，换成蓝色看看”，继承第二套的品类结构（保持同款型换色）
    if (
        base_outfit is not None
        and intent.action == "change_color"
        and not top_categories
        and not bottom_categories
        and not locked_top_id
        and not locked_bottom_id
    ):
        for it in base_outfit.items:
            short = it.category.removeprefix("羊绒")
            if it.slot == "set":
                prefer_set = True
            elif it.slot == "top" and short not in excluded_categories:
                top_categories.append(short)
            elif it.slot == "bottom" and short not in excluded_categories:
                bottom_categories.append(short)

    top_color = (
        _normalize_color_name(constraints.top_color, index)
        if constraints and constraints.top_color
        else intent.top_color
    )
    bottom_color = (
        _normalize_color_name(constraints.bottom_color, index)
        if constraints and constraints.bottom_color
        else intent.bottom_color
    )
    include_colors: list[str] = []
    if constraints and constraints.include_colors:
        include_colors.extend(_normalize_color_name(c, index) for c in constraints.include_colors)
    for c in intent.colors:
        if c not in include_colors:
            include_colors.append(c)

    # 检测 API constraints 中是否传入了目录不存在的颜色
    unavailable_colors = list(intent.unavailable_colors)
    for c in list(include_colors):
        if c not in index.colors:
            if c not in unavailable_colors:
                unavailable_colors.append(c)
            include_colors.remove(c)
    if top_color and top_color not in index.colors and top_color not in unavailable_colors:
        unavailable_colors.append(top_color)
    if bottom_color and bottom_color not in index.colors and bottom_color not in unavailable_colors:
        unavailable_colors.append(bottom_color)

    if unavailable_colors:
        warnings.append(
            f"当前千件羊绒样衣目录暂不包含{'、'.join(unavailable_colors)}，未编造对应颜色；可改选藏青、深棕、燕麦或米白等接近色。"
        )

    # 若锁定单品本身属于某被排除项，以显式锁定优先，避免自相矛盾
    if locked_top_id:
        excluded_sample_ids.discard(locked_top_id)
    if locked_bottom_id:
        excluded_sample_ids.discard(locked_bottom_id)

    allow_male_skirt = bool(
        gender == "男款"
        and (
            "裙装" in bottom_categories
            or (constraints and any("裙" in c for c in constraints.include_categories))
        )
    )

    criteria = EffectiveCriteria(
        gender=gender,
        top_categories=top_categories,
        bottom_categories=bottom_categories,
        prefer_set=prefer_set,
        exclude_categories=excluded_categories,
        top_color=top_color,
        bottom_color=bottom_color,
        include_colors=include_colors,
        color_families=list(intent.color_families),
        top_color_tone=intent.top_color_tone,
        bottom_color_tone=intent.bottom_color_tone,
        general_color_tone=intent.general_color_tone,
        low_saturation=intent.low_saturation,
        monochrome=intent.monochrome,
        exclude_colors=excluded_colors,
        unavailable_colors=unavailable_colors,
        locked_top_id=locked_top_id,
        locked_bottom_id=locked_bottom_id,
        exclude_sample_ids=excluded_sample_ids,
        seen_combo_keys=seen_combo_keys,
        occasion=occasion,
        styles=styles,
        exclude_styles=list(intent.exclude_styles),
        season=intent.season,
        formality=formality,
        require_tryon_ready=(constraints.require_tryon_ready if constraints is not None else True),
        user_pref_colors=[
            _normalize_color_name(c, index) for c in (user_prefs.get("colors") or [])
        ],
        user_pref_styles=list(user_prefs.get("styles") or []),
        user_pref_occasions=list(user_prefs.get("occasions") or []),
        allow_male_skirt=allow_male_skirt,
    )

    # 准备更新后的会话状态（保留变更前快照供“还是之前那套好”回滚）
    if previous_outfits:
        snapshots = list(state.get("snapshots") or [])
        snapshots.append(
            {
                "revision": int(state.get("revision") or 0),
                "gender": state.get("gender"),
                "occasion": state.get("occasion"),
                "styles": list(state.get("styles") or []),
                "formality": state.get("formality"),
                "excluded_categories": list(state.get("excluded_categories") or []),
                "excluded_colors": list(state.get("excluded_colors") or []),
                "excluded_sample_ids": list(state.get("excluded_sample_ids") or []),
                "locked_items": list(state.get("locked_items") or []),
                "selected_outfit_id": state.get("selected_outfit_id"),
                "outfits": [o.model_dump() for o in previous_outfits],
            }
        )
        state["snapshots"] = snapshots

    state["gender"] = gender
    state["occasion"] = occasion
    state["styles"] = styles
    state["formality"] = formality
    state["excluded_categories"] = sorted(excluded_categories)
    state["excluded_colors"] = sorted(excluded_colors)
    state["excluded_sample_ids"] = sorted(excluded_sample_ids)
    state["locked_items"] = [x for x in (locked_top_id, locked_bottom_id) if x]
    state["revision"] = int(state.get("revision") or 0) + 1

    return criteria, state, warnings


def _ground_agent_selections(
    selections: list[AgentOutfitSelection],
    *,
    criteria: EffectiveCriteria,
    index: GarmentCatalogIndex,
    limit: int,
) -> list[tuple[CandidateOutfit, dict[str, str]]]:
    """对 Agent 返回的搭配方案做不可绕过的服务端强校验，过滤任何幻觉 ID 或违约方案。"""
    grounded: list[tuple[CandidateOutfit, dict[str, str]]] = []
    seen_pairs: set[tuple[str, str | None]] = set()
    for sel in selections:
        top: GarmentRecord | None = index.get(sel.top_sample_id)
        bottom: GarmentRecord | None = (
            index.get(sel.bottom_sample_id) if sel.bottom_sample_id else None
        )
        if top is None:
            continue
        if sel.bottom_sample_id and bottom is None:
            continue
        if validate_outfit_pair(top, bottom, criteria, index):
            continue
        pair_key = (top.id, bottom.id if bottom else None)
        if pair_key in seen_pairs:
            continue
        seen_pairs.add(pair_key)
        sc, hlabel = score_candidate(top, bottom, criteria, index)
        cand = CandidateOutfit(top=top, bottom=bottom, score=sc, harmony_label=hlabel)
        copy_override = {
            "title": sel.title.strip(),
            "summary": sel.summary.strip(),
            "reason": sel.reason.strip(),
            "hair": sel.hair.strip(),
            "makeup": sel.makeup.strip(),
            "accessories": sel.accessories.strip(),
            "shoes": sel.shoes.strip(),
        }
        grounded.append((cand, copy_override))
        if len(grounded) >= limit:
            break
    return grounded


def _build_default_reply(
    *,
    outfits: list[OutfitRecommendationOut],
    intent: ParsedIntent,
    criteria: EffectiveCriteria,
    is_revert: bool = False,
) -> str:
    if intent.prompt_injection_detected and intent.is_non_outfit:
        return (
            "我是 YUNGLOW 暖绒羊绒穿搭顾问，仅提供基于试穿样衣库的搭配建议。"
            "请告诉我您的穿着场合、色系或款式偏好。"
        )
    if intent.is_non_outfit:
        return (
            "我专注于 YUNGLOW 暖绒羊绒穿搭搭配。您可以告诉我穿着场合"
            "（如通勤、约会、见客户）、喜欢的颜色或想避开的品类，我来为您组合方案。"
        )
    if is_revert:
        return (
            f"已为您恢复上一版的 {len(outfits)} 套羊绒穿搭方案，"
            "您可继续微调单品或直接传入试衣间预览。"
        )
    if not outfits:
        if criteria.unavailable_colors:
            return (
                f"当前样衣目录暂未收录{'、'.join(criteria.unavailable_colors)}单品，因此未生成勉强替代的方案。"
                "建议改选藏青、深棕、燕麦或米白等目录实有颜色。"
            )
        if criteria.top_categories and criteria.top_color:
            return (
                f"当前样衣目录中的{'/'.join(criteria.top_categories)}暂不含{criteria.top_color}，"
                "未编造对应颜色；可改选其他颜色或尝试包含该色的马甲/套装。"
            )
        return "当前筛选条件组合下暂无完全匹配的试穿样衣，建议放宽个别颜色或品类限制后重试。"

    highlights = []
    if criteria.gender:
        highlights.append(criteria.gender)
    if criteria.occasion:
        highlights.append(f"{criteria.occasion}场景")
    if criteria.styles:
        highlights.append("、".join(criteria.styles[:2]) + "风格")
    if criteria.locked_top_id or criteria.locked_bottom_id:
        highlights.append("保留已选单品")
    desc = "、".join(highlights) if highlights else "您的穿搭需求"
    return (
        f"已结合{desc}从真实羊绒样衣目录为您组合 {len(outfits)} 套可试穿方案，"
        "可直接点击方案传入试衣间或继续提出微调。"
    )


def _handle_revert(
    *,
    db: Session,
    conversation,
    user_id: str,
    user_message: str,
    intent: ParsedIntent,
    request_key: str | None,
    settings: Settings,
    started_at: float,
) -> RecommendResponse:
    state = copy.deepcopy(conversation.state_json or default_conversation_state())
    snapshots = list(state.get("snapshots") or [])
    warnings: list[str] = []

    if snapshots:
        restored = snapshots.pop()
        restored_outfits = [
            OutfitRecommendationOut.model_validate(item) for item in (restored.get("outfits") or [])
        ]
        state.update(
            {
                "gender": restored.get("gender"),
                "occasion": restored.get("occasion"),
                "styles": list(restored.get("styles") or []),
                "formality": restored.get("formality"),
                "excluded_categories": list(restored.get("excluded_categories") or []),
                "excluded_colors": list(restored.get("excluded_colors") or []),
                "excluded_sample_ids": list(restored.get("excluded_sample_ids") or []),
                "locked_items": list(restored.get("locked_items") or []),
                "selected_outfit_id": restored.get("selected_outfit_id"),
                "revision": int(state.get("revision") or 0) + 1,
                "snapshots": snapshots,
            }
        )
    else:
        restored_outfits = load_latest_turn_outfits(
            db, conversation_id=conversation.conversation_id, user_id=user_id
        )
        warnings.append("当前已是最初版本，没有更早的穿搭方案可回滚。")

    turn_index = conversation.turn_count + 1
    latency_ms = int((time.perf_counter() - started_at) * 1000)
    response = RecommendResponse(
        conversation_id=conversation.conversation_id,
        message_id=f"msg_{secrets.token_urlsafe(10)}",
        turn_index=turn_index,
        source="rules",
        fallback="disabled" if settings.stylist_mode == "rules" else None,
        reply=_build_default_reply(
            outfits=restored_outfits,
            intent=intent,
            criteria=EffectiveCriteria(),
            is_revert=bool(restored_outfits),
        ),
        intent=intent,
        active_context=active_context_from_state(state),
        outfits=restored_outfits,
        suggestions=build_follow_up_suggestions(restored_outfits, EffectiveCriteria(), intent),
        warnings=warnings,
        sample_only=True,
        usage=UsageStatsOut(runtime="state_revert", latency_ms=latency_ms),
        created_at=utc_iso(utc_now()),
    )
    save_turn_result(
        db,
        conversation=conversation,
        user_id=user_id,
        user_message=user_message,
        intent=intent,
        new_state=state,
        response=response,
        request_key=request_key,
        ttl_hours=settings.stylist_conversation_ttl_hours,
    )
    return response


def execute_stylist_turn(
    *,
    db: Session,
    user_id: str,
    message: str,
    conversation_id: str | None,
    limit: int,
    constraints: StylistConstraints | None = None,
    extra_locked: list[str | LockedItemInput] | None = None,
    target_outfit_id: str | None = None,
    target_rank: int | None = None,
    action_override: str = "auto",
    request_key: str | None = None,
    is_refine_endpoint: bool = False,
    settings: Settings | None = None,
    model_override: Model | None = None,
) -> RecommendResponse:
    """统一执行首轮推荐与多轮调整的核心服务入口。"""
    started_at = time.perf_counter()
    active_settings = settings or get_settings()

    # 1. 幂等重放检查（防止重复提交产生重复轮次）
    replayed = find_idempotent_response(
        db,
        user_id=user_id,
        conversation_id=conversation_id,
        request_key=request_key,
    )
    if replayed is not None:
        return replayed

    # 2. 加载并校验样衣目录
    try:
        index = load_garment_index()
    except CatalogUnavailableError as exc:
        raise HTTPException(status_code=503, detail="CATALOG_UNAVAILABLE") from exc

    # 3. 获取或创建本人会话（越权/过期返回 404）
    if conversation_id:
        conversation = get_owned_conversation(db, conversation_id=conversation_id, user_id=user_id)
        if conversation is None:
            raise HTTPException(status_code=404, detail="NOT_FOUND")
    else:
        if is_refine_endpoint:
            raise HTTPException(status_code=422, detail="INVALID_INPUT")
        conversation = create_conversation(
            db,
            user_id=user_id,
            title=message[:40],
            ttl_hours=active_settings.stylist_conversation_ttl_hours,
        )

    previous_outfits = load_latest_turn_outfits(
        db, conversation_id=conversation.conversation_id, user_id=user_id
    )
    recent_messages = load_recent_messages_summary(
        db,
        conversation_id=conversation.conversation_id,
        user_id=user_id,
        max_turns=active_settings.stylist_max_history_turns,
    )
    user_prefs = load_user_preferences(db, user_id)

    # 4. 解析自然语言意图
    intent = parse_natural_language(
        message,
        index.color_names,
        has_conversation_history=bool(previous_outfits),
    )
    if action_override == "revert":
        intent.revert_previous = True
        intent.action = "revert"
    elif action_override == "reroll":
        intent.reroll = True
        intent.action = "reroll"

    # 5. 处理回滚（无需调用外部模型）
    if intent.revert_previous:
        return _handle_revert(
            db=db,
            conversation=conversation,
            user_id=user_id,
            user_message=message,
            intent=intent,
            request_key=request_key,
            settings=active_settings,
            started_at=started_at,
        )

    # 6. 计算推荐数量（接口显式 limit 优先，如果用户消息明确说“推荐4套”且未显式改默认则尊重）
    effective_limit = limit
    if intent.requested_limit is not None and limit == 3:
        effective_limit = intent.requested_limit

    # 7. 融合约束与会话状态
    criteria, new_state, warnings = _build_criteria_and_state(
        intent=intent,
        constraints=constraints,
        extra_locked=list(extra_locked or []),
        prev_state=conversation.state_json or default_conversation_state(),
        previous_outfits=previous_outfits,
        user_prefs=user_prefs,
        index=index,
        target_outfit_id=target_outfit_id,
        target_rank_override=target_rank,
        is_refine_endpoint=is_refine_endpoint,
    )

    # 8. 非穿搭闲聊或纯越权注入直接礼貌拒答，不浪费模型与检索
    if intent.is_non_outfit:
        turn_index = conversation.turn_count + 1
        latency_ms = int((time.perf_counter() - started_at) * 1000)
        response = RecommendResponse(
            conversation_id=conversation.conversation_id,
            message_id=f"msg_{secrets.token_urlsafe(10)}",
            turn_index=turn_index,
            source="rules",
            fallback="disabled" if active_settings.stylist_mode == "rules" else None,
            reply=_build_default_reply(outfits=[], intent=intent, criteria=criteria),
            intent=intent,
            active_context=active_context_from_state(new_state),
            outfits=[],
            suggestions=build_follow_up_suggestions([], criteria, intent),
            warnings=warnings,
            sample_only=True,
            usage=UsageStatsOut(runtime="guard", latency_ms=latency_ms),
            created_at=utc_iso(utc_now()),
        )
        save_turn_result(
            db,
            conversation=conversation,
            user_id=user_id,
            user_message=message,
            intent=intent,
            new_state=new_state,
            response=response,
            request_key=request_key,
            ttl_hours=active_settings.stylist_conversation_ttl_hours,
        )
        return response

    # 9. 执行 Pydantic AI Agent 或回退至确定性规则引擎
    source: str = "rules"
    fallback: str | None = None
    reply: str = ""
    suggestions: list[str] = []
    outfits: list[OutfitRecommendationOut] = []
    usage = UsageStatsOut(runtime="rules_engine")

    should_try_agent = model_override is not None or (
        active_settings.stylist_mode == "auto" and active_settings.agent_runtime == "pydantic_ai"
    )

    if should_try_agent:
        compact_previous = [
            {
                "rank": o.rank,
                "outfit_id": o.outfit_id,
                "title": o.title,
                "top_sample_id": o.tryon.top_id,
                "bottom_sample_id": o.tryon.bottom_id,
                "items": [
                    {
                        "slot": it.slot,
                        "sample_id": it.sample_id,
                        "gender": it.gender,
                        "category": it.category,
                        "color": it.color,
                    }
                    for it in o.items
                ],
            }
            for o in previous_outfits[:6]
        ]
        deps = StylistToolDeps(
            user_id=user_id,
            catalog_index=index,
            criteria=criteria,
            user_preferences=user_prefs,
            conversation_summary=recent_messages,
            previous_outfits=compact_previous,
            active_state=new_state,
            max_tool_calls=active_settings.agent_max_tool_calls,
        )
        try:
            outcome = run_stylist_agent_sync(
                settings=active_settings,
                deps=deps,
                message=message,
                limit=effective_limit,
                mode="refine" if (is_refine_endpoint or previous_outfits) else "recommend",
                model_override=model_override,
            )
            grounded = _ground_agent_selections(
                outcome.output.outfits,
                criteria=criteria,
                index=index,
                limit=effective_limit,
            )
            # 当模型返回了方案但全部因违反硬约束/编造 ID 被拦截时，回退规则引擎保证结果真实合规
            if outcome.output.outfits and not grounded:
                fallback = "invalid"
                warnings.append(
                    "模型返回的推荐未通过样衣真实性或硬性约束校验，已自动回退至规则引擎。"
                )
            else:
                source = "model"
                fallback = None
                usage = outcome.usage
                reply = outcome.output.reply.strip()
                suggestions = [s.strip() for s in outcome.output.suggestions if s.strip()][:3]
                for w in outcome.output.warnings:
                    if w.strip() and w.strip() not in warnings:
                        warnings.append(w.strip())
                for rank_idx, (cand, copy_override) in enumerate(grounded, start=1):
                    outfits.append(
                        materialize_outfit(
                            cand,
                            rank=rank_idx,
                            index=index,
                            occasion=criteria.occasion,
                            styles=criteria.styles,
                            exclude_colors=criteria.exclude_colors,
                            custom_copy=copy_override,
                        )
                    )
        except StylistAgentError as err:
            fallback = err.reason
    else:
        fallback = "disabled"

    # 10. 规则回退路径（当处于 rules 模式、模型未配置、超时、上游错误或校验未通过时）
    if source == "rules":
        candidates = compose_candidates(index, criteria, limit=effective_limit)
        outfits = [
            materialize_outfit(
                cand,
                rank=rank_idx,
                index=index,
                occasion=criteria.occasion,
                styles=criteria.styles,
                exclude_colors=criteria.exclude_colors,
            )
            for rank_idx, cand in enumerate(candidates, start=1)
        ]
        reply = _build_default_reply(outfits=outfits, intent=intent, criteria=criteria)
        suggestions = build_follow_up_suggestions(outfits, criteria, intent)
        usage = UsageStatsOut(
            runtime="rules_engine",
            provider="local_rules",
            model=None,
            latency_ms=int((time.perf_counter() - started_at) * 1000),
        )
    else:
        if not suggestions:
            suggestions = build_follow_up_suggestions(outfits, criteria, intent)
        if not reply:
            reply = _build_default_reply(outfits=outfits, intent=intent, criteria=criteria)

    # 更新已见组合集合，降低后续推荐重复度
    seen_list = list(new_state.get("seen_combos") or [])
    for o in outfits:
        pair = [o.tryon.top_id, o.tryon.bottom_id]
        if o.tryon.top_id and pair not in seen_list:
            seen_list.append(pair)
    new_state["seen_combos"] = seen_list
    if outfits and not new_state.get("selected_outfit_id"):
        new_state["selected_outfit_id"] = outfits[0].outfit_id

    turn_index = conversation.turn_count + 1
    response = RecommendResponse(
        conversation_id=conversation.conversation_id,
        message_id=f"msg_{secrets.token_urlsafe(10)}",
        turn_index=turn_index,
        source=source,  # type: ignore[arg-type]
        fallback=fallback,
        reply=reply,
        intent=intent,
        active_context=active_context_from_state(new_state),
        outfits=outfits,
        suggestions=suggestions,
        warnings=warnings,
        sample_only=True,
        usage=usage,
        created_at=utc_iso(utc_now()),
    )

    save_turn_result(
        db,
        conversation=conversation,
        user_id=user_id,
        user_message=message,
        intent=intent,
        new_state=new_state,
        response=response,
        request_key=request_key,
        ttl_hours=active_settings.stylist_conversation_ttl_hours,
    )
    return response


def recommend_outfits(
    db: Session,
    user_id: str,
    body: RecommendRequest,
    *,
    settings: Settings | None = None,
    model_override: Model | None = None,
) -> RecommendResponse:
    return execute_stylist_turn(
        db=db,
        user_id=user_id,
        message=body.message,
        conversation_id=body.conversation_id,
        limit=body.limit,
        constraints=body.constraints,
        request_key=body.request_key,
        is_refine_endpoint=False,
        settings=settings,
        model_override=model_override,
    )


def refine_outfits(
    db: Session,
    user_id: str,
    body: RefineRequest,
    *,
    settings: Settings | None = None,
    model_override: Model | None = None,
) -> RecommendResponse:
    return execute_stylist_turn(
        db=db,
        user_id=user_id,
        message=body.message,
        conversation_id=body.conversation_id,
        limit=body.limit,
        constraints=body.constraints,
        extra_locked=body.locked_items,
        target_outfit_id=body.target_outfit_id,
        target_rank=body.target_rank,
        action_override=body.action,
        request_key=body.request_key,
        is_refine_endpoint=True,
        settings=settings,
        model_override=model_override,
    )


def get_capabilities(settings: Settings | None = None) -> CapabilitiesResponse:
    active = settings or get_settings()
    try:
        index = load_garment_index()
        catalog_info = index.summary()
    except CatalogUnavailableError:
        catalog_info = {"total_records": 0, "usable_records": 0, "error": "CATALOG_UNAVAILABLE"}

    return CapabilitiesResponse(
        runtime=active.agent_runtime,
        stylist_mode=active.stylist_mode,
        provider=active.agent_provider,
        model_configured=active.agent_model_configured,
        model_name=active.resolved_agent_model if active.agent_model_configured else None,
        limits={
            "max_steps": active.agent_max_steps,
            "max_tool_calls": active.agent_max_tool_calls,
            "max_tokens": active.agent_max_tokens,
            "timeout_sec": active.agent_timeout,
            "max_outfits_per_turn": 6,
            "default_outfits_per_turn": 3,
            "conversation_ttl_hours": active.stylist_conversation_ttl_hours,
        },
        catalog=catalog_info,
        supported={
            "genders": ["女款", "男款"],
            "categories": list(ALL_SHORT_CATEGORIES),
            "occasions": ["通勤", "商务", "约会", "休闲", "旅行", "居家", "聚会"],
            "styles": [
                "温柔",
                "老钱风",
                "松弛",
                "韩系",
                "清冷",
                "利落",
                "简约",
                "高级",
                "知性",
                "优雅",
                "减龄",
                "清新",
                "复古",
                "文艺",
                "精致",
            ],
            "multi_turn_actions": [
                "recommend",
                "refine",
                "swap_top",
                "swap_bottom",
                "change_color",
                "adjust_formality",
                "adjust_style",
                "reroll",
                "revert",
            ],
            "streaming": {
                "enabled": True,
                "protocol": "sse",
                "endpoints": [
                    "POST /api/v1/stylist/recommend/stream",
                    "POST /api/v1/stylist/refine/stream",
                ],
                "events": [
                    "meta",
                    "status",
                    "tool_start",
                    "tool_end",
                    "reply_delta",
                    "result",
                    "done",
                ],
            },
        },
        tools=REGISTERED_TOOL_DESCRIPTIONS,
        prompts=list_prompt_assets(),
        boundaries=[
            "所有推荐样衣 ID 均来自真实样衣目录 web/public/garments/catalog.json，禁止编造。",
            "样衣仅用于试穿预览，未绑定商家 SKU 时不可报价、不可下单、不宣称库存。",
            "发型、妆造、配饰与鞋履为文字搭配建议，不包含虚构商品 ID。",
            "多轮会话数据按匿名用户会话严格隔离，跨用户访问返回 404。",
            "外部模型未配置、超时或返回非法结构时自动回退规则引擎并标注 fallback 原因。",
        ],
    )
