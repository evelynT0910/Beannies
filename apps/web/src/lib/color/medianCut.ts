import type { BrandColor } from '@/lib/color/brandPalettes';

export type QuantizeMode = 'full' | 'subject';
export type QuantizeQuality = 'clean' | 'balanced' | 'detailed';
export type OutlineTone = 'none' | 'dark' | 'black';
export type SubjectBox = { x: number; y: number; w: number; h: number };
export type SubjectBias = 'foreground' | 'balanced' | 'background';

type RGB = { r: number; g: number; b: number };
type Lab = { l: number; a: number; b: number };

const BLANK_INDEX = 0xffff;

function clampInt(v: number, min: number, max: number) {
  return Math.max(min, Math.min(max, Math.floor(v)));
}

function srgbToLinear(v: number) {
  const x = clampInt(v, 0, 255) / 255;
  if (x <= 0.04045) return x / 12.92;
  return ((x + 0.055) / 1.055) ** 2.4;
}

function xyzPivot(v: number) {
  const eps = 216 / 24389;
  const kappa = 24389 / 27;
  if (v > eps) return Math.cbrt(v);
  return (kappa * v + 16) / 116;
}

function rgbToLab(rgb: RGB): Lab {
  const r = srgbToLinear(rgb.r);
  const g = srgbToLinear(rgb.g);
  const b = srgbToLinear(rgb.b);

  const x = r * 0.4124564 + g * 0.3575761 + b * 0.1804375;
  const y = r * 0.2126729 + g * 0.7151522 + b * 0.072175;
  const z = r * 0.0193339 + g * 0.119192 + b * 0.9503041;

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

function labDist2(a: Lab, b: Lab) {
  const dl = a.l - b.l;
  const da = a.a - b.a;
  const db = a.b - b.b;
  return dl * dl + da * da + db * db;
}

function rgbDist2(a: RGB, b: RGB) {
  const dr = a.r - b.r;
  const dg = a.g - b.g;
  const db = a.b - b.b;
  return dr * dr + dg * dg + db * db;
}

function modePreset(mode: QuantizeMode, quality: QuantizeQuality) {
  if (mode === 'subject') {
    if (quality === 'clean') {
      return {
        k: 12,
        islandMin: 5,
        islandArea: 8,
        modeRadius: 2,
        modePasses: 2,
        subjectCoreRatio: 0.45,
        bgConnectivityThreshold: 26,
        closePasses: 2,
      };
    }
    if (quality === 'detailed') {
      return {
        k: 28,
        islandMin: 3,
        islandArea: 4,
        modeRadius: 1,
        modePasses: 1,
        subjectCoreRatio: 0.35,
        bgConnectivityThreshold: 34,
        closePasses: 1,
      };
    }
    return {
      k: 18,
      islandMin: 4,
      islandArea: 6,
      modeRadius: 1,
      modePasses: 1,
      subjectCoreRatio: 0.4,
      bgConnectivityThreshold: 30,
      closePasses: 1,
    };
  }

  if (quality === 'clean') return { k: 16, islandMin: 5, islandArea: 8, modeRadius: 2, modePasses: 2 };
  if (quality === 'detailed') return { k: 32, islandMin: 3, islandArea: 4, modeRadius: 1, modePasses: 1 };
  return { k: 24, islandMin: 4, islandArea: 6, modeRadius: 1, modePasses: 1 };
}

function buildLabBuffer(rgba: Uint8ClampedArray, width: number, height: number) {
  const n = width * height;
  const out = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const base = i * 4;
    const lab = rgbToLab({ r: rgba[base], g: rgba[base + 1], b: rgba[base + 2] });
    out[i * 3] = lab.l;
    out[i * 3 + 1] = lab.a;
    out[i * 3 + 2] = lab.b;
  }
  return out;
}

