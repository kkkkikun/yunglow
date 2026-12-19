"""羊绒穿搭组合、色彩协调美学、可配置排序、硬约束校验与造型建议引擎。"""

from __future__ import annotations

import secrets
from dataclasses import dataclass, field
from typing import Any

from stylist.catalog_index import (
    SET_SHORT_CATEGORY,
    ColorProfile,
    GarmentCatalogIndex,
    GarmentRecord,
)
from stylist.schemas import (
    ColorAlternativeOut,
    FormalityType,
    GarmentItemOut,
    OutfitRecommendationOut,
    ParsedIntent,
    ScoreBreakdownOut,
    StylingAdviceOut,
    TryOnPayloadOut,
)


@dataclass(frozen=True)
class RankingWeights:
    """可配置推荐排序权重；硬性约束在候选过滤阶段强制满足，高于所有排序分。"""

    hard_constraint_base: float = 30.0
    color_harmony: float = 24.0
    occasion_match: float = 18.0
    style_match: float = 14.0
    preference_match: float = 8.0
    completeness: float = 6.0
    diversity_bonus: float = 8.0
    repeat_penalty: float = 15.0


DEFAULT_WEIGHTS = RankingWeights()

OCCASION_PROFILES: dict[str, dict[str, Any]] = {
    "通勤": {
        "tops": ["开衫", "外套", "套头衫", "大衣", "马甲"],
        "bottoms": ["裤装", "裙装"],
        "colors": ["燕麦", "米白", "藏青", "驼色", "雾蓝", "咖啡", "本白"],
        "formality": "smart_casual",
        "title_tag": "通勤",
    },
    "商务": {
        "tops": ["大衣", "外套", "套装", "开衫", "套头衫"],
        "bottoms": ["裤装", "裙装"],
        "colors": ["藏青", "深棕", "驼色", "燕麦", "米白", "墨绿", "咖啡"],
        "formality": "formal",
        "title_tag": "商务",
    },
    "约会": {
        "tops": ["开衫", "套头衫", "套装", "大衣", "马甲"],
        "bottoms": ["裙装", "裤装"],
        "colors": ["藕粉", "浅粉", "米白", "燕麦", "天蓝", "紫灰", "奶油黄"],
        "formality": "smart_casual",
        "title_tag": "约会",
    },
    "休闲": {
        "tops": ["套头衫", "开衫", "马甲", "外套"],
        "bottoms": ["裤装", "裙装"],
        "colors": ["雾蓝", "鼠尾草", "燕麦", "米白", "天蓝", "焦糖", "奶油黄"],
        "formality": "casual",
        "title_tag": "休闲",
    },
    "旅行": {
        "tops": ["套头衫", "外套", "开衫", "大衣", "马甲"],
        "bottoms": ["裤装"],
        "colors": ["燕麦", "驼色", "雾蓝", "森林绿", "焦糖", "米白", "藏青"],
        "formality": "casual",
        "title_tag": "出游",
    },
    "居家": {
        "tops": ["套头衫", "开衫", "马甲", "套装"],
        "bottoms": ["裤装"],
        "colors": ["本白", "米白", "燕麦", "浅粉", "奶油黄", "鼠尾草"],
        "formality": "casual",
        "title_tag": "松弛",
    },
    "聚会": {
        "tops": ["大衣", "套装", "开衫", "外套"],
        "bottoms": ["裙装", "裤装"],
        "colors": ["深紫", "宝蓝", "墨绿", "藕粉", "本白", "紫灰", "焦糖"],
        "formality": "formal",
        "title_tag": "聚会",
    },
}

STYLE_PROFILES: dict[str, dict[str, Any]] = {
    "温柔": {
        "colors": ["燕麦", "米白", "本白", "藕粉", "浅粉", "奶油黄", "鼠尾草", "雾蓝"],
        "tops": ["开衫", "套头衫", "套装"],
    },
    "老钱风": {
        "colors": ["燕麦", "驼色", "深棕", "咖啡", "本白", "米白", "藏青", "墨绿"],
        "tops": ["大衣", "开衫", "套头衫", "外套"],
    },
    "松弛": {
        "colors": ["燕麦", "米白", "鼠尾草", "雾蓝", "驼色", "奶油黄"],
        "tops": ["开衫", "套头衫", "马甲"],
    },
    "韩系": {
        "colors": ["米白", "本白", "雾蓝", "天蓝", "燕麦", "浅粉", "紫灰", "鼠尾草"],
        "tops": ["开衫", "马甲", "套头衫", "大衣"],
    },
    "清冷": {
        "colors": ["本白", "雾蓝", "天蓝", "藏青", "紫灰", "鼠尾草", "墨绿"],
        "tops": ["大衣", "套头衫", "外套"],
    },
    "利落": {
        "colors": ["藏青", "本白", "米白", "深棕", "驼色", "墨绿"],
        "tops": ["外套", "大衣", "套装", "套头衫"],
    },
    "简约": {
        "colors": ["本白", "米白", "燕麦", "藏青", "驼色", "深棕", "雾蓝"],
        "tops": ["套头衫", "开衫", "大衣", "外套"],
    },
    "高级": {
        "colors": ["燕麦", "驼色", "深棕", "藏青", "墨绿", "紫灰", "本白"],
        "tops": ["大衣", "套装", "外套", "开衫"],
    },
    "知性": {
        "colors": ["燕麦", "驼色", "咖啡", "藏青", "藕粉", "紫灰", "米白"],
        "tops": ["开衫", "大衣", "外套", "套头衫"],
    },
    "优雅": {
        "colors": ["米白", "燕麦", "藕粉", "紫灰", "深紫", "藏青", "驼色"],
        "tops": ["大衣", "开衫", "套装"],
    },
    "减龄": {
        "colors": ["天蓝", "浅粉", "奶油黄", "鼠尾草", "米白", "本白", "雾蓝"],
        "tops": ["马甲", "开衫", "套头衫"],
    },
    "清新": {
        "colors": ["天蓝", "本白", "米白", "鼠尾草", "奶油黄", "浅粉"],
        "tops": ["开衫", "套头衫", "马甲"],
    },
    "复古": {
        "colors": ["焦糖", "森林绿", "墨绿", "芥末黄", "深棕", "橙驼", "咖啡"],
        "tops": ["大衣", "马甲", "开衫", "外套"],
    },
    "文艺": {
        "colors": ["鼠尾草", "燕麦", "焦糖", "咖啡", "雾蓝", "森林绿"],
        "tops": ["马甲", "开衫", "套头衫"],
    },
    "精致": {
        "colors": ["本白", "藕粉", "紫灰", "宝蓝", "深紫", "燕麦"],
        "tops": ["套装", "开衫", "大衣"],
    },
}

