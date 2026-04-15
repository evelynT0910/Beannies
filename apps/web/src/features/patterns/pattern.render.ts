import type { Pattern } from '@/services/db/db';

export type ChartLayout = {
  cellSize: number;
  axisSize: number;
  outerPadding: number;
  gridLeft: number;
  gridTop: number;
  totalWidth: number;
  totalHeight: number;
};

export type PrintSheetLayout = {
  cellSize: number;
  outerPadding: number;
  headerHeight: number;
  axisBand: number;
  showAxis: boolean;
  axisBothSides: boolean;
  showLegend: boolean;
  gridLeft: number;
  gridTop: number;
  gridWidth: number;
  gridHeight: number;
  topAxisY: number;
  bottomAxisY: number;
  leftAxisX: number;
  rightAxisX: number;
  legendTop: number;
  legendWidth: number;
  legendHeight: number;
  totalWidth: number;
  totalHeight: number;
};

export function toUint8Array(data: unknown): Uint8Array | undefined {
  if (!data) return undefined;
  if (data instanceof Uint8Array) return data;
  if (data instanceof Uint8ClampedArray) return new Uint8Array(data);
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  if (Array.isArray(data)) return Uint8Array.from(data);
  return undefined;
}

export function toUint16Array(data: unknown): Uint16Array | undefined {
  if (!data) return undefined;
  if (data instanceof Uint16Array) return data;
  if (data instanceof ArrayBuffer) return new Uint16Array(data);
  if (Array.isArray(data)) return Uint16Array.from(data);
  return undefined;
}

export function toUint8ClampedArray(data: unknown): Uint8ClampedArray | undefined {
  if (!data) return undefined;
  if (data instanceof Uint8ClampedArray) return data;
  if (data instanceof Uint8Array) return new Uint8ClampedArray(data);
  if (data instanceof ArrayBuffer) return new Uint8ClampedArray(data);
  if (Array.isArray(data)) return Uint8ClampedArray.from(data);
  return undefined;
}

function rgbToHex(r: number, g: number, b: number) {
  const to2 = (x: number) => x.toString(16).padStart(2, '0');
  return `#${to2(r)}${to2(g)}${to2(b)}`.toUpperCase();
}

function getPaletteColor(palette: Uint8Array, paletteIndex: number) {
  return {
    r: palette[paletteIndex * 3] ?? 0,
    g: palette[paletteIndex * 3 + 1] ?? 0,
    b: palette[paletteIndex * 3 + 2] ?? 0,
  };
}

function getTextColor(r: number, g: number, b: number) {
  const luma = 0.299 * r + 0.587 * g + 0.114 * b;
  return luma >= 146 ? '#111111' : '#FFFFFF';
}

function clampInt(v: number, min: number, max: number) {
  if (!Number.isFinite(v)) return min;
  return Math.max(min, Math.min(max, Math.floor(v)));
}

export function getChartLayout(
  width: number,
  height: number,
  cellSize: number,
  axisSize = 28,
  outerPadding = 12,
): ChartLayout {
  const gridLeft = outerPadding + axisSize;
  const gridTop = outerPadding + axisSize;
  return {
    cellSize,
    axisSize,
    outerPadding,
    gridLeft,
    gridTop,
    totalWidth: outerPadding * 2 + axisSize + width * cellSize,
    totalHeight: outerPadding * 2 + axisSize + height * cellSize,
  };
}

export function suggestChartCellSize(
  width: number,
  height: number,
  target = 620,
  min = 8,
  max = 24,
) {
  const longest = Math.max(1, width, height);
  const size = Math.floor(target / longest);
  return Math.max(min, Math.min(max, size));
}

