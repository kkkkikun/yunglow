"""智能搭配服务的请求、响应与内部领域契约模型。"""

from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

GenderType = Literal["女款", "男款"]
SlotType = Literal["top", "bottom", "set"]
ToneType = Literal["light", "medium", "dark"]
FormalityType = Literal["casual", "smart_casual", "formal"]
ActionType = Literal[
    "recommend",
    "refine",
    "swap_top",
    "swap_bottom",
    "change_color",
    "adjust_formality",
    "adjust_style",
    "reroll",
    "revert",
    "non_outfit",
]


class LockedItemInput(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    sample_id: str = Field(min_length=1, max_length=64)
    slot: SlotType | None = None


class StylistConstraints(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    gender: GenderType | None = None
    include_categories: list[str] = Field(default_factory=list, max_length=16)
    exclude_categories: list[str] = Field(default_factory=list, max_length=16)
    include_colors: list[str] = Field(default_factory=list, max_length=24)
    exclude_colors: list[str] = Field(default_factory=list, max_length=24)
    top_category: str | None = Field(default=None, max_length=32)
    bottom_category: str | None = Field(default=None, max_length=32)
    top_color: str | None = Field(default=None, max_length=32)
    bottom_color: str | None = Field(default=None, max_length=32)
    locked_items: list[str | LockedItemInput] = Field(default_factory=list, max_length=4)
    exclude_sample_ids: list[str] = Field(default_factory=list, max_length=64)
    occasion: str | None = Field(default=None, max_length=32)
    style: list[str] = Field(default_factory=list, max_length=12)
    formality: FormalityType | None = None
    require_tryon_ready: bool = True

    @field_validator("locked_items")
    @classmethod
    def normalize_locked_items(
        cls, value: list[str | LockedItemInput]
    ) -> list[str | LockedItemInput]:
        cleaned: list[str | LockedItemInput] = []
        seen: set[str] = set()
        for item in value:
            sid = item.strip() if isinstance(item, str) else item.sample_id.strip()
            if not sid or sid in seen:
                continue
            seen.add(sid)
            cleaned.append(sid if isinstance(item, str) else item)
        return cleaned


class RecommendRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    message: str = Field(min_length=1, max_length=500)
    conversation_id: str | None = Field(default=None, max_length=64)
    limit: int = Field(default=3, ge=1, le=6)
    constraints: StylistConstraints | None = None
    request_key: str | None = Field(default=None, min_length=1, max_length=128)


class RefineRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    conversation_id: str = Field(min_length=1, max_length=64)
    message: str = Field(min_length=1, max_length=500)
    target_outfit_id: str | None = Field(default=None, max_length=64)
    target_rank: int | None = Field(default=None, ge=1, le=6)
    limit: int = Field(default=3, ge=1, le=6)
    constraints: StylistConstraints | None = None
    locked_items: list[str | LockedItemInput] = Field(default_factory=list, max_length=4)
    action: Literal["auto", "refine", "revert", "reroll"] = "auto"
    request_key: str | None = Field(default=None, min_length=1, max_length=128)


class ParsedIntent(BaseModel):
    model_config = ConfigDict(extra="ignore")

    action: ActionType = "recommend"
    gender: GenderType | None = None
    top_category: str | None = None
    bottom_category: str | None = None
    prefer_set: bool | None = None
    include_categories: list[str] = Field(default_factory=list)
    exclude_categories: list[str] = Field(default_factory=list)
    top_color: str | None = None
    bottom_color: str | None = None
    colors: list[str] = Field(default_factory=list)
    color_families: list[str] = Field(default_factory=list)
    top_color_tone: ToneType | None = None
    bottom_color_tone: ToneType | None = None
    general_color_tone: ToneType | None = None
    low_saturation: bool = False
    monochrome: bool = False
    exclude_colors: list[str] = Field(default_factory=list)
    unavailable_colors: list[str] = Field(default_factory=list)
    occasion: str | None = None
    styles: list[str] = Field(default_factory=list)
    exclude_styles: list[str] = Field(default_factory=list)
    season: str | None = None
    formality: FormalityType | None = None
    formality_delta: int = 0
    requested_limit: int | None = None
    target_rank: int | None = None
    keep_top: bool = False
    keep_bottom: bool = False
    replace_top: bool = False
    replace_bottom: bool = False
    revert_previous: bool = False
    reroll: bool = False
    is_non_outfit: bool = False
    prompt_injection_detected: bool = False
    conflicts: list[str] = Field(default_factory=list)
    notes: list[str] = Field(default_factory=list)


class GarmentItemOut(BaseModel):
    sample_id: str
    slot: SlotType
    gender: GenderType
    category_id: int
    category: str
    design: str
    color_code: str
    color: str
    color_hex: str
    preview_url: str
    vton_image_url: str
    mask_url: str
    tryon_ready: bool
    bound_sku_id: str | None = None


class StylingAdviceOut(BaseModel):
    hair: str
    makeup: str
    accessories: str
    shoes: str
    note: str = "发型、妆造、配饰与鞋履为搭配文字建议，不含对应商品编号。"


class ColorAlternativeOut(BaseModel):
    slot: SlotType
    sample_id: str
    color_code: str
    color: str
    color_hex: str
    preview_url: str


class TryOnPayloadOut(BaseModel):
    ready: bool
    mode: Literal["outfit", "set", "single"]
    top_id: str | None = None
    bottom_id: str | None = None
    sample_ids: list[str] = Field(default_factory=list)


class ScoreBreakdownOut(BaseModel):
    total: float
    hard_constraint_match: float
    color_harmony: float
    occasion_match: float
    style_match: float
    preference_match: float
    completeness: float
    diversity_bonus: float
    repeat_penalty: float
    harmony_rule: str


class OutfitRecommendationOut(BaseModel):
    outfit_id: str
    rank: int
    title: str
    summary: str
    reason: str
    harmony_label: str
    tags: list[str] = Field(default_factory=list)
    items: list[GarmentItemOut]
    styling: StylingAdviceOut
    color_alternatives: list[ColorAlternativeOut] = Field(default_factory=list)
    tryon: TryOnPayloadOut
    score: ScoreBreakdownOut
    sample_only: Literal[True] = True


class UsageStatsOut(BaseModel):
    runtime: str
    provider: str | None = None
    model: str | None = None
    steps: int = 0
    tool_calls: int = 0
    input_tokens: int = 0
    output_tokens: int = 0
    total_tokens: int = 0
    latency_ms: int = 0
    tools_invoked: list[str] = Field(default_factory=list)


class ActiveContextOut(BaseModel):
    gender: GenderType | None = None
    occasion: str | None = None
    styles: list[str] = Field(default_factory=list)
    formality: FormalityType | None = None
    excluded_categories: list[str] = Field(default_factory=list)
    excluded_colors: list[str] = Field(default_factory=list)
    excluded_sample_ids: list[str] = Field(default_factory=list)
    locked_items: list[str] = Field(default_factory=list)
    selected_outfit_id: str | None = None
    revision: int = 1


class RecommendResponse(BaseModel):
    conversation_id: str
    message_id: str
    turn_index: int
    source: Literal["model", "rules"]
    fallback: str | None = None
    reply: str
    intent: ParsedIntent
    active_context: ActiveContextOut
    outfits: list[OutfitRecommendationOut]
    suggestions: list[str] = Field(default_factory=list)
    warnings: list[str] = Field(default_factory=list)
    sample_only: Literal[True] = True
    usage: UsageStatsOut
    created_at: str


class ConversationTurnOut(BaseModel):
    message_id: str
    turn_index: int
    role: Literal["user", "assistant"]
    content: str
    source: str | None = None
    fallback: str | None = None
    outfit_ids: list[str] = Field(default_factory=list)
    created_at: str


class ConversationDetailResponse(BaseModel):
    conversation_id: str
    title: str
    turn_count: int
    active_context: ActiveContextOut
    messages: list[ConversationTurnOut]
    latest_outfits: list[OutfitRecommendationOut]
    created_at: str
    updated_at: str
    expires_at: str


class OutfitDetailResponse(BaseModel):
    conversation_id: str
    message_id: str
    turn_index: int
    outfit: OutfitRecommendationOut
    created_at: str


class CapabilitiesResponse(BaseModel):
    service: str = "yunglow-stylist-agent"
    version: str = "2.0.0"
    runtime: str
    stylist_mode: Literal["auto", "rules"]
    provider: str
    model_configured: bool
    model_name: str | None = None
    limits: dict[str, Any]
    catalog: dict[str, Any]
    supported: dict[str, Any]
    tools: list[dict[str, str]]
    prompts: list[dict[str, str]]
    boundaries: list[str]


class AgentOutfitSelection(BaseModel):
    """Pydantic AI Agent 返回的单套结构化搭配方案。"""

    model_config = ConfigDict(extra="forbid")

    top_sample_id: str = Field(min_length=1, max_length=64)
    bottom_sample_id: str | None = Field(default=None, max_length=64)
    title: str = Field(min_length=2, max_length=32)
    summary: str = Field(min_length=4, max_length=120)
    reason: str = Field(min_length=8, max_length=320)
    hair: str = Field(min_length=2, max_length=120)
    makeup: str = Field(min_length=2, max_length=120)
    accessories: str = Field(min_length=2, max_length=120)
    shoes: str = Field(min_length=2, max_length=120)


class AgentStylistOutput(BaseModel):
    """Pydantic AI Agent 最终结构化输出契约。"""

    model_config = ConfigDict(extra="forbid")

    reply: str = Field(min_length=2, max_length=300)
    intent_overrides: dict[str, Any] = Field(default_factory=dict)
    outfits: list[AgentOutfitSelection] = Field(default_factory=list, max_length=6)
    suggestions: list[str] = Field(default_factory=list, max_length=6)
    warnings: list[str] = Field(default_factory=list, max_length=6)