SEASON_TOP_PREFERENCE: dict[str, list[str]] = {
    "冬季": ["大衣", "外套", "套头衫", "套装"],
    "秋冬": ["大衣", "外套", "开衫", "套头衫"],
    "秋季": ["开衫", "套头衫", "外套", "马甲"],
    "春秋": ["开衫", "马甲", "套头衫", "外套"],
    "春季": ["开衫", "马甲", "套头衫"],
    "室内": ["开衫", "马甲", "套头衫"],
}

FORMALITY_TOPS: dict[FormalityType, list[str]] = {
    "formal": ["大衣", "外套", "套装", "开衫"],
    "smart_casual": ["开衫", "外套", "套头衫", "大衣", "马甲"],
    "casual": ["套头衫", "开衫", "马甲", "外套"],
}


@dataclass
class EffectiveCriteria:
    """合并显式约束、意图、会话状态与锁定单品后的最终检索条件。"""

    gender: str | None = None
    top_categories: list[str] = field(default_factory=list)
    bottom_categories: list[str] = field(default_factory=list)
    prefer_set: bool | None = None
    exclude_categories: set[str] = field(default_factory=set)
    top_color: str | None = None
    bottom_color: str | None = None
    include_colors: list[str] = field(default_factory=list)
    color_families: list[str] = field(default_factory=list)
    top_color_tone: str | None = None
    bottom_color_tone: str | None = None
    general_color_tone: str | None = None
    low_saturation: bool = False
    monochrome: bool = False
    exclude_colors: set[str] = field(default_factory=set)
    unavailable_colors: list[str] = field(default_factory=list)
    locked_top_id: str | None = None
    locked_bottom_id: str | None = None
    exclude_sample_ids: set[str] = field(default_factory=set)
    seen_combo_keys: set[tuple[str, str | None]] = field(default_factory=set)
    occasion: str | None = None
    styles: list[str] = field(default_factory=list)
    exclude_styles: list[str] = field(default_factory=list)
    season: str | None = None
    formality: FormalityType | None = None
    require_tryon_ready: bool = True
    user_pref_colors: list[str] = field(default_factory=list)
    user_pref_styles: list[str] = field(default_factory=list)
    user_pref_occasions: list[str] = field(default_factory=list)
    allow_male_skirt: bool = False


@dataclass
class CandidateOutfit:
    top: GarmentRecord
    bottom: GarmentRecord | None
    score: ScoreBreakdownOut
    harmony_label: str


def evaluate_color_harmony(
    top_prof: ColorProfile | None,
    bottom_prof: ColorProfile | None,
    *,
    monochrome_requested: bool = False,
) -> tuple[float, str]:
    """评估上下装色彩协调度，返回 (0.0~1.0 分值, 配色策略标签)。"""
    if top_prof is None:
        return 0.7, "纯色主调"
    if bottom_prof is None:
        # 套装单品本身即完整同色顺色
        return 0.92, "整套同色顺色"

    # 1. 同色顺色
    if top_prof.name == bottom_prof.name:
        return (0.98 if monochrome_requested else 0.88), "同色系顺色"

    # 2. 同色系深浅过渡 / 邻近色
    if top_prof.family == bottom_prof.family:
        diff = abs(top_prof.lightness - bottom_prof.lightness)
        if diff >= 0.16:
            return 0.95, "同色系层次递进"
        return 0.88, "邻近同色系协调"

    # 3. 暖白/大地中性色百搭组合
    neutrals = {"neutral_warm", "earth"}
    if top_prof.family in neutrals and bottom_prof.family in neutrals:
        if top_prof.tone == "light" and bottom_prof.tone in {"medium", "dark"}:
            return 0.96, "大地系上浅下深"
        if top_prof.tone in {"medium", "dark"} and bottom_prof.tone == "light":
            return 0.92, "大地系上深下浅"
        return 0.90, "暖调大地邻近配色"

    # 4. 一方为中性色（暖白/燕麦/驼棕）与彩色协调
    if top_prof.family in neutrals or bottom_prof.family in neutrals:
        if top_prof.tone == "light" and bottom_prof.tone == "dark":
            return 0.95, "经典上浅下深对比"
        if top_prof.tone == "dark" and bottom_prof.tone == "light":
            return 0.93, "清爽上深下浅对比"
        if top_prof.saturation == "low" and bottom_prof.saturation == "low":
            return 0.92, "低饱和柔和撞色"
        return 0.86, "中性色平衡提亮"

    # 5. 双彩色协调（蓝+绿冷调邻近 / 蓝+粉紫柔对比）
    pair = {top_prof.family, bottom_prof.family}
    if (
        pair == {"blue", "green"}
        and top_prof.saturation != "high"
        and bottom_prof.saturation != "high"
    ):
        return 0.82, "冷调自然邻近色"
    if pair == {"blue", "pink_purple"} and (
        top_prof.saturation == "low" or bottom_prof.saturation == "low"
    ):
        return 0.80, "柔雾冷暖平衡"
    if (
        top_prof.tone != bottom_prof.tone
        and top_prof.saturation == "low"
        and bottom_prof.saturation == "low"
    ):
        return 0.78, "明暗错落低饱和配色"
    return 0.58, "个性撞色"


