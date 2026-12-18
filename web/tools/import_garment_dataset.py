#!/usr/bin/env python3
"""Convert the bundled YUNGLOW garment sample archive into web-ready assets."""

from __future__ import annotations

import argparse
import json
import re
import zipfile
from collections import Counter
from pathlib import Path
from typing import Any

from PIL import Image

ROOT = "erdos-cashmere-dataset"
EXPECTED_ITEMS = 1000
ID_PATTERN = re.compile(r"^[WM]\d{2}-[A-D]-C\d{2}-S$")


def normalized_zip_name(name: str) -> str:
    """Recover legacy ZIP names stored as UTF-8 bytes without the UTF-8 flag."""
    try:
        return name.encode("cp437").decode("utf-8")
    except (UnicodeEncodeError, UnicodeDecodeError):
        return name


def load_metadata(archive: zipfile.ZipFile, entries: dict[str, zipfile.ZipInfo]) -> list[dict[str, Any]]:
    metadata_name = f"{ROOT}/metadata.jsonl"
    if metadata_name not in entries:
        raise ValueError(f"数据集中缺少 {metadata_name}")
    text = archive.read(entries[metadata_name]).decode("utf-8-sig")
    rows = [json.loads(line) for line in text.splitlines() if line.strip()]
    if len(rows) != EXPECTED_ITEMS:
        raise ValueError(f"预期 {EXPECTED_ITEMS} 件样衣，实际读取到 {len(rows)} 件")
    seen: set[str] = set()
    for row in rows:
        item_id = row.get("id", "")
        if not ID_PATTERN.fullmatch(item_id) or item_id in seen:
            raise ValueError(f"样衣编号缺失、重复或格式错误：{item_id!r}")
        if row.get("category_id") not in range(1, 9):
            raise ValueError(f"样衣品类编号错误：{item_id}")
        if row.get("gender") not in {"女款", "男款"}:
            raise ValueError(f"样衣性别字段错误：{item_id}")
        seen.add(item_id)
    return rows


def write_assets(
    archive: zipfile.ZipFile,
    entries: dict[str, zipfile.ZipInfo],
    rows: list[dict[str, Any]],
    output: Path,
) -> list[dict[str, Any]]:
    preview_dir = output / "preview"
    vton_dir = output / "vton"
    mask_dir = output / "masks"
    for directory in (preview_dir, vton_dir, mask_dir):
        directory.mkdir(parents=True, exist_ok=True)

    catalog: list[dict[str, Any]] = []
    source_bytes = 0
    output_bytes = 0
    for index, row in enumerate(rows, start=1):
        item_id = row["id"]
        source_paths = {
            "preview": f"{ROOT}/{row['image']}",
            "vton": f"{ROOT}/{row['white_bg']}",
            "mask": f"{ROOT}/{row['mask']}",
        }
        missing = [path for path in source_paths.values() if path not in entries]
        if missing:
            raise ValueError(f"{item_id} 的图片路径不存在：{missing}")
        source_bytes += sum(entries[path].file_size for path in source_paths.values())

        with Image.open(archive.open(entries[source_paths["preview"]])) as source:
            preview = source.convert("RGBA")
            preview.thumbnail((480, 640), Image.Resampling.LANCZOS)
            preview_path = preview_dir / f"{item_id}.webp"
            preview.save(preview_path, "WEBP", quality=84, method=6, alpha_quality=100)

        with Image.open(archive.open(entries[source_paths["vton"]])) as source:
            vton = source.convert("RGB")
            model_size = vton.size
            vton_path = vton_dir / f"{item_id}.jpg"
            vton.save(vton_path, "JPEG", quality=88, optimize=True, progressive=True, subsampling=0)

        with Image.open(archive.open(entries[source_paths["mask"]])) as source:
            mask = source.convert("L")
            if mask.size != model_size:
                raise ValueError(f"{item_id} 的白底图与 mask 尺寸不一致")
            mask_path = mask_dir / f"{item_id}.png"
            mask.save(mask_path, "PNG", optimize=True)

        row_output = {
            "id": item_id,
            "gender": row["gender"],
            "categoryId": row["category_id"],
            "category": row["category"],
            "design": row["design"],
            "colorCode": row["color_code"],
            "color": row["color"],
            "colorHex": row["color_hex"],
            "pattern": row["pattern"],
            "width": row["width"],
            "height": row["height"],
            "bbox": row["bbox"],
            "alphaCoverage": row["alpha_coverage"],
            "preview": f"/garments/preview/{item_id}.webp",
            "vtonImage": f"/garments/vton/{item_id}.jpg",
            "mask": f"/garments/masks/{item_id}.png",
            "modelWidth": model_size[0],
            "modelHeight": model_size[1],
            "displayable": True,
            "randomizable": row["category_id"] in range(1, 8),
            "tryOnReady": True,
            "assetSource": "user-supplied-sample",
        }
        catalog.append(row_output)
        output_bytes += preview_path.stat().st_size + vton_path.stat().st_size + mask_path.stat().st_size
        if index % 100 == 0:
            print(f"已处理 {index}/{len(rows)} 件样衣")

    catalog_path = output / "catalog.json"
    catalog_path.write_text(json.dumps(catalog, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    output_bytes += catalog_path.stat().st_size
    print(f"完成：{len(catalog)} 件，分类 {dict(Counter(row['category'] for row in rows))}")
    print(f"性别数量：{dict(Counter(row['gender'] for row in rows))}")
    print(f"素材原始体积：{source_bytes / 1024 / 1024:.1f} MiB，输出体积：{output_bytes / 1024 / 1024:.1f} MiB")
    return catalog


def main() -> None:
    parser = argparse.ArgumentParser(description="导入 YUNGLOW 样衣数据集并生成 WebP/JPEG/PNG 资产")
    parser.add_argument("--archive", required=True, type=Path, help="用户提供的图片数据 ZIP")
    parser.add_argument("--output", type=Path, default=Path(__file__).resolve().parents[1] / "public" / "garments", help="输出样衣目录")
    args = parser.parse_args()
    if not args.archive.is_file():
        raise SystemExit(f"找不到数据压缩包：{args.archive}")

    with zipfile.ZipFile(args.archive) as archive:
        bad_member = archive.testzip()
        if bad_member:
            raise SystemExit(f"ZIP 校验失败：{bad_member}")
        entries = {normalized_zip_name(info.filename): info for info in archive.infolist() if not info.is_dir()}
        rows = load_metadata(archive, entries)
        write_assets(archive, entries, rows, args.output)


if __name__ == "__main__":
    main()
