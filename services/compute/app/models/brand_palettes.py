from __future__ import annotations

import json
import re
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path

BRAND_COLOR_COUNT = 221
FULL_BRAND_COLOR_COUNT = 295
DEFAULT_COLOR_SET_SIZE = BRAND_COLOR_COUNT
DEFAULT_BRAND_ID = "mard"

BRAND_ID_MAP: dict[str, str] = {
    "MARD": "mard",
    "COCO": "coco",
    "\u6f2b\u6f2b": "manman",
    "\u76fc\u76fc": "panpan",
    "\u54aa\u5c0f\u7a9d": "mixiaowo",
    "婕极": "manman",
    "鐩肩浖": "panpan",
    "鍜皬绐?: ": "mixiaowo",
    "鍜皬绐?": "mixiaowo",
}


@dataclass(frozen=True)
class BrandColor:
    id: int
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


def _mard_set_sources() -> list[Path]:
    this_file = Path(__file__).resolve()
    repo_root = this_file.parents[4]
    return [
        this_file.parent / "mard_sets.json",
        repo_root / "apps" / "web" / "src" / "data" / "MARD.json",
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


def _load_raw_mard_set_json() -> dict:
    for path in _mard_set_sources():
        if not path.exists():
            continue
        with path.open("r", encoding="utf-8") as f:
            data = json.load(f)
        if isinstance(data, dict) and isinstance(data.get("sets"), dict):
            return data
    return {}


def _sorted_ids(by_id: dict) -> list[str]:
    return sorted(by_id.keys(), key=lambda x: int(x) if str(x).isdigit() else str(x))


@lru_cache(maxsize=1)
def load_brand_palettes() -> dict[str, BrandPalette]:
    raw = _load_raw_palette_json()
    by_id = raw.get("by_id") or {}
    brand_to_id = raw.get("brand_to_id") or {}
    brand_names = list(brand_to_id.keys()) if isinstance(brand_to_id, dict) else []
    if not brand_names:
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
            colors.append(BrandColor(id=int(row_id), code=code, r=r, g=g, b=b))

        if not colors:
            continue

        brand_id = _brand_slug(brand_name, f"brand{idx + 1}")
        palettes[brand_id] = BrandPalette(
            id=brand_id,
            name=f"{brand_name} ({len(colors)})",
            colors=tuple(colors),
        )

    if not palettes:
        raise RuntimeError("No brand palettes were loaded from JSON.")
    return palettes


@lru_cache(maxsize=1)
def load_color_set_ids_map() -> dict[int, tuple[int, ...]]:
    raw_palette = _load_raw_palette_json()
    by_id = raw_palette.get("by_id") or {}
    all_ids = sorted(
        [int(x) for x in by_id.keys() if str(x).isdigit()],
        key=lambda x: x,
    )

    out: dict[int, tuple[int, ...]] = {}
    raw_mard = _load_raw_mard_set_json()
    sets = raw_mard.get("sets") if isinstance(raw_mard, dict) else None
    if isinstance(sets, dict):
        for key, row in sets.items():
            if not isinstance(row, dict):
                continue
            size = int(row.get("size", key))
            ids_raw = row.get("resolvedIds") or []
            if not isinstance(ids_raw, list):
                continue
            ids = [int(x) for x in ids_raw if isinstance(x, int) or str(x).isdigit()]
            if ids:
                out[size] = tuple(ids)

    out[FULL_BRAND_COLOR_COUNT] = tuple(all_ids)
    return out


def get_brand_palette(brand_id: str | None) -> BrandPalette:
    palettes = load_brand_palettes()
    if brand_id and brand_id in palettes:
        return palettes[brand_id]
    if DEFAULT_BRAND_ID in palettes:
        return palettes[DEFAULT_BRAND_ID]
    return next(iter(palettes.values()))


def get_color_set_ids(color_set_size: int | None) -> tuple[int, ...]:
    size = int(color_set_size or DEFAULT_COLOR_SET_SIZE)
    ids_map = load_color_set_ids_map()
    if size in ids_map:
        return ids_map[size]
    if size >= FULL_BRAND_COLOR_COUNT:
        return ids_map[FULL_BRAND_COLOR_COUNT]
    if DEFAULT_COLOR_SET_SIZE in ids_map:
        fallback = list(ids_map[DEFAULT_COLOR_SET_SIZE])
        return tuple(fallback[: max(1, min(len(fallback), size))])
    return ids_map[FULL_BRAND_COLOR_COUNT]


def get_brand_palette_colors_by_set_size(
    brand_id: str | None,
    color_set_size: int | None,
) -> tuple[BrandColor, ...]:
    brand = get_brand_palette(brand_id)
    by_id = {c.id: c for c in brand.colors}
    ids = get_color_set_ids(color_set_size)

    picked: list[BrandColor] = []
    for id_ in ids:
        color = by_id.get(id_)
        if color:
            picked.append(color)

    if picked:
        return tuple(picked)

    count = max(1, min(len(brand.colors), int(color_set_size or DEFAULT_COLOR_SET_SIZE)))
    return tuple(brand.colors[:count])