def _top_matches_hard_constraints(
    item: GarmentRecord,
    criteria: EffectiveCriteria,
    index: GarmentCatalogIndex,
) -> bool:
    if criteria.require_tryon_ready and not (item.displayable and item.tryOnReady):
        return False
    if criteria.locked_top_id:
        return item.id == criteria.locked_top_id
    if item.id in criteria.exclude_sample_ids:
        return False
    if criteria.gender and item.gender != criteria.gender:
        return False
    short = item.short_category
    if short in criteria.exclude_categories:
        return False
    if short == SET_SHORT_CATEGORY:
        # 指定下装品类、下装颜色或锁定下装时，套装不可用
        if (
            criteria.bottom_categories
            or criteria.bottom_color
            or criteria.bottom_color_tone
            or criteria.locked_bottom_id
            or criteria.prefer_set is False
        ):
            return False
    if criteria.prefer_set is True and short != SET_SHORT_CATEGORY:
        return False
    if criteria.top_categories and short not in criteria.top_categories:
        return False
    if item.color in criteria.exclude_colors:
        return False
    if criteria.top_color:
        if item.color != criteria.top_color:
            return False
    prof = index.color_profile(item.color)
    if criteria.top_color_tone and (prof is None or prof.tone != criteria.top_color_tone):
        return False
    if criteria.color_families and not criteria.top_color:
        if prof is None or prof.family not in criteria.color_families:
            # 当要求特定色系且未指定颜色时，至少上装或下装命中色系，这里先放行中性色在组合阶段复核
            if prof is None or prof.family not in {"neutral_warm"}:
                return False
    return True


def _bottom_matches_hard_constraints(
    item: GarmentRecord,
    top: GarmentRecord,
    criteria: EffectiveCriteria,
    index: GarmentCatalogIndex,
) -> bool:
    if criteria.require_tryon_ready and not (item.displayable and item.tryOnReady):
        return False
    if criteria.locked_bottom_id:
        return item.id == criteria.locked_bottom_id
    if item.id in criteria.exclude_sample_ids:
        return False
    if item.gender != top.gender:
        return False
    short = item.short_category
    if short in criteria.exclude_categories:
        return False
    # 男款默认不自动搭配裙装，除非用户显式要求男款裙装
    if item.gender == "男款" and short == "裙装" and not criteria.allow_male_skirt:
        return False
    if criteria.bottom_categories and short not in criteria.bottom_categories:
        return False
    if item.color in criteria.exclude_colors:
        return False
    if criteria.bottom_color and item.color != criteria.bottom_color:
        return False
    prof = index.color_profile(item.color)
    if criteria.bottom_color_tone and (prof is None or prof.tone != criteria.bottom_color_tone):
        return False
    return True


def validate_outfit_pair(
    top: GarmentRecord,
    bottom: GarmentRecord | None,
    criteria: EffectiveCriteria,
    index: GarmentCatalogIndex,
) -> list[str]:
    """硬性守卫校验：返回违反原因列表；空列表代表 100% 合法。"""
    errors: list[str] = []
    if index.get(top.id) is None:
        errors.append(f"上装样衣 {top.id} 不在可用目录中")
    if top.slot not in {"top", "set"}:
        errors.append(f"样衣 {top.id} 不是上装或套装")
    if criteria.require_tryon_ready and not (top.displayable and top.tryOnReady):
        errors.append(f"上装样衣 {top.id} 未就绪试穿")
    if criteria.gender and top.gender != criteria.gender:
        errors.append(f"性别不符：期望 {criteria.gender}，实际 {top.gender}")
    if top.short_category in criteria.exclude_categories and top.id != criteria.locked_top_id:
        errors.append(f"上装品类 {top.short_category} 违反排除约束")
    if top.color in criteria.exclude_colors and top.id != criteria.locked_top_id:
        errors.append(f"上装颜色 {top.color} 违反排除约束")
    if criteria.locked_top_id and top.id != criteria.locked_top_id:
        errors.append(f"未保留已锁定上装 {criteria.locked_top_id}")
    if top.id in criteria.exclude_sample_ids and top.id != criteria.locked_top_id:
        errors.append(f"上装 {top.id} 在排除单品清单中")
    if criteria.top_color and top.color != criteria.top_color and top.id != criteria.locked_top_id:
        errors.append(f"上装颜色不符：期望 {criteria.top_color}，实际 {top.color}")

    if top.slot == "set":
        if bottom is not None:
            errors.append("羊绒套装不得同时搭配下装")
        if criteria.bottom_categories or criteria.bottom_color or criteria.locked_bottom_id:
            errors.append("已指定下装条件，不可使用套装替代")
    else:
        if bottom is None:
            errors.append("非套装上装缺少下装搭配")
        else:
            if index.get(bottom.id) is None:
                errors.append(f"下装样衣 {bottom.id} 不在可用目录中")
            if bottom.slot != "bottom":
                errors.append(f"样衣 {bottom.id} 不是下装")
            if bottom.gender != top.gender:
                errors.append("上下装性别不一致")
            if criteria.require_tryon_ready and not (bottom.displayable and bottom.tryOnReady):
                errors.append(f"下装样衣 {bottom.id} 未就绪试穿")
            if (
                bottom.short_category in criteria.exclude_categories
                and bottom.id != criteria.locked_bottom_id
            ):
                errors.append(f"下装品类 {bottom.short_category} 违反排除约束")
            if bottom.color in criteria.exclude_colors and bottom.id != criteria.locked_bottom_id:
                errors.append(f"下装颜色 {bottom.color} 违反排除约束")
            if criteria.locked_bottom_id and bottom.id != criteria.locked_bottom_id:
                errors.append(f"未保留已锁定下装 {criteria.locked_bottom_id}")
            if bottom.id in criteria.exclude_sample_ids and bottom.id != criteria.locked_bottom_id:
                errors.append(f"下装 {bottom.id} 在排除单品清单中")
            if (
                criteria.bottom_color
                and bottom.color != criteria.bottom_color
                and bottom.id != criteria.locked_bottom_id
            ):
                errors.append(f"下装颜色不符：期望 {criteria.bottom_color}，实际 {bottom.color}")
            if (
                bottom.gender == "男款"
                and bottom.short_category == "裙装"
                and not criteria.allow_male_skirt
                and bottom.id != criteria.locked_bottom_id
            ):
                errors.append("男款默认不搭配裙装")
            if criteria.bottom_color_tone and bottom.id != criteria.locked_bottom_id:
                b_prof = index.color_profile(bottom.color)
                if b_prof is None or b_prof.tone != criteria.bottom_color_tone:
                    errors.append(f"下装明暗不符：期望 {criteria.bottom_color_tone}")

    # 校验用户指定的泛化颜色是否至少在一件单品上命中
    if criteria.include_colors and not criteria.top_color and not criteria.bottom_color:
        item_colors = {top.color} | ({bottom.color} if bottom else set())
        if not (item_colors & set(criteria.include_colors)):
            errors.append(f"未命中指定颜色 {criteria.include_colors}")

    # 校验色系家族是否至少命中一件
    if criteria.color_families and not criteria.top_color and not criteria.bottom_color:
        fams = set()
        tp = index.color_profile(top.color)
        if tp:
            fams.add(tp.family)
        if bottom:
            bp = index.color_profile(bottom.color)
            if bp:
                fams.add(bp.family)
        if not (fams & set(criteria.color_families)):
            errors.append(f"未命中指定色系 {criteria.color_families}")

    return errors


