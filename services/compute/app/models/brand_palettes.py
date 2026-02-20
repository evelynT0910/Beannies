from __future__ import annotations

import json
import re
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path

BRAND_COLOR_COUNT = 221
DEFAULT_BRAND_ID = "mard"

BRAND_ID_MAP: dict[str, str] = {
    "MARD": "mard",
    "COCO": "coco",
    "漫漫": "manman",
    "盼盼": "panpan",
    "咪小窝": "mixiaowo",
}


@dataclass(frozen=True)
class BrandColor:
    code: str
    r: int
    g: int
    b: int


@dataclass(frozen=True)
class BrandPalette:
    id: str
    name: str
    colors: tuple[BrandColor, ...]


def _brand_slug(name: str, fallback: str) -> str:
    mapped = BRAND_ID_MAP.get(name)
    if mapped:
        return mapped
    slug = re.sub(r"[^a-z0-9]+", "", name.lower())
    return slug or fallback


def _palette_sources() -> list[Path]:
    this_file = Path(__file__).resolve()
    repo_root = this_file.parents[4]
    return [
        this_file.parent / "brand_palettes.json",
        repo_root / "apps" / "web" / "src" / "data" / "brand-palettes.json",
    ]


def _load_raw_palette_json() -> dict:
    for path in _palette_sources():
        if not path.exists():
            continue
        with path.open("r", encoding="utf-8") as f:
            data = json.load(f)
        if isinstance(data, dict) and isinstance(data.get("by_id"), dict):
            return data
    raise FileNotFoundError("Brand palettes JSON was not found.")


def _sorted_ids(by_id: dict) -> list[str]:
    return sorted(by_id.keys(), key=lambda x: int(x) if str(x).isdigit() else str(x))


@lru_cache(maxsize=1)
def load_brand_palettes() -> dict[str, BrandPalette]:
    raw = _load_raw_palette_json()
    by_id = raw.get("by_id") or {}
    brand_to_id = raw.get("brand_to_id") or {}
    brand_names = list(brand_to_id.keys()) if isinstance(brand_to_id, dict) else []
    if not brand_names:
        # Fallback if brand_to_id is missing.
        first_row = next(iter(by_id.values()), {})
        brand_names = [
            k
            for k in first_row.keys()
            if k not in {"hex", "r", "g", "b"} and isinstance(first_row.get(k), str)
        ]

    ordered_ids = _sorted_ids(by_id)
    palettes: dict[str, BrandPalette] = {}

    for idx, brand_name in enumerate(brand_names):
        colors: list[BrandColor] = []
        for row_id in ordered_ids:
            row = by_id.get(row_id) or {}
            code = row.get(brand_name)
            if not isinstance(code, str) or not code:
                continue

            r = int(row.get("r", 0))
            g = int(row.get("g", 0))
            b = int(row.get("b", 0))
            colors.append(BrandColor(code=code, r=r, g=g, b=b))

        if not colors:
            continue

        brand_id = _brand_slug(brand_name, f"brand{idx+1}")
        palettes[brand_id] = BrandPalette(
            id=brand_id,
            name=f"{brand_name} ({len(colors)})",
            colors=tuple(colors),
        )

    if not palettes:
        raise RuntimeError("No brand palettes were loaded from JSON.")
    return palettes


def get_brand_palette(brand_id: str | None) -> BrandPalette:
    palettes = load_brand_palettes()
    if brand_id and brand_id in palettes:
        return palettes[brand_id]
    if DEFAULT_BRAND_ID in palettes:
        return palettes[DEFAULT_BRAND_ID]
    return next(iter(palettes.values()))
