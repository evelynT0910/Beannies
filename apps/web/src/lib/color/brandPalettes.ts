import mardSetData from '@/data/MARD.json';
import paletteData from '@/data/brand-palettes.json';

export const BRAND_COLOR_COUNT = 221;
export const FULL_BRAND_COLOR_COUNT = 295;
export const DEFAULT_COLOR_SET_SIZE = BRAND_COLOR_COUNT;

export type BrandColor = {
  id: number;
  code: string;
  r: number;
  g: number;
  b: number;
};

export type BrandPalette = {
  id: string;
  name: string;
  colors: BrandColor[];
};

type RawByIdRow = {
  r: number;
  g: number;
  b: number;
  [brandName: string]: number | string;
};

type RawPaletteData = {
  by_id: Record<string, RawByIdRow>;
  brand_to_id: Record<string, Record<string, number | number[]>>;
};

type RawMardSetRow = {
  size?: number;
  resolvedIds?: number[];
};

type RawMardSetData = {
  sets?: Record<string, RawMardSetRow>;
};

const raw = paletteData as RawPaletteData;
const rawMardSets = mardSetData as RawMardSetData;

const BRAND_ID_MAP: Record<string, string> = {
  MARD: 'mard',
  COCO: 'coco',
  漫漫: 'manman',
  盼盼: 'panpan',
  咪小窝: 'mixiaowo',
};

const PALETTE_IDS_ASC = Object.keys(raw.by_id)
  .map((id) => Number(id))
  .filter((id) => Number.isFinite(id))
  .sort((a, b) => a - b);

function buildColorSetIdsMap() {
  const map = new Map<number, number[]>();
  const sets = rawMardSets.sets ?? {};

  for (const key of Object.keys(sets)) {
    const row = sets[key];
    const size = Number(row.size ?? key);
    if (!Number.isFinite(size) || size <= 0) continue;

    const ids = (row.resolvedIds ?? [])
      .map((id) => Number(id))
      .filter((id) => Number.isFinite(id));
    if (ids.length > 0) map.set(size, ids);
  }

  if (!map.has(FULL_BRAND_COLOR_COUNT)) {
    map.set(FULL_BRAND_COLOR_COUNT, [...PALETTE_IDS_ASC]);
  }

  return map;
}

const COLOR_SET_IDS_MAP = buildColorSetIdsMap();

function buildPaletteForBrand(brandName: string): BrandPalette {
  const sortedIds = Object.keys(raw.by_id).sort((a, b) => Number(a) - Number(b));
  const colors: BrandColor[] = [];

  for (const id of sortedIds) {
    const row = raw.by_id[id];
    const code = row[brandName];
    if (typeof code !== 'string' || code.length === 0) continue;

    colors.push({
      id: Number(id),
      code,
      r: row.r,
      g: row.g,
      b: row.b,
    });
  }

  return {
    id: BRAND_ID_MAP[brandName] ?? brandName.toLowerCase(),
    name: brandName,
    colors,
  };
}

export const BRAND_PALETTES: BrandPalette[] = Object.keys(raw.brand_to_id).map((brandName) =>
  buildPaletteForBrand(brandName),
);

export const DEFAULT_BRAND_ID = 'mard';
export const COLOR_SET_SIZES = Array.from(COLOR_SET_IDS_MAP.keys()).sort((a, b) => a - b);

export function getBrandPaletteById(brandId: string) {
  return BRAND_PALETTES.find((b) => b.id === brandId);
}

export function getColorSetIds(colorSetSize: number): number[] {
  const size = Number(colorSetSize);
  if (COLOR_SET_IDS_MAP.has(size)) {
    return [...(COLOR_SET_IDS_MAP.get(size) ?? [])];
  }
  if (size >= FULL_BRAND_COLOR_COUNT) return [...PALETTE_IDS_ASC];

  const fallback = [...(COLOR_SET_IDS_MAP.get(DEFAULT_COLOR_SET_SIZE) ?? PALETTE_IDS_ASC)];
  return fallback.slice(0, Math.min(fallback.length, Math.max(1, Math.floor(size))));
}

export function getBrandColorsBySetSize(brandId: string, colorSetSize: number) {
  const brand = getBrandPaletteById(brandId) ?? BRAND_PALETTES[0];
  const byId = new Map<number, BrandColor>();
  for (const c of brand.colors) byId.set(c.id, c);

  const ids = getColorSetIds(colorSetSize);
  const picked: BrandColor[] = [];
  for (const id of ids) {
    const color = byId.get(id);
    if (color) picked.push(color);
  }

  if (picked.length > 0) return picked;
  const fallbackCount = Math.min(
    brand.colors.length,
    Math.max(1, Math.floor(Number(colorSetSize) || DEFAULT_COLOR_SET_SIZE)),
  );
  return brand.colors.slice(0, fallbackCount);
}
