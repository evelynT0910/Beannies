import JSZip from 'jszip';

import type { Pattern } from '@/services/db/db';
import {
  BRAND_PALETTES,
  COLOR_SET_SIZES,
  getBrandPaletteById,
} from '@/lib/color/brandPalettes';
import {
  computeCounts,
  drawPatternPrintSheetToCanvas,
  getPrintSheetLayout,
  toUint8Array,
  toUint16Array,
} from '@/features/patterns/pattern.render';
import {
  PATTERN_EXCHANGE_SCHEMA,
  PATTERN_EXCHANGE_SCHEMA_VERSION,
  parsePatternExchangeFile,
  type PatternColorUsed,
  type PatternExchangeFile,
  type PatternGridEncoding,
} from '@/features/patterns/pattern.exchange.schema';
import { createPatternPrintPdf } from '@/features/patterns/pattern.print';

const BLANK_INDEX = 0xffff;

type CanonicalColorEntry = {
  canonicalId: number;
  rgb: [number, number, number];
  hex: string;
  labels: Record<string, string>;
};

type CanonicalDataset = {
  byId: Map<number, CanonicalColorEntry>;
  byBrandCode: Map<string, number>;
  byRgb: Map<string, number>;
  ordered: CanonicalColorEntry[];
};

type ResolvedPaletteColor = {
  canonicalId: number;
  rgb: [number, number, number];
  hex: string;
  labels: Record<string, string>;
};

export type PatternExportAdvancedOptions = {
  showAxis: boolean;
  showLabels: boolean;
  labelBrand: 'auto' | string;
  includeColorSnapshot: boolean;
  gridEncoding: PatternGridEncoding;
};

export const DEFAULT_PATTERN_EXPORT_OPTIONS: PatternExportAdvancedOptions = {
  showAxis: true,
  showLabels: true,
  labelBrand: 'auto',
  includeColorSnapshot: true,
  gridEncoding: 'rle',
};

export type PatternImportResult = {
  projectName: string;
  width: number;
  height: number;
  palette: Uint8Array;
  indices: Uint16Array;
  paletteCodes: string[];
  counts: Record<string, number>;
  brandId?: string;
  colorSetSize?: number;
  warnings: string[];
  source: 'zip' | 'json';
};

export class PatternExchangeError extends Error {
  code: 'non_editable' | 'invalid' | 'unsupported';

  constructor(code: 'non_editable' | 'invalid' | 'unsupported', message: string) {
    super(message);
    this.code = code;
  }
}

function toHex(rgb: [number, number, number]) {
  return `#${rgb[0].toString(16).padStart(2, '0')}${rgb[1].toString(16).padStart(2, '0')}${rgb[2].toString(16).padStart(2, '0')}`.toUpperCase();
}

function normalizeCode(value: unknown) {
  return String(value ?? '').trim().toUpperCase();
}

function rgbKey(r: number, g: number, b: number) {
  return `${r},${g},${b}`;
}

function brandCodeKey(brandId: string, code: string) {
  return `${brandId}::${normalizeCode(code)}`;
}