def score_candidate(
    top: GarmentRecord,
    bottom: GarmentRecord | None,
    criteria: EffectiveCriteria,
    index: GarmentCatalogIndex,
    weights: RankingWeights = DEFAULT_WEIGHTS,
) -> tuple[ScoreBreakdownOut, str]:
    """对单套候选组合给出可解释分项评分。"""
    top_prof = index.color_profile(top.color)
    bot_prof = index.color_profile(bottom.color) if bottom else None
    item_colors = [top.color] + ([bottom.color] if bottom else [])

    # 1. 色彩协调分
    harmony_ratio, harmony_label = evaluate_color_harmony(
        top_prof, bot_prof, monochrome_requested=criteria.monochrome
    )
    if criteria.low_saturation:
        low_hits = sum(1 for p in (top_prof, bot_prof) if p is not None and p.saturation == "low")
        total_items = 2 if bot_prof else 1
        harmony_ratio = harmony_ratio * 0.7 + (low_hits / total_items) * 0.3
    if criteria.general_color_tone:
        tone_hits = sum(
            1
            for p in (top_prof, bot_prof)
            if p is not None and p.tone == criteria.general_color_tone
        )
        total_items = 2 if bot_prof else 1
        harmony_ratio = harmony_ratio * 0.75 + (tone_hits / total_items) * 0.25
    color_score = round(harmony_ratio * weights.color_harmony, 2)

    # 2. 场合与正式度匹配分
    occ_ratio = 0.65
    if criteria.occasion and criteria.occasion in OCCASION_PROFILES:
        profile = OCCASION_PROFILES[criteria.occasion]
        top_hit = (
            1.0
            if top.short_category in profile["tops"][:3]
            else (0.75 if top.short_category in profile["tops"] else 0.45)
        )
        color_hit = sum(1 for c in item_colors if c in profile["colors"]) / len(item_colors)
        bot_hit = 1.0
        if bottom and profile["bottoms"]:
            bot_hit = 1.0 if bottom.short_category == profile["bottoms"][0] else 0.8
        occ_ratio = top_hit * 0.45 + color_hit * 0.35 + bot_hit * 0.20

    if criteria.formality:
        preferred_tops = FORMALITY_TOPS[criteria.formality]
        f_hit = (
            1.0
            if top.short_category in preferred_tops[:2]
            else (0.75 if top.short_category in preferred_tops else 0.4)
        )
        occ_ratio = occ_ratio * 0.65 + f_hit * 0.35
    if criteria.season and criteria.season in SEASON_TOP_PREFERENCE:
        s_tops = SEASON_TOP_PREFERENCE[criteria.season]
        s_hit = (
            1.0
            if top.short_category in s_tops[:2]
            else (0.7 if top.short_category in s_tops else 0.4)
        )
        occ_ratio = occ_ratio * 0.75 + s_hit * 0.25
    occasion_score = round(occ_ratio * weights.occasion_match, 2)

    # 3. 风格与显式颜色倾向分
    style_ratio = 0.65
    if criteria.styles:
        style_scores: list[float] = []
        for st in criteria.styles:
            sp = STYLE_PROFILES.get(st)
            if not sp:
                continue
            c_part = sum(1 for c in item_colors if c in sp["colors"]) / len(item_colors)
            t_part = 1.0 if top.short_category in sp["tops"] else 0.55
            style_scores.append(c_part * 0.6 + t_part * 0.4)
        if style_scores:
            style_ratio = sum(style_scores) / len(style_scores)

    if criteria.include_colors:
        pref_c_hit = sum(1 for c in item_colors if c in criteria.include_colors) / len(item_colors)
        style_ratio = min(1.0, style_ratio * 0.55 + pref_c_hit * 0.55)
    style_score = round(style_ratio * weights.style_match, 2)

    # 4. 用户长期画像偏好匹配分
    pref_ratio = 0.5
    if criteria.user_pref_colors or criteria.user_pref_styles:
        hits = 0.0
        parts = 0.0
        if criteria.user_pref_colors:
            parts += 1.0
            hits += min(1.0, sum(1 for c in item_colors if c in criteria.user_pref_colors))
        if criteria.user_pref_styles:
            parts += 1.0
            pref_style_colors: set[str] = set()
            for st in criteria.user_pref_styles:
                sp = STYLE_PROFILES.get(st)
                if sp:
                    pref_style_colors.update(sp["colors"])
            if pref_style_colors:
                hits += sum(1 for c in item_colors if c in pref_style_colors) / len(item_colors)
        pref_ratio = hits / parts if parts else 0.5
    pref_score = round(pref_ratio * weights.preference_match, 2)

    # 5. 完整性（套装或完整上下装）
    completeness_ratio = 1.0 if (top.slot == "set" or bottom is not None) else 0.4
    if bottom and top.design == bottom.design:
        completeness_ratio = min(1.0, completeness_ratio + 0.05)
    completeness_score = round(completeness_ratio * weights.completeness, 2)

    # 6. 重复推荐惩罚
    combo_key = (top.id, bottom.id if bottom else None)
    repeat_penalty = weights.repeat_penalty if combo_key in criteria.seen_combo_keys else 0.0

    total = round(
        weights.hard_constraint_base
        + color_score
        + occasion_score
        + style_score
        + pref_score
        + completeness_score
        - repeat_penalty,
        2,
    )
    breakdown = ScoreBreakdownOut(
        total=total,
        hard_constraint_match=weights.hard_constraint_base,
        color_harmony=color_score,
        occasion_match=occasion_score,
        style_match=style_score,
        preference_match=pref_score,
        completeness=completeness_score,
        diversity_bonus=0.0,
        repeat_penalty=repeat_penalty,
        harmony_rule=harmony_label,
    )
    return breakdown, harmony_label


