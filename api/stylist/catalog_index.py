"""样衣目录容错校验、色彩知识图谱与内存结构化索引。

严格基于仓库真实样衣目录 web/public/garments/catalog.json 构建，
绝不虚构样衣 ID、颜色、材质、价格或库存。
"""

from __future__ import annotations

import colorsys
import json
import logging
import re
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, ValidationError, field_validator

logger = logging.getLogger(__name__)

CATALOG_PATH = Path(__file__).resolve().parents[2] / "web/public/garments/catalog.json"

TOP_SHORT_CATEGORIES = ("套头衫", "开衫", "大衣", "外套", "马甲")
BOTTOM_SHORT_CATEGORIES = ("裤装", "裙装")
SET_SHORT_CATEGORY = "套装"
ALL_SHORT_CATEGORIES = (*TOP_SHORT_CATEGORIES, *BOTTOM_SHORT_CATEGORIES, SET_SHORT_CATEGORY)

SAMPLE_ID_RE = re.compile(r"^[WM]\d{2}-[A-D]-C\d{2}-S$")
HEX_COLOR_RE = re.compile(r"^#[0-9A-Fa-f]{6}$")


class CatalogUnavailableError(Exception):
    """当样衣目录缺失、损坏或无可试穿样衣时抛出。"""


@dataclass(frozen=True)
class ColorProfile:
    code: str
    name: str
    hex_value: str
    family: str  # neutral_warm | earth | blue | green | pink_purple | warm_accent
    tone: Literal["light", "medium", "dark"]
    saturation: Literal["low", "medium", "high"]
    temperature: Literal["warm", "cool", "neutral"]
    hue: float
    lightness: float
    chroma: float


# 真实 21 色知识定义（与 catalog.json 一一对应）
COLOR_FAMILY_META: dict[str, tuple[str, Literal["warm", "cool", "neutral"]]] = {
    "本白": ("neutral_warm", "neutral"),
    "米白": ("neutral_warm", "warm"),
    "燕麦": ("neutral_warm", "warm"),
    "驼色": ("earth", "warm"),
    "焦糖": ("earth", "warm"),
    "咖啡": ("earth", "warm"),
    "深棕": ("earth", "warm"),
    "藏青": ("blue", "cool"),
    "宝蓝": ("blue", "cool"),
    "雾蓝": ("blue", "cool"),
    "天蓝": ("blue", "cool"),
    "墨绿": ("green", "cool"),
    "森林绿": ("green", "cool"),
    "鼠尾草": ("green", "cool"),
    "浅粉": ("pink_purple", "warm"),
    "藕粉": ("pink_purple", "warm"),
    "紫灰": ("pink_purple", "cool"),
    "深紫": ("pink_purple", "cool"),
    "芥末黄": ("warm_accent", "warm"),
    "奶油黄": ("warm_accent", "warm"),
    "橙驼": ("warm_accent", "warm"),
}

COLOR_FAMILY_LABELS: dict[str, str] = {
    "neutral_warm": "暖白中性色系",
    "earth": "大地驼棕色系",
    "blue": "蓝色系",
    "green": "绿色系",
    "pink_purple": "粉紫色系",
    "warm_accent": "暖黄焦橙色系",
}


def build_color_profile(code: str, name: str, hex_value: str) -> ColorProfile:
    raw = hex_value.lstrip("#")
    r = int(raw[0:2], 16) / 255.0
    g = int(raw[2:4], 16) / 255.0
    b = int(raw[4:6], 16) / 255.0
    h, l_val, s_val = colorsys.rgb_to_hls(r, g, b)
    if l_val >= 0.72:
        tone: Literal["light", "medium", "dark"] = "light"
    elif l_val <= 0.36:
        tone = "dark"
    else:
        tone = "medium"

    if s_val <= 0.28 or name in {"本白", "米白", "燕麦", "雾蓝", "鼠尾草", "藕粉", "紫灰"}:
        sat: Literal["low", "medium", "high"] = "low"
    elif s_val >= 0.55 or name in {"宝蓝", "芥末黄"}:
        sat = "high"
    else:
        sat = "medium"

    family, temp = COLOR_FAMILY_META.get(name, ("neutral_warm", "neutral"))
    return ColorProfile(
        code=code,
        name=name,
        hex_value=hex_value.upper(),
        family=family,
        tone=tone,
        saturation=sat,
        temperature=temp,
        hue=round(h * 360.0, 1),
        lightness=round(l_val, 3),
        chroma=round(s_val, 3),
    )