function estimateBorderBg(rgba: Uint8ClampedArray, width: number, height: number, alphaThreshold: number) {
  let sr = 0;
  let sg = 0;
  let sb = 0;
  let c = 0;

  const sample = (x: number, y: number) => {
    const i = (y * width + x) * 4;
    if ((rgba[i + 3] ?? 0) < alphaThreshold) return;
    sr += rgba[i] ?? 0;
    sg += rgba[i + 1] ?? 0;
    sb += rgba[i + 2] ?? 0;
    c++;
  };

  for (let x = 0; x < width; x++) {
    sample(x, 0);
    sample(x, height - 1);
  }
  for (let y = 1; y < height - 1; y++) {
    sample(0, y);
    sample(width - 1, y);
  }

  if (c === 0) return { r: 255, g: 255, b: 255 };
  return { r: sr / c, g: sg / c, b: sb / c };
}

function fitDiagGaussianFromMask(
  lab: Float32Array,
  width: number,
  height: number,
  alpha: Uint8ClampedArray,
  alphaThreshold: number,
  mask: Uint8Array,
  label: 0 | 1,
) {
  let n = 0;
  let sumL = 0;
  let sumA = 0;
  let sumB = 0;
  for (let i = 0; i < width * height; i++) {
    if ((alpha[i * 4 + 3] ?? 0) < alphaThreshold) continue;
    if (mask[i] !== label) continue;
    sumL += lab[i * 3];
    sumA += lab[i * 3 + 1];
    sumB += lab[i * 3 + 2];
    n++;
  }
  if (n === 0) return { mL: 50, mA: 0, mB: 0, vL: 400, vA: 400, vB: 400 };

  const mL = sumL / n;
  const mA = sumA / n;
  const mB = sumB / n;

  let sL = 0;
  let sA = 0;
  let sB = 0;
  for (let i = 0; i < width * height; i++) {
    if ((alpha[i * 4 + 3] ?? 0) < alphaThreshold) continue;
    if (mask[i] !== label) continue;
    const dL = lab[i * 3] - mL;
    const dA = lab[i * 3 + 1] - mA;
    const dB = lab[i * 3 + 2] - mB;
    sL += dL * dL;
    sA += dA * dA;
    sB += dB * dB;
  }

  return {
    mL,
    mA,
    mB,
    vL: Math.max(20, sL / n),
    vA: Math.max(20, sA / n),
    vB: Math.max(20, sB / n),
  };
}

function gaussianEnergy(
  lab: Float32Array,
  i: number,
  model: { mL: number; mA: number; mB: number; vL: number; vA: number; vB: number },
) {
  const dL = lab[i * 3] - model.mL;
  const dA = lab[i * 3 + 1] - model.mA;
  const dB = lab[i * 3 + 2] - model.mB;
  return (
    (dL * dL) / model.vL +
    (dA * dA) / model.vA +
    (dB * dB) / model.vB +
    Math.log(model.vL) +
    Math.log(model.vA) +
    Math.log(model.vB)
  );
}

function buildEdgeConnectedBackgroundMask(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  alphaThreshold: number,
  insideBox: (x: number, y: number) => boolean,
  threshold: number,
) {
  const total = width * height;
  const bgRef = estimateBorderBg(rgba, width, height, alphaThreshold);
  const thresholdSq = threshold * threshold;
  const visited = new Uint8Array(total);
  const q = new Int32Array(total);
  let head = 0;
  let tail = 0;

  const tryPush = (x: number, y: number, forced = false) => {
    if (x < 0 || y < 0 || x >= width || y >= height) return;
    const i = y * width + x;
    if (visited[i]) return;
    if (forced) {
      visited[i] = 1;
      q[tail++] = i;
      return;
    }

    const base = i * 4;
    const a = rgba[base + 3] ?? 0;
    if (a < alphaThreshold) {
      visited[i] = 1;
      q[tail++] = i;
      return;
    }
    const d2 = rgbDist2(
      { r: rgba[base] ?? 0, g: rgba[base + 1] ?? 0, b: rgba[base + 2] ?? 0 },
      bgRef,
    );
    if (d2 <= thresholdSq) {
      visited[i] = 1;
      q[tail++] = i;
    }
  };

  for (let x = 0; x < width; x++) {
    tryPush(x, 0);
    tryPush(x, height - 1);
  }
  for (let y = 1; y < height - 1; y++) {
    tryPush(0, y);
    tryPush(width - 1, y);
  }

  // Outside bbox is hard background.
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (!insideBox(x, y)) tryPush(x, y, true);
    }
  }

  while (head < tail) {
    const p = q[head++];
    const x = p % width;
    const y = Math.floor(p / width);
    tryPush(x - 1, y);
    tryPush(x + 1, y);
    tryPush(x, y - 1);
    tryPush(x, y + 1);
  }

  return visited;
}

