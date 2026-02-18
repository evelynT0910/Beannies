import paletteData from '@/data/brand-palettes.json';

export const BRAND_COLOR_COUNT = 221;

export type BrandColor = {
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

const raw = paletteData as RawPaletteData;

const BRAND_ID_MAP: Record<string, string> = {
  MARD: 'mard',
  COCO: 'coco',
  漫漫: 'manman',
  盼盼: 'panpan',
  咪小窝: 'mixiaowo',
};

function buildPaletteForBrand(brandName: string): BrandPalette {
  const sortedIds = Object.keys(raw.by_id).sort((a, b) => Number(a) - Number(b));
  const colors: BrandColor[] = [];

  for (const id of sortedIds) {
    const row = raw.by_id[id];
    const code = row[brandName];
    if (typeof code !== 'string' || code.length === 0) continue;

    colors.push({
      code,
      r: row.r,
      g: row.g,
      b: row.b,
    });
  }

  return {
    id: BRAND_ID_MAP[brandName] ?? brandName.toLowerCase(),
    name: `${brandName} (295)`,
    colors,
  };
}

export const BRAND_PALETTES: BrandPalette[] = Object.keys(raw.brand_to_id).map((brandName) =>
  buildPaletteForBrand(brandName),
);

export const DEFAULT_BRAND_ID = 'mard';

export function getBrandPaletteById(brandId: string) {
  return BRAND_PALETTES.find((b) => b.id === brandId);
}