class GarmentRecord(BaseModel):
    """单条样衣记录严格校验模型；缺失关键字段或非法路径会被安全过滤。"""

    model_config = ConfigDict(extra="ignore", str_strip_whitespace=True)

    id: str = Field(min_length=3, max_length=64)
    gender: Literal["女款", "男款"]
    categoryId: int = Field(ge=1, le=20)
    category: str = Field(min_length=2, max_length=32)
    design: str = Field(min_length=1, max_length=16)
    colorCode: str = Field(min_length=2, max_length=16)
    color: str = Field(min_length=1, max_length=24)
    colorHex: str = Field(pattern=HEX_COLOR_RE)
    pattern: str = Field(default="solid", max_length=32)
    preview: str = Field(min_length=1, max_length=256)
    vtonImage: str = Field(min_length=1, max_length=256)
    mask: str = Field(min_length=1, max_length=256)
    displayable: bool
    randomizable: bool = True
    tryOnReady: bool
    assetSource: str = Field(default="user-supplied-sample", max_length=64)

    @field_validator("preview", "vtonImage", "mask")
    @classmethod
    def must_be_local_garment_path(cls, value: str) -> str:
        if not value.startswith("/garments/"):
            raise ValueError("样衣资源路径必须位于 /garments/ 下")
        return value

    @property
    def short_category(self) -> str:
        return self.category.removeprefix("羊绒")

    @property
    def slot(self) -> Literal["top", "bottom", "set"]:
        short = self.short_category
        if short == SET_SHORT_CATEGORY:
            return "set"
        if short in BOTTOM_SHORT_CATEGORIES:
            return "bottom"
        return "top"

    def to_item_dict(self, bound_sku_id: str | None = None) -> dict[str, Any]:
        return {
            "sample_id": self.id,
            "slot": self.slot,
            "gender": self.gender,
            "category_id": self.categoryId,
            "category": self.category,
            "design": self.design,
            "color_code": self.colorCode,
            "color": self.color,
            "color_hex": self.colorHex.upper(),
            "preview_url": self.preview,
            "vton_image_url": self.vtonImage,
            "mask_url": self.mask,
            "tryon_ready": self.tryOnReady,
            "bound_sku_id": bound_sku_id,
        }

    def to_legacy_sample_dict(self) -> dict[str, str]:
        return {
            "sample_id": self.id,
            "category": self.category,
            "gender": self.gender,
            "color": self.color,
            "preview_url": self.preview,
        }


class GarmentCatalogIndex:
    """千件样衣内存结构化索引，支持毫秒级多维检索与替代色查询。"""

    def __init__(self, records: list[GarmentRecord], skipped_invalid: int = 0):
        self.all_records: list[GarmentRecord] = records
        self.usable_records: list[GarmentRecord] = [
            r for r in records if r.displayable and r.tryOnReady
        ]
        self.skipped_invalid = skipped_invalid
        self.by_id: dict[str, GarmentRecord] = {r.id: r for r in self.usable_records}
        self.colors: dict[str, ColorProfile] = {}
        for r in self.usable_records:
            if r.color not in self.colors:
                self.colors[r.color] = build_color_profile(r.colorCode, r.color, r.colorHex)

        self.by_slot: dict[str, list[GarmentRecord]] = {"top": [], "bottom": [], "set": []}
        self.by_gender_slot: dict[tuple[str, str], list[GarmentRecord]] = {}
        self.by_variant_group: dict[tuple[str, str, str], list[GarmentRecord]] = {}

        for r in self.usable_records:
            self.by_slot[r.slot].append(r)
            self.by_gender_slot.setdefault((r.gender, r.slot), []).append(r)
            self.by_variant_group.setdefault((r.gender, r.short_category, r.design), []).append(r)

    @property
    def color_names(self) -> list[str]:
        return sorted(self.colors.keys())

    def get(self, sample_id: str) -> GarmentRecord | None:
        return self.by_id.get(sample_id)

    def color_profile(self, color_name: str) -> ColorProfile | None:
        return self.colors.get(color_name)

    def colors_in_family(self, family: str) -> list[str]:
        return [name for name, prof in self.colors.items() if prof.family == family]

    def colors_by_tone(self, tone: Literal["light", "medium", "dark"]) -> list[str]:
        return [name for name, prof in self.colors.items() if prof.tone == tone]

    def low_saturation_colors(self) -> list[str]:
        return [name for name, prof in self.colors.items() if prof.saturation == "low"]

    def search(
        self,
        *,
        gender: str | None = None,
        slot: Literal["top", "bottom", "set"] | None = None,
        categories: list[str] | None = None,
        exclude_categories: list[str] | None = None,
        colors: list[str] | None = None,
        color_families: list[str] | None = None,
        tone: Literal["light", "medium", "dark"] | None = None,
        low_saturation: bool = False,
        exclude_colors: list[str] | None = None,
        designs: list[str] | None = None,
        exclude_ids: set[str] | None = None,
        require_tryon_ready: bool = True,
        limit: int = 50,
    ) -> list[GarmentRecord]:
        pool = self.usable_records if require_tryon_ready else self.all_records
        norm_cats = {c.removeprefix("羊绒") for c in (categories or []) if c}
        norm_ex_cats = {c.removeprefix("羊绒") for c in (exclude_categories or []) if c}
        color_set = set(colors or [])
        family_set = set(color_families or [])
        ex_color_set = set(exclude_colors or [])
        design_set = {d.upper() for d in (designs or []) if d}
        ex_ids = exclude_ids or set()

        matched: list[GarmentRecord] = []
        for item in pool:
            if not item.displayable:
                continue
            if require_tryon_ready and not item.tryOnReady:
                continue
            if item.id in ex_ids:
                continue
            if gender and item.gender != gender:
                continue
            if slot and item.slot != slot:
                continue
            if norm_cats and item.short_category not in norm_cats:
                continue
            if norm_ex_cats and item.short_category in norm_ex_cats:
                continue
            if color_set and item.color not in color_set:
                continue
            if ex_color_set and item.color in ex_color_set:
                continue
            prof = self.colors.get(item.color)
            if family_set and (prof is None or prof.family not in family_set):
                continue
            if tone and (prof is None or prof.tone != tone):
                continue
            if low_saturation and (prof is None or prof.saturation != "low"):
                continue
            if design_set and item.design.upper() not in design_set:
                continue
            matched.append(item)
            if len(matched) >= limit:
                break
        return matched

    def color_alternatives(
        self,
        item: GarmentRecord,
        *,
        exclude_colors: set[str] | None = None,
        preferred_colors: list[str] | None = None,
        limit: int = 3,
    ) -> list[GarmentRecord]:
        """查找同性别、同品类、同款式的真实可替换颜色样衣。"""
        ex = set(exclude_colors or set())
        ex.add(item.color)
        siblings = self.by_variant_group.get((item.gender, item.short_category, item.design), [])
        candidates = [s for s in siblings if s.color not in ex and s.id != item.id]
        if preferred_colors:
            pref_order = {c: idx for idx, c in enumerate(preferred_colors)}
            candidates.sort(key=lambda r: (pref_order.get(r.color, 999), r.colorCode, r.id))
        else:
            item_prof = self.colors.get(item.color)
            candidates.sort(
                key=lambda r: (
                    0
                    if item_prof
                    and self.colors.get(r.color)
                    and self.colors[r.color].family == item_prof.family
                    else 1,
                    r.colorCode,
                    r.id,
                )
            )
        return candidates[:limit]

    def summary(self) -> dict[str, Any]:
        genders: dict[str, int] = {}
        categories: dict[str, int] = {}
        category_colors: dict[str, set[str]] = {}
        for r in self.usable_records:
            genders[r.gender] = genders.get(r.gender, 0) + 1
            categories[r.category] = categories.get(r.category, 0) + 1
            category_colors.setdefault(r.category, set()).add(r.color)
        return {
            "total_records": len(self.all_records),
            "usable_records": len(self.usable_records),
            "skipped_invalid": self.skipped_invalid,
            "genders": genders,
            "categories": categories,
            "category_colors": {k: sorted(v) for k, v in sorted(category_colors.items())},
            "colors": [
                {
                    "code": prof.code,
                    "name": prof.name,
                    "hex": prof.hex_value,
                    "family": prof.family,
                    "tone": prof.tone,
                    "saturation": prof.saturation,
                }
                for prof in sorted(self.colors.values(), key=lambda p: p.code)
            ],
        }


