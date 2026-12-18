"""商品、SKU 和场景共用的只读目录；内部授权和审核字段不对外投影。"""

import json
import os
from collections import Counter
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path
from typing import Annotated, Any, Literal

from pydantic import BaseModel, ConfigDict, Field, ValidationError, field_validator
from sqlalchemy import select
from sqlalchemy.orm import Session

from core.config import get_settings

SAMPLE_DIR = Path(__file__).resolve().parents[2] / "contracts" / "examples"
Identifier = Annotated[str, Field(min_length=1, max_length=64)]
Text = Annotated[str, Field(min_length=1)]
Amount = Annotated[int, Field(ge=0)]
Version = Annotated[int, Field(ge=1)]
Coordinate = Annotated[float, Field(ge=0, le=1, allow_inf_nan=False)]
Status = Literal["draft", "published", "rejected"]


class Row(BaseModel):
    model_config = ConfigDict(strict=True, str_strip_whitespace=True)


class Sku(Row):
    sku_id: Identifier
    product_id: Identifier
    color_name: Text
    base_fen: Amount
    photo_url: Text
    image_kind: Literal["real_photo"]
    size: Text
    swatch_hex: Annotated[str, Field(pattern=r"^#[0-9a-fA-F]{6}$")]
    texture_url: Text
    stock: Amount
    allowed_craft_ids: list[Identifier]


class Craft(Row):
    craft_id: Identifier
    name: Text
    position: Text
    overlay_url: Text
    extra_fen: Amount
    enabled: bool


class Product(Row):
    product_id: Identifier
    name: Text
    fabric: Text
    version: Version
    authorized: bool
    status: Status
    is_test_data: bool = False
    rights_ref: Identifier | None = Field(default=None, exclude=True)
    skus: Annotated[list[Sku], Field(min_length=1)]
    crafts: list[Craft]


class Hotspot(Row):
    x: Coordinate
    y: Coordinate
    sku_id: Identifier


class Scene(Row):
    scene_id: Identifier
    image_url: Text
    image_kind: Literal["ai_inspiration"]
    tags: list[Text]
    hotspots: Annotated[list[Hotspot], Field(min_length=1)]
    status: Status
    version: Version
    is_test_data: bool = False
    rights_ref: Identifier | None = Field(default=None, exclude=True)
    reviewer_id: Identifier | None = Field(default=None, exclude=True)
    reviewed_at: str | None = Field(default=None, exclude=True)

    @field_validator("reviewed_at")
    @classmethod
    def require_timezone(cls, value: str | None) -> str | None:
        if value is not None and datetime.fromisoformat(value).utcoffset() is None:
            raise ValueError("审核时间须包含时区")
        return value


def validated(model, rows):
    for raw in rows:
        try:
            yield model.model_validate(raw)
        except ValidationError:
            # 单条格式错误不阻断其他合法条目，也不输出原素材或审核字段。
            continue


def unique_by(products, field):
    counts = Counter(getattr(product, field) for product in products)
    return [product for product in products if counts[getattr(product, field)] == 1]


SKU_SUMMARY_FIELDS = (
    "sku_id",
    "product_id",
    "color_name",
    "base_fen",
    "photo_url",
    "image_kind",
)


@dataclass
class Catalog:
    products: dict[str, dict[str, Any]]
    sku_index: dict[str, tuple[dict[str, Any], dict[str, Any]]]
    scenes: dict[str, dict[str, Any]]

    def find_sku(self, sku_id: str) -> tuple[dict[str, Any], dict[str, Any]] | None:
        """以当前同一目录快照查找 SKU，返回 (商品, SKU) 或 None。"""
        return self.sku_index.get(sku_id)