export function drawPatternToCanvas(
  ctx: CanvasRenderingContext2D,
  pattern: Pick<Pattern, 'width' | 'height' | 'palette' | 'indices' | 'rgba'>,
) {
  const w = pattern.width;
  const h = pattern.height;

  const imgData = ctx.createImageData(w, h);

  const pal = toUint8Array(pattern.palette);
  const idx = toUint16Array(pattern.indices);

  if (pal && idx && pal.length >= 3 && idx.length >= w * h) {
    const paletteSize = Math.floor(pal.length / 3);
    for (let i = 0; i < w * h; i++) {
      const pi = idx[i];
      const base = i * 4;

      if (pi >= 0 && pi < paletteSize) {
        const c = getPaletteColor(pal, pi);
        imgData.data[base] = c.r;
        imgData.data[base + 1] = c.g;
        imgData.data[base + 2] = c.b;
      } else {
        // Blank/transparent cells (e.g. 0xFFFF) render as white in previews.
        imgData.data[base] = 255;
        imgData.data[base + 1] = 255;
        imgData.data[base + 2] = 255;
      }
      imgData.data[base + 3] = 255;
    }
    ctx.putImageData(imgData, 0, 0);
    return;
  }

  const rgba = toUint8ClampedArray(pattern.rgba);
  if (rgba && rgba.length > 0) {
    const len = Math.min(imgData.data.length, rgba.length);
    imgData.data.set(rgba.subarray(0, len));
    ctx.putImageData(imgData, 0, 0);
    return;
  }

  ctx.clearRect(0, 0, w, h);
}

export function getPaletteHex(pattern: Pick<Pattern, 'palette'>): string[] {
  const pal = toUint8Array(pattern.palette);
  if (!pal || pal.length < 3) return [];

  const k = Math.floor(pal.length / 3);
  const out: string[] = [];
  for (let i = 0; i < k; i++) {
    const c = getPaletteColor(pal, i);
    out.push(rgbToHex(c.r, c.g, c.b));
  }
  return out;
}

export function getPaletteLabels(pattern: Pick<Pattern, 'palette' | 'paletteCodes'>) {
  const pal = toUint8Array(pattern.palette);
  if (!pal || pal.length < 3) return [];

  const k = Math.floor(pal.length / 3);
  const labels = pattern.paletteCodes ?? [];
  return new Array(k).fill(0).map((_, i) => labels[i] ?? `#${i + 1}`);
}

export function computeCountsFromPattern(
  pattern: Pick<Pattern, 'palette' | 'indices' | 'paletteCodes'>,
) {
  const pal = toUint8Array(pattern.palette);
  const idx = toUint16Array(pattern.indices);
  if (!pal || !idx) return {};

  const labels = getPaletteLabels(pattern);
  const k = Math.floor(pal.length / 3);
  const counts: Record<string, number> = {};

  for (let i = 0; i < idx.length; i++) {
    const pi = idx[i];
    if (pi >= k) continue;
    const label = labels[pi] ?? `#${pi + 1}`;
    counts[label] = (counts[label] ?? 0) + 1;
  }
  return counts;
}

export function computeCounts(palette: Uint8Array, indices: Uint16Array, paletteCodes?: string[]) {
  const k = Math.floor(palette.length / 3);
  const counts: Record<string, number> = {};

  for (let i = 0; i < indices.length; i++) {
    const pi = indices[i];
    if (pi >= k) continue;

    const key = paletteCodes?.[pi] ?? rgbToHex(palette[pi * 3], palette[pi * 3 + 1], palette[pi * 3 + 2]);
    counts[key] = (counts[key] ?? 0) + 1;
  }

  return counts;
}