function toSafeFileName(input: string) {
  const safe = input
    .trim()
    .replace(/[\\/:*?"<>|]+/g, '-')
    .replace(/\s+/g, '_')
    .replace(/-+/g, '-')
    .replace(/_+/g, '_');
  return safe || 'pattern';
}

function buildCanonicalDataset(): CanonicalDataset {
  const byId = new Map<number, CanonicalColorEntry>();
  const byBrandCode = new Map<string, number>();
  const byRgb = new Map<string, number>();

  for (const brand of BRAND_PALETTES) {
    for (const color of brand.colors) {
      const canonicalId = color.id;
      const rgb: [number, number, number] = [color.r, color.g, color.b];
      const code = color.code;
      const existing = byId.get(canonicalId);
      if (!existing) {
        byId.set(canonicalId, {
          canonicalId,
          rgb,
          hex: toHex(rgb),
          labels: {
            default: code,
            [brand.id]: code,
          },
        });
      } else {
        existing.labels[brand.id] = code;
        if (!existing.labels.default) existing.labels.default = code;
      }

      byBrandCode.set(brandCodeKey(brand.id, code), canonicalId);
      const rk = rgbKey(color.r, color.g, color.b);
      if (!byRgb.has(rk)) byRgb.set(rk, canonicalId);
    }
  }

  return {
    byId,
    byBrandCode,
    byRgb,
    ordered: Array.from(byId.values()),
  };
}

const CANONICAL_DATASET = buildCanonicalDataset();

function nearestCanonicalId(rgb: [number, number, number]) {
  let bestId = 0;
  let bestDist = Number.POSITIVE_INFINITY;

  for (const color of CANONICAL_DATASET.ordered) {
    const dr = color.rgb[0] - rgb[0];
    const dg = color.rgb[1] - rgb[1];
    const db = color.rgb[2] - rgb[2];
    const dist = dr * dr + dg * dg + db * db;
    if (dist < bestDist) {
      bestDist = dist;
      bestId = color.canonicalId;
    }
  }

  return bestId;
}

function normalizePatternName(patternName: string) {
  const trimmed = patternName.trim();
  return trimmed || '图纸';
}

function patternFileBaseName(patternName: string, width: number, height: number) {
  return `${toSafeFileName(patternName)}-${width}x${height}`;
}

function toBlob(canvas: HTMLCanvasElement, type: string) {
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (!blob) {
        reject(new Error(`导出 ${type} 失败。`));
        return;
      }
      resolve(blob);
    }, type);
  });
}

function resolveBrandForExport(
  pattern: Pick<Pattern, 'brandId' | 'colorSetSize'>,
  labelBrand: 'auto' | string,
) {
  const preferredBrand = labelBrand !== 'auto' ? labelBrand : pattern.brandId;
  const brand = preferredBrand ? getBrandPaletteById(preferredBrand) : undefined;
  return {
    preferredBrand,
    brandName: brand?.name ?? preferredBrand ?? '图纸',
  };
}

function createPrintSheetSubtitle(
  pattern: Pick<Pattern, 'width' | 'height' | 'colorSetSize'>,
) {
  const sizePart = `${pattern.width} x ${pattern.height}`;
  if (pattern.colorSetSize && pattern.colorSetSize > 0) {
    return `${sizePart}  |  色卡：${pattern.colorSetSize}`;
  }
  return sizePart;
}

function createPrintSheetCanvas(
  pattern: Pick<Pattern, 'width' | 'height' | 'palette' | 'indices' | 'rgba' | 'paletteCodes' | 'brandId' | 'colorSetSize'>,
  opts: { showAxis: boolean; showLabels: boolean; labelBrand: 'auto' | string },
) {
  const warnings: string[] = [];
  const { brandName } = resolveBrandForExport(pattern, opts.labelBrand);

  const longest = Math.max(1, pattern.width, pattern.height);
  const preferredCell = Math.max(28, Math.min(44, Math.floor(1500 / longest)));
  const cellCandidates = [preferredCell, Math.max(24, Math.floor(preferredCell * 0.85)), 20];
  const ratioCandidates = [2, 1.5, 1];

  const maxSide = 9000;
  const maxPixels = 40_000_000;

  for (const cellSize of cellCandidates) {
    const baseLayout = getPrintSheetLayout(pattern.width, pattern.height, {
      cellSize,
      showAxis: opts.showAxis,
      axisBothSides: true,
      showLegend: true,
    });

    for (const ratio of ratioCandidates) {
      const outW = Math.ceil(baseLayout.totalWidth * ratio);
      const outH = Math.ceil(baseLayout.totalHeight * ratio);
      if (outW > maxSide || outH > maxSide || outW * outH > maxPixels) continue;

      const canvas = document.createElement('canvas');
      canvas.width = outW;
      canvas.height = outH;
      const ctx = canvas.getContext('2d');
      if (!ctx) continue;

      if (ratio !== 2) {
        warnings.push(`导出清晰度已降级：像素倍率 ${ratio}。`);
      }
      if (cellSize !== preferredCell) {
        warnings.push(`导出版式已降级：格子大小 ${cellSize}。`);
      }

      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      drawPatternPrintSheetToCanvas(ctx, pattern, {
        cellSize,
        showLabels: opts.showLabels,
        showAxis: opts.showAxis,
        axisBothSides: true,
        showLegend: true,
        majorLineEvery: 10,
        headerTitle: pattern.colorSetSize ? `${brandName} (${pattern.colorSetSize})` : brandName,
        headerSubtitle: createPrintSheetSubtitle(pattern),
      });

      return { canvas, warnings };
    }
  }

  throw new Error('图纸尺寸过大，无法清晰导出，请减小尺寸后重试。');
}

