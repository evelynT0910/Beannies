'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useRef, useState } from 'react';

import { db, type Pattern, type SubjectHint } from '@/services/db/db';
import {
  computeAspectFitSize,
  readImageDimensions,
} from '@/features/patterns/pattern.canvas';
import {
  clearProjectImageDraft,
  getProjectImageDraft,
  saveProjectImageDraft,
  toFile,
} from '@/features/patterns/pattern.draft.service';
import {
  getLatestPatternByProjectId,
  saveQuantizedPattern,
} from '@/features/patterns/pattern.service';
import type { OutlineTone, QuantizeMode, QuantizeQuality } from '@/lib/color/medianCut';
import { generatePattern } from '@/services/apiClient/computeClient';
import {
  BRAND_PALETTES,
  COLOR_SET_SIZES,
  DEFAULT_COLOR_SET_SIZE,
  DEFAULT_BRAND_ID,
  FULL_BRAND_COLOR_COUNT,
  getBrandPaletteById,
} from '@/lib/color/brandPalettes';
import {
  computeCountsFromPattern,
  drawPatternChartToCanvas,
  getChartLayout,
  getPaletteHex,
  suggestChartCellSize,
  toUint8Array,
} from '@/features/patterns/pattern.render';

const pickedImageCacheByProjectId = new Map<string, File>();
const subjectHintCacheByProjectId = new Map<string, SubjectHint | null>();
const patternCacheByProjectId = new Map<string, Pattern>();

const DEFAULT_WIDTH = 64;
const DEFAULT_HEIGHT = 64;
const DEFAULT_LOCK_ASPECT = true;
const DEFAULT_MODE: QuantizeMode = 'full';
const DEFAULT_QUALITY: QuantizeQuality = 'balanced';
const DEFAULT_OUTLINE_TONE: OutlineTone = 'none';
const DEFAULT_OUTLINE_WIDTH = 1;
const DEFAULT_COLOR_SET = DEFAULT_COLOR_SET_SIZE;
const SETTINGS_STORAGE_PREFIX = 'beannies:project:generate-settings:v1:';

type ProjectGenerateSettings = {
  width: number;
  height: number;
  lockAspect: boolean;
  brandId: string;
  colorSetSize: number;
  mode: QuantizeMode;
  quality: QuantizeQuality;
  outlineTone: OutlineTone;
  outlineWidth: number;
};

function getSettingsStorageKey(projectId: string) {
  return `${SETTINGS_STORAGE_PREFIX}${projectId}`;
}

function parseSettings(projectId: string): ProjectGenerateSettings | null {
  if (typeof window === 'undefined') return null;
  const raw = window.localStorage.getItem(getSettingsStorageKey(projectId));
  if (!raw) return null;

  try {
    const parsed = JSON.parse(raw) as Partial<ProjectGenerateSettings>;
    const mode: QuantizeMode =
      parsed.mode === 'subject' || parsed.mode === 'full' ? parsed.mode : DEFAULT_MODE;
    const quality: QuantizeQuality =
      parsed.quality === 'clean' || parsed.quality === 'detailed' || parsed.quality === 'balanced'
        ? parsed.quality
        : DEFAULT_QUALITY;
    const outlineTone: OutlineTone =
      parsed.outlineTone === 'none' || parsed.outlineTone === 'black' || parsed.outlineTone === 'dark'
        ? parsed.outlineTone
        : DEFAULT_OUTLINE_TONE;
    const colorSetSizeRaw = Number(parsed.colorSetSize ?? DEFAULT_COLOR_SET);
    const colorSetSize = COLOR_SET_SIZES.includes(colorSetSizeRaw) ? colorSetSizeRaw : DEFAULT_COLOR_SET;

    return {
      width: clampSize(parsed.width ?? DEFAULT_WIDTH),
      height: clampSize(parsed.height ?? DEFAULT_HEIGHT),
      lockAspect:
        typeof parsed.lockAspect === 'boolean' ? parsed.lockAspect : DEFAULT_LOCK_ASPECT,
      brandId:
        typeof parsed.brandId === 'string' && parsed.brandId
          ? parsed.brandId
          : DEFAULT_BRAND_ID,
      colorSetSize,
      mode,
      quality,
      outlineTone,
      outlineWidth: clamp(Number(parsed.outlineWidth ?? DEFAULT_OUTLINE_WIDTH), 0, 2),
    };
  } catch {
    return null;
  }
}

