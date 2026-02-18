import type { BrandColor } from '@/lib/color/brandPalettes';

type RGB = { r: number; g: number; b: number };
type Lab = { l: number; a: number; b: number };

function clampInt(v: number, min: number, max: number) {
  return Math.max(min, Math.min(max, v | 0));
}

function srgbToLinear(v: number) {
  const x = clampInt(v, 0, 255) / 255;
  if (x <= 0.04045) return x / 12.92;
  return ((x + 0.055) / 1.055) ** 2.4;
}

function rgbToLab(rgb: RGB): Lab {
  const r = srgbToLinear(rgb.r);
  const g = srgbToLinear(rgb.g);
  const b = srgbToLinear(rgb.b);

  // sRGB D65 -> XYZ
  const x = r * 0.4124564 + g * 0.3575761 + b * 0.1804375;
  const y = r * 0.2126729 + g * 0.7151522 + b * 0.072175;
  const z = r * 0.0193339 + g * 0.119192 + b * 0.9503041;

  // D65 reference white
  const xn = 0.95047;
  const yn = 1.0;
  const zn = 1.08883;

  const fx = xyzPivot(x / xn);
  const fy = xyzPivot(y / yn);
  const fz = xyzPivot(z / zn);

  return {
    l: 116 * fy - 16,
    a: 500 * (fx - fy),
    b: 200 * (fy - fz),
  };
}

function xyzPivot(v: number) {
  const eps = 216 / 24389;
  const kappa = 24389 / 27;
  if (v > eps) return Math.cbrt(v);
  return (kappa * v + 16) / 116;
}

function labDist2(a: Lab, b: Lab) {
  const dl = a.l - b.l;
  const da = a.a - b.a;
  const db = a.b - b.b;
  return dl * dl + da * da + db * db;
}

function lumaFromRgb(r: number, g: number, b: number) {
  return 0.299 * r + 0.587 * g + 0.114 * b;
}

function buildEdgeMask(params: {
  rgba: Uint8ClampedArray;
  width: number;
  height: number;
  alphaThreshold: number;
  edgeThreshold: number;
}) {
  const { rgba, width, height, alphaThreshold, edgeThreshold } = params;
  const totalPx = width * height;
  const luma = new Float32Array(totalPx);
  const edgeMask = new Uint8Array(totalPx);

  for (let i = 0; i < totalPx; i++) {
    const base = i * 4;
    const a = rgba[base + 3];
    if (a < alphaThreshold) continue;
    luma[i] = lumaFromRgb(rgba[base], rgba[base + 1], rgba[base + 2]);
  }

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const base = i * 4;
      if (rgba[base + 3] < alphaThreshold) continue;

      const xl = x > 0 ? x - 1 : x;
      const xr = x + 1 < width ? x + 1 : x;
      const yu = y > 0 ? y - 1 : y;
      const yd = y + 1 < height ? y + 1 : y;

      const gx = Math.abs(luma[y * width + xr] - luma[y * width + xl]);
      const gy = Math.abs(luma[yd * width + x] - luma[yu * width + x]);
      const grad = gx + gy;

      if (grad >= edgeThreshold) edgeMask[i] = 1;
    }
  }

  return edgeMask;
}

function dilateMask(mask: Uint8Array, width: number, height: number, steps: number) {
  if (steps <= 0) return mask;
  let curr = new Uint8Array(mask);
  let next = new Uint8Array(mask.length);

  for (let s = 0; s < steps; s++) {
    next.set(curr);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = y * width + x;
        if (curr[i]) {
          const up = y > 0 ? i - width : -1;
          const down = y + 1 < height ? i + width : -1;
          const left = x > 0 ? i - 1 : -1;
          const right = x + 1 < width ? i + 1 : -1;
          if (up >= 0) next[up] = 1;
          if (down >= 0) next[down] = 1;
          if (left >= 0) next[left] = 1;
          if (right >= 0) next[right] = 1;
        }
      }
    }
    const tmp = curr;
    curr = next;
    next = tmp;
  }

  return curr;
}