def _color_priority_list(criteria: EffectiveCriteria, index: GarmentCatalogIndex) -> list[str]:
    """按意图、风格、场合和用户偏好生成优先颜色顺序，缩小检索分支但保持高覆盖。"""
    ordered: list[str] = []

    def add_all(items: list[str]) -> None:
        for c in items:
            if c in index.colors and c not in criteria.exclude_colors and c not in ordered:
                ordered.append(c)

    if criteria.include_colors:
        add_all(criteria.include_colors)
    for fam in criteria.color_families:
        add_all(index.colors_in_family(fam))
    if criteria.low_saturation:
        add_all(index.low_saturation_colors())
    if criteria.general_color_tone in {"light", "medium", "dark"}:
        add_all(index.colors_by_tone(criteria.general_color_tone))  # type: ignore[arg-type]
    for st in criteria.styles:
        if st in STYLE_PROFILES:
            add_all(STYLE_PROFILES[st]["colors"])
    if criteria.occasion and criteria.occasion in OCCASION_PROFILES:
        add_all(OCCASION_PROFILES[criteria.occasion]["colors"])
    if criteria.user_pref_colors:
        add_all(criteria.user_pref_colors)
    # 补齐其余全部真实颜色，确保任何合法组合都不遗漏
    add_all(index.color_names)
    return ordered