async function chartToPngBlob(
  pattern: Pick<Pattern, 'width' | 'height' | 'palette' | 'indices' | 'rgba' | 'paletteCodes' | 'brandId' | 'colorSetSize'>,
  opts: { showAxis: boolean; showLabels: boolean; labelBrand: 'auto' | string },
) {
  const { canvas, warnings } = createPrintSheetCanvas(pattern, opts);
  const blob = await toBlob(canvas, 'image/png');
  return { blob, warnings };
}

function downloadBlob(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.click();
  URL.revokeObjectURL(url);
}

function rleEncode(ids: number[]): Array<[number, number]> {
  if (ids.length === 0) return [];
  const out: Array<[number, number]> = [];
  let current = ids[0];
  let run = 1;
  for (let i = 1; i < ids.length; i++) {
    if (ids[i] === current) {
      run += 1;
      continue;
    }
    out.push([current, run]);
    current = ids[i];
    run = 1;
  }
  out.push([current, run]);
  return out;
}

function rawEncode(ids: number[]): Array<[number, number]> {
  return ids.map((id) => [id, 1]);
}

function decodePixels(file: PatternExchangeFile) {
  const out: number[] = [];
  if (file.data.gridEncoding === 'raw') {
    for (const [colorId, run] of file.data.pixels) {
      for (let i = 0; i < Math.max(1, run); i++) out.push(colorId);
    }
    return out;
  }
  for (const [colorId, run] of file.data.pixels) {
    for (let i = 0; i < Math.max(1, run); i++) out.push(colorId);
  }
  return out;
}

function countByCanonicalIds(ids: number[]) {
  const out: Record<number, number> = {};
  for (const id of ids) {
    if (id <= 0) continue;
    out[id] = (out[id] ?? 0) + 1;
  }
  return out;
}

function pickLabel(
  labels: Record<string, string>,
  preferredBrand?: string,
) {
  if (preferredBrand && labels[preferredBrand]) return labels[preferredBrand];
  if (labels.default) return labels.default;
  const first = Object.values(labels).find((v) => v && v.trim());
  if (first) return first;
  return '';
}