function binaryDilate(src: Uint8Array, area: Uint8Array, width: number, height: number) {
  const out = new Uint8Array(src.length);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      if (!area[i]) continue;
      let on = 0;
      for (let ny = Math.max(0, y - 1); ny <= Math.min(height - 1, y + 1) && !on; ny++) {
        for (let nx = Math.max(0, x - 1); nx <= Math.min(width - 1, x + 1); nx++) {
          const ni = ny * width + nx;
          if (src[ni]) {
            on = 1;
            break;
          }
        }
      }
      out[i] = on;
    }
  }
  return out;
}

function binaryErode(src: Uint8Array, area: Uint8Array, width: number, height: number) {
  const out = new Uint8Array(src.length);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      if (!area[i]) continue;
      let keep = 1;
      for (let ny = Math.max(0, y - 1); ny <= Math.min(height - 1, y + 1) && keep; ny++) {
        for (let nx = Math.max(0, x - 1); nx <= Math.min(width - 1, x + 1); nx++) {
          const ni = ny * width + nx;
          if (!area[ni] || !src[ni]) {
            keep = 0;
            break;
          }
        }
      }
      out[i] = keep;
    }
  }
  return out;
}

function binaryClose(mask: Uint8Array, area: Uint8Array, width: number, height: number, passes: number) {
  let out = new Uint8Array(mask);
  for (let i = 0; i < passes; i++) {
    out = binaryDilate(out, area, width, height);
    out = binaryErode(out, area, width, height);
  }
  return out;
}

function fillHoles(mask: Uint8Array, area: Uint8Array, width: number, height: number) {
  const total = width * height;
  const visited = new Uint8Array(total);
  const q = new Int32Array(total);
  let head = 0;
  let tail = 0;

  const tryPush = (i: number) => {
    if (i < 0 || i >= total) return;
    if (visited[i]) return;
    if (mask[i]) return;
    visited[i] = 1;
    q[tail++] = i;
  };

  for (let x = 0; x < width; x++) {
    tryPush(x);
    tryPush((height - 1) * width + x);
  }
  for (let y = 1; y < height - 1; y++) {
    tryPush(y * width);
    tryPush(y * width + (width - 1));
  }

  // Outside valid area is always external background.
  for (let i = 0; i < total; i++) {
    if (!area[i]) tryPush(i);
  }

  while (head < tail) {
    const p = q[head++];
    const x = p % width;
    const y = Math.floor(p / width);
    if (x > 0) tryPush(p - 1);
    if (x + 1 < width) tryPush(p + 1);
    if (y > 0) tryPush(p - width);
    if (y + 1 < height) tryPush(p + width);
  }

  const out = new Uint8Array(mask);
  for (let i = 0; i < total; i++) {
    if (area[i] && !out[i] && !visited[i]) out[i] = 1;
  }
  return out;
}