export function drawPatternChartToCanvas(
  ctx: CanvasRenderingContext2D,
  pattern: Pick<Pattern, 'width' | 'height' | 'palette' | 'indices' | 'rgba' | 'paletteCodes'>,
  opts?: { cellSize?: number; axisSize?: number; showLabels?: boolean; showAxis?: boolean },
) {
  const w = pattern.width;
  const h = pattern.height;

  const cellSize = opts?.cellSize ?? 16;
  const showAxis = opts?.showAxis ?? true;
  const axisSize = showAxis ? opts?.axisSize ?? 28 : 0;
  const showLabels = opts?.showLabels ?? true;

  const layout = getChartLayout(w, h, cellSize, axisSize);
  const pal = toUint8Array(pattern.palette);
  const idx = toUint16Array(pattern.indices);
  const rgba = toUint8ClampedArray(pattern.rgba);
  const labels = getPaletteLabels({ palette: pal, paletteCodes: pattern.paletteCodes });

  ctx.clearRect(0, 0, layout.totalWidth, layout.totalHeight);
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, layout.totalWidth, layout.totalHeight);

  if (showAxis && axisSize > 0) {
    ctx.fillStyle = '#F7F7F7';
    ctx.fillRect(layout.gridLeft, layout.outerPadding, w * cellSize, axisSize);
    ctx.fillRect(layout.outerPadding, layout.gridTop, axisSize, h * cellSize);

    ctx.font = `${Math.max(9, Math.round(cellSize * 0.42))}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#111111';

    for (let x = 0; x < w; x++) {
      const cx = layout.gridLeft + x * cellSize + cellSize / 2;
      ctx.fillText(String(x + 1), cx, layout.outerPadding + axisSize / 2);
    }

    for (let y = 0; y < h; y++) {
      const cy = layout.gridTop + y * cellSize + cellSize / 2;
      ctx.fillText(String(y + 1), layout.outerPadding + axisSize / 2, cy);
    }
  }

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      let r = 255;
      let g = 255;
      let b = 255;
      let label = '';

      if (pal && idx && idx.length >= w * h) {
        const pi = idx[i] ?? 0;
        const paletteSize = Math.floor(pal.length / 3);
        if (pi >= 0 && pi < paletteSize) {
          const c = getPaletteColor(pal, pi);
          r = c.r;
          g = c.g;
          b = c.b;
          label = labels[pi] ?? `#${pi + 1}`;
        } else {
          r = 255;
          g = 255;
          b = 255;
          label = '';
        }
      } else if (rgba && rgba.length >= w * h * 4) {
        const base = i * 4;
        r = rgba[base] ?? 255;
        g = rgba[base + 1] ?? 255;
        b = rgba[base + 2] ?? 255;
      }

      const left = layout.gridLeft + x * cellSize;
      const top = layout.gridTop + y * cellSize;

      ctx.fillStyle = rgbToHex(r, g, b);
      ctx.fillRect(left, top, cellSize, cellSize);

      if (showLabels && label && cellSize >= 10) {
        ctx.fillStyle = getTextColor(r, g, b);
        const maxWidth = cellSize * 0.82;
        let fontSize = Math.max(5, cellSize * 0.4);
        ctx.font = `${fontSize}px sans-serif`;
        const measured = ctx.measureText(label).width;
        if (measured > maxWidth && measured > 0) {
          fontSize = Math.max(5, fontSize * (maxWidth / measured));
        }
        ctx.font = `${fontSize.toFixed(1)}px sans-serif`;
        ctx.fillText(label, left + cellSize / 2, top + cellSize / 2);
      }
    }
  }

  for (let x = 0; x <= w; x++) {
    const xPos = layout.gridLeft + x * cellSize + 0.5;
    const heavy = x > 0 && x % 10 === 0;
    ctx.beginPath();
    ctx.strokeStyle = heavy ? '#FACC15' : '#000000';
    ctx.lineWidth = heavy ? 1.8 : 1;
    ctx.moveTo(xPos, layout.gridTop);
    ctx.lineTo(xPos, layout.gridTop + h * cellSize);
    ctx.stroke();
  }

  for (let y = 0; y <= h; y++) {
    const yPos = layout.gridTop + y * cellSize + 0.5;
    const heavy = y > 0 && y % 10 === 0;
    ctx.beginPath();
    ctx.strokeStyle = heavy ? '#FACC15' : '#000000';
    ctx.lineWidth = heavy ? 1.8 : 1;
    ctx.moveTo(layout.gridLeft, yPos);
    ctx.lineTo(layout.gridLeft + w * cellSize, yPos);
    ctx.stroke();
  }
}

