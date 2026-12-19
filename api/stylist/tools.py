"""受控羊绒搭配业务工具集（12 个只读工具）。

安全边界：
- 仅暴露与样衣检索、搭配计算、偏好与本人会话读取相关的只读能力。
- 严禁 Shell、文件系统、任意 SQL、外部 HTTP、订单写入、支付或商家管理权限。
- 每次调用记录耗时、计数，并由服务端做循环检测与参数校验。
"""

from __future__ import annotations

import hashlib
import json
import logging
import time
from dataclasses import dataclass, field
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field

from stylist.catalog_index import GarmentCatalogIndex, GarmentRecord
from stylist.engine import (
    EffectiveCriteria,
    compose_candidates,
    evaluate_color_harmony,
    score_candidate,
    validate_outfit_pair,
)
from stylist.intent import parse_natural_language

logger = logging.getLogger(__name__)


class ToolLoopError(RuntimeError):
    """检测到模型在单轮内重复发起完全相同的工具调用时触发熔断。"""


@dataclass
class ToolAuditEntry:
    name: str
    duration_ms: int
    ok: bool
    detail: str = ""


@dataclass
class StylistToolDeps:
    """注入给 Agent 工具的受控服务端依赖上下文（仅限当前匿名用户只读视图）。"""

    user_id: str
    catalog_index: GarmentCatalogIndex
    criteria: EffectiveCriteria
    user_preferences: dict[str, Any]
    conversation_summary: list[dict[str, Any]]
    previous_outfits: list[dict[str, Any]]
    active_state: dict[str, Any]
    bound_sku_map: dict[str, dict[str, Any]] = field(default_factory=dict)
    max_tool_calls: int = 10
    audit_log: list[ToolAuditEntry] = field(default_factory=list)
    _call_signatures: dict[str, int] = field(default_factory=dict)

    def record_call(
        self,
        name: str,
        args_payload: dict[str, Any],
        started_at: float,
        ok: bool = True,
        detail: str = "",
    ) -> None:
        ms = int((time.perf_counter() - started_at) * 1000)
        self.audit_log.append(ToolAuditEntry(name=name, duration_ms=ms, ok=ok, detail=detail))
        logger.debug("stylist_tool=%s user=%s ok=%s ms=%d", name, self.user_id, ok, ms)

    def guard_call(self, name: str, args_payload: dict[str, Any]) -> float:
        if len(self.audit_log) >= self.max_tool_calls:
            raise ToolLoopError("工具调用次数达到单轮上限")
        sig_raw = json.dumps(
            {"tool": name, "args": args_payload}, sort_keys=True, ensure_ascii=False
        )
        sig = hashlib.sha256(sig_raw.encode("utf-8")).hexdigest()[:16]
        seen = self._call_signatures.get(sig, 0) + 1
        self._call_signatures[sig] = seen
        if seen > 2:
            raise ToolLoopError(f"检测到重复工具调用循环: {name}")
        return time.perf_counter()

    @property
    def tools_invoked(self) -> list[str]:
        return [entry.name for entry in self.audit_log]


# --- 工具输入 Schema（显式定义便于单元测试与文档导出） ---


class SearchGarmentsInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    gender: Literal["女款", "男款"] | None = None
    slot: Literal["top", "bottom", "set"] | None = None
    categories: list[str] = Field(default_factory=list, max_length=8)
    exclude_categories: list[str] = Field(default_factory=list, max_length=8)
    colors: list[str] = Field(default_factory=list, max_length=12)
    color_families: list[str] = Field(default_factory=list, max_length=6)
    tone: Literal["light", "medium", "dark"] | None = None
    low_saturation: bool = False
    exclude_colors: list[str] = Field(default_factory=list, max_length=12)
    designs: list[str] = Field(default_factory=list, max_length=4)
    limit: int = Field(default=12, ge=1, le=25)


class CompatibleItemsInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    sample_id: str = Field(min_length=3, max_length=64)
    target_categories: list[str] = Field(default_factory=list, max_length=8)
    preferred_colors: list[str] = Field(default_factory=list, max_length=12)
    tone: Literal["light", "medium", "dark"] | None = None
    limit: int = Field(default=8, ge=1, le=20)


class ComposeOutfitsInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    gender: Literal["女款", "男款"] | None = None
    top_categories: list[str] = Field(default_factory=list, max_length=8)
    bottom_categories: list[str] = Field(default_factory=list, max_length=8)
    top_color: str | None = None
    bottom_color: str | None = None
    include_colors: list[str] = Field(default_factory=list, max_length=12)
    color_families: list[str] = Field(default_factory=list, max_length=6)
    top_color_tone: Literal["light", "medium", "dark"] | None = None
    bottom_color_tone: Literal["light", "medium", "dark"] | None = None
    occasion: str | None = None
    styles: list[str] = Field(default_factory=list, max_length=8)
    formality: Literal["casual", "smart_casual", "formal"] | None = None
    locked_top_id: str | None = None
    locked_bottom_id: str | None = None
    limit: int = Field(default=3, ge=1, le=6)


class PairCheckInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    top_sample_id: str = Field(min_length=3, max_length=64)
    bottom_sample_id: str | None = Field(default=None, max_length=64)


def _compact_garment(record: GarmentRecord) -> dict[str, Any]:
    return {
        "sample_id": record.id,
        "slot": record.slot,
        "gender": record.gender,
        "category": record.category,
        "design": record.design,
        "color": record.color,
        "color_hex": record.colorHex.upper(),
        "tryon_ready": record.tryOnReady,
    }


def tool_parse_outfit_intent(deps: StylistToolDeps, message: str) -> dict[str, Any]:
    t0 = deps.guard_call("parse_outfit_intent", {"message": message})
    parsed = parse_natural_language(
        message,
        deps.catalog_index.color_names,
        has_conversation_history=bool(deps.conversation_summary),
    )
    deps.record_call("parse_outfit_intent", {"message": message}, t0)
    return parsed.model_dump()


def tool_search_garments(deps: StylistToolDeps, params: SearchGarmentsInput) -> dict[str, Any]:
    payload = params.model_dump()
    t0 = deps.guard_call("search_garments", payload)
    # 自动叠加会话与显式排除，确保工具结果不违反硬性排除
    ex_cats = sorted(set(params.exclude_categories) | deps.criteria.exclude_categories)
    ex_cols = sorted(set(params.exclude_colors) | deps.criteria.exclude_colors)
    rows = deps.catalog_index.search(
        gender=params.gender or deps.criteria.gender,
        slot=params.slot,
        categories=params.categories or None,
        exclude_categories=ex_cats or None,
        colors=params.colors or None,
        color_families=params.color_families or None,
        tone=params.tone,
        low_saturation=params.low_saturation or deps.criteria.low_saturation,
        exclude_colors=ex_cols or None,
        designs=params.designs or None,
        exclude_ids=deps.criteria.exclude_sample_ids,
        require_tryon_ready=deps.criteria.require_tryon_ready,
        limit=params.limit,
    )
    deps.record_call("search_garments", payload, t0)
    return {
        "count": len(rows),
        "items": [_compact_garment(r) for r in rows],
    }


def tool_get_garment_detail(deps: StylistToolDeps, sample_id: str) -> dict[str, Any]:
    t0 = deps.guard_call("get_garment_detail", {"sample_id": sample_id})
    record = deps.catalog_index.get(sample_id.strip())
    deps.record_call("get_garment_detail", {"sample_id": sample_id}, t0, ok=record is not None)
    if record is None:
        return {"found": False, "sample_id": sample_id}
    prof = deps.catalog_index.color_profile(record.color)
    alts = deps.catalog_index.color_alternatives(
        record, exclude_colors=deps.criteria.exclude_colors, limit=4
    )
    return {
        "found": True,
        "garment": record.to_item_dict(),
        "color_profile": {
            "family": prof.family,
            "tone": prof.tone,
            "saturation": prof.saturation,
            "temperature": prof.temperature,
        }
        if prof
        else None,
        "color_alternatives": [_compact_garment(a) for a in alts],
    }