function buildReadmeText(baseName: string) {
  return [
    'Beannies \u56fe\u7eb8\u5de5\u7a0b\u5305\u8bf4\u660e',
    '',
    `\u6587\u4ef6\u540d\uff1a${baseName}.zip`,
    '',
    '\u5305\u542b\u6587\u4ef6\uff1a',
    '- pattern.json\uff1a\u53ef\u7f16\u8f91\u5de5\u7a0b\u6570\u636e\uff08\u53ef\u518d\u6b21\u5bfc\u5165\uff09',
    '- preview.png\uff1a\u9ad8\u6e05\u56fe\u7eb8\u9884\u89c8\u56fe\uff08\u542b\u7f51\u683c\u3001\u5750\u6807\u3001\u8272\u53f7\u3001\u56fe\u4f8b\uff09',
    '- print.pdf\uff1aA4 \u6253\u5370\u7248\u56fe\u7eb8\uff08\u542b\u7f51\u683c\u3001\u5750\u6807\u3001\u8272\u53f7\u3001\u7528\u91cf\uff09',
    '- readme.txt\uff1a\u672c\u8bf4\u660e\u6587\u4ef6',
    '',
    '\u5bfc\u5165\u65b9\u5f0f\uff1a',
    '1. 打开「项目」页面',
    '2. 点击「导入图纸文件」',
    '3. \u9009\u62e9\u672c zip\uff08\u6216\u5176\u4e2d\u7684 pattern.json\uff09',
    '',
    '\u6ce8\u610f\uff1a',
    '- PNG/PDF \u4ec5\u7528\u4e8e\u67e5\u770b\u6216\u6253\u5370\uff0c\u4e0d\u80fd\u76f4\u63a5\u7f16\u8f91\u3002',
    '- \u5982\u9700\u7ee7\u7eed\u7f16\u8f91\uff0c\u8bf7\u5bfc\u5165 ZIP/JSON \u5de5\u7a0b\u6587\u4ef6\u3002',
  ].join('\n');
}
function resolveCanonicalFromPalette(
  paletteIndex: number,
  palette: Uint8Array,
  paletteCodes: string[] | undefined,
  brandId: string | undefined,
  warnings: string[],
) {
  const r = palette[paletteIndex * 3] ?? 0;
  const g = palette[paletteIndex * 3 + 1] ?? 0;
  const b = palette[paletteIndex * 3 + 2] ?? 0;
  const rgb: [number, number, number] = [r, g, b];
  const code = paletteCodes?.[paletteIndex];
  if (brandId && code) {
    const mapped = CANONICAL_DATASET.byBrandCode.get(brandCodeKey(brandId, code));
    if (mapped) return mapped;
  }

  const byRgb = CANONICAL_DATASET.byRgb.get(rgbKey(r, g, b));
  if (byRgb) return byRgb;

  const nearest = nearestCanonicalId(rgb);
  warnings.push(
    `调色板颜色 #${paletteIndex + 1} 使用了最近邻匹配（canonicalId=${nearest}）。`,
  );
  return nearest;
}

function buildPatternExchange(
  pattern: Pick<
    Pattern,
    'width' | 'height' | 'palette' | 'indices' | 'paletteCodes' | 'brandId' | 'colorSetSize'
  >,
  patternName: string,
  options: PatternExportAdvancedOptions,
) {
  const palette = toUint8Array(pattern.palette);
  const indices = toUint16Array(pattern.indices);
  if (!palette || !indices) {
    throw new Error('图纸缺少可编辑的索引数据。');
  }

  const paletteSize = Math.floor(palette.length / 3);
  const warnings: string[] = [];
  const canonicalByPalette = new Array<number>(paletteSize).fill(0);
  for (let i = 0; i < paletteSize; i++) {
    canonicalByPalette[i] = resolveCanonicalFromPalette(
      i,
      palette,
      pattern.paletteCodes,
      pattern.brandId,
      warnings,
    );
  }

  const canonicalGrid: number[] = new Array(indices.length).fill(0);
  for (let i = 0; i < indices.length; i++) {
    const pi = indices[i];
    canonicalGrid[i] = pi >= 0 && pi < paletteSize ? canonicalByPalette[pi] : 0;
  }

  const counts = countByCanonicalIds(canonicalGrid);
  const usedIds = Array.from(new Set(canonicalGrid.filter((id) => id > 0)));
  if (usedIds.length === 0 && paletteSize > 0) {
    usedIds.push(canonicalByPalette[0]);
    warnings.push('图纸没有有效着色像素，已为兼容性补充 1 个颜色快照。');
  }

  const preferredBrand =
    options.labelBrand !== 'auto'
      ? options.labelBrand
      : pattern.brandId;

  const colorsUsed: PatternColorUsed[] = usedIds
    .map((id) => {
      const canonical = CANONICAL_DATASET.byId.get(id);
      if (!canonical) return null;
      if (options.includeColorSnapshot) {
        return {
          canonicalId: id,
          hex: canonical.hex,
          rgb: canonical.rgb,
          labels: { ...canonical.labels },
        };
      }
      const labels: Record<string, string> = {};
      if (preferredBrand && canonical.labels[preferredBrand]) {
        labels[preferredBrand] = canonical.labels[preferredBrand];
      }
      if (canonical.labels.default) labels.default = canonical.labels.default;
      return {
        canonicalId: id,
        hex: canonical.hex,
        rgb: canonical.rgb,
        labels,
      };
    })
    .filter((row): row is PatternColorUsed => Boolean(row));

  const encodedPixels =
    options.gridEncoding === 'raw'
      ? rawEncode(canonicalGrid)
      : rleEncode(canonicalGrid);

  const out: PatternExchangeFile = {
    schema: PATTERN_EXCHANGE_SCHEMA,
    schemaVersion: PATTERN_EXCHANGE_SCHEMA_VERSION,
    createdAt: new Date().toISOString(),
    data: {
      name: normalizePatternName(patternName),
      width: pattern.width,
      height: pattern.height,
      gridEncoding: options.gridEncoding,
      pixels: encodedPixels,
      colorsUsed,
      legend: {
        preferredDisplayBrand: preferredBrand,
        colorSetSize: pattern.colorSetSize,
        countByColorId: Object.fromEntries(
          Object.entries(counts).map(([id, count]) => [id, Math.floor(count)]),
        ),
      },
    },
  };

  return { file: out, warnings };
}

