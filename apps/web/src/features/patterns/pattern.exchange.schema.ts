export const PATTERN_EXCHANGE_SCHEMA = 'beannies/pattern';
export const PATTERN_EXCHANGE_SCHEMA_VERSION = '1.0.0';

export type PatternGridEncoding = 'rle' | 'raw';

export type PatternColorUsed = {
  canonicalId: number;
  hex: string;
  rgb: [number, number, number];
  labels: Record<string, string>;
};

export type PatternLegend = {
  preferredDisplayBrand?: string;
  colorSetSize?: number;
  countByColorId: Record<string, number>;
};

export type PatternExchangeData = {
  name: string;
  width: number;
  height: number;
  gridEncoding: PatternGridEncoding;
  pixels: Array<[number, number]>;
  colorsUsed: PatternColorUsed[];
  legend: PatternLegend;
};

export type PatternExchangeFile = {
  schema: typeof PATTERN_EXCHANGE_SCHEMA;
  schemaVersion: typeof PATTERN_EXCHANGE_SCHEMA_VERSION;
  createdAt: string;
  data: PatternExchangeData;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function normalizePositiveInt(value: unknown, fieldName: string) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) {
    throw new Error(`${fieldName} must be a positive integer.`);
  }
  return Math.floor(n);
}

function normalizeUint8(value: unknown, fieldName: string) {
  const n = Number(value);
  if (!Number.isFinite(n)) throw new Error(`${fieldName} must be a number.`);
  return Math.max(0, Math.min(255, Math.floor(n)));
}

function normalizeCountMap(value: unknown) {
  if (!isRecord(value)) return {};
  const out: Record<string, number> = {};
  for (const [key, raw] of Object.entries(value)) {
    const k = String(key).trim();
    if (!k) continue;
    const count = Math.floor(Number(raw));
    if (!Number.isFinite(count) || count <= 0) continue;
    out[k] = count;
  }
  return out;
}

export function parsePatternExchangeFile(input: unknown): PatternExchangeFile {
  if (!isRecord(input)) throw new Error('Invalid file: root must be an object.');

  if (input.schema !== PATTERN_EXCHANGE_SCHEMA) {
    throw new Error(`Unsupported schema: ${String(input.schema ?? '')}`);
  }

  if (input.schemaVersion !== PATTERN_EXCHANGE_SCHEMA_VERSION) {
    throw new Error(`Unsupported schemaVersion: ${String(input.schemaVersion ?? '')}`);
  }

  const data = input.data;
  if (!isRecord(data)) throw new Error('Invalid file: data is required.');

  const width = normalizePositiveInt(data.width, 'data.width');
  const height = normalizePositiveInt(data.height, 'data.height');
  const maxPixels = width * height;

  const gridEncoding = data.gridEncoding;
  if (gridEncoding !== 'rle' && gridEncoding !== 'raw') {
    throw new Error('Invalid file: data.gridEncoding must be "rle" or "raw".');
  }

  const rawPixels = data.pixels;
  if (!Array.isArray(rawPixels)) throw new Error('Invalid file: data.pixels must be an array.');
  const pixels: Array<[number, number]> = [];
  for (const row of rawPixels) {
    if (!Array.isArray(row) || row.length !== 2) {
      throw new Error('Invalid file: each pixels item must be [colorId, run].');
    }
    const colorId = Math.max(0, Math.floor(Number(row[0])));
    const run = Math.max(1, Math.floor(Number(row[1])));
    if (!Number.isFinite(colorId) || !Number.isFinite(run)) {
      throw new Error('Invalid file: pixels values must be finite numbers.');
    }
    pixels.push([colorId, run]);
  }

  const colorsRaw = data.colorsUsed;
  if (!Array.isArray(colorsRaw) || colorsRaw.length === 0) {
    throw new Error('Invalid file: data.colorsUsed is required.');
  }

  const colorsUsed: PatternColorUsed[] = [];
  for (const color of colorsRaw) {
    if (!isRecord(color)) continue;
    const canonicalId = Math.max(0, Math.floor(Number(color.canonicalId)));
    if (!Number.isFinite(canonicalId) || canonicalId <= 0) continue;

    const rgbRaw = Array.isArray(color.rgb) ? color.rgb : [];
    const rgb: [number, number, number] = [
      normalizeUint8(rgbRaw[0], 'colorsUsed.rgb[0]'),
      normalizeUint8(rgbRaw[1], 'colorsUsed.rgb[1]'),
      normalizeUint8(rgbRaw[2], 'colorsUsed.rgb[2]'),
    ];

    const labels: Record<string, string> = {};
    if (isRecord(color.labels)) {
      for (const [brandId, codeRaw] of Object.entries(color.labels)) {
        const code = String(codeRaw ?? '').trim();
        if (!code) continue;
        labels[String(brandId).trim()] = code;
      }
    }

    const hex =
      typeof color.hex === 'string' && /^#[0-9a-fA-F]{6}$/.test(color.hex)
        ? color.hex.toUpperCase()
        : `#${rgb[0].toString(16).padStart(2, '0')}${rgb[1].toString(16).padStart(2, '0')}${rgb[2].toString(16).padStart(2, '0')}`.toUpperCase();

    colorsUsed.push({
      canonicalId,
      hex,
      rgb,
      labels,
    });
  }

  if (colorsUsed.length === 0) {
    throw new Error('Invalid file: data.colorsUsed must contain at least one valid color.');
  }

  const legendRaw = isRecord(data.legend) ? data.legend : {};
  const preferredDisplayBrand =
    typeof legendRaw.preferredDisplayBrand === 'string'
      ? legendRaw.preferredDisplayBrand.trim() || undefined
      : undefined;
  const colorSetSizeRaw = Number(legendRaw.colorSetSize);
  const colorSetSize =
    Number.isFinite(colorSetSizeRaw) && colorSetSizeRaw > 0
      ? Math.floor(colorSetSizeRaw)
      : undefined;
  const countByColorId = normalizeCountMap(legendRaw.countByColorId);

  const normalized: PatternExchangeFile = {
    schema: PATTERN_EXCHANGE_SCHEMA,
    schemaVersion: PATTERN_EXCHANGE_SCHEMA_VERSION,
    createdAt:
      typeof input.createdAt === 'string' && input.createdAt.trim()
        ? input.createdAt
        : new Date().toISOString(),
    data: {
      name:
        typeof data.name === 'string' && data.name.trim()
          ? data.name.trim()
          : 'Imported Pattern',
      width,
      height,
      gridEncoding,
      pixels,
      colorsUsed,
      legend: {
        preferredDisplayBrand,
        colorSetSize,
        countByColorId,
      },
    },
  };

  const expandedLength =
    gridEncoding === 'raw'
      ? pixels.length
      : pixels.reduce((acc, [, run]) => acc + run, 0);
  if (expandedLength !== maxPixels) {
    throw new Error(
      `Invalid file: pixel length mismatch. expected=${maxPixels}, got=${expandedLength}.`,
    );
  }

  return normalized;
}