def tool_find_compatible_items(
    deps: StylistToolDeps, params: CompatibleItemsInput
) -> dict[str, Any]:
    payload = params.model_dump()
    t0 = deps.guard_call("find_compatible_items", payload)
    anchor = deps.catalog_index.get(params.sample_id.strip())
    if anchor is None:
        deps.record_call("find_compatible_items", payload, t0, ok=False, detail="not_found")
        return {"found": False, "anchor_id": params.sample_id, "compatible": []}
    if anchor.slot == "set":
        deps.record_call("find_compatible_items", payload, t0)
        return {
            "found": True,
            "anchor": _compact_garment(anchor),
            "note": "羊绒套装为完整成套单品，无需另配下装。",
            "compatible": [],
        }

    target_slot: Literal["top", "bottom"] = "bottom" if anchor.slot == "top" else "top"
    ex_cats = sorted(deps.criteria.exclude_categories)
    if anchor.gender == "男款" and target_slot == "bottom" and not deps.criteria.allow_male_skirt:
        ex_cats = sorted(set(ex_cats) | {"裙装"})

    pool = deps.catalog_index.search(
        gender=anchor.gender,
        slot=target_slot,
        categories=params.target_categories or None,
        exclude_categories=ex_cats or None,
        colors=params.preferred_colors or None,
        tone=params.tone,
        exclude_colors=sorted(deps.criteria.exclude_colors) or None,
        exclude_ids=deps.criteria.exclude_sample_ids,
        require_tryon_ready=deps.criteria.require_tryon_ready,
        limit=120,
    )
    anchor_prof = deps.catalog_index.color_profile(anchor.color)
    scored: list[tuple[float, str, GarmentRecord]] = []
    seen_key: set[tuple[str, str]] = set()
    for item in pool:
        k = (item.short_category, item.color)
        if k in seen_key:
            continue
        seen_key.add(k)
        item_prof = deps.catalog_index.color_profile(item.color)
        if anchor.slot == "top":
            score, label = evaluate_color_harmony(anchor_prof, item_prof)
        else:
            score, label = evaluate_color_harmony(item_prof, anchor_prof)
        scored.append((score, label, item))
    scored.sort(key=lambda x: (-x[0], x[2].id))
    deps.record_call("find_compatible_items", payload, t0)
    return {
        "found": True,
        "anchor": _compact_garment(anchor),
        "compatible": [
            {**_compact_garment(item), "harmony_score": round(sc, 2), "harmony_label": lbl}
            for sc, lbl, item in scored[: params.limit]
        ],
    }