export async function buildPatternExportBundle(params: {
  projectName: string;
  pattern: Pick<
    Pattern,
    | 'width'
    | 'height'
    | 'palette'
    | 'indices'
    | 'rgba'
    | 'paletteCodes'
    | 'brandId'
    | 'colorSetSize'
  >;
  options: PatternExportAdvancedOptions;
}) {
  const exchange = buildPatternExchange(params.pattern, params.projectName, params.options);
  const brandMeta = resolveBrandForExport(params.pattern, params.options.labelBrand);
  const chartPng = await chartToPngBlob(params.pattern, {
    showAxis: params.options.showAxis,
    showLabels: params.options.showLabels,
    labelBrand: params.options.labelBrand,
  });
  const printPngBytes = new Uint8Array(await chartPng.blob.arrayBuffer());
  const pdfBytes = await createPatternPrintPdf({
    patternName: exchange.file.data.name,
    brandName: brandMeta.brandName,
    colorSetSize: exchange.file.data.legend.colorSetSize,
    width: exchange.file.data.width,
    height: exchange.file.data.height,
    printSheetPng: printPngBytes,
    createdAtIso: exchange.file.createdAt,
  });

  const baseName = patternFileBaseName(
    exchange.file.data.name,
    exchange.file.data.width,
    exchange.file.data.height,
  );
  const zip = new JSZip();
  zip.file('pattern.json', JSON.stringify(exchange.file, null, 2));
  zip.file('preview.png', chartPng.blob);
  zip.file('print.pdf', pdfBytes);
  zip.file('readme.txt', buildReadmeText(baseName));

  const zipBlob = await zip.generateAsync({ type: 'blob' });
  return {
    zipBlob,
    fileName: `${baseName}.zip`,
    previewPngBlob: chartPng.blob,
    printPdfBytes: pdfBytes,
    exchangeFile: exchange.file,
    warnings: [...exchange.warnings, ...chartPng.warnings],
  };
}

export async function exportPatternPng(params: {
  projectName: string;
  pattern: Pick<Pattern, 'width' | 'height' | 'palette' | 'indices' | 'rgba' | 'paletteCodes' | 'brandId' | 'colorSetSize'>;
  options: Pick<PatternExportAdvancedOptions, 'showAxis' | 'showLabels' | 'labelBrand'>;
}) {
  const chartPng = await chartToPngBlob(params.pattern, {
    showAxis: params.options.showAxis,
    showLabels: params.options.showLabels,
    labelBrand: params.options.labelBrand,
  });
  const fileName = `${patternFileBaseName(params.projectName, params.pattern.width, params.pattern.height)}-preview.png`;
  downloadBlob(chartPng.blob, fileName);
  return chartPng.warnings;
}