def compose_candidates(
    index: GarmentCatalogIndex,
    criteria: EffectiveCriteria,
    *,
    limit: int = 3,
    weights: RankingWeights = DEFAULT_WEIGHTS,
) -> list[CandidateOutfit]:
    """从千件样衣库检索、组合、校验、打分并按差异化原则挑选最终方案。"""
    # 若用户要求的颜色全部不存在于目录（如“纯黑开衫”），严格返回空集，不编造颜色
    if criteria.unavailable_colors and (
        (criteria.top_color in criteria.unavailable_colors)
        or (criteria.bottom_color in criteria.unavailable_colors)
        or (
            not criteria.include_colors
            and not criteria.color_families
            and not criteria.top_color
            and not criteria.bottom_color
        )
    ):
        return []

    # 如果锁定了特定样衣 ID，核验该 ID 真实存在
    if criteria.locked_top_id and index.get(criteria.locked_top_id) is None:
        return []
    if criteria.locked_bottom_id and index.get(criteria.locked_bottom_id) is None:
        return []

    if criteria.locked_top_id:
        locked_top = index.get(criteria.locked_top_id)
        if locked_top is None:
            return []
        top_pool = [locked_top]
    else:
        top_pool = [
            item
            for item in [*index.by_slot["top"], *index.by_slot["set"]]
            if _top_matches_hard_constraints(item, criteria, index)
        ]

    if not top_pool:
        return []

    # 下装按 (gender, short_category, color) 建索引以快速匹配最佳配对
    bottom_by_gender: dict[str, list[GarmentRecord]] = {"女款": [], "男款": []}
    if criteria.locked_bottom_id:
        locked_bottom = index.get(criteria.locked_bottom_id)
        if locked_bottom is None:
            return []
        bottom_by_gender[locked_bottom.gender].append(locked_bottom)
    else:
        for b in index.by_slot["bottom"]:
            bottom_by_gender[b.gender].append(b)

    # 限制同一 (gender, short_category, color) 的设计变体数量，保留多设计供多样性挑选
    color_order = _color_priority_list(criteria, index)
    color_rank = {c: idx for idx, c in enumerate(color_order)}

    def top_pre_rank(r: GarmentRecord) -> tuple[int, int, int, str]:
        c_pos = color_rank.get(r.color, 999)
        cat_pos = 0
        if criteria.occasion and criteria.occasion in OCCASION_PROFILES:
            oc_tops = OCCASION_PROFILES[criteria.occasion]["tops"]
            cat_pos = (
                oc_tops.index(r.short_category) if r.short_category in oc_tops else len(oc_tops)
            )
        gender_tie = 0 if r.gender == "女款" else 1
        return (c_pos, cat_pos, gender_tie, r.id)

    top_pool.sort(key=top_pre_rank)

    # 对每个 (gender, short_category, color) 取至多 2 个不同 design，防止搜索空间冗余
    pruned_tops: list[GarmentRecord] = []
    top_bucket_counts: dict[tuple[str, str, str], int] = {}
    for t in top_pool:
        bkey = (t.gender, t.short_category, t.color)
        cnt = top_bucket_counts.get(bkey, 0)
        if cnt < 2 or criteria.locked_top_id:
            pruned_tops.append(t)
            top_bucket_counts[bkey] = cnt + 1
        if len(pruned_tops) >= 120:
            break

    candidates: list[CandidateOutfit] = []
    for top in pruned_tops:
        if top.slot == "set":
            if validate_outfit_pair(top, None, criteria, index):
                continue
            sc, hlabel = score_candidate(top, None, criteria, index, weights)
            candidates.append(CandidateOutfit(top=top, bottom=None, score=sc, harmony_label=hlabel))
            continue

        valid_bottoms = [
            b
            for b in bottom_by_gender.get(top.gender, [])
            if _bottom_matches_hard_constraints(b, top, criteria, index)
        ]
        if not valid_bottoms:
            continue

        # 为当前上装按色彩协调与色序挑选最有代表性的若干条下装（每个品类+颜色取最优设计）
        best_bottom_per_key: dict[tuple[str, str], GarmentRecord] = {}
        for b in valid_bottoms:
            key = (b.short_category, b.color)
            existing = best_bottom_per_key.get(key)
            if existing is None or (b.design == top.design and existing.design != top.design):
                best_bottom_per_key[key] = b

        ranked_bottoms: list[tuple[float, GarmentRecord]] = []
        top_prof = index.color_profile(top.color)
        for b in best_bottom_per_key.values():
            if validate_outfit_pair(top, b, criteria, index):
                continue
            h_ratio, _ = evaluate_color_harmony(
                top_prof, index.color_profile(b.color), monochrome_requested=criteria.monochrome
            )
            c_bonus = 0.15 if b.color in criteria.include_colors else 0.0
            pref_bonus = 0.05 if b.color in color_order[:6] else 0.0
            ranked_bottoms.append((h_ratio + c_bonus + pref_bonus, b))

        ranked_bottoms.sort(key=lambda pair: (-pair[0], pair[1].id))
        for _, bottom in ranked_bottoms[:4]:
            sc, hlabel = score_candidate(top, bottom, criteria, index, weights)
            candidates.append(
                CandidateOutfit(top=top, bottom=bottom, score=sc, harmony_label=hlabel)
            )

    if not candidates:
        return []

    # 按基础总分降序排列，平分时避免 ASCII 字典序 M < W 导致未指定性别全偏男款
    candidates.sort(
        key=lambda c: (
            -c.score.total,
            0 if c.top.gender == "女款" else 1,
            c.top.id,
            c.bottom.id if c.bottom else "",
        )
    )
    selected: list[CandidateOutfit] = []
    used_combo_sigs: set[tuple[str, str | None]] = set()
    used_top_cats: set[str] = set()
    used_top_colors: set[str] = set()
    used_bottom_colors: set[str] = set()
    used_designs: set[str] = set()
    used_top_ids: set[str] = set()
    used_bottom_ids: set[str] = set()

    pool = candidates[:160]
    while len(selected) < limit and pool:
        best_idx = -1
        best_adj_score = -1e9
        best_div_bonus = 0.0

        for idx, cand in enumerate(pool):
            sig = (cand.top.id, cand.bottom.id if cand.bottom else None)
            if sig in used_combo_sigs:
                continue
            # 未锁定上装时尽量避免同一件上装重复出现
            dup_top_pen = 0.0
            if not criteria.locked_top_id and cand.top.id in used_top_ids:
                dup_top_pen = 18.0
            dup_bot_pen = 0.0
            if not criteria.locked_bottom_id and cand.bottom and cand.bottom.id in used_bottom_ids:
                dup_bot_pen = 8.0

            div = 0.0
            if cand.top.short_category not in used_top_cats:
                div += weights.diversity_bonus * 0.42
            if cand.top.color not in used_top_colors:
                div += weights.diversity_bonus * 0.30
            if cand.bottom and cand.bottom.color not in used_bottom_colors:
                div += weights.diversity_bonus * 0.18
            if cand.top.design not in used_designs:
                div += weights.diversity_bonus * 0.10

            # 避免“完全同品类+同颜色组合仅换款号”
            same_visual = any(
                s.top.short_category == cand.top.short_category
                and s.top.color == cand.top.color
                and (s.bottom.short_category if s.bottom else None)
                == (cand.bottom.short_category if cand.bottom else None)
                and (s.bottom.color if s.bottom else None)
                == (cand.bottom.color if cand.bottom else None)
                for s in selected
            )
            if same_visual:
                dup_top_pen += 22.0

            adj = cand.score.total + div - dup_top_pen - dup_bot_pen
            if adj > best_adj_score:
                best_adj_score = adj
                best_idx = idx
                best_div_bonus = round(div, 2)

        if best_idx < 0:
            break

        chosen = pool.pop(best_idx)
        chosen.score = chosen.score.model_copy(
            update={
                "diversity_bonus": best_div_bonus,
                "total": round(chosen.score.total + best_div_bonus, 2),
            }
        )
        selected.append(chosen)
        used_combo_sigs.add((chosen.top.id, chosen.bottom.id if chosen.bottom else None))
        used_top_cats.add(chosen.top.short_category)
        used_top_colors.add(chosen.top.color)
        used_top_ids.add(chosen.top.id)
        used_designs.add(chosen.top.design)
        if chosen.bottom:
            used_bottom_colors.add(chosen.bottom.color)
            used_bottom_ids.add(chosen.bottom.id)

    return selected


