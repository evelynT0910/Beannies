import { NextResponse } from 'next/server';
import sharp from 'sharp';

import { quantizeToBrandPalette, type OutlineTone, type QuantizeMode, type QuantizeQuality, type SubjectBias } from '@/lib/color/medianCut';
import { BRAND_PALETTES, DEFAULT_COLOR_SET_SIZE, FULL_BRAND_COLOR_COUNT, getBrandColorsBySetSize, getBrandPaletteById } from '@/lib/color/brandPalettes';

function clampInt(v: number, min: number, max: number) {
  const n = Math.floor(v);
  if (!Number.isFinite(n)) return min;
  return Math.max(min, Math.min(max, n));
}

function computeAspectFitSize(
  srcWidth: number,
  srcHeight: number,
  maxWidth: number,
  maxHeight: number,
) {
  if (srcWidth <= 0 || srcHeight <= 0) return { width: maxWidth, height: maxHeight };
  const scale = Math.min(maxWidth / srcWidth, maxHeight / srcHeight);
  const width = clampInt(Math.max(1, Math.round(srcWidth * scale)), 1, 256);
  const height = clampInt(Math.max(1, Math.round(srcHeight * scale)), 1, 256);
  return { width, height };
}

function getComputeBaseUrl() {
  const raw = process.env.COMPUTE_BASE_URL?.trim();
  if (!raw) return null;
  return raw.endsWith('/') ? raw.slice(0, -1) : raw;
}

function isPatternPayload(data: unknown): data is {
  width: number;
  height: number;
  palette: number[];
  paletteCodes: string[];
  indices: number[];
  counts: Record<string, number>;
  brandId?: string;
} {
  if (!data || typeof data !== 'object') return false;
  const d = data as Record<string, unknown>;
  return (
    typeof d.width === 'number' &&
    typeof d.height === 'number' &&
    Array.isArray(d.palette) &&
    Array.isArray(d.paletteCodes) &&
    Array.isArray(d.indices) &&
    typeof d.counts === 'object' &&
    d.counts !== null
  );
}

async function tryComputeService(form: FormData, mode: QuantizeMode) {
  const baseUrl = getComputeBaseUrl();
  if (!baseUrl) return null;

  const endpoint = mode === 'subject' ? '/v1/pattern/subject' : '/v1/pattern/full';
  const proxyBody = new FormData();
  for (const [key, value] of form.entries()) {
    proxyBody.set(key, value);
  }

  const res = await fetch(`${baseUrl}${endpoint}`, { method: 'POST', body: proxyBody });
  if (!res.ok) return null;
  const data = (await res.json()) as unknown;
  return isPatternPayload(data) ? data : null;
}

export async function POST(req: Request) {
  try {
    const form = await req.formData();
    const file = form.get('file');
    if (!(file instanceof File)) {
      return NextResponse.json({ error: 'Missing file.' }, { status: 400 });
    }

    const rawWidth = Number(form.get('width') ?? 64);
    const rawHeight = Number(form.get('height') ?? 64);
    const width = clampInt(rawWidth, 1, 256);
    const height = clampInt(rawHeight, 1, 256);
    const preserveAspectRatio = String(form.get('preserveAspectRatio') ?? 'true') !== 'false';
    const brandId = String(form.get('brandId') ?? '');
    const colorSetSize = clampInt(
      Number(form.get('colorSetSize') ?? DEFAULT_COLOR_SET_SIZE),
      1,
      FULL_BRAND_COLOR_COUNT,
    );
    const mode = String(form.get('mode') ?? 'full') as QuantizeMode;
    const quality = String(form.get('quality') ?? 'balanced') as QuantizeQuality;
    const outlineTone = String(form.get('outlineTone') ?? 'dark') as OutlineTone;
    const outlineWidth = clampInt(Number(form.get('outlineWidth') ?? 1), 0, 2);
    const subjectBias = String(form.get('subjectBias') ?? 'foreground') as SubjectBias;
    const subjectBoxX = Number(form.get('subjectBoxX'));
    const subjectBoxY = Number(form.get('subjectBoxY'));
    const subjectBoxW = Number(form.get('subjectBoxW'));
    const subjectBoxH = Number(form.get('subjectBoxH'));

    const proxied = await tryComputeService(form, mode === 'subject' ? 'subject' : 'full');
    if (proxied) return NextResponse.json(proxied);

    const src = Buffer.from(await file.arrayBuffer());
    const img = sharp(src).ensureAlpha();
    const meta = await img.metadata();
    const srcW = meta.width ?? width;
    const srcH = meta.height ?? height;
    const target = preserveAspectRatio
      ? computeAspectFitSize(srcW, srcH, width, height)
      : { width, height };

    const resized = await img
      .resize(target.width, target.height, {
        fit: preserveAspectRatio ? 'inside' : 'fill',
        kernel: sharp.kernel.lanczos3,
      })
      .raw()
      .toBuffer({ resolveWithObject: true });

    const channels = resized.info.channels;
    const rgba = new Uint8ClampedArray(resized.info.width * resized.info.height * 4);
    if (channels >= 4) {
      for (let i = 0, j = 0; i < rgba.length; i += 4, j += channels) {
        rgba[i] = resized.data[j];
        rgba[i + 1] = resized.data[j + 1];
        rgba[i + 2] = resized.data[j + 2];
        rgba[i + 3] = resized.data[j + 3];
      }
    } else {
      for (let i = 0, j = 0; i < rgba.length; i += 4, j += channels) {
        rgba[i] = resized.data[j];
        rgba[i + 1] = resized.data[j + 1];
        rgba[i + 2] = resized.data[j + 2];
        rgba[i + 3] = 255;
      }
    }

    const brand = getBrandPaletteById(brandId) ?? BRAND_PALETTES[0];
    const selectedColors = getBrandColorsBySetSize(brand.id, colorSetSize);
    const q = quantizeToBrandPalette({
      rgba,
      width: resized.info.width,
      height: resized.info.height,
      colors: selectedColors,
      mode: mode === 'subject' ? 'subject' : 'full',
      quality: quality === 'clean' || quality === 'detailed' ? quality : 'balanced',
      outlineTone:
        outlineTone === 'none' || outlineTone === 'black' || outlineTone === 'dark'
          ? outlineTone
          : 'dark',
      outlineWidth,
      subjectBias:
        subjectBias === 'foreground' || subjectBias === 'balanced' || subjectBias === 'background'
          ? subjectBias
          : 'foreground',
      subjectBox:
        Number.isFinite(subjectBoxX) &&
        Number.isFinite(subjectBoxY) &&
        Number.isFinite(subjectBoxW) &&
        Number.isFinite(subjectBoxH) &&
        subjectBoxW > 0 &&
        subjectBoxH > 0
          ? {
              x: clampInt(subjectBoxX * resized.info.width, 0, resized.info.width - 1),
              y: clampInt(subjectBoxY * resized.info.height, 0, resized.info.height - 1),
              w: clampInt(subjectBoxW * resized.info.width, 1, resized.info.width),
              h: clampInt(subjectBoxH * resized.info.height, 1, resized.info.height),
            }
          : undefined,
    });

    return NextResponse.json({
      width: resized.info.width,
      height: resized.info.height,
      palette: Array.from(q.palette),
      paletteCodes: q.paletteCodes,
      indices: Array.from(q.indices),
      counts: q.counts,
      brandId: brand.id,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown error';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