function persistSettings(projectId: string, settings: ProjectGenerateSettings) {
  if (typeof window === 'undefined') return;
  window.localStorage.setItem(getSettingsStorageKey(projectId), JSON.stringify(settings));
}

function clampSize(v: number) {
  const n = Math.floor(v);
  if (!Number.isFinite(n)) return 1;
  return Math.max(1, Math.min(256, n));
}

function clamp(v: number, min: number, max: number) {
  return Math.max(min, Math.min(max, v));
}

type CropRect = { x: number; y: number; w: number; h: number };
type CropHandle = 'move' | 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';

export default function ProjectDetailPage() {
  const params = useParams<{ id: string }>();
  const projectId = params.id;

  const project = useLiveQuery(async () => db.projects.get(projectId), [projectId]);

  const [width, setWidth] = useState(DEFAULT_WIDTH);
  const [height, setHeight] = useState(DEFAULT_HEIGHT);
  const [aspectRatio, setAspectRatio] = useState(1);
  const [lockAspect, setLockAspect] = useState(DEFAULT_LOCK_ASPECT);
  const [brandId, setBrandId] = useState(DEFAULT_BRAND_ID);
  const [colorSetSize, setColorSetSize] = useState(DEFAULT_COLOR_SET);
  const [mode, setMode] = useState<QuantizeMode>(DEFAULT_MODE);
  const [quality, setQuality] = useState<QuantizeQuality>(DEFAULT_QUALITY);
  const [outlineTone, setOutlineTone] = useState<OutlineTone>(DEFAULT_OUTLINE_TONE);
  const [outlineWidth, setOutlineWidth] = useState(DEFAULT_OUTLINE_WIDTH);
  const [subjectHint, setSubjectHint] = useState<SubjectHint | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [status, setStatus] = useState('');
  const [saving, setSaving] = useState(false);
  const [settingsLoadedProjectId, setSettingsLoadedProjectId] = useState<string | null>(null);
  const [cropOpen, setCropOpen] = useState(false);
  const [cropSourceFile, setCropSourceFile] = useState<File | null>(null);
  const [cropSourceUrl, setCropSourceUrl] = useState<string | null>(null);
  const [cropSourceName, setCropSourceName] = useState('');
  const [cropRect, setCropRect] = useState<CropRect | null>(null);
  const [cropAdjusting, setCropAdjusting] = useState(false);
  const cropDragRef = useRef<{
    sx: number;
    sy: number;
    startRect: CropRect;
    handle: CropHandle;
  } | null>(null);
  const cropImgRef = useRef<HTMLImageElement | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [previewCanvas, setPreviewCanvas] = useState<HTMLCanvasElement | null>(null);

  const latestPattern = useLiveQuery(
    async () => getLatestPatternByProjectId(projectId),
    [projectId],
  );
  const [displayPattern, setDisplayPattern] = useState<Pattern | undefined>(() =>
    patternCacheByProjectId.get(projectId),
  );

  useEffect(() => {
    setSettingsLoadedProjectId(null);
    const restored = parseSettings(projectId);
    if (restored) {
      setWidth(restored.width);
      setHeight(restored.height);
      setLockAspect(restored.lockAspect);
      setBrandId(restored.brandId);
      setColorSetSize(restored.colorSetSize);
      setMode(restored.mode);
      setQuality(restored.quality);
      setOutlineTone(restored.outlineTone);
      setOutlineWidth(restored.outlineWidth);
    } else {
      setWidth(DEFAULT_WIDTH);
      setHeight(DEFAULT_HEIGHT);
      setLockAspect(DEFAULT_LOCK_ASPECT);
      setBrandId(DEFAULT_BRAND_ID);
      setColorSetSize(DEFAULT_COLOR_SET);
      setMode(DEFAULT_MODE);
      setQuality(DEFAULT_QUALITY);
      setOutlineTone(DEFAULT_OUTLINE_TONE);
      setOutlineWidth(DEFAULT_OUTLINE_WIDTH);
    }
    setSettingsLoadedProjectId(projectId);
  }, [projectId]);

  useEffect(() => {
    if (settingsLoadedProjectId !== projectId) return;
    try {
      persistSettings(projectId, {
        width: clampSize(width),
        height: clampSize(height),
        lockAspect,
        brandId,
        colorSetSize,
        mode,
        quality,
        outlineTone,
        outlineWidth: clamp(outlineWidth, 0, 2),
      });
    } catch {
      // Ignore localStorage failures without breaking generation flow.
    }
  }, [
    projectId,
    settingsLoadedProjectId,
    width,
    height,
    lockAspect,
    brandId,
    colorSetSize,
    mode,
    quality,
    outlineTone,
    outlineWidth,
  ]);

  useEffect(() => {
    let cancelled = false;

    async function refreshLatestPattern() {
      const latest = await getLatestPatternByProjectId(projectId);
      if (!latest || cancelled) return;
      patternCacheByProjectId.set(projectId, latest);
      setDisplayPattern(latest);
    }

    void refreshLatestPattern();

    const onFocus = () => {
      void refreshLatestPattern();
    };
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        void refreshLatestPattern();
      }
    };

    window.addEventListener('focus', onFocus);
    window.addEventListener('pageshow', onFocus);
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      cancelled = true;
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('pageshow', onFocus);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [projectId]);

  useEffect(() => {
    setDisplayPattern(patternCacheByProjectId.get(projectId));
  }, [projectId]);

  useEffect(() => {
    if (!latestPattern) return;
    patternCacheByProjectId.set(projectId, latestPattern);
    setDisplayPattern(latestPattern);
  }, [projectId, latestPattern]);

  const patternForView = latestPattern ?? displayPattern;

  useEffect(() => {
    if (!patternForView) return;

    const canvas = previewCanvas;
    if (!canvas) return;

    const cellSize = suggestChartCellSize(patternForView.width, patternForView.height, 700, 10, 22);
    const layout = getChartLayout(patternForView.width, patternForView.height, cellSize, 28);

    canvas.width = layout.totalWidth;
    canvas.height = layout.totalHeight;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    drawPatternChartToCanvas(ctx, patternForView, { cellSize, axisSize: 28, showLabels: true });
  }, [patternForView, previewCanvas]);

  useEffect(() => {
    let cancelled = false;
    if (settingsLoadedProjectId !== projectId) return () => {};

    async function restorePickedImage() {
      const cachedFile = pickedImageCacheByProjectId.get(projectId);
      if (cachedFile) {
        if (cancelled) return;
        setFile(cachedFile);
        setSubjectHint(subjectHintCacheByProjectId.get(projectId) ?? null);

        const dims = await readImageDimensions(cachedFile);
        if (cancelled) return;
        const nextRatio = dims.width > 0 && dims.height > 0 ? dims.width / dims.height : 1;
        setAspectRatio(nextRatio);

        if (lockAspect) {
          const fit = computeAspectFitSize(
            dims.width,
            dims.height,
            clampSize(width),
            clampSize(height),
          );
          setWidth(fit.width);
          setHeight(fit.height);
        }
        return;
      }

      try {
        const draft = await getProjectImageDraft(projectId);
        if (!draft || cancelled) return;
        const restoredFile = toFile(draft);
        const restoredHint = draft.subjectHint ?? null;
        pickedImageCacheByProjectId.set(projectId, restoredFile);
        subjectHintCacheByProjectId.set(projectId, restoredHint);
        setFile(restoredFile);
        setSubjectHint(restoredHint);

        const dims = await readImageDimensions(restoredFile);
        if (cancelled) return;
        const nextRatio = dims.width > 0 && dims.height > 0 ? dims.width / dims.height : 1;
        setAspectRatio(nextRatio);

        if (lockAspect) {
          const fit = computeAspectFitSize(
            dims.width,
            dims.height,
            clampSize(width),
            clampSize(height),
          );
          setWidth(fit.width);
          setHeight(fit.height);
        }
      } catch {
        // Silently fallback to current behavior when draft restore fails.
      }
    }

    void restorePickedImage();
    return () => {
      cancelled = true;
    };
  }, [projectId, settingsLoadedProjectId]);

  async function onPickFile(nextFile: File | null, nextHint?: SubjectHint | null) {
    const hintToPersist = nextHint === undefined ? subjectHint : nextHint;
    setFile(nextFile);
    if (nextFile) {
      pickedImageCacheByProjectId.set(projectId, nextFile);
      subjectHintCacheByProjectId.set(projectId, hintToPersist ?? null);
      setSubjectHint(hintToPersist ?? null);
      try {
        await saveProjectImageDraft({
          projectId,
          file: nextFile,
          subjectHint: hintToPersist ?? null,
        });
      } catch {
        setStatus('Image draft cache failed to save. Refresh may require re-selecting the file.');
      }
    } else {
      pickedImageCacheByProjectId.delete(projectId);
      subjectHintCacheByProjectId.delete(projectId);
      setSubjectHint(null);
      try {
        await clearProjectImageDraft(projectId);
      } catch {
        setStatus('Image draft cache failed to clear.');
      }
    }
    if (!nextFile) return;

    const dims = await readImageDimensions(nextFile);
    const nextRatio = dims.width > 0 && dims.height > 0 ? dims.width / dims.height : 1;
    setAspectRatio(nextRatio);

    if (lockAspect) {
      const fit = computeAspectFitSize(dims.width, dims.height, clampSize(width), clampSize(height));
      setWidth(fit.width);
      setHeight(fit.height);
    }
  }

  function resetCropModal() {
    if (cropSourceUrl) URL.revokeObjectURL(cropSourceUrl);
    setCropOpen(false);
    setCropSourceFile(null);
    setCropSourceUrl(null);
    setCropSourceName('');
    setCropRect(null);
    cropDragRef.current = null;
    setCropAdjusting(false);
  }

  async function onChooseFileWithCrop(nextFile: File | null) {
    if (!nextFile) {
      return;
    }

    if (cropSourceUrl) URL.revokeObjectURL(cropSourceUrl);
    const url = URL.createObjectURL(nextFile);
    setCropSourceFile(nextFile);
    setCropSourceUrl(url);
    setCropSourceName(nextFile.name);
    setCropRect(null);
    setCropOpen(true);
  }

  async function onApplyCrop() {
    if (!cropSourceUrl) return;
    const img = cropImgRef.current;
    if (!img || img.naturalWidth <= 0 || img.naturalHeight <= 0) return;

    let sx = 0;
    let sy = 0;
    let sw = img.naturalWidth;
    let sh = img.naturalHeight;

    if (cropRect && cropRect.w >= 2 && cropRect.h >= 2) {
      const scaleX = img.naturalWidth / Math.max(1, img.clientWidth);
      const scaleY = img.naturalHeight / Math.max(1, img.clientHeight);
      sx = Math.round(cropRect.x * scaleX);
      sy = Math.round(cropRect.y * scaleY);
      sw = Math.max(1, Math.round(cropRect.w * scaleX));
      sh = Math.max(1, Math.round(cropRect.h * scaleY));
      sx = clamp(sx, 0, img.naturalWidth - 1);
      sy = clamp(sy, 0, img.naturalHeight - 1);
      sw = clamp(sw, 1, img.naturalWidth - sx);
      sh = clamp(sh, 1, img.naturalHeight - sy);
    }

    const canvas = document.createElement('canvas');
    canvas.width = sw;
    canvas.height = sh;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(img, sx, sy, sw, sh, 0, 0, sw, sh);

    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
    if (!blob) return;

    const base = cropSourceName.replace(/\.[^.]+$/, '') || 'crop';
    const croppedFile = new File([blob], `${base}-crop.png`, { type: 'image/png' });
    const nextHint: SubjectHint = { x: 0, y: 0, w: 1, h: 1 };
    resetCropModal();
    await onPickFile(croppedFile, nextHint);
  }

  function updateCropByPointer(clientX: number, clientY: number) {
    const drag = cropDragRef.current;
    const img = cropImgRef.current;
    if (!drag || !img) return;

    const rect = img.getBoundingClientRect();
    const x = clamp(clientX - rect.left, 0, rect.width);
    const y = clamp(clientY - rect.top, 0, rect.height);
    const dx = x - drag.sx;
    const dy = y - drag.sy;
    const minSize = 24;

    const startLeft = drag.startRect.x;
    const startTop = drag.startRect.y;
    const startRight = drag.startRect.x + drag.startRect.w;
    const startBottom = drag.startRect.y + drag.startRect.h;

    if (drag.handle === 'move') {
      const w = drag.startRect.w;
      const h = drag.startRect.h;
      const nextX = clamp(startLeft + dx, 0, Math.max(0, rect.width - w));
      const nextY = clamp(startTop + dy, 0, Math.max(0, rect.height - h));
      setCropRect({ x: nextX, y: nextY, w, h });
      return;
    }

    let left = startLeft;
    let right = startRight;
    let top = startTop;
    let bottom = startBottom;

    if (drag.handle.includes('w')) left = clamp(startLeft + dx, 0, startRight - minSize);
    if (drag.handle.includes('e')) right = clamp(startRight + dx, startLeft + minSize, rect.width);
    if (drag.handle.includes('n')) top = clamp(startTop + dy, 0, startBottom - minSize);
    if (drag.handle.includes('s')) bottom = clamp(startBottom + dy, startTop + minSize, rect.height);

    if (drag.handle === 'n') top = clamp(startTop + dy, 0, startBottom - minSize);
    if (drag.handle === 's') bottom = clamp(startBottom + dy, startTop + minSize, rect.height);
    if (drag.handle === 'w') left = clamp(startLeft + dx, 0, startRight - minSize);
    if (drag.handle === 'e') right = clamp(startRight + dx, startLeft + minSize, rect.width);

    setCropRect({ x: left, y: top, w: right - left, h: bottom - top });
  }

  function startCropAdjust(e: React.PointerEvent, handle: CropHandle) {
    if (!cropRect) return;
    e.preventDefault();
    e.stopPropagation();
    const img = cropImgRef.current;
    if (!img) return;
    const rect = img.getBoundingClientRect();
    const sx = clamp(e.clientX - rect.left, 0, rect.width);
    const sy = clamp(e.clientY - rect.top, 0, rect.height);
    cropDragRef.current = {
      sx,
      sy,
      startRect: cropRect,
      handle,
    };
    setCropAdjusting(true);
  }

  useEffect(() => {
    if (!cropAdjusting) return;
    const onMove = (e: PointerEvent) => updateCropByPointer(e.clientX, e.clientY);
    const onUp = () => {
      cropDragRef.current = null;
      setCropAdjusting(false);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
  }, [cropAdjusting]);

  useEffect(() => {
    return () => {
      if (cropSourceUrl) URL.revokeObjectURL(cropSourceUrl);
    };
  }, [cropSourceUrl]);

  function onWidthChange(raw: string) {
    const nextWidth = clampSize(Number(raw));
    setWidth(nextWidth);

    if (!lockAspect) return;

    const nextHeight = clampSize(Math.round(nextWidth / Math.max(0.01, aspectRatio)));
    setHeight(nextHeight);
  }

  function onHeightChange(raw: string) {
    const nextHeight = clampSize(Number(raw));
    setHeight(nextHeight);

    if (!lockAspect) return;

    const nextWidth = clampSize(Math.round(nextHeight * Math.max(0.01, aspectRatio)));
    setWidth(nextWidth);
  }

  async function onGenerateAndSave() {
    if (!file) {
      setStatus('Please choose an image first.');
      return;
    }

    const brand = getBrandPaletteById(brandId) ?? BRAND_PALETTES[0];

    setSaving(true);
    setStatus('Uploading image...');

    try {
      setStatus(`Generating (${mode}/${quality})...`);
      const data = await generatePattern({
        file,
        width: clampSize(width),
        height: clampSize(height),
        preserveAspectRatio: true,
        brandId: brand.id,
        colorSetSize,
        mode,
        quality,
        outlineTone,
        outlineWidth,
        subjectBias: 'foreground',
        subjectBox: mode === 'subject' ? subjectHint : null,
      });

      const palette = Uint8Array.from(data.palette);
      const indices = Uint16Array.from(data.indices);

      setStatus('Saving pattern...');
      await saveQuantizedPattern({
        projectId,
        width: data.width,
        height: data.height,
        palette,
        paletteCodes: data.paletteCodes,
        indices,
        counts: data.counts,
        brandId: data.brandId ?? brand.id,
      });

      setStatus(`Saved ${data.width} x ${data.height} pattern with ${data.paletteCodes.length} colors.`);
    } catch (e) {
      setStatus(`Failed: ${(e as Error).message}`);
    } finally {
      setSaving(false);
    }
  }

  if (!project) {
    return (
      <div className="space-y-3">
        <h1 className="text-xl font-semibold">Project</h1>
        <p className="text-sm text-gray-600">Project not found (or still loading).</p>
        <Link href="/projects" className="text-sm hover:underline">
          Back to Projects
        </Link>
      </div>
    );
  }

  const counts =
    patternForView?.counts ??
    (patternForView?.palette && patternForView?.indices
      ? computeCountsFromPattern(patternForView)
      : undefined);
  const countColorMap: Record<string, string> = (() => {
    if (!patternForView?.palette) return {};
    const pal = toUint8Array(patternForView.palette);
    if (!pal) return {};

    const fallbackHex = getPaletteHex({ palette: pal });
    const labels = patternForView.paletteCodes ?? fallbackHex;
    const out: Record<string, string> = {};

    for (let i = 0; i < labels.length; i++) {
      if (!out[labels[i]] && fallbackHex[i]) out[labels[i]] = fallbackHex[i];
    }

    return out;
  })();
  const previewSizeText = patternForView ? `${patternForView.width} x ${patternForView.height}` : '';

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-4">
        <div className="min-w-0">
          <h1 className="truncate text-xl font-semibold">{project.name}</h1>
          <p className="text-sm text-gray-600">{project.note || 'No note.'}</p>
        </div>

        <Link
          href={`/projects/${projectId}/editor`}
          className="rounded border px-3 py-1 text-sm hover:bg-gray-50"
        >
          Open Editor
        </Link>
      </div>

      <section className="rounded border p-4 space-y-4">
        <h2 className="font-medium">Import Image - Brand Quantize - Save</h2>

        <div className="grid gap-4 md:grid-cols-3">
          <div className="space-y-3 md:col-span-1">
            <div>
              <div className="mb-1 text-sm text-gray-700">Choose image</div>
              <button
                type="button"
                className="w-full rounded border-2 border-dashed border-gray-400 p-4 text-left text-sm hover:bg-gray-50"
                onClick={() => fileInputRef.current?.click()}
              >
                <div className="font-medium">Add / Select file</div>
                <div className="text-gray-600">{file ? file.name : 'No file selected'}</div>
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => {
                  void onChooseFileWithCrop(e.target.files?.[0] ?? null);
                  e.currentTarget.value = '';
                }}
              />
              {file && (
                <button
                  type="button"
                  className="mt-2 rounded border px-2 py-1 text-xs text-gray-700 hover:bg-gray-50"
                  onClick={() => void onPickFile(null, null)}
                >
                  Remove image
                </button>
              )}
            </div>

            <label className="space-y-1 text-sm block">
              <div className="text-gray-700">Brand</div>
              <select
                className="w-full rounded border px-2 py-1"
                value={brandId}
                onChange={(e) => setBrandId(e.target.value)}
              >
                {BRAND_PALETTES.map((brand) => (
                  <option key={brand.id} value={brand.id}>
                    {brand.name}
                  </option>
                ))}
              </select>
            </label>

            <label className="space-y-1 text-sm block">
              <div className="text-gray-700">Color set</div>
              <select
                className="w-full rounded border px-2 py-1"
                value={colorSetSize}
                onChange={(e) => setColorSetSize(Number(e.target.value))}
              >
                {COLOR_SET_SIZES.map((size) => (
                  <option key={size} value={size}>
                    {size}
                  </option>
                ))}
              </select>
            </label>

            <label className="space-y-1 text-sm block">
              <div className="text-gray-700">Mode</div>
              <select className="w-full rounded border px-2 py-1" value={mode} onChange={(e) => setMode(e.target.value as QuantizeMode)}>
                <option value="full">Full image</option>
                <option value="subject">Extract subject</option>
              </select>
            </label>

            <label className="space-y-1 text-sm block">
              <div className="text-gray-700">Quality</div>
              <select className="w-full rounded border px-2 py-1" value={quality} onChange={(e) => setQuality(e.target.value as QuantizeQuality)}>
                <option value="clean">Clean</option>
                <option value="balanced">Balanced</option>
                <option value="detailed">Detailed</option>
              </select>
            </label>

            <div className="flex items-end gap-3 text-sm">
              <label className="space-y-1">
                <div className="text-gray-700">Outline</div>
                <select
                  className="w-24 rounded border px-2 py-1"
                  value={outlineTone}
                  onChange={(e) => setOutlineTone(e.target.value as OutlineTone)}
                >
                  <option value="none">None</option>
                  <option value="dark">Dark</option>
                  <option value="black">Black</option>
                </select>
              </label>

              <label className="space-y-1">
                <div className="text-gray-700">Width</div>
                <select
                  className="w-20 rounded border px-2 py-1"
                  value={outlineWidth}
                  onChange={(e) => setOutlineWidth(Number(e.target.value))}
                >
                  <option value={0}>0</option>
                  <option value={1}>1</option>
                  <option value={2}>2</option>
                </select>
              </label>
            </div>

            <div className="flex items-end gap-3 text-sm">
              <label className="space-y-1">
                <div className="text-gray-700">Width</div>
                <input
                  className="w-24 rounded border px-2 py-1"
                  type="number"
                  min={1}
                  max={256}
                  value={width}
                  onChange={(e) => onWidthChange(e.target.value)}
                />
              </label>

              <label className="space-y-1">
                <div className="text-gray-700">Height</div>
                <input
                  className="w-24 rounded border px-2 py-1"
                  type="number"
                  min={1}
                  max={256}
                  value={height}
                  onChange={(e) => onHeightChange(e.target.value)}
                />
              </label>
            </div>

            <label className="flex items-center gap-2 text-sm text-gray-700">
              <input
                type="checkbox"
                checked={lockAspect}
                onChange={(e) => setLockAspect(e.target.checked)}
              />
              Keep aspect ratio
            </label>

            <div className="text-xs text-gray-600">Selected color set: {colorSetSize}</div>

            <button
              className="rounded border px-3 py-1 text-sm hover:bg-gray-50 disabled:opacity-50"
              onClick={onGenerateAndSave}
              disabled={saving || !file}
            >
              {saving ? 'Working...' : 'Generate & Save'}
            </button>

            {status && <p className="text-sm text-gray-600">{status}</p>}
          </div>

          <div className="space-y-4 md:col-span-2">
            <div className="rounded border p-3">
              <div className="flex items-center justify-between">
                <div className="text-sm text-gray-700">Latest saved chart</div>
                {patternForView && <div className="text-xs text-gray-600">{previewSizeText}</div>}
              </div>

              {patternForView ? (
                <div className="mt-3 flex gap-4">
                  <div className="w-full overflow-auto rounded border bg-white p-2">
                    <canvas
                      ref={setPreviewCanvas}
                      className="block h-auto w-full"
                      style={{ imageRendering: 'pixelated' }}
                    />
                  </div>

                  <div className="min-w-0 w-64 space-y-4">
                    <div>
                      <div className="mb-2 text-sm font-medium">Counts</div>
                      {!counts || Object.keys(counts).length === 0 ? (
                        <p className="text-sm text-gray-600">No counts available.</p>
                      ) : (
                        <ul className="space-y-1 text-sm">
                          {Object.entries(counts)
                            .sort((a, b) =>
                              a[0].localeCompare(b[0], undefined, { numeric: true, sensitivity: 'base' }),
                            )
                            .map(([code, cnt]) => {
                              const swatch = countColorMap[code] ?? (code.startsWith('#') ? code : '#FFFFFF');
                              return (
                                <li key={code} className="flex items-center justify-between gap-3">
                                  <div className="flex items-center gap-2 min-w-0">
                                    <span className="h-4 w-4 rounded border" style={{ background: swatch }} />
                                    <span className="truncate text-gray-700">{code}</span>
                                  </div>
                                  <span className="text-gray-600">{cnt}</span>
                                </li>
                              );
                            })}
                        </ul>
                      )}
                    </div>
                  </div>
                </div>
              ) : (
                <p className="mt-2 text-sm text-gray-600">No pattern saved yet.</p>
              )}
            </div>
          </div>
        </div>
      </section>

      {cropOpen && cropSourceUrl && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <div className="w-full max-w-3xl rounded-lg bg-white p-4 shadow-xl space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="font-medium">Crop image</h3>
              <button className="rounded border px-2 py-1 text-sm hover:bg-gray-50" onClick={resetCropModal}>
                Cancel
              </button>
            </div>
            <p className="text-xs text-gray-600">Drag on the image to select crop area.</p>

            <div className="overflow-auto rounded border bg-gray-50 p-2">
              <div className="inline-block relative">
                <img
                  ref={cropImgRef}
                  src={cropSourceUrl}
                  alt="Crop preview"
                  className="max-h-[70vh] w-auto select-none"
                  draggable={false}
                  onLoad={() => {
                    const el = cropImgRef.current;
                    if (!el || cropRect) return;
                    const marginX = Math.max(8, Math.floor(el.clientWidth * 0.06));
                    const marginY = Math.max(8, Math.floor(el.clientHeight * 0.06));
                    setCropRect({
                      x: marginX,
                      y: marginY,
                      w: Math.max(24, el.clientWidth - marginX * 2),
                      h: Math.max(24, el.clientHeight - marginY * 2),
                    });
                  }}
                />
                {cropRect && cropRect.w > 1 && cropRect.h > 1 && (
                  <div
                    className="absolute border-2 border-black/90 bg-transparent"
                    style={{
                      left: `${cropRect.x}px`,
                      top: `${cropRect.y}px`,
                      width: `${cropRect.w}px`,
                      height: `${cropRect.h}px`,
                    }}
                    onPointerDown={(e) => startCropAdjust(e, 'move')}
                  />
                )}
                {cropRect && cropRect.w > 1 && cropRect.h > 1 && cropAdjusting && (
                  <>
                    <div className="pointer-events-none absolute border-l border-white/80" style={{ left: `${cropRect.x + cropRect.w / 3}px`, top: `${cropRect.y}px`, height: `${cropRect.h}px` }} />
                    <div className="pointer-events-none absolute border-l border-white/80" style={{ left: `${cropRect.x + (cropRect.w * 2) / 3}px`, top: `${cropRect.y}px`, height: `${cropRect.h}px` }} />
                    <div className="pointer-events-none absolute border-t border-white/80" style={{ left: `${cropRect.x}px`, top: `${cropRect.y + cropRect.h / 3}px`, width: `${cropRect.w}px` }} />
                    <div className="pointer-events-none absolute border-t border-white/80" style={{ left: `${cropRect.x}px`, top: `${cropRect.y + (cropRect.h * 2) / 3}px`, width: `${cropRect.w}px` }} />
                  </>
                )}
                {cropRect && cropRect.w > 1 && cropRect.h > 1 && (
                  <>
                    <div className="absolute -ml-2 -mt-2 h-4 w-4 cursor-nwse-resize bg-black" style={{ left: `${cropRect.x}px`, top: `${cropRect.y}px` }} onPointerDown={(e) => startCropAdjust(e, 'nw')} />
                    <div className="absolute -mt-2 h-4 w-4 cursor-ns-resize bg-black" style={{ left: `${cropRect.x + cropRect.w / 2 - 8}px`, top: `${cropRect.y}px` }} onPointerDown={(e) => startCropAdjust(e, 'n')} />
                    <div className="absolute -mr-2 -mt-2 h-4 w-4 cursor-nesw-resize bg-black" style={{ left: `${cropRect.x + cropRect.w - 8}px`, top: `${cropRect.y}px` }} onPointerDown={(e) => startCropAdjust(e, 'ne')} />
                    <div className="absolute -ml-2 h-4 w-4 cursor-ew-resize bg-black" style={{ left: `${cropRect.x}px`, top: `${cropRect.y + cropRect.h / 2 - 8}px` }} onPointerDown={(e) => startCropAdjust(e, 'w')} />
                    <div className="absolute -mr-2 h-4 w-4 cursor-ew-resize bg-black" style={{ left: `${cropRect.x + cropRect.w - 8}px`, top: `${cropRect.y + cropRect.h / 2 - 8}px` }} onPointerDown={(e) => startCropAdjust(e, 'e')} />
                    <div className="absolute -ml-2 -mb-2 h-4 w-4 cursor-nesw-resize bg-black" style={{ left: `${cropRect.x}px`, top: `${cropRect.y + cropRect.h - 8}px` }} onPointerDown={(e) => startCropAdjust(e, 'sw')} />
                    <div className="absolute -mb-2 h-4 w-4 cursor-ns-resize bg-black" style={{ left: `${cropRect.x + cropRect.w / 2 - 8}px`, top: `${cropRect.y + cropRect.h - 8}px` }} onPointerDown={(e) => startCropAdjust(e, 's')} />
                    <div className="absolute -mr-2 -mb-2 h-4 w-4 cursor-nwse-resize bg-black" style={{ left: `${cropRect.x + cropRect.w - 8}px`, top: `${cropRect.y + cropRect.h - 8}px` }} onPointerDown={(e) => startCropAdjust(e, 'se')} />
                  </>
                )}
              </div>
            </div>

            <div className="flex justify-end gap-2">
              <button
                className="rounded border px-3 py-1 text-sm hover:bg-gray-50"
                onClick={async () => {
                  const original = cropSourceFile;
                  const img = cropImgRef.current;
                  const rect = cropRect;
                  let nextHint: SubjectHint | null = null;
                  if (img && rect && rect.w >= 2 && rect.h >= 2) {
                    nextHint = {
                      x: clamp(rect.x / Math.max(1, img.clientWidth), 0, 1),
                      y: clamp(rect.y / Math.max(1, img.clientHeight), 0, 1),
                      w: clamp(rect.w / Math.max(1, img.clientWidth), 0, 1),
                      h: clamp(rect.h / Math.max(1, img.clientHeight), 0, 1),
                    };
                  }
                  resetCropModal();
                  if (!original) return;
                  await onPickFile(original, nextHint);
                }}
              >
                Use original
              </button>
              <button className="rounded border px-3 py-1 text-sm hover:bg-gray-50" onClick={() => void onApplyCrop()}>
                Apply crop
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