def build_styling_advice(
    top: GarmentRecord,
    bottom: GarmentRecord | None,
    *,
    occasion: str | None,
    styles: list[str],
    index: GarmentCatalogIndex,
) -> StylingAdviceOut:
    """按性别、色系、冷暖调与场合生成自然、差异化的发型、妆造、配饰与鞋履文字建议。"""
    top_prof = index.color_profile(top.color)
    temp = top_prof.temperature if top_prof else "neutral"
    is_male = top.gender == "男款"

    if is_male:
        if occasion == "商务":
            hair = "侧分清爽短发，轮廓利落干净"
            makeup = "保持清爽哑光肤感与自然眉形修整"
            accessories = "简约皮质表带腕表或金属扣腰带"
            shoes = "深棕色或黑色牛津皮鞋、德比鞋"
        elif occasion == "约会":
            hair = "自然蓬松纹理短发，柔和额前线条"
            makeup = "清透保湿打底，保持自然好气色"
            accessories = "细银色表盘腕表与简约针织围巾"
            shoes = "麂皮切尔西靴或简约白色/深棕休闲皮鞋"
        else:
            hair = "自然微蓬短发，随性不刻意"
            makeup = "基础控油保湿即可，呈现干净松弛状态"
            accessories = "简约帆布/皮质托特包或极简钢带腕表"
            shoes = "米白复古德训鞋或焦糖麂皮乐福鞋"
        return StylingAdviceOut(hair=hair, makeup=makeup, accessories=accessories, shoes=shoes)

    # 女款：结合场合、冷暖色调与上装品类细分
    metal = "暖金色" if temp == "warm" else "冷银色" if temp == "cool" else "香槟金或珍珠"
    if occasion in {"通勤", "商务"}:
        hair = (
            "利落低马尾或低盘发，突出羊绒领口线条"
            if top.short_category in {"大衣", "外套", "套头衫"}
            else "半扎公主发或自然微卷披发，柔和职场轮廓"
        )
        makeup = "清透哑光底妆配暖豆沙裸唇" if temp == "warm" else "自然冷调裸妆配玫瑰豆沙唇色"
        accessories = f"小巧{metal}耳扣与极简细表带腕表"
        shoes = (
            "深棕色或燕麦色平底乐福鞋、尖头低跟短靴"
            if (bottom and bottom.short_category == "裤装")
            else "裸色或深棕中跟及踝靴、玛丽珍鞋"
        )
    elif occasion == "约会":
        hair = "柔和波浪长发或松弛低丸子头，留出颊侧碎发"
        makeup = (
            "水光清透底妆配蜜桃奶茶唇釉与柔和杏色腮红"
            if temp == "warm"
            else "柔雾清冷底妆配干枯玫瑰唇色"
        )
        accessories = f"细链{metal}锁骨链配珍珠小耳钉"
        shoes = "米白或奶咖小猫跟短靴、浅口芭蕾单鞋"
    elif "老钱风" in styles or "高级" in styles:
        hair = "柔顺中分直发或干净低髻，强调克制质感"
        makeup = "原生感缎面底妆配低饱和裸棕唇妆"
        accessories = f"复古{metal}几何耳环与真皮结构感手提包"
        shoes = "深棕鳄鱼纹乐福鞋或方头真皮短靴"
    else:
        hair = "自然蓬松披发或随性抓夹半扎发"
        makeup = (
            "轻薄素颜感底妆配杏色腮红与润色唇膏"
            if temp == "warm"
            else "清透自然底妆配淡莓果色润唇膏"
        )
        accessories = f"简约{metal}细戒指与柔软皮质斜挎包"
        shoes = "米白德训鞋、麂皮勃肯鞋或平底乐福鞋"

    return StylingAdviceOut(hair=hair, makeup=makeup, accessories=accessories, shoes=shoes)


def build_outfit_copy(
    cand: CandidateOutfit,
    *,
    occasion: str | None,
    styles: list[str],
    rank: int,
) -> tuple[str, str, str, list[str]]:
    """生成不重复、有审美依据的搭配标题、一句话摘要、详细理由和标签。"""
    top, bottom = cand.top, cand.bottom
    occ_label = occasion or ("职场通勤" if top.short_category in {"大衣", "外套"} else "日常穿搭")
    style_label = (
        styles[0] if styles else ("利落" if top.short_category in {"外套", "大衣"} else "柔和")
    )

    if bottom is None:
        title = f"{top.color}{style_label}{occ_label}套装"
        summary = (
            f"以{top.color}{top.category}一体成型，省去配色顾虑，呈现克制统一的{occ_label}气质。"
        )
        reason = (
            f"选用{top.gender}{top.color}{top.category}（{top.design}款），"
            f"整套同色顺色视觉连贯显修长，搭配简约鞋履与配饰即可快速完成{occ_label}造型。"
        )
    else:
        title_variants = [
            f"{top.color}{bottom.color}·{style_label}{occ_label}",
            f"{cand.harmony_label}·{top.color}{top.short_category}",
            f"{style_label}{occ_label}·{top.color}配{bottom.color}",
        ]
        title = title_variants[(rank - 1) % len(title_variants)]
        summary = (
            f"{top.color}{top.category}搭配{bottom.color}{bottom.category}，"
            f"通过{cand.harmony_label}营造{style_label}得体的{occ_label}层次。"
        )
        reason = (
            f"上装选用{top.color}{top.category}（{top.design}款），"
            f"下装衔接{bottom.color}{bottom.category}（{bottom.design}款），"
            f"整体采用{cand.harmony_label}思路，在色温与明暗上形成自然过渡，既兼顾{occ_label}实用度又保留羊绒针织的柔和质感。"
        )

    tags = [
        top.gender,
        cand.harmony_label,
        occ_label,
        *styles[:2],
    ]
    # 去重保序
    uniq_tags: list[str] = []
    for t in tags:
        if t and t not in uniq_tags:
            uniq_tags.append(t)
    return title[:32], summary[:120], reason[:300], uniq_tags[:5]