function denoiseRgbByMask(params: {
  rgba: Uint8ClampedArray;
  width: number;
  height: number;
  alphaThreshold: number;
  protectedMask: Uint8Array;
  passes: number;
}) {
  const { rgba, width, height, alphaThreshold, protectedMask } = params;
  const passes = clampInt(params.passes, 0, 3);
  const totalPx = width * height;
  const out = new Float32Array(totalPx * 3);
  const tmp = new Float32Array(totalPx * 3);

  for (let i = 0; i < totalPx; i++) {
    const base = i * 4;
    out[i * 3] = rgba[base];
    out[i * 3 + 1] = rgba[base + 1];
    out[i * 3 + 2] = rgba[base + 2];
  }
  if (passes === 0) return out;

  const neighbors = [
    [-1, -1], [0, -1], [1, -1],
    [-1, 0], [0, 0], [1, 0],
    [-1, 1], [0, 1], [1, 1],
  ] as const;

  for (let pass = 0; pass < passes; pass++) {
    tmp.set(out);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = y * width + x;
        const base = i * 4;
        if (rgba[base + 3] < alphaThreshold) continue;
        if (protectedMask[i]) continue;

        let sr = 0;
        let sg = 0;
        let sb = 0;
        let c = 0;

        for (let n = 0; n < neighbors.length; n++) {
          const nx = x + neighbors[n][0];
          const ny = y + neighbors[n][1];
          if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
          const ni = ny * width + nx;
          const nBase = ni * 4;
          if (rgba[nBase + 3] < alphaThreshold) continue;

          sr += out[ni * 3];
          sg += out[ni * 3 + 1];
          sb += out[ni * 3 + 2];
          c++;
        }

        if (c > 0) {
          tmp[i * 3] = sr / c;
          tmp[i * 3 + 1] = sg / c;
          tmp[i * 3 + 2] = sb / c;
        }
      }
    }
    out.set(tmp);
  }

  return out;
}

function cleanupIsolatedPixels(params: {
  indices: Uint16Array;
  width: number;
  height: number;
  rgba: Uint8ClampedArray;
  alphaThreshold: number;
  protectedMask: Uint8Array;
  passes: number;
  minSupport: number;
}) {
  const {
    indices,
    width,
    height,
    rgba,
    alphaThreshold,
    protectedMask,
  } = params;
  const passes = clampInt(params.passes, 0, 3);
  const minSupport = clampInt(params.minSupport, 2, 8);
  if (passes <= 0 || width < 3 || height < 3) return;

  let curr = new Uint16Array(indices);
  let next = new Uint16Array(indices.length);

  for (let pass = 0; pass < passes; pass++) {
    next.set(curr);

    for (let y = 1; y < height - 1; y++) {
      for (let x = 1; x < width - 1; x++) {
        const i = y * width + x;
        const base = i * 4;
        if ((rgba[base + 3] ?? 0) < alphaThreshold) continue;
        if (protectedMask[i]) continue;

        const current = curr[i];
        let currentSupport = 0;
        const supports = new Map<number, number>();

        for (let ny = y - 1; ny <= y + 1; ny++) {
          for (let nx = x - 1; nx <= x + 1; nx++) {
            if (nx === x && ny === y) continue;
            const ni = ny * width + nx;
            const nBase = ni * 4;
            if ((rgba[nBase + 3] ?? 0) < alphaThreshold) continue;
            const label = curr[ni];
            if (label === current) currentSupport++;
            supports.set(label, (supports.get(label) ?? 0) + 1);
          }
        }

        if (currentSupport >= minSupport) continue;

        let bestLabel = current;
        let bestSupport = 0;
        supports.forEach((count, label) => {
          if (count > bestSupport) {
            bestSupport = count;
            bestLabel = label;
          }
        });

        if (bestLabel !== current && bestSupport >= minSupport) {
          next[i] = bestLabel;
        }
      }
    }

    const tmp = curr;
    curr = next;
    next = tmp;
  }

  indices.set(curr);
}

function pushCandidate(candidates: number[], value: number) {
  for (let i = 0; i < candidates.length; i++) {
    if (candidates[i] === value) return;
  }
  candidates.push(value);
}