function keepPrimaryForegroundComponent(
  mask: Uint8Array,
  area: Uint8Array,
  width: number,
  height: number,
  centerX: number,
  centerY: number,
) {
  const total = width * height;
  const visited = new Uint8Array(total);
  const q = new Int32Array(total);
  const centerIdx = clampInt(centerY, 0, height - 1) * width + clampInt(centerX, 0, width - 1);

  let bestComp: number[] = [];
  let bestArea = -1;
  let bestHasCenter = false;

  for (let i = 0; i < total; i++) {
    if (!area[i] || !mask[i] || visited[i]) continue;
    let head = 0;
    let tail = 0;
    q[tail++] = i;
    visited[i] = 1;
    const comp: number[] = [];
    let hasCenter = false;

    while (head < tail) {
      const p = q[head++];
      comp.push(p);
      if (p === centerIdx) hasCenter = true;
      const x = p % width;
      const y = Math.floor(p / width);
      const n4 = [
        y > 0 ? p - width : -1,
        y + 1 < height ? p + width : -1,
        x > 0 ? p - 1 : -1,
        x + 1 < width ? p + 1 : -1,
      ];
      for (let n = 0; n < 4; n++) {
        const ni = n4[n];
        if (ni < 0 || visited[ni] || !area[ni] || !mask[ni]) continue;
        visited[ni] = 1;
        q[tail++] = ni;
      }
    }

    if (
      (hasCenter && !bestHasCenter) ||
      (hasCenter === bestHasCenter && comp.length > bestArea)
    ) {
      bestComp = comp;
      bestArea = comp.length;
      bestHasCenter = hasCenter;
    }
  }

  const out = new Uint8Array(total);
  for (let i = 0; i < bestComp.length; i++) out[bestComp[i]] = 1;
  return out;
}