def materialize_outfit(
    cand: CandidateOutfit,
    *,
    rank: int,
    index: GarmentCatalogIndex,
    occasion: str | None,
    styles: list[str],
    exclude_colors: set[str],
    bound_sku_lookup: dict[str, str | None] | None = None,
    custom_copy: dict[str, str] | None = None,
) -> OutfitRecommendationOut:
    """将候选组合封装为前端可直接渲染和传入试衣间的完整结构化对象。"""
    top, bottom = cand.top, cand.bottom
    sku_map = bound_sku_lookup or {}

    items = [GarmentItemOut(**top.to_item_dict(bound_sku_id=sku_map.get(top.id)))]
    if bottom is not None:
        items.append(GarmentItemOut(**bottom.to_item_dict(bound_sku_id=sku_map.get(bottom.id))))

    default_title, default_summary, default_reason, tags = build_outfit_copy(
        cand, occasion=occasion, styles=styles, rank=rank
    )
    default_styling = build_styling_advice(
        top, bottom, occasion=occasion, styles=styles, index=index
    )

    if custom_copy:
        title = custom_copy.get("title") or default_title
        summary = custom_copy.get("summary") or default_summary
        reason = custom_copy.get("reason") or default_reason
        styling = StylingAdviceOut(
            hair=custom_copy.get("hair") or default_styling.hair,
            makeup=custom_copy.get("makeup") or default_styling.makeup,
            accessories=custom_copy.get("accessories") or default_styling.accessories,
            shoes=custom_copy.get("shoes") or default_styling.shoes,
        )
    else:
        title, summary, reason, styling = (
            default_title,
            default_summary,
            default_reason,
            default_styling,
        )

    # 可替换的真实同款其他颜色（方便前端直接点击换色）
    alt_items: list[ColorAlternativeOut] = []
    for alt in index.color_alternatives(top, exclude_colors=exclude_colors, limit=3):
        alt_items.append(
            ColorAlternativeOut(
                slot=top.slot,
                sample_id=alt.id,
                color_code=alt.colorCode,
                color=alt.color,
                color_hex=alt.colorHex.upper(),
                preview_url=alt.preview,
            )
        )
    if bottom is not None:
        for alt in index.color_alternatives(bottom, exclude_colors=exclude_colors, limit=2):
            alt_items.append(
                ColorAlternativeOut(
                    slot=bottom.slot,
                    sample_id=alt.id,
                    color_code=alt.colorCode,
                    color=alt.color,
                    color_hex=alt.colorHex.upper(),
                    preview_url=alt.preview,
                )
            )

    tryon_ready = top.tryOnReady and (bottom.tryOnReady if bottom else True)
    tryon_mode = "set" if top.slot == "set" else "outfit"
    sample_ids = [top.id] + ([bottom.id] if bottom else [])

    return OutfitRecommendationOut(
        outfit_id=f"outfit_{secrets.token_urlsafe(9)}",
        rank=rank,
        title=title,
        summary=summary,
        reason=reason,
        harmony_label=cand.harmony_label,
        tags=tags,
        items=items,
        styling=styling,
        color_alternatives=alt_items,
        tryon=TryOnPayloadOut(
            ready=tryon_ready,
            mode=tryon_mode,
            top_id=top.id,
            bottom_id=bottom.id if bottom else None,
            sample_ids=sample_ids,
        ),
        score=cand.score,
        sample_only=True,
    )


def build_follow_up_suggestions(
    outfits: list[OutfitRecommendationOut],
    criteria: EffectiveCriteria,
    intent: ParsedIntent,
) -> list[str]:
    """根据当前推荐结果生成 3 条自然、可直接触发多轮调整的快捷建议。"""
    if intent.is_non_outfit:
        return [
            "明天上班，想穿得温柔一点，喜欢燕麦色，不要裙子",
            "帮我搭一套男款商务休闲穿搭，偏藏青色",
            "周末约会穿什么比较显白、不要太成熟",
        ]
    if not outfits:
        if intent.unavailable_colors:
            return [
                "换成藏青色或深棕色看看",
                "推荐几套低饱和度的燕麦和驼色穿搭",
                "放宽颜色限制，按通勤场景重新推荐",
            ]
        return [
            "放宽部分筛选条件重新推荐",
            "帮我推荐3套经典通勤羊绒穿搭",
            "换成大地色系看看",
        ]

    suggestions: list[str] = []
    first = outfits[0]
    has_bottom = any(i.slot == "bottom" for i in first.items)
    if has_bottom:
        suggestions.append("上衣不变，裤子换成深色")
    else:
        suggestions.append("换成上下装分体搭配看看")

    if criteria.formality != "formal":
        suggestions.append("再正式一点")
    else:
        suggestions.append("再松弛休闲一点")

    if len(outfits) >= 2:
        suggestions.append("第二套不错，换成蓝色系看看")
    else:
        suggestions.append("换一批不同配色看看")
    return suggestions[:3]