export function quantizeToBrandPalette(params: {
  rgba: Uint8ClampedArray;
  width: number;
  height: number;
  colors: BrandColor[];
  alphaThreshold?: number;
  edgeThreshold?: number;
  edgeDilate?: number;
  denoisePasses?: number;
  islandPasses?: number;
  islandMinSupport?: number;
  smoothPasses?: number;
  smoothStrength?: number;
}) {
  const { rgba, width, height, colors } = params;
  const alphaThreshold = clampInt(params.alphaThreshold ?? 1, 0, 255);
  const edgeThreshold = Math.max(0, params.edgeThreshold ?? 24);
  const edgeDilate = clampInt(params.edgeDilate ?? 1, 0, 3);
  const denoisePasses = clampInt(params.denoisePasses ?? 1, 0, 3);
  const islandPasses = clampInt(params.islandPasses ?? 1, 0, 3);
  const islandMinSupport = clampInt(params.islandMinSupport ?? 4, 2, 8);
  const smoothPasses = clampInt(params.smoothPasses ?? 2, 0, 4);
  const smoothStrength = Math.max(0, params.smoothStrength ?? 18);
  const totalPx = width * height;

  if (colors.length === 0) {
    throw new Error('Brand palette is empty.');
  }

  const indices = new Uint16Array(totalPx);
  const palette = new Uint8Array(colors.length * 3);
  const paletteCodes = colors.map((c) => c.code);
  const paletteLab = colors.map((c) => rgbToLab(c));
  const pixelLab = new Float32Array(totalPx * 3);
  const baseEdgeMask = buildEdgeMask({
    rgba,
    width,
    height,
    alphaThreshold,
    edgeThreshold,
  });
  const protectedMask = dilateMask(baseEdgeMask, width, height, edgeDilate);
  const denoisedRgb = denoiseRgbByMask({
    rgba,
    width,
    height,
    alphaThreshold,
    protectedMask,
    passes: denoisePasses,
  });

  for (let i = 0; i < colors.length; i++) {
    const c = colors[i];
    palette[i * 3] = c.r;
    palette[i * 3 + 1] = c.g;
    palette[i * 3 + 2] = c.b;
  }

  for (let i = 0; i < totalPx; i++) {
    const base = i * 4;
    const a = rgba[base + 3];

    if (a < alphaThreshold) {
      indices[i] = 0;
      continue;
    }

    const px: RGB = {
      r: denoisedRgb[i * 3],
      g: denoisedRgb[i * 3 + 1],
      b: denoisedRgb[i * 3 + 2],
    };
    const pl = rgbToLab(px);
    pixelLab[i * 3] = pl.l;
    pixelLab[i * 3 + 1] = pl.a;
    pixelLab[i * 3 + 2] = pl.b;

    let best = 0;
    let bestD = Infinity;
    for (let k = 0; k < colors.length; k++) {
      const d = labDist2(pl, paletteLab[k]);
      if (d < bestD) {
        bestD = d;
        best = k;
      }
    }

    indices[i] = best;
  }

  if (smoothPasses > 0 && width > 2 && height > 2) {
    const edgeMask = protectedMask;

    let curr = indices;
    let next = new Uint16Array(totalPx);

    for (let pass = 0; pass < smoothPasses; pass++) {
      next.set(curr);

      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const i = y * width + x;
          const base = i * 4;
          if (rgba[base + 3] < alphaThreshold) continue;
          if (edgeMask[i]) continue;

          const up = y > 0 ? i - width : -1;
          const down = y + 1 < height ? i + width : -1;
          const left = x > 0 ? i - 1 : -1;
          const right = x + 1 < width ? i + 1 : -1;

          const currentIndex = curr[i];
          const candidates: number[] = [currentIndex];
          if (up >= 0) pushCandidate(candidates, curr[up]);
          if (down >= 0) pushCandidate(candidates, curr[down]);
          if (left >= 0) pushCandidate(candidates, curr[left]);
          if (right >= 0) pushCandidate(candidates, curr[right]);

          const pl: Lab = {
            l: pixelLab[i * 3],
            a: pixelLab[i * 3 + 1],
            b: pixelLab[i * 3 + 2],
          };

          let bestIndex = currentIndex;
          let bestEnergy = Number.POSITIVE_INFINITY;

          for (let c = 0; c < candidates.length; c++) {
            const ci = candidates[c];
            let energy = labDist2(pl, paletteLab[ci]);

            let mismatch = 0;
            if (up >= 0 && curr[up] !== ci) mismatch++;
            if (down >= 0 && curr[down] !== ci) mismatch++;
            if (left >= 0 && curr[left] !== ci) mismatch++;
            if (right >= 0 && curr[right] !== ci) mismatch++;

            energy += mismatch * smoothStrength;

            if (energy < bestEnergy) {
              bestEnergy = energy;
              bestIndex = ci;
            }
          }

          next[i] = bestIndex;
        }
      }

      const tmp = curr;
      curr = next;
      next = tmp;
    }

    indices.set(curr);
  }

  cleanupIsolatedPixels({
    indices,
    width,
    height,
    rgba,
    alphaThreshold,
    protectedMask,
    passes: islandPasses,
    minSupport: islandMinSupport,
  });

  const counts: Record<string, number> = {};
  for (let i = 0; i < totalPx; i++) {
    const base = i * 4;
    if (rgba[base + 3] < alphaThreshold) continue;

    const code = paletteCodes[indices[i]];
    counts[code] = (counts[code] ?? 0) + 1;
  }

  return { palette, paletteCodes, indices, counts };
}