function buildSubjectMask(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  alphaThreshold: number,
  subjectBox?: SubjectBox,
  subjectCoreRatio = 0.4,
  bgConnectivityThreshold = 30,
  subjectBias: SubjectBias = 'foreground',
  closePasses = 1,
) {
  const total = width * height;

  const box = subjectBox
    ? {
        x0: clampInt(subjectBox.x, 0, width - 1),
        y0: clampInt(subjectBox.y, 0, height - 1),
        x1: clampInt(subjectBox.x + subjectBox.w - 1, 0, width - 1),
        y1: clampInt(subjectBox.y + subjectBox.h - 1, 0, height - 1),
      }
    : null;

  const insideBox = (x: number, y: number) =>
    !box || (x >= box.x0 && x <= box.x1 && y >= box.y0 && y <= box.y1);
  const areaMask = new Uint8Array(total);
  for (let i = 0; i < total; i++) {
    const x = i % width;
    const y = Math.floor(i / width);
    areaMask[i] = insideBox(x, y) && (rgba[i * 4 + 3] ?? 0) >= alphaThreshold ? 1 : 0;
  }

  const hardBg = buildEdgeConnectedBackgroundMask(
    rgba,
    width,
    height,
    alphaThreshold,
    insideBox,
    bgConnectivityThreshold,
  );

  // Foreground hard seed is the core rectangle inside bbox.
  const core = (() => {
    const x0 = box ? box.x0 : 0;
    const y0 = box ? box.y0 : 0;
    const x1 = box ? box.x1 : width - 1;
    const y1 = box ? box.y1 : height - 1;
    const bw = x1 - x0 + 1;
    const bh = y1 - y0 + 1;
    const ratio = Math.max(0.2, Math.min(0.8, subjectCoreRatio));
    const cw = Math.max(1, Math.round(bw * ratio));
    const ch = Math.max(1, Math.round(bh * ratio));
    const cx0 = x0 + Math.floor((bw - cw) / 2);
    const cy0 = y0 + Math.floor((bh - ch) / 2);
    return { x0: cx0, y0: cy0, x1: cx0 + cw - 1, y1: cy0 + ch - 1 };
  })();
  const hardFg = new Uint8Array(total);
  for (let y = core.y0; y <= core.y1; y++) {
    for (let x = core.x0; x <= core.x1; x++) {
      const i = y * width + x;
      if (!areaMask[i] || hardBg[i]) continue;
      hardFg[i] = 1;
    }
  }

  // Ensure at least one FG seed.
  if (!hardFg.some((v) => v === 1)) {
    const cx = Math.floor((core.x0 + core.x1) / 2);
    const cy = Math.floor((core.y0 + core.y1) / 2);
    const ci = cy * width + cx;
    if (areaMask[ci] && !hardBg[ci]) hardFg[ci] = 1;
  }

  const lab = buildLabBuffer(rgba, width, height);
  const mask = new Uint8Array(total);

  // Initialization: foreground-biased in unknown region.
  for (let i = 0; i < total; i++) {
    if (hardBg[i] || !areaMask[i]) {
      mask[i] = 0;
    } else if (hardFg[i]) {
      mask[i] = 1;
    } else {
      mask[i] = 1;
    }
  }

  // GrabCut-like ICM optimization with foreground/background Gaussian models.
  const lambda = 6.0;
  const iter = 6;
  const bgPrior =
    subjectBias === 'foreground' ? 2.2 : subjectBias === 'balanced' ? 1.0 : 0.0;
  const next = new Uint8Array(total);
  for (let t = 0; t < iter; t++) {
    const fg = fitDiagGaussianFromMask(lab, width, height, rgba, alphaThreshold, mask, 1);
    const bg = fitDiagGaussianFromMask(lab, width, height, rgba, alphaThreshold, mask, 0);
    next.set(mask);

    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = y * width + x;
        if (hardBg[i] || !areaMask[i]) {
          next[i] = 0;
          continue;
        }
        if (hardFg[i]) {
          next[i] = 1;
          continue;
        }

        let smoothFg = 0;
        let smoothBg = 0;
        const n4 = [y > 0 ? i - width : -1, y + 1 < height ? i + width : -1, x > 0 ? i - 1 : -1, x + 1 < width ? i + 1 : -1];
        for (let n = 0; n < 4; n++) {
          const ni = n4[n];
          if (ni < 0) continue;
          if (mask[ni] === 1) smoothBg += lambda;
          else smoothFg += lambda;
        }

        const eFg = gaussianEnergy(lab, i, fg) + smoothFg;
        const eBg = gaussianEnergy(lab, i, bg) + smoothBg + bgPrior;
        next[i] = eFg <= eBg ? 1 : 0;
      }
    }

    mask.set(next);
  }

  // Post-process to avoid fragmented subject masks.
  let refined = keepPrimaryForegroundComponent(
    mask,
    areaMask,
    width,
    height,
    Math.floor((core.x0 + core.x1) / 2),
    Math.floor((core.y0 + core.y1) / 2),
  );
  refined = binaryClose(refined, areaMask, width, height, Math.max(1, closePasses));
  refined = fillHoles(refined, areaMask, width, height);
  refined = keepPrimaryForegroundComponent(
    refined,
    areaMask,
    width,
    height,
    Math.floor((core.x0 + core.x1) / 2),
    Math.floor((core.y0 + core.y1) / 2),
  );
  mask.set(refined);

  let fgCount = 0;
  for (let i = 0; i < total; i++) {
    if (mask[i]) fgCount++;
  }

  // Fallback: if extraction fails, keep full image so user never gets empty pattern.
  if (fgCount < Math.max(1, Math.floor(total * 0.01))) {
    for (let i = 0; i < total; i++) {
      const base = i * 4;
      mask[i] = (rgba[base + 3] ?? 0) >= alphaThreshold ? 1 : 0;
    }
  }

  return mask;
}

function pickSampleIndices(active: number[], maxSamples = 6000) {
  if (active.length <= maxSamples) return active;
  const step = Math.ceil(active.length / maxSamples);
  const sampled: number[] = [];
  for (let i = 0; i < active.length; i += step) sampled.push(active[i]);
  return sampled;
}

function kmeansPlusPlusInit(samples: number[], lab: Float32Array, k: number) {
  const centers: Lab[] = [];
  centers.push({ l: lab[samples[0] * 3], a: lab[samples[0] * 3 + 1], b: lab[samples[0] * 3 + 2] });

  const dist = new Float64Array(samples.length);
  for (let c = 1; c < k; c++) {
    let sum = 0;
    for (let i = 0; i < samples.length; i++) {
      const p = samples[i];
      const pl = { l: lab[p * 3], a: lab[p * 3 + 1], b: lab[p * 3 + 2] };
      let best = Number.POSITIVE_INFINITY;
      for (let j = 0; j < centers.length; j++) {
        const d = labDist2(pl, centers[j]);
        if (d < best) best = d;
      }
      dist[i] = best;
      sum += best;
    }

    if (sum <= 1e-9) {
      centers.push(centers[centers.length - 1]);
      continue;
    }

    let r = Math.random() * sum;
    let idx = 0;
    for (let i = 0; i < samples.length; i++) {
      r -= dist[i];
      if (r <= 0) {
        idx = i;
        break;
      }
    }
    const p = samples[idx];
    centers.push({ l: lab[p * 3], a: lab[p * 3 + 1], b: lab[p * 3 + 2] });
  }

  return centers;
}