_CATALOG_CACHE: tuple[Path, float, GarmentCatalogIndex] | None = None


def build_index_from_raw(raw_rows: Any) -> GarmentCatalogIndex:
    """从原始 JSON 对象构建容错校验后的样衣索引；非法单条跳过，空目录抛错。"""
    if not isinstance(raw_rows, list):
        raise CatalogUnavailableError("样衣目录格式非法，必须为数组")
    valid: list[GarmentRecord] = []
    skipped = 0
    seen_ids: set[str] = set()
    for row in raw_rows:
        if not isinstance(row, dict):
            skipped += 1
            continue
        try:
            record = GarmentRecord.model_validate(row)
        except ValidationError:
            skipped += 1
            continue
        if record.id in seen_ids:
            skipped += 1
            continue
        seen_ids.add(record.id)
        valid.append(record)

    if skipped:
        logger.warning("样衣目录跳过 %d 条结构不完整或重复记录", skipped)

    index = GarmentCatalogIndex(valid, skipped_invalid=skipped)
    if not index.usable_records:
        raise CatalogUnavailableError("样衣目录中无可用试穿样衣")
    return index


def load_garment_index(catalog_path: Path | None = None) -> GarmentCatalogIndex:
    """读取并按文件修改时间缓存样衣目录索引。"""
    global _CATALOG_CACHE
    path = catalog_path or CATALOG_PATH
    try:
        stat = path.stat()
    except OSError as exc:
        raise CatalogUnavailableError("无法访问样衣目录文件") from exc

    if (
        _CATALOG_CACHE is not None
        and _CATALOG_CACHE[0] == path
        and _CATALOG_CACHE[1] == stat.st_mtime
    ):
        return _CATALOG_CACHE[2]

    try:
        raw = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, UnicodeDecodeError, json.JSONDecodeError) as exc:
        raise CatalogUnavailableError("无法解析样衣目录 JSON") from exc

    index = build_index_from_raw(raw)
    _CATALOG_CACHE = (path, stat.st_mtime, index)
    return index


def clear_catalog_cache() -> None:
    global _CATALOG_CACHE
    _CATALOG_CACHE = None