export function getPrintSheetLayout(
  width: number,
  height: number,
  opts?: {
    cellSize?: number;
    showAxis?: boolean;
    axisBothSides?: boolean;
    showLegend?: boolean;
    outerPadding?: number;
    headerHeight?: number;
    axisBand?: number;
    legendHeight?: number;
  },
): PrintSheetLayout {
  const cellSize = clampInt(opts?.cellSize ?? 28, 8, 96);
  const showAxis = opts?.showAxis ?? true;
  const axisBothSides = opts?.axisBothSides ?? true;
  const showLegend = opts?.showLegend ?? true;
  const outerPadding = clampInt(opts?.outerPadding ?? 12, 0, 48);
  const headerHeight = clampInt(opts?.headerHeight ?? 48, 24, 120);
  const axisBand = showAxis ? clampInt(opts?.axisBand ?? 34, 20, 80) : 0;
  const legendHeight = showLegend ? clampInt(opts?.legendHeight ?? 86, 36, 4096) : 0;

  const leftAxis = showAxis ? axisBand : 0;
  const rightAxis = showAxis && axisBothSides ? axisBand : 0;
  const topAxis = showAxis ? axisBand : 0;
  const bottomAxis = showAxis && axisBothSides ? axisBand : 0;

  const gridWidth = width * cellSize;
  const gridHeight = height * cellSize;

  const gridLeft = outerPadding + leftAxis;
  const gridTop = outerPadding + headerHeight + topAxis;
  const topAxisY = outerPadding + headerHeight;
  const bottomAxisY = gridTop + gridHeight;
  const leftAxisX = outerPadding;
  const rightAxisX = gridLeft + gridWidth;
  const legendTop = bottomAxisY + bottomAxis + 8;
  const legendWidth = leftAxis + gridWidth + rightAxis;

  const totalWidth = outerPadding * 2 + leftAxis + gridWidth + rightAxis;
  const totalHeight =
    outerPadding +
    headerHeight +
    topAxis +
    gridHeight +
    bottomAxis +
    (showLegend ? legendHeight : 0) +
    outerPadding;

  return {
    cellSize,
    outerPadding,
    headerHeight,
    axisBand,
    showAxis,
    axisBothSides,
    showLegend,
    gridLeft,
    gridTop,
    gridWidth,
    gridHeight,
    topAxisY,
    bottomAxisY,
    leftAxisX,
    rightAxisX,
    legendTop,
    legendWidth,
    legendHeight,
    totalWidth,
    totalHeight,
  };
}

function trimLabelForCell(label: string, maxChars = 4) {
  const t = label.trim();
  if (t.length <= maxChars) return t;
  return t.slice(0, maxChars);
}