def tool_compose_outfits(deps: StylistToolDeps, params: ComposeOutfitsInput) -> dict[str, Any]:
    payload = params.model_dump()
    t0 = deps.guard_call("compose_outfits", payload)
    # 将工具参数与不可违背的硬约束合并
    merged = EffectiveCriteria(
        gender=deps.criteria.gender or params.gender,
        top_categories=deps.criteria.top_categories or params.top_categories,
        bottom_categories=deps.criteria.bottom_categories or params.bottom_categories,
        prefer_set=deps.criteria.prefer_set,
        exclude_categories=set(deps.criteria.exclude_categories),
        top_color=deps.criteria.top_color or params.top_color,
        bottom_color=deps.criteria.bottom_color or params.bottom_color,
        include_colors=deps.criteria.include_colors or params.include_colors,
        color_families=deps.criteria.color_families or params.color_families,
        top_color_tone=deps.criteria.top_color_tone or params.top_color_tone,
        bottom_color_tone=deps.criteria.bottom_color_tone or params.bottom_color_tone,
        general_color_tone=deps.criteria.general_color_tone,
        low_saturation=deps.criteria.low_saturation,
        monochrome=deps.criteria.monochrome,
        exclude_colors=set(deps.criteria.exclude_colors),
        unavailable_colors=list(deps.criteria.unavailable_colors),
        locked_top_id=deps.criteria.locked_top_id or params.locked_top_id,
        locked_bottom_id=deps.criteria.locked_bottom_id or params.locked_bottom_id,
        exclude_sample_ids=set(deps.criteria.exclude_sample_ids),
        seen_combo_keys=set(deps.criteria.seen_combo_keys),
        occasion=params.occasion or deps.criteria.occasion,
        styles=params.styles or list(deps.criteria.styles),
        exclude_styles=list(deps.criteria.exclude_styles),
        season=deps.criteria.season,
        formality=params.formality or deps.criteria.formality,
        require_tryon_ready=deps.criteria.require_tryon_ready,
        user_pref_colors=list(deps.criteria.user_pref_colors),
        user_pref_styles=list(deps.criteria.user_pref_styles),
        user_pref_occasions=list(deps.criteria.user_pref_occasions),
        allow_male_skirt=deps.criteria.allow_male_skirt,
    )
    candidates = compose_candidates(deps.catalog_index, merged, limit=params.limit)
    deps.record_call("compose_outfits", payload, t0)
    return {
        "count": len(candidates),
        "outfits": [
            {
                "top": _compact_garment(c.top),
                "bottom": _compact_garment(c.bottom) if c.bottom else None,
                "harmony_label": c.harmony_label,
                "score": c.score.model_dump(),
            }
            for c in candidates
        ],
    }


def tool_score_outfits(deps: StylistToolDeps, pairs: list[PairCheckInput]) -> dict[str, Any]:
    payload = {"pairs": [p.model_dump() for p in pairs]}
    t0 = deps.guard_call("score_outfits", payload)
    scored_results = []
    for pair in pairs[:10]:
        top = deps.catalog_index.get(pair.top_sample_id)
        bottom = deps.catalog_index.get(pair.bottom_sample_id) if pair.bottom_sample_id else None
        if top is None or (pair.bottom_sample_id and bottom is None):
            scored_results.append(
                {
                    "top_sample_id": pair.top_sample_id,
                    "bottom_sample_id": pair.bottom_sample_id,
                    "valid": False,
                    "error": "样衣 ID 不存在于可用目录",
                }
            )
            continue
        sc, hlabel = score_candidate(top, bottom, deps.criteria, deps.catalog_index)
        scored_results.append(
            {
                "top_sample_id": top.id,
                "bottom_sample_id": bottom.id if bottom else None,
                "valid": True,
                "harmony_label": hlabel,
                "score": sc.model_dump(),
            }
        )
    deps.record_call("score_outfits", payload, t0)
    return {"results": scored_results}


def tool_validate_outfits(deps: StylistToolDeps, pairs: list[PairCheckInput]) -> dict[str, Any]:
    payload = {"pairs": [p.model_dump() for p in pairs]}
    t0 = deps.guard_call("validate_outfits", payload)
    checks = []
    all_valid = True
    for pair in pairs[:10]:
        top = deps.catalog_index.get(pair.top_sample_id)
        bottom = deps.catalog_index.get(pair.bottom_sample_id) if pair.bottom_sample_id else None
        if top is None:
            errs = [f"上装样衣 ID {pair.top_sample_id} 不存在"]
        elif pair.bottom_sample_id and bottom is None:
            errs = [f"下装样衣 ID {pair.bottom_sample_id} 不存在"]
        else:
            errs = validate_outfit_pair(top, bottom, deps.criteria, deps.catalog_index)
        if errs:
            all_valid = False
        checks.append(
            {
                "top_sample_id": pair.top_sample_id,
                "bottom_sample_id": pair.bottom_sample_id,
                "valid": not errs,
                "violations": errs,
            }
        )
    deps.record_call("validate_outfits", payload, t0, ok=all_valid)
    return {"all_valid": all_valid, "checks": checks}