function runKMeans(lab: Float32Array, samplePixels: number[], k: number, iterations = 10) {
  const clusterCount = Math.max(1, Math.min(k, samplePixels.length));
  const centers = kmeansPlusPlusInit(samplePixels, lab, clusterCount);

  for (let it = 0; it < iterations; it++) {
    const sumL = new Float64Array(clusterCount);
    const sumA = new Float64Array(clusterCount);
    const sumB = new Float64Array(clusterCount);
    const cnt = new Uint32Array(clusterCount);

    for (let i = 0; i < samplePixels.length; i++) {
      const p = samplePixels[i];
      const pl = { l: lab[p * 3], a: lab[p * 3 + 1], b: lab[p * 3 + 2] };
      let best = 0;
      let bestD = Number.POSITIVE_INFINITY;
      for (let c = 0; c < clusterCount; c++) {
        const d = labDist2(pl, centers[c]);
        if (d < bestD) {
          bestD = d;
          best = c;
        }
      }
      sumL[best] += pl.l;
      sumA[best] += pl.a;
      sumB[best] += pl.b;
      cnt[best]++;
    }

    for (let c = 0; c < clusterCount; c++) {
      if (cnt[c] === 0) continue;
      centers[c] = {
        l: sumL[c] / cnt[c],
        a: sumA[c] / cnt[c],
        b: sumB[c] / cnt[c],
      };
    }
  }

  return centers;
}

function nearestCenter(labBuf: Float32Array, pixelIndex: number, centers: Lab[]) {
  const pl = {
    l: labBuf[pixelIndex * 3],
    a: labBuf[pixelIndex * 3 + 1],
    b: labBuf[pixelIndex * 3 + 2],
  };
  let best = 0;
  let bestD = Number.POSITIVE_INFINITY;
  for (let c = 0; c < centers.length; c++) {
    const d = labDist2(pl, centers[c]);
    if (d < bestD) {
      bestD = d;
      best = c;
    }
  }
  return best;
}

function buildBoundaryMask(indices: Uint16Array, active: Uint8Array, width: number, height: number) {
  const mask = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      if (!active[i]) continue;
      const v = indices[i];

      const up = y > 0 ? i - width : -1;
      const down = y + 1 < height ? i + width : -1;
      const left = x > 0 ? i - 1 : -1;
      const right = x + 1 < width ? i + 1 : -1;

      if (up >= 0 && active[up] && indices[up] !== v) mask[i] = 1;
      if (down >= 0 && active[down] && indices[down] !== v) mask[i] = 1;
      if (left >= 0 && active[left] && indices[left] !== v) mask[i] = 1;
      if (right >= 0 && active[right] && indices[right] !== v) mask[i] = 1;
    }
  }
  return mask;
}

function dilateMaskInArea(seed: Uint8Array, area: Uint8Array, width: number, height: number, radius: number) {
  if (radius <= 0) return new Uint8Array(seed);
  let curr = new Uint8Array(seed);
  let next = new Uint8Array(seed.length);

  for (let r = 0; r < radius; r++) {
    next.set(curr);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = y * width + x;
        if (!curr[i]) continue;
        const up = y > 0 ? i - width : -1;
        const down = y + 1 < height ? i + width : -1;
        const left = x > 0 ? i - 1 : -1;
        const right = x + 1 < width ? i + 1 : -1;
        if (up >= 0 && area[up]) next[up] = 1;
        if (down >= 0 && area[down]) next[down] = 1;
        if (left >= 0 && area[left]) next[left] = 1;
        if (right >= 0 && area[right]) next[right] = 1;
      }
    }
    const t = curr;
    curr = next;
    next = t;
  }

  return curr;
}

