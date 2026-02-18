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
    for (let i = 0; i < w * h; i++) {
      const pi = idx[i];
      const c = getPaletteColor(pal, pi);

      const base = i * 4;
      imgData.data[base] = c.r;
      imgData.data[base + 1] = c.g;
      imgData.data[base + 2] = c.b;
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
  opts?: { cellSize?: number; axisSize?: number; showLabels?: boolean },
) {
  const w = pattern.width;
  const h = pattern.height;

  const cellSize = opts?.cellSize ?? 16;
  const axisSize = opts?.axisSize ?? 28;
  const showLabels = opts?.showLabels ?? true;

  const layout = getChartLayout(w, h, cellSize, axisSize);
  const pal = toUint8Array(pattern.palette);
  const idx = toUint16Array(pattern.indices);
  const rgba = toUint8ClampedArray(pattern.rgba);
  const labels = getPaletteLabels({ palette: pal, paletteCodes: pattern.paletteCodes });

  ctx.clearRect(0, 0, layout.totalWidth, layout.totalHeight);
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, layout.totalWidth, layout.totalHeight);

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