export async function exportPatternPdf(params: {
  projectName: string;
  pattern: Pick<
    Pattern,
    | 'width'
    | 'height'
    | 'palette'
    | 'indices'
    | 'rgba'
    | 'paletteCodes'
    | 'brandId'
    | 'colorSetSize'
  >;
  options: PatternExportAdvancedOptions;
}) {
  const exchange = buildPatternExchange(params.pattern, params.projectName, params.options);
  const brandMeta = resolveBrandForExport(params.pattern, params.options.labelBrand);
  const printPng = await chartToPngBlob(params.pattern, {
    showAxis: params.options.showAxis,
    showLabels: params.options.showLabels,
    labelBrand: params.options.labelBrand,
  });
  const printPngBytes = new Uint8Array(await printPng.blob.arrayBuffer());
  const pdfBytes = await createPatternPrintPdf({
    patternName: exchange.file.data.name,
    brandName: brandMeta.brandName,
    colorSetSize: exchange.file.data.legend.colorSetSize,
    width: exchange.file.data.width,
    height: exchange.file.data.height,
    printSheetPng: printPngBytes,
    createdAtIso: exchange.file.createdAt,
  });
  const pdfArray = pdfBytes.slice(0);
  const pdfBuffer = pdfArray.buffer.slice(
    pdfArray.byteOffset,
    pdfArray.byteOffset + pdfArray.byteLength,
  );
  const blob = new Blob([pdfBuffer], { type: 'application/pdf' });
  const fileName = `${patternFileBaseName(params.projectName, params.pattern.width, params.pattern.height)}-print.pdf`;
  downloadBlob(blob, fileName);
  return [...exchange.warnings, ...printPng.warnings];
}

export async function exportPatternZip(params: {
  projectName: string;
  pattern: Pick<
    Pattern,
    | 'width'
    | 'height'
    | 'palette'
    | 'indices'
    | 'rgba'
    | 'paletteCodes'
    | 'brandId'
    | 'colorSetSize'
  >;
  options: PatternExportAdvancedOptions;
}) {
  const bundle = await buildPatternExportBundle(params);
  downloadBlob(bundle.zipBlob, bundle.fileName);
  return bundle.warnings;
}

function getColorFromImportedSnapshot(file: PatternExchangeFile, canonicalId: number) {
  return file.data.colorsUsed.find((c) => c.canonicalId === canonicalId);
}

function resolveImportedColor(
  file: PatternExchangeFile,
  canonicalId: number,
  warnings: string[],
): ResolvedPaletteColor {
  const fromSnapshot = getColorFromImportedSnapshot(file, canonicalId);
  if (fromSnapshot) {
    if (!CANONICAL_DATASET.byId.has(canonicalId)) {
      warnings.push(
        `颜色 ${canonicalId} 不在本地标准色库中，已用快照 RGB/HEX 还原。`,
      );
    }
    return {
      canonicalId,
      rgb: fromSnapshot.rgb,
      hex: fromSnapshot.hex,
      labels: { ...fromSnapshot.labels },
    };
  }

  const fromCanonical = CANONICAL_DATASET.byId.get(canonicalId);
  if (fromCanonical) {
    warnings.push(`颜色 ${canonicalId} 缺少快照，已用内置色库还原。`);
    return {
      canonicalId,
      rgb: fromCanonical.rgb,
      hex: fromCanonical.hex,
      labels: { ...fromCanonical.labels },
    };
  }

  warnings.push(
    `颜色 ${canonicalId} 未知且无快照，已替换为最近邻颜色。`,
  );
  const nearestId = nearestCanonicalId([127, 127, 127]);
  const fallback = CANONICAL_DATASET.byId.get(nearestId);
  if (!fallback) {
    return {
      canonicalId,
      rgb: [0, 0, 0],
      hex: '#000000',
      labels: { default: '#000000' },
    };
  }
  return {
    canonicalId,
    rgb: fallback.rgb,
    hex: fallback.hex,
    labels: { ...fallback.labels },
  };
}

function normalizeImportedBrandId(
  brandId: string | undefined,
  warnings: string[],
) {
  if (!brandId) return undefined;
  const normalized = brandId.trim();
  if (!normalized) return undefined;
  if (!getBrandPaletteById(normalized)) {
    warnings.push(`未知品牌标识 "${normalized}"，可能无法显示品牌色号。`);
    return undefined;
  }
  return normalized;
}

function normalizeImportedColorSetSize(
  colorSetSize: number | undefined,
  warnings: string[],
) {
  if (colorSetSize === undefined) return undefined;
  if (!COLOR_SET_SIZES.includes(colorSetSize)) {
    warnings.push(`色卡规格 ${colorSetSize} 不在标准范围内，已忽略。`);
    return undefined;
  }
  return colorSetSize;
}