def tool_refine_outfit(
    deps: StylistToolDeps,
    *,
    base_top_id: str | None = None,
    base_bottom_id: str | None = None,
    keep_top: bool = False,
    keep_bottom: bool = False,
    new_colors: list[str] | None = None,
    bottom_tone: Literal["light", "medium", "dark"] | None = None,
    formality: Literal["casual", "smart_casual", "formal"] | None = None,
    limit: int = 3,
) -> dict[str, Any]:
    payload = {
        "base_top_id": base_top_id,
        "base_bottom_id": base_bottom_id,
        "keep_top": keep_top,
        "keep_bottom": keep_bottom,
        "new_colors": new_colors or [],
        "bottom_tone": bottom_tone,
        "formality": formality,
        "limit": limit,
    }
    t0 = deps.guard_call("refine_outfit", payload)
    refined = EffectiveCriteria(
        gender=deps.criteria.gender,
        top_categories=list(deps.criteria.top_categories),
        bottom_categories=list(deps.criteria.bottom_categories),
        prefer_set=deps.criteria.prefer_set,
        exclude_categories=set(deps.criteria.exclude_categories),
        top_color=deps.criteria.top_color,
        bottom_color=deps.criteria.bottom_color,
        include_colors=list(new_colors) if new_colors else list(deps.criteria.include_colors),
        color_families=list(deps.criteria.color_families),
        top_color_tone=deps.criteria.top_color_tone,
        bottom_color_tone=bottom_tone or deps.criteria.bottom_color_tone,
        general_color_tone=deps.criteria.general_color_tone,
        low_saturation=deps.criteria.low_saturation,
        monochrome=deps.criteria.monochrome,
        exclude_colors=set(deps.criteria.exclude_colors),
        locked_top_id=base_top_id if keep_top else deps.criteria.locked_top_id,
        locked_bottom_id=base_bottom_id if keep_bottom else deps.criteria.locked_bottom_id,
        exclude_sample_ids=set(deps.criteria.exclude_sample_ids),
        seen_combo_keys=set(deps.criteria.seen_combo_keys),
        occasion=deps.criteria.occasion,
        styles=list(deps.criteria.styles),
        formality=formality or deps.criteria.formality,
        require_tryon_ready=deps.criteria.require_tryon_ready,
        user_pref_colors=list(deps.criteria.user_pref_colors),
        user_pref_styles=list(deps.criteria.user_pref_styles),
        allow_male_skirt=deps.criteria.allow_male_skirt,
    )
    candidates = compose_candidates(deps.catalog_index, refined, limit=limit)
    deps.record_call("refine_outfit", payload, t0)
    return {
        "count": len(candidates),
        "outfits": [
            {
                "top": _compact_garment(c.top),
                "bottom": _compact_garment(c.bottom) if c.bottom else None,
                "harmony_label": c.harmony_label,
                "score": c.score.model_dump(),
            }
            for c in candidates
        ],
    }


def tool_get_user_preferences(deps: StylistToolDeps) -> dict[str, Any]:
    t0 = deps.guard_call("get_user_preferences", {})
    deps.record_call("get_user_preferences", {}, t0)
    return dict(deps.user_preferences)