export function drawPatternPrintSheetToCanvas(
  ctx: CanvasRenderingContext2D,
  pattern: Pick<Pattern, 'width' | 'height' | 'palette' | 'indices' | 'rgba' | 'paletteCodes'>,
  opts?: {
    cellSize?: number;
    showLabels?: boolean;
    showAxis?: boolean;
    axisBothSides?: boolean;
    showLegend?: boolean;
    majorLineEvery?: number;
    headerTitle?: string;
    headerSubtitle?: string;
    legendMaxItems?: number;
  },
) {
  const w = Math.max(1, pattern.width);
  const h = Math.max(1, pattern.height);
  const showLabels = opts?.showLabels ?? true;
  const majorEvery = clampInt(opts?.majorLineEvery ?? 10, 2, 20);
  const showLegend = opts?.showLegend ?? true;
  const legendMaxItems =
    opts?.legendMaxItems === undefined
      ? Number.POSITIVE_INFINITY
      : clampInt(opts.legendMaxItems, 1, 2000);

  const pal = toUint8Array(pattern.palette);
  const idx = toUint16Array(pattern.indices);
  const rgba = toUint8ClampedArray(pattern.rgba);
  const labels = getPaletteLabels({ palette: pal, paletteCodes: pattern.paletteCodes });
  const paletteSize = pal ? Math.floor(pal.length / 3) : 0;
  const cellSize = opts?.cellSize ?? 28;
  const showAxis = opts?.showAxis ?? true;
  const axisBothSides = opts?.axisBothSides ?? true;

  // Pre-compute counts to size the legend area so all legend rows can be rendered.
  const counts: Record<string, number> = {};
  const colorByLabel: Record<string, string> = {};
  if (pal && idx && idx.length >= w * h) {
    for (let i = 0; i < w * h; i++) {
      const pi = idx[i] ?? 0xffff;
      if (pi < 0 || pi >= paletteSize) continue;
      const c = getPaletteColor(pal, pi);
      const label = labels[pi] ?? `#${pi + 1}`;
      counts[label] = (counts[label] ?? 0) + 1;
      if (!colorByLabel[label]) colorByLabel[label] = rgbToHex(c.r, c.g, c.b);
    }
  }

  const allLegendRows = Object.entries(counts).sort((a, b) => b[1] - a[1]);
  const legendRows = Number.isFinite(legendMaxItems)
    ? allLegendRows.slice(0, legendMaxItems)
    : allLegendRows;

  const probeLayout = getPrintSheetLayout(w, h, {
    cellSize,
    showAxis,
    axisBothSides,
    showLegend,
  });
  const legendItemWidth = 168;
  const legendItemHeight = 34;
  const legendItemsPerRow = Math.max(
    1,
    Math.floor(Math.max(1, probeLayout.legendWidth - 20) / legendItemWidth),
  );
  const legendRowsNeeded =
    showLegend && legendRows.length > 0
      ? Math.ceil(legendRows.length / legendItemsPerRow)
      : 1;
  const dynamicLegendHeight = showLegend
    ? Math.max(86, legendRowsNeeded * legendItemHeight + 16)
    : 0;

  const layout = getPrintSheetLayout(w, h, {
    cellSize,
    showAxis,
    axisBothSides,
    showLegend,
    legendHeight: dynamicLegendHeight,
  });

  ctx.clearRect(0, 0, layout.totalWidth, layout.totalHeight);
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, layout.totalWidth, layout.totalHeight);
  ctx.imageSmoothingEnabled = false;

  const title = opts?.headerTitle?.trim() || '图纸';
  const subTitle =
    opts?.headerSubtitle?.trim() ||
    `${w} x ${h}  |  颜色数：${paletteSize}`;
  const titleX = layout.outerPadding;
  const titleY = layout.outerPadding + layout.headerHeight - 18;
  ctx.fillStyle = '#222222';
  ctx.font = '700 28px sans-serif';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillText(title, titleX, titleY);
  ctx.font = '500 14px sans-serif';
  ctx.fillStyle = '#4B5563';
  ctx.fillText(subTitle, titleX, titleY + 16);

  if (layout.showAxis && layout.axisBand > 0) {
    ctx.fillStyle = '#ECF4FF';
    ctx.fillRect(layout.gridLeft, layout.topAxisY, layout.gridWidth, layout.axisBand);
    if (layout.axisBothSides) {
      ctx.fillRect(layout.gridLeft, layout.bottomAxisY, layout.gridWidth, layout.axisBand);
    }
    ctx.fillRect(layout.leftAxisX, layout.gridTop, layout.axisBand, layout.gridHeight);
    if (layout.axisBothSides) {
      ctx.fillRect(layout.rightAxisX, layout.gridTop, layout.axisBand, layout.gridHeight);
    }

    const axisFont = Math.max(13, Math.round(layout.cellSize * 0.6));
    ctx.font = `700 ${axisFont}px sans-serif`;
    ctx.fillStyle = '#111827';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    for (let x = 0; x < w; x++) {
      const cx = layout.gridLeft + x * layout.cellSize + layout.cellSize / 2;
      const t = String(x + 1);
      ctx.fillText(t, cx, layout.topAxisY + layout.axisBand / 2);
      if (layout.axisBothSides) {
        ctx.fillText(t, cx, layout.bottomAxisY + layout.axisBand / 2);
      }
    }

    for (let y = 0; y < h; y++) {
      const cy = layout.gridTop + y * layout.cellSize + layout.cellSize / 2;
      const t = String(y + 1);
      ctx.fillText(t, layout.leftAxisX + layout.axisBand / 2, cy);
      if (layout.axisBothSides) {
        ctx.fillText(t, layout.rightAxisX + layout.axisBand / 2, cy);
      }
    }
  }

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      let r = 255;
      let g = 255;
      let b = 255;
      let label = '';

      if (pal && idx && idx.length >= w * h) {
        const pi = idx[i] ?? 0xffff;
        if (pi >= 0 && pi < paletteSize) {
          const c = getPaletteColor(pal, pi);
          r = c.r;
          g = c.g;
          b = c.b;
          label = labels[pi] ?? `#${pi + 1}`;
        }
      } else if (rgba && rgba.length >= w * h * 4) {
        const base = i * 4;
        r = rgba[base] ?? 255;
        g = rgba[base + 1] ?? 255;
        b = rgba[base + 2] ?? 255;
      }

      const left = layout.gridLeft + x * layout.cellSize;
      const top = layout.gridTop + y * layout.cellSize;
      const hex = rgbToHex(r, g, b);

      ctx.fillStyle = hex;
      ctx.fillRect(left, top, layout.cellSize, layout.cellSize);

      if (showLabels && label && layout.cellSize >= 12) {
        const displayLabel = trimLabelForCell(label, layout.cellSize >= 24 ? 4 : 3);
        ctx.fillStyle = getTextColor(r, g, b);
        let fontSize = Math.max(8, Math.floor(layout.cellSize * 0.43));
        ctx.font = `500 ${fontSize}px sans-serif`;
        const maxWidth = layout.cellSize * 0.9;
        const measured = ctx.measureText(displayLabel).width;
        if (measured > maxWidth && measured > 0) {
          fontSize = Math.max(7, Math.floor(fontSize * (maxWidth / measured)));
        }
        ctx.font = `500 ${fontSize}px sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(displayLabel, left + layout.cellSize / 2, top + layout.cellSize / 2);
      }
    }
  }

  for (let x = 0; x <= w; x++) {
    const xPos = layout.gridLeft + x * layout.cellSize + 0.5;
    const heavy = x > 0 && x % majorEvery === 0;
    ctx.beginPath();
    ctx.strokeStyle = heavy ? '#4B5563' : '#BFC7D2';
    ctx.lineWidth = heavy ? 1.8 : 1;
    ctx.moveTo(xPos, layout.gridTop);
    ctx.lineTo(xPos, layout.gridTop + layout.gridHeight);
    ctx.stroke();
  }

  for (let y = 0; y <= h; y++) {
    const yPos = layout.gridTop + y * layout.cellSize + 0.5;
    const heavy = y > 0 && y % majorEvery === 0;
    ctx.beginPath();
    ctx.strokeStyle = heavy ? '#4B5563' : '#BFC7D2';
    ctx.lineWidth = heavy ? 1.8 : 1;
    ctx.moveTo(layout.gridLeft, yPos);
    ctx.lineTo(layout.gridLeft + layout.gridWidth, yPos);
    ctx.stroke();
  }

  if (!layout.showLegend || layout.legendHeight <= 0) return;

  ctx.fillStyle = '#F8FAFC';
  ctx.fillRect(
    layout.outerPadding,
    layout.legendTop,
    layout.legendWidth,
    layout.legendHeight - 2,
  );
  ctx.strokeStyle = '#D1D5DB';
  ctx.lineWidth = 1;
  ctx.strokeRect(
    layout.outerPadding + 0.5,
    layout.legendTop + 0.5,
    layout.legendWidth - 1,
    layout.legendHeight - 3,
  );

  if (legendRows.length === 0) {
    ctx.fillStyle = '#6B7280';
    ctx.font = '14px sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText('暂无用量统计。', layout.outerPadding + 12, layout.legendTop + 22);
    return;
  }

  const contentWidth = layout.legendWidth - 16;
  const itemWidth = legendItemWidth;
  const itemsPerRow = Math.max(1, Math.floor(contentWidth / itemWidth));
  const itemHeight = legendItemHeight;
  const swatchSize = 22;

  for (let i = 0; i < legendRows.length; i++) {
    const row = Math.floor(i / itemsPerRow);
    const col = i % itemsPerRow;
    const x = layout.outerPadding + 8 + col * itemWidth;
    const y = layout.legendTop + 8 + row * itemHeight;
    const label = legendRows[i][0];
    const cnt = legendRows[i][1];
    const swatch = colorByLabel[label] ?? '#FFFFFF';

    ctx.fillStyle = swatch;
    ctx.fillRect(x, y, swatchSize, swatchSize);
    ctx.strokeStyle = '#374151';
    ctx.lineWidth = 0.8;
    ctx.strokeRect(x + 0.5, y + 0.5, swatchSize - 1, swatchSize - 1);

    ctx.fillStyle = '#111827';
    ctx.font = '600 14px sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    const itemText = `${label} (${cnt})`;
    ctx.fillText(itemText, x + swatchSize + 8, y + swatchSize / 2 + 0.5);
  }
}