def build_catalog(
    product_rows: list[Any], scene_rows: list[Any], *, samples: bool | None = False
) -> Catalog:
    eligible_products = []
    for product in validated(Product, product_rows):
        if (
            not product.authorized
            or product.status != "published"
            or (samples is not None and product.is_test_data != samples)
            or (samples is False and not product.rights_ref)
        ):
            continue
        craft_ids = {craft.craft_id for craft in product.crafts}
        sku_ids = {sku.sku_id for sku in product.skus}
        if len(craft_ids) != len(product.crafts) or len(sku_ids) != len(product.skus):
            continue
        if any(
            sku.product_id != product.product_id or not set(sku.allowed_craft_ids) <= craft_ids
            for sku in product.skus
        ):
            continue
        eligible_products.append(product)

    selectable = unique_by(eligible_products, "product_id")
    sku_counts = Counter(sku.sku_id for product in selectable for sku in product.skus)
    products = {
        product.product_id: product.model_dump()
        for product in selectable
        if all(sku_counts[sku.sku_id] == 1 for sku in product.skus)
    }
    sku_index = {
        sku["sku_id"]: (product, sku) for product in products.values() for sku in product["skus"]
    }

    scenes = {}
    for scene in unique_by(list(validated(Scene, scene_rows)), "scene_id"):
        if (
            scene.status != "published"
            or (samples is not None and scene.is_test_data != samples)
            or (
                samples is False
                and not (scene.rights_ref and scene.reviewer_id and scene.reviewed_at)
            )
        ):
            continue
        valid_hotspots = [hotspot for hotspot in scene.hotspots if hotspot.sku_id in sku_index]
        if (
            len(valid_hotspots) != len(scene.hotspots)
            or len({item.sku_id for item in valid_hotspots}) != len(valid_hotspots)
            or len({(item.x, item.y) for item in valid_hotspots}) != len(valid_hotspots)
        ):
            continue
        result = scene.model_dump()
        result["hotspots"] = [
            {
                **hotspot,
                "sku": {key: sku_index[hotspot["sku_id"]][1][key] for key in SKU_SUMMARY_FIELDS},
            }
            for hotspot in result["hotspots"]
        ]
        scenes[scene.scene_id] = result

    return Catalog(products, sku_index, scenes)


def load_items(path: Path) -> list[Any]:
    with path.open(encoding="utf-8") as source:
        document = json.load(source)
    if not isinstance(document, dict) or not isinstance(document.get("items"), list):
        raise ValueError("目录文件必须包含 items 列表")
    return document["items"]


def load_catalog(db: Session | None = None) -> Catalog:
    if db is not None:
        from core.models import MerchantProduct, MerchantScene

        product_rows = list(db.scalars(select(MerchantProduct)))
        scene_rows = list(db.scalars(select(MerchantScene)))
        if product_rows:
            products_by_type = {}
            scenes_by_type = {}
            for sample_type in (True, False):
                subset = build_catalog(
                    [row.data for row in product_rows],
                    [row.data for row in scene_rows],
                    samples=sample_type,
                )
                products_by_type.update(subset.products)
                scenes_by_type.update(subset.scenes)
            catalog = Catalog(
                products_by_type,
                {
                    sku["sku_id"]: (product, sku)
                    for product in products_by_type.values()
                    for sku in product["skus"]
                },
                scenes_by_type,
            )
            owners = {row.product_id: row.merchant_id for row in product_rows}
            for product_id, product in catalog.products.items():
                product["merchant_id"] = owners.get(product_id)
            return catalog

    configured = os.environ.get("YUNGLOW_CATALOG_DIR")
    if configured:
        directory, samples = Path(configured), False
    elif get_settings().app_env in {"dev", "demo", "test"}:
        directory, samples = SAMPLE_DIR, True
    else:
        return Catalog({}, {}, {})

    try:
        return build_catalog(
            load_items(directory / "products.json"),
            load_items(directory / "scenes.json"),
            samples=samples,
        )
    except (OSError, ValueError):
        # 源文件丢失或读到不完整快照时关闭目录，不回退到测试素材。
        return Catalog({}, {}, {})