def tool_get_conversation_context(deps: StylistToolDeps) -> dict[str, Any]:
    t0 = deps.guard_call("get_conversation_context", {})
    deps.record_call("get_conversation_context", {}, t0)
    return {
        "active_state": {
            "gender": deps.active_state.get("gender"),
            "occasion": deps.active_state.get("occasion"),
            "styles": deps.active_state.get("styles", []),
            "formality": deps.active_state.get("formality"),
            "excluded_categories": deps.active_state.get("excluded_categories", []),
            "excluded_colors": deps.active_state.get("excluded_colors", []),
            "excluded_sample_ids": deps.active_state.get("excluded_sample_ids", []),
            "locked_items": deps.active_state.get("locked_items", []),
            "selected_outfit_id": deps.active_state.get("selected_outfit_id"),
        },
        "previous_outfits": deps.previous_outfits[:6],
        "recent_messages": deps.conversation_summary[-6:],
    }


def tool_find_bound_sku(deps: StylistToolDeps, sample_id: str) -> dict[str, Any]:
    t0 = deps.guard_call("find_bound_sku", {"sample_id": sample_id})
    bound = deps.bound_sku_map.get(sample_id)
    deps.record_call("find_bound_sku", {"sample_id": sample_id}, t0)
    if not bound:
        return {
            "sample_id": sample_id,
            "has_bound_sku": False,
            "sample_only": True,
            "note": "该样衣仅为试穿目录样本，无绑定可售商家 SKU，不可报价或下单。",
        }
    return {
        "sample_id": sample_id,
        "has_bound_sku": True,
        "sample_only": False,
        "sku": bound,
    }


def tool_check_tryon_availability(deps: StylistToolDeps, sample_ids: list[str]) -> dict[str, Any]:
    payload = {"sample_ids": sample_ids[:8]}
    t0 = deps.guard_call("check_tryon_availability", payload)
    statuses = []
    all_ready = True
    for sid in sample_ids[:8]:
        rec = deps.catalog_index.get(sid)
        ready = bool(rec and rec.displayable and rec.tryOnReady)
        if not ready:
            all_ready = False
        statuses.append(
            {
                "sample_id": sid,
                "exists": rec is not None,
                "tryon_ready": ready,
                "preview_url": rec.preview if rec else None,
                "vton_image_url": rec.vtonImage if rec else None,
                "mask_url": rec.mask if rec else None,
            }
        )
    deps.record_call("check_tryon_availability", payload, t0, ok=all_ready)
    return {"all_ready": all_ready, "items": statuses}


REGISTERED_TOOL_DESCRIPTIONS: list[dict[str, str]] = [
    {
        "name": "parse_outfit_intent",
        "description": "解析中文自然语言穿搭意图、否定排除与多轮修改动作",
    },
    {
        "name": "search_garments",
        "description": "按性别、品类、颜色、色系、明暗与排除条件检索真实样衣",
    },
    {
        "name": "get_garment_detail",
        "description": "查询单件样衣完整属性、色彩档案与同款可替换颜色",
    },
    {
        "name": "find_compatible_items",
        "description": "根据锚定单品查找同性别且色彩协调的配对衣物",
    },
    {
        "name": "compose_outfits",
        "description": "从样衣库生成多样化且符合硬性约束的候选穿搭组合",
    },
    {
        "name": "score_outfits",
        "description": "按可配置权重对候选组合计算色彩、场景、风格与偏好评分",
    },
    {
        "name": "validate_outfits",
        "description": "强校验样衣 ID 真实性、试穿可用性、套装互斥与排除约束",
    },
    {
        "name": "refine_outfit",
        "description": "基于已有方案执行单品锁定、局部替换、换色与正式度调整",
    },
    {
        "name": "get_user_preferences",
        "description": "读取当前匿名用户已保存的颜色、风格和场合偏好",
    },
    {
        "name": "get_conversation_context",
        "description": "读取当前会话压缩历史、上一轮方案与已锁定单品状态",
    },
    {
        "name": "find_bound_sku",
        "description": "检查样衣是否绑定已授权商家 SKU，区分样衣与可售商品",
    },
    {
        "name": "check_tryon_availability",
        "description": "校验样衣的预览图、试穿图与遮罩资源是否就绪",
    },
]