export async function importPatternFile(file: File): Promise<PatternImportResult> {
  const lower = file.name.toLowerCase();
  if (lower.endsWith('.png') || lower.endsWith('.pdf')) {
    throw new PatternExchangeError(
      'non_editable',
      '该文件仅用于查看或打印，不能编辑。请导入 zip/json 工程文件。',
    );
  }

  let source: 'zip' | 'json' = 'json';
  let exchangeFile: PatternExchangeFile;

  if (lower.endsWith('.zip')) {
    source = 'zip';
    let zip: JSZip;
    try {
      zip = await JSZip.loadAsync(await file.arrayBuffer());
    } catch {
      throw new PatternExchangeError('invalid', 'ZIP 文件无效。');
    }

    const patternFileEntry = zip.file('pattern.json');
    if (!patternFileEntry) {
      throw new PatternExchangeError('invalid', 'ZIP 中缺少 pattern.json。');
    }
    const raw = await patternFileEntry.async('string');
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      throw new PatternExchangeError('invalid', 'pattern.json 不是有效的 JSON。');
    }
    exchangeFile = parsePatternExchangeFile(parsed);
  } else if (lower.endsWith('.json') || file.type.includes('json')) {
    source = 'json';
    let parsed: unknown;
    try {
      parsed = JSON.parse(await file.text());
    } catch {
      throw new PatternExchangeError('invalid', 'JSON 解析失败。');
    }
    exchangeFile = parsePatternExchangeFile(parsed);
  } else {
    throw new PatternExchangeError(
      'unsupported',
      '不支持的文件类型，请导入 .zip 或 .json 工程文件。',
    );
  }

  const warnings: string[] = [];
  const preferredBrand = normalizeImportedBrandId(
    exchangeFile.data.legend.preferredDisplayBrand,
    warnings,
  );
  const colorSetSize = normalizeImportedColorSetSize(
    exchangeFile.data.legend.colorSetSize,
    warnings,
  );

  const decodedCanonicalIds = decodePixels(exchangeFile);
  const canonicalToPaletteIndex = new Map<number, number>();
  const paletteRows: Array<{ rgb: [number, number, number]; code: string }> = [];

  function ensurePalette(canonicalId: number) {
    const existing = canonicalToPaletteIndex.get(canonicalId);
    if (existing !== undefined) return existing;

    const resolved = resolveImportedColor(exchangeFile, canonicalId, warnings);
    const code = pickLabel(resolved.labels, preferredBrand) || resolved.hex;
    const next = paletteRows.length;
    canonicalToPaletteIndex.set(canonicalId, next);
    paletteRows.push({ rgb: resolved.rgb, code });
    return next;
  }

  const indices = new Uint16Array(decodedCanonicalIds.length);
  indices.fill(BLANK_INDEX);
  for (let i = 0; i < decodedCanonicalIds.length; i++) {
    const canonicalId = decodedCanonicalIds[i];
    if (!Number.isFinite(canonicalId) || canonicalId <= 0) {
      indices[i] = BLANK_INDEX;
      continue;
    }
    const paletteIndex = ensurePalette(canonicalId);
    indices[i] = paletteIndex;
  }

  const palette = new Uint8Array(paletteRows.length * 3);
  const paletteCodes: string[] = new Array(paletteRows.length);
  for (let i = 0; i < paletteRows.length; i++) {
    const row = paletteRows[i];
    palette[i * 3] = row.rgb[0];
    palette[i * 3 + 1] = row.rgb[1];
    palette[i * 3 + 2] = row.rgb[2];
    paletteCodes[i] = row.code;
  }

  const counts = computeCounts(palette, indices, paletteCodes);

  return {
    projectName: normalizePatternName(exchangeFile.data.name),
    width: exchangeFile.data.width,
    height: exchangeFile.data.height,
    palette,
    indices,
    paletteCodes,
    counts,
    brandId: preferredBrand,
    colorSetSize,
    warnings,
    source,
  };
}