function cleanupIslands(
  indices: Uint16Array,
  editableMask: Uint8Array,
  width: number,
  height: number,
  maxArea: number,
) {
  if (maxArea <= 0) return;
  const visited = new Uint8Array(width * height);
  const q = new Int32Array(width * height);

  for (let i = 0; i < width * height; i++) {
    if (!editableMask[i] || visited[i]) continue;

    const label = indices[i];
    let head = 0;
    let tail = 0;
    q[tail++] = i;
    visited[i] = 1;

    const comp: number[] = [];
    const neighborVotes = new Map<number, number>();

    while (head < tail) {
      const p = q[head++];
      comp.push(p);
      const x = p % width;
      const y = Math.floor(p / width);

      const n4 = [
        y > 0 ? p - width : -1,
        y + 1 < height ? p + width : -1,
        x > 0 ? p - 1 : -1,
        x + 1 < width ? p + 1 : -1,
      ];

      for (let n = 0; n < 4; n++) {
        const ni = n4[n];
        if (ni < 0) continue;
        if (!editableMask[ni]) {
          const l = indices[ni];
          neighborVotes.set(l, (neighborVotes.get(l) ?? 0) + 1);
          continue;
        }
        if (visited[ni] || indices[ni] !== label) continue;
        visited[ni] = 1;
        q[tail++] = ni;
      }
    }

    if (comp.length > maxArea) continue;

    let repl = label;
    let best = 0;
    neighborVotes.forEach((v, l) => {
      if (v > best) {
        best = v;
        repl = l;
      }
    });

    for (let c = 0; c < comp.length; c++) indices[comp[c]] = repl;
  }
}

function modeFilter(
  indices: Uint16Array,
  editableMask: Uint8Array,
  width: number,
  height: number,
  radius: number,
  passes: number,
) {
  if (radius <= 0 || passes <= 0) return;
  let curr = new Uint16Array(indices);
  let next = new Uint16Array(indices.length);

  for (let pass = 0; pass < passes; pass++) {
    next.set(curr);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = y * width + x;
        if (!editableMask[i]) continue;

        const votes = new Map<number, number>();
        for (let ny = Math.max(0, y - radius); ny <= Math.min(height - 1, y + radius); ny++) {
          for (let nx = Math.max(0, x - radius); nx <= Math.min(width - 1, x + radius); nx++) {
            const ni = ny * width + nx;
            if (!editableMask[ni]) continue;
            const l = curr[ni];
            votes.set(l, (votes.get(l) ?? 0) + 1);
          }
        }

        let bestLabel = curr[i];
        let bestVotes = 0;
        votes.forEach((v, l) => {
          if (v > bestVotes) {
            bestVotes = v;
            bestLabel = l;
          }
        });
        next[i] = bestLabel;
      }
    }
    const t = curr;
    curr = next;
    next = t;
  }

  indices.set(curr);
}

function nearestPaletteColor(lab: Lab, paletteLab: Lab[]) {
  let best = 0;
  let bestD = Number.POSITIVE_INFINITY;
  for (let i = 0; i < paletteLab.length; i++) {
    const d = labDist2(lab, paletteLab[i]);
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  }
  return best;
}

export function quantizeToBrandPalette(params: {
  rgba: Uint8ClampedArray;
  width: number;
  height: number;
  colors: BrandColor[];
  alphaThreshold?: number;
  mode?: QuantizeMode;
  quality?: QuantizeQuality;
  outlineTone?: OutlineTone;
  outlineWidth?: number;
  subjectBox?: SubjectBox;
  subjectBias?: SubjectBias;
  subjectCoreRatio?: number;
  bgConnectivityThreshold?: number;
}) {
  const { rgba, width, height, colors } = params;
  const alphaThreshold = clampInt(params.alphaThreshold ?? 1, 0, 255);
  const mode: QuantizeMode = params.mode ?? 'full';
  const quality: QuantizeQuality = params.quality ?? 'balanced';
  const outlineTone: OutlineTone = params.outlineTone ?? 'dark';
  const outlineWidth = clampInt(params.outlineWidth ?? 1, 0, 2);
  const cfg = modePreset(mode, quality);

  const total = width * height;
  if (colors.length === 0) throw new Error('Brand palette is empty.');

  const palette = new Uint8Array(colors.length * 3);
  const paletteCodes = colors.map((c) => c.code);
  const paletteLab: Lab[] = [];
  for (let i = 0; i < colors.length; i++) {
    const c = colors[i];
    palette[i * 3] = c.r;
    palette[i * 3 + 1] = c.g;
    palette[i * 3 + 2] = c.b;
    paletteLab.push(rgbToLab(c));
  }

  const activeMask =
    mode === 'subject'
      ? buildSubjectMask(
          rgba,
          width,
          height,
          alphaThreshold,
          params.subjectBox,
          params.subjectCoreRatio ?? cfg.subjectCoreRatio ?? 0.4,
          params.bgConnectivityThreshold ?? cfg.bgConnectivityThreshold ?? 30,
          params.subjectBias ?? 'foreground',
          cfg.closePasses ?? 1,
        )
      : (() => {
          const m = new Uint8Array(total);
          for (let i = 0; i < total; i++) m[i] = (rgba[i * 4 + 3] ?? 0) >= alphaThreshold ? 1 : 0;
          return m;
        })();

  const active: number[] = [];
  for (let i = 0; i < total; i++) if (activeMask[i]) active.push(i);
  if (active.length === 0) {
    return { palette, paletteCodes, indices: new Uint16Array(total), counts: {} };
  }

  const labBuf = buildLabBuffer(rgba, width, height);
  const sample = pickSampleIndices(active, 6000);
  const centers = runKMeans(labBuf, sample, Math.min(cfg.k, sample.length));

  const clusterToBrand = centers.map((c) => nearestPaletteColor(c, paletteLab));
  const indices = new Uint16Array(total);
  indices.fill(BLANK_INDEX);

  for (let i = 0; i < active.length; i++) {
    const p = active[i];
    const cluster = nearestCenter(labBuf, p, centers);
    indices[p] = clusterToBrand[cluster];
  }

  const boundaryMask = buildBoundaryMask(indices, activeMask, width, height);
  const editableMask = new Uint8Array(total);
  for (let i = 0; i < total; i++) editableMask[i] = activeMask[i] && !boundaryMask[i] ? 1 : 0;

  cleanupIslands(indices, editableMask, width, height, cfg.islandArea);
  modeFilter(indices, editableMask, width, height, cfg.modeRadius, cfg.modePasses);

  if (outlineTone !== 'none' && outlineWidth > 0) {
    const outlineLab = outlineTone === 'black' ? rgbToLab({ r: 8, g: 8, b: 8 }) : rgbToLab({ r: 54, g: 54, b: 54 });
    const outlineIndex = nearestPaletteColor(outlineLab, paletteLab);

    if (mode === 'subject') {
      const dilated = dilateMaskInArea(activeMask, new Uint8Array(total).fill(1), width, height, outlineWidth);
      for (let i = 0; i < total; i++) {
        if (dilated[i] && !activeMask[i]) indices[i] = outlineIndex;
      }
    } else {
      const b = buildBoundaryMask(indices, activeMask, width, height);
      const thick = dilateMaskInArea(b, activeMask, width, height, outlineWidth - 1);
      for (let i = 0; i < total; i++) if (thick[i]) indices[i] = outlineIndex;
    }
  }

  const counts: Record<string, number> = {};
  const paletteSize = Math.floor(palette.length / 3);
  for (let i = 0; i < total; i++) {
    const pi = indices[i];
    if (pi >= paletteSize) continue;
    const code = paletteCodes[pi];
    counts[code] = (counts[code] ?? 0) + 1;
  }

  return { palette, paletteCodes, indices, counts };
}
