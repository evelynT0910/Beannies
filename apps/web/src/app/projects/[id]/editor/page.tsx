'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useLiveQuery } from 'dexie-react-hooks';
import React, { useEffect, useMemo, useRef, useState } from 'react';

import { db, type Pattern } from '@/services/db/db';
import { getLatestPatternByProjectId, updatePatternEdits } from '@/features/patterns/pattern.service';
import {
  type ChartLayout,
  computeCounts,
  drawPatternChartToCanvas,
  getChartLayout,
  getPaletteHex,
  getPaletteLabels,
  suggestChartCellSize,
  toUint16Array,
  toUint8Array,
} from '@/features/patterns/pattern.render';
import { getBrandPaletteById, type BrandColor } from '@/lib/color/brandPalettes';

const BLANK_INDEX = 0xffff;

type Tool = 'brush' | 'eraser' | 'erase-region' | 'replace-region' | 'eyedropper' | 'pan';
type PaletteSource = 'current' | 'full';

function clampInt(v: number, min: number, max: number) {
  const n = Math.floor(v);
  return Math.max(min, Math.min(max, n));
}

function getCellFromPointer(
  e: React.PointerEvent<HTMLCanvasElement>,
  gridW: number,
  gridH: number,
  layout: Pick<ChartLayout, 'cellSize' | 'gridLeft' | 'gridTop'>,
) {
  const rect = e.currentTarget.getBoundingClientRect();
  const scaleX = e.currentTarget.width / rect.width;
  const scaleY = e.currentTarget.height / rect.height;

  const px = (e.clientX - rect.left) * scaleX - layout.gridLeft;
  const py = (e.clientY - rect.top) * scaleY - layout.gridTop;

  if (px < 0 || py < 0) return null;

  const cellX = Math.floor(px / layout.cellSize);
  const cellY = Math.floor(py / layout.cellSize);

  if (cellX < 0 || cellX >= gridW || cellY < 0 || cellY >= gridH) return null;
  return { cellX, cellY };
}

export default function PatternEditorPage() {
  const params = useParams<{ id: string }>();
  const projectId = params.id;

  const project = useLiveQuery(async () => db.projects.get(projectId), [projectId]);
  const pattern = useLiveQuery(async () => getLatestPatternByProjectId(projectId), [projectId]);

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <p className="text-sm text-gray-600">{project ? project.name : '加载中...'}</p>
        </div>

        <Link href={`/projects/${projectId}`} className="rounded border px-3 py-1 text-sm hover:bg-gray-50">
          返回
        </Link>
      </div>

      {!pattern ? (
        <p className="text-sm text-gray-600">还没有保存图纸，请先在详情页生成并保存。</p>
      ) : (
        <EditorCore key={pattern.id} pattern={pattern} projectId={projectId} />
      )}
    </div>
  );
}

function EditorCore(props: { pattern: Pattern; projectId: string }) {
  const { pattern } = props;

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const layoutRef = useRef<Pick<ChartLayout, 'cellSize' | 'gridLeft' | 'gridTop'> | null>(null);
  const paintingRef = useRef(false);
  const lastPaintedCellRef = useRef<number | null>(null);
  const panRef = useRef<{ active: boolean; pointerId: number; lastX: number; lastY: number }>({
    active: false,
    pointerId: -1,
    lastX: 0,
    lastY: 0,
  });
  const zoomAnchorRef = useRef<{ ratioX: number; ratioY: number; offsetX: number; offsetY: number } | null>(null);

  const gridW = pattern.width;
  const gridH = pattern.height;

  const initialPalette = useMemo(() => {
    const pal = toUint8Array(pattern.palette);
    return pal ? new Uint8Array(pal) : null;
  }, [pattern.palette]);

  const initialIndices = useMemo(() => {
    const idx = toUint16Array(pattern.indices);
    return idx ? new Uint16Array(idx) : null;
  }, [pattern.indices]);

  const initialPaletteCodes = useMemo(() => {
    if (!initialPalette) return [];
    const size = Math.floor(initialPalette.length / 3);
    const labels = pattern.paletteCodes ?? [];
    return new Array(size).fill(0).map((_, i) => labels[i] ?? `#${i + 1}`);
  }, [initialPalette, pattern.paletteCodes]);

  const [localPalette, setLocalPalette] = useState<Uint8Array | null>(initialPalette);
  const [localPaletteCodes, setLocalPaletteCodes] = useState<string[]>(initialPaletteCodes);
  const [localIndices, setLocalIndices] = useState<Uint16Array | null>(initialIndices);
  const [selectedIndex, setSelectedIndex] = useState<number | null>(
    initialPalette && initialPalette.length >= 3 ? 0 : null,
  );
  const [selectedFullColorId, setSelectedFullColorId] = useState<number | null>(null);
  const [paletteSource, setPaletteSource] = useState<PaletteSource>('current');
  const [tool, setTool] = useState<Tool>('pan');
  const [zoomPct, setZoomPct] = useState(100);
  const [dirty, setDirty] = useState(false);
  const [saveStatus, setSaveStatus] = useState('');
  const [isPanning, setIsPanning] = useState(false);
  const [paletteSearch, setPaletteSearch] = useState('');
  const [paletteSearchStatus, setPaletteSearchStatus] = useState('');
  const [replaceFromCode, setReplaceFromCode] = useState('');
  const [replaceToCode, setReplaceToCode] = useState('');
  const [replaceStatus, setReplaceStatus] = useState('');

  const indicesRef = useRef(localIndices);
  const paletteRef = useRef(localPalette);
  const paletteCodesRef = useRef(localPaletteCodes);

  useEffect(() => {
    indicesRef.current = localIndices;
  }, [localIndices]);

  useEffect(() => {
    paletteRef.current = localPalette;
  }, [localPalette]);

  useEffect(() => {
    paletteCodesRef.current = localPaletteCodes;
  }, [localPaletteCodes]);

  const editable = Boolean(localPalette && localIndices);
  const paletteSize = localPalette ? Math.floor(localPalette.length / 3) : 0;

  const brandPalette = useMemo(
    () => (pattern.brandId ? getBrandPaletteById(pattern.brandId) : undefined),
    [pattern.brandId],
  );
  const fullPaletteColors = brandPalette?.colors ?? [];

  function getLocalColor(index: number) {
    const pal = paletteRef.current;
    if (!pal) return null;
    if (index < 0 || index >= Math.floor(pal.length / 3)) return null;
    return {
      r: pal[index * 3] ?? 0,
      g: pal[index * 3 + 1] ?? 0,
      b: pal[index * 3 + 2] ?? 0,
    };
  }

  function findLocalIndexByBrandColor(color: BrandColor) {
    const pal = paletteRef.current;
    const codes = paletteCodesRef.current;
    if (!pal) return -1;

    const k = Math.floor(pal.length / 3);
    for (let i = 0; i < k; i++) {
      const code = codes[i];
      if (code === color.code) return i;
    }

    for (let i = 0; i < k; i++) {
      if (
        (pal[i * 3] ?? -1) === color.r &&
        (pal[i * 3 + 1] ?? -1) === color.g &&
        (pal[i * 3 + 2] ?? -1) === color.b
      ) {
        return i;
      }
    }

    return -1;
  }

  function ensureColorInLocalPalette(color: BrandColor) {
    const pal = paletteRef.current;
    if (!pal) return null;

    const existing = findLocalIndexByBrandColor(color);
    if (existing >= 0) return existing;

    const next = new Uint8Array(pal.length + 3);
    next.set(pal, 0);
    const index = Math.floor(pal.length / 3);
    next[index * 3] = color.r;
    next[index * 3 + 1] = color.g;
    next[index * 3 + 2] = color.b;

    const nextCodes = [...paletteCodesRef.current, color.code];

    paletteRef.current = next;
    paletteCodesRef.current = nextCodes;
    setLocalPalette(next);
    setLocalPaletteCodes(nextCodes);
    setSelectedIndex(index);
    setDirty(true);
    setSaveStatus('');

    return index;
  }

  function resolvePaintIndex() {
    const pal = paletteRef.current;
    if (!pal) return null;
    const size = Math.floor(pal.length / 3);

    if (paletteSource === 'full' && selectedFullColorId !== null && fullPaletteColors.length > 0) {
      const color = fullPaletteColors.find((c) => c.id === selectedFullColorId);
      if (!color) return null;
      return ensureColorInLocalPalette(color);
    }

    if (selectedIndex !== null && selectedIndex >= 0 && selectedIndex < size) {
      return selectedIndex;
    }

    if (selectedFullColorId !== null && fullPaletteColors.length > 0) {
      const color = fullPaletteColors.find((c) => c.id === selectedFullColorId);
      if (!color) return null;
      return ensureColorInLocalPalette(color);
    }

    return null;
  }

  function commitIndices(next: Uint16Array) {
    indicesRef.current = next;
    setLocalIndices(next);
    setDirty(true);
    setSaveStatus('');
  }

  function setCellValue(flatIndex: number, value: number) {
    const src = indicesRef.current;
    if (!src) return false;
    if (flatIndex < 0 || flatIndex >= src.length) return false;
    if (src[flatIndex] === value) return false;

    const next = new Uint16Array(src);
    next[flatIndex] = value;
    commitIndices(next);
    return true;
  }

  function floodFillReplace(startIndex: number, replacement: number) {
    const src = indicesRef.current;
    if (!src) return;

    const target = src[startIndex];
    const currentPaletteSize = Math.floor((paletteRef.current?.length ?? 0) / 3);

    if (target >= currentPaletteSize) return;
    if (target === replacement) return;

    const next = new Uint16Array(src);
    const queue: number[] = [startIndex];
    let head = 0;
    next[startIndex] = replacement;
    let changed = 1;

    while (head < queue.length) {
      const p = queue[head++];
      const x = p % gridW;
      const y = Math.floor(p / gridW);

      const neighbors = [
        y > 0 ? p - gridW : -1,
        y + 1 < gridH ? p + gridW : -1,
        x > 0 ? p - 1 : -1,
        x + 1 < gridW ? p + 1 : -1,
      ];

      for (let i = 0; i < neighbors.length; i++) {
        const ni = neighbors[i];
        if (ni < 0) continue;
        if (next[ni] !== target) continue;
        next[ni] = replacement;
        changed++;
        queue.push(ni);
      }
    }

    if (changed > 0) commitIndices(next);
  }

  function applyToolAtCell(cellX: number, cellY: number) {
    const flatIndex = cellY * gridW + cellX;

    if (tool === 'brush') {
      const paintIndex = resolvePaintIndex();
      if (paintIndex === null) {
        setSaveStatus('请先从调色板选择颜色。');
        return;
      }
      void setCellValue(flatIndex, paintIndex);
      return;
    }

    if (tool === 'eraser') {
      void setCellValue(flatIndex, BLANK_INDEX);
      return;
    }

    if (tool === 'eyedropper') {
      const src = indicesRef.current;
      if (!src) return;
      const picked = src[flatIndex];
      if (picked >= Math.floor((paletteRef.current?.length ?? 0) / 3)) return;
      setSelectedIndex(picked);
      setSelectedFullColorId(null);
      setPaletteSource('current');
      setTool('brush');
      return;
    }

    if (tool === 'erase-region') {
      floodFillReplace(flatIndex, BLANK_INDEX);
      return;
    }

    if (tool === 'replace-region') {
      const paintIndex = resolvePaintIndex();
      if (paintIndex === null) {
        setSaveStatus('请先选择目标颜色。');
        return;
      }
      floodFillReplace(flatIndex, paintIndex);
    }
  }

  function paintFromPointerEvent(e: React.PointerEvent<HTMLCanvasElement>) {
    const layout = layoutRef.current;
    if (!layout) return;
    const cell = getCellFromPointer(e, gridW, gridH, layout);
    if (!cell) return;

    const flatIndex = cell.cellY * gridW + cell.cellX;
    if (lastPaintedCellRef.current === flatIndex) return;
    lastPaintedCellRef.current = flatIndex;
    applyToolAtCell(cell.cellX, cell.cellY);
  }

  function beginPan(pointerId: number, clientX: number, clientY: number) {
    panRef.current = {
      active: true,
      pointerId,
      lastX: clientX,
      lastY: clientY,
    };
    setIsPanning(true);
  }

  function movePan(clientX: number, clientY: number) {
    const pan = panRef.current;
    if (!pan.active) return;
    const viewport = viewportRef.current;
    if (!viewport) return;

    const dx = clientX - pan.lastX;
    const dy = clientY - pan.lastY;
    pan.lastX = clientX;
    pan.lastY = clientY;

    viewport.scrollLeft -= dx;
    viewport.scrollTop -= dy;
  }

  function endPan() {
    if (!panRef.current.active) return;
    panRef.current.active = false;
    panRef.current.pointerId = -1;
    setIsPanning(false);
  }

  const currentSwatches = useMemo(() => {
    if (!localPalette || !localIndices) return [] as Array<{ index: number; code: string; hex: string }>;

    const paletteLen = Math.floor(localPalette.length / 3);
    const used = new Set<number>();
    for (let i = 0; i < localIndices.length; i++) {
      const pi = localIndices[i];
      if (pi < paletteLen) used.add(pi);
    }

    const hexes = getPaletteHex({ palette: localPalette });
    return Array.from(used)
      .sort((a, b) =>
        (localPaletteCodes[a] ?? `#${a + 1}`).localeCompare(localPaletteCodes[b] ?? `#${b + 1}`, undefined, {
          numeric: true,
          sensitivity: 'base',
        }),
      )
      .map((i) => ({
        index: i,
        code: localPaletteCodes[i] ?? `#${i + 1}`,
        hex: hexes[i] ?? '#FFFFFF',
      }));
  }, [localPalette, localIndices, localPaletteCodes]);

  const normalizedPaletteSearch = paletteSearch.trim().toUpperCase();

  const filteredCurrentSwatches = useMemo(() => {
    if (!normalizedPaletteSearch) return currentSwatches;
    return currentSwatches.filter((sw) => sw.code.toUpperCase().includes(normalizedPaletteSearch));
  }, [currentSwatches, normalizedPaletteSearch]);

  const filteredFullPaletteColors = useMemo(() => {
    if (!normalizedPaletteSearch) return fullPaletteColors;
    return fullPaletteColors.filter((c) => c.code.toUpperCase().includes(normalizedPaletteSearch));
  }, [fullPaletteColors, normalizedPaletteSearch]);

  useEffect(() => {
    if (paletteSource !== 'current') return;
    if (currentSwatches.length === 0) return;
    if (selectedIndex === null || !currentSwatches.some((sw) => sw.index === selectedIndex)) {
      setSelectedIndex(currentSwatches[0]?.index ?? null);
    }
  }, [selectedIndex, currentSwatches, paletteSource]);

  useEffect(() => {
    setPaletteSearchStatus('');
  }, [paletteSource, paletteSearch]);

  const counts = useMemo(() => {
    if (localPalette && localIndices) return computeCounts(localPalette, localIndices, localPaletteCodes);
    return pattern.counts ?? {};
  }, [localPalette, localIndices, localPaletteCodes, pattern.counts]);

  const countColorMap = useMemo(() => {
    const out: Record<string, string> = {};
    for (const sw of currentSwatches) {
      if (!out[sw.code]) out[sw.code] = sw.hex;
    }
    return out;
  }, [currentSwatches]);

  const baseCellSize = useMemo(
    () => suggestChartCellSize(gridW, gridH, 760, 10, 24),
    [gridW, gridH],
  );

  const zoomCellSize = clampInt(Math.round((baseCellSize * zoomPct) / 100), 4, 72);

  function setZoomWithAnchor(nextPct: number, clientX?: number, clientY?: number) {
    const next = clampInt(nextPct, 30, 400);
    if (next === zoomPct) return;

    const viewport = viewportRef.current;
    const canvas = canvasRef.current;

    if (viewport && canvas) {
      const rect = viewport.getBoundingClientRect();
      const offsetX = clientX !== undefined ? clientX - rect.left : viewport.clientWidth / 2;
      const offsetY = clientY !== undefined ? clientY - rect.top : viewport.clientHeight / 2;
      const contentX = viewport.scrollLeft + offsetX;
      const contentY = viewport.scrollTop + offsetY;
      const oldW = Math.max(1, canvas.width);
      const oldH = Math.max(1, canvas.height);
      zoomAnchorRef.current = {
        ratioX: contentX / oldW,
        ratioY: contentY / oldH,
        offsetX,
        offsetY,
      };
    } else {
      zoomAnchorRef.current = null;
    }

    setZoomPct(next);
  }

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const axisSize = 28;
    const layout = getChartLayout(gridW, gridH, zoomCellSize, axisSize);

    canvas.width = layout.totalWidth;
    canvas.height = layout.totalHeight;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    if (localPalette && localIndices) {
      drawPatternChartToCanvas(
        ctx,
        {
          width: gridW,
          height: gridH,
          palette: localPalette,
          indices: localIndices,
          paletteCodes: localPaletteCodes,
        },
        { cellSize: zoomCellSize, axisSize, showLabels: true },
      );

      layoutRef.current = { cellSize: zoomCellSize, gridLeft: layout.gridLeft, gridTop: layout.gridTop };
    } else {
      drawPatternChartToCanvas(ctx, pattern, { cellSize: zoomCellSize, axisSize, showLabels: false });
      layoutRef.current = null;
    }

    const viewport = viewportRef.current;
    const anchor = zoomAnchorRef.current;
    if (viewport && anchor) {
      const targetLeft = canvas.width * anchor.ratioX - anchor.offsetX;
      const targetTop = canvas.height * anchor.ratioY - anchor.offsetY;
      const maxLeft = Math.max(0, canvas.width - viewport.clientWidth);
      const maxTop = Math.max(0, canvas.height - viewport.clientHeight);
      viewport.scrollLeft = Math.max(0, Math.min(maxLeft, targetLeft));
      viewport.scrollTop = Math.max(0, Math.min(maxTop, targetTop));
      zoomAnchorRef.current = null;
    }
  }, [pattern, localPalette, localIndices, localPaletteCodes, gridW, gridH, zoomCellSize]);

  async function onSave() {
    if (!editable || !localIndices) return;

    setSaveStatus('保存中...');
    try {
      await updatePatternEdits({
        patternId: pattern.id,
        indices: localIndices,
        counts,
        palette: localPalette ?? undefined,
        paletteCodes: localPaletteCodes,
      });
      setDirty(false);
      setSaveStatus('已保存。');
    } catch (e) {
      setSaveStatus(`保存失败：${(e as Error).message}`);
    }
  }

  const selectedLabel = useMemo(() => {
    if (selectedIndex === null) return '-';
    return localPaletteCodes[selectedIndex] ?? `#${selectedIndex + 1}`;
  }, [selectedIndex, localPaletteCodes]);

  const toolButtons: Array<{ id: Tool; label: string }> = [
    { id: 'brush', label: '画笔' },
    { id: 'pan', label: '拖拽' },
    { id: 'eyedropper', label: '吸管' },
    { id: 'eraser', label: '橡皮' },
    { id: 'erase-region', label: '区域擦除' },
    { id: 'replace-region', label: '区域替换' },
  ];

  const canvasCursor =
    tool === 'pan' ? (isPanning ? 'grabbing' : 'grab') : tool === 'eyedropper' ? 'crosshair' : 'crosshair';

  function selectColorByCode() {
    const query = normalizedPaletteSearch;
    if (!query) {
      setPaletteSearchStatus('请输入色号。');
      return;
    }

    if (paletteSource === 'current') {
      const target =
        currentSwatches.find((sw) => sw.code.toUpperCase() === query) ??
        currentSwatches.find((sw) => sw.code.toUpperCase().includes(query));
      if (!target) {
        setPaletteSearchStatus(`未找到色号：“${paletteSearch}”。`);
        return;
      }
      setSelectedIndex(target.index);
      setSelectedFullColorId(null);
      setPaletteSearchStatus(`已选中 ${target.code}。`);
      return;
    }

    if (!brandPalette) {
      setPaletteSearchStatus('当前图纸不可使用完整色卡。');
      return;
    }

    const target =
      fullPaletteColors.find((c) => c.code.toUpperCase() === query) ??
      fullPaletteColors.find((c) => c.code.toUpperCase().includes(query));
    if (!target) {
      setPaletteSearchStatus(`未找到色号：“${paletteSearch}”。`);
      return;
    }

    const local = findLocalIndexByBrandColor(target);
    setSelectedFullColorId(target.id);
    setSelectedIndex(local >= 0 ? local : null);
    setPaletteSearchStatus(`已选中 ${target.code}。`);
  }

  function normalizeCode(input: string) {
    return input.trim().toUpperCase();
  }

  function findLocalIndexByCode(code: string) {
    const query = normalizeCode(code);
    if (!query) return null;

    const codes = paletteCodesRef.current;
    for (let i = 0; i < codes.length; i++) {
      if ((codes[i] ?? '').toUpperCase() === query) return i;
    }
    return null;
  }

  function resolveTargetIndexByCode(code: string) {
    const query = normalizeCode(code);
    if (!query) return null;

    const localIndex = findLocalIndexByCode(query);
    if (localIndex !== null) return localIndex;

    if (!brandPalette) return null;
    const fullColor = fullPaletteColors.find((c) => c.code.toUpperCase() === query);
    if (!fullColor) return null;
    return ensureColorInLocalPalette(fullColor);
  }

  function replaceAllByCode() {
    const sourceCode = normalizeCode(replaceFromCode);
    const targetCode = normalizeCode(replaceToCode);

    if (!sourceCode || !targetCode) {
      setReplaceStatus('请输入源色号和目标色号。');
      return;
    }
    if (sourceCode === targetCode) {
      setReplaceStatus('源色号和目标色号不能相同。');
      return;
    }

    const sourceIndex = findLocalIndexByCode(sourceCode);
    if (sourceIndex === null) {
      setReplaceStatus(`当前调色板中不存在源色号：“${replaceFromCode}”。`);
      return;
    }

    const targetIndex = resolveTargetIndexByCode(targetCode);
    if (targetIndex === null) {
      setReplaceStatus(`未找到目标色号：“${replaceToCode}”。`);
      return;
    }

    const src = indicesRef.current;
    if (!src) return;

    let changed = 0;
    const next = new Uint16Array(src);
    for (let i = 0; i < next.length; i++) {
      if (next[i] !== sourceIndex) continue;
      next[i] = targetIndex;
      changed++;
    }

    if (changed === 0) {
      setReplaceStatus(`图纸中未找到色号 “${sourceCode}” 的像素。`);
      return;
    }

    commitIndices(next);
    setSelectedIndex(targetIndex);
    setReplaceStatus(`已替换 ${sourceCode} -> ${targetCode}（${changed} 像素）。`);
  }

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
      <section className="min-w-0 rounded border p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-sm text-gray-600">
            {gridW} x {gridH} | 当前色号：{selectedLabel} {dirty ? '（未保存）' : ''}
          </div>
          <div className="flex items-center gap-2">
            <button
              className="rounded border px-2 py-1 text-sm hover:bg-gray-50"
              onClick={() => setZoomWithAnchor(zoomPct - 10)}
              type="button"
            >
              -
            </button>
            <div className="w-14 text-center text-sm">{zoomPct}%</div>
            <button
              className="rounded border px-2 py-1 text-sm hover:bg-gray-50"
              onClick={() => setZoomWithAnchor(zoomPct + 10)}
              type="button"
            >
              +
            </button>
            <button
              className="rounded border px-2 py-1 text-sm hover:bg-gray-50"
              onClick={() => setZoomWithAnchor(100)}
              type="button"
            >
              复原
            </button>
            <button
              className="rounded border px-3 py-1 text-sm hover:bg-gray-50 disabled:opacity-50"
              onClick={onSave}
              disabled={!dirty || !editable}
              type="button"
            >
              保存
            </button>
          </div>
        </div>

        {saveStatus && <p className="text-sm text-gray-600">{saveStatus}</p>}

        {!editable ? (
          <p className="text-sm text-gray-600">
            当前图纸缺少可编辑的调色板/索引数据，请先在详情页重新生成。
          </p>
        ) : (
          <div
            ref={viewportRef}
            className="h-[680px] max-h-[78vh] min-h-[420px] w-full overflow-scroll rounded border bg-white p-2"
            style={{ scrollbarGutter: 'stable both-edges' }}
            onWheel={(e) => {
              e.preventDefault();
              const delta = e.deltaY > 0 ? -10 : 10;
              setZoomWithAnchor(zoomPct + delta, e.clientX, e.clientY);
            }}
            onPointerDown={(e) => {
              if (e.button !== 1) return;
              beginPan(e.pointerId, e.clientX, e.clientY);
              e.currentTarget.setPointerCapture(e.pointerId);
              e.preventDefault();
            }}
            onPointerMove={(e) => {
              const pan = panRef.current;
              if (!pan.active || pan.pointerId !== e.pointerId) return;
              movePan(e.clientX, e.clientY);
              e.preventDefault();
            }}
            onPointerUp={(e) => {
              const pan = panRef.current;
              if (!pan.active || pan.pointerId !== e.pointerId) return;
              endPan();
              if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                e.currentTarget.releasePointerCapture(e.pointerId);
              }
            }}
            onPointerCancel={(e) => {
              const pan = panRef.current;
              if (!pan.active || pan.pointerId !== e.pointerId) return;
              endPan();
              if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                e.currentTarget.releasePointerCapture(e.pointerId);
              }
            }}
          >
            <canvas
              ref={canvasRef}
              className="block"
              style={{ imageRendering: 'pixelated', touchAction: 'none', cursor: canvasCursor }}
              onPointerDown={(e) => {
                if (!editable) return;
                if (tool === 'pan') {
                  if (e.button !== 0) return;
                  beginPan(e.pointerId, e.clientX, e.clientY);
                  e.currentTarget.setPointerCapture(e.pointerId);
                  e.preventDefault();
                  return;
                }
                if (e.button !== 0) return;
                if (tool === 'brush' || tool === 'eraser') {
                  paintingRef.current = true;
                  lastPaintedCellRef.current = null;
                  e.currentTarget.setPointerCapture(e.pointerId);
                  paintFromPointerEvent(e);
                  return;
                }

                const layout = layoutRef.current;
                if (!layout) return;
                const cell = getCellFromPointer(e, gridW, gridH, layout);
                if (!cell) return;
                applyToolAtCell(cell.cellX, cell.cellY);
              }}
              onPointerMove={(e) => {
                const pan = panRef.current;
                if (pan.active && pan.pointerId === e.pointerId) {
                  movePan(e.clientX, e.clientY);
                  e.preventDefault();
                  return;
                }
                if (!paintingRef.current) return;
                paintFromPointerEvent(e);
              }}
              onPointerUp={(e) => {
                const pan = panRef.current;
                if (pan.active && pan.pointerId === e.pointerId) {
                  endPan();
                }
                paintingRef.current = false;
                lastPaintedCellRef.current = null;
                if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                  e.currentTarget.releasePointerCapture(e.pointerId);
                }
              }}
              onPointerCancel={(e) => {
                const pan = panRef.current;
                if (pan.active && pan.pointerId === e.pointerId) {
                  endPan();
                }
                paintingRef.current = false;
                lastPaintedCellRef.current = null;
                if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                  e.currentTarget.releasePointerCapture(e.pointerId);
                }
              }}
            />
          </div>
        )}

        <section className="space-y-2">
          <h2 className="font-medium">用量统计</h2>
          {Object.keys(counts).length === 0 ? (
            <p className="text-sm text-gray-600">暂无用量统计。</p>
          ) : (
            <ul className="flex flex-wrap gap-2 text-sm">
              {Object.entries(counts)
                .sort((a, b) => a[0].localeCompare(b[0], undefined, { numeric: true, sensitivity: 'base' }))
                .map(([code, cnt]) => {
                  const swatch = countColorMap[code] ?? (code.startsWith('#') ? code : '#FFFFFF');
                  return (
                    <li key={code} className="inline-flex h-9 w-[142px] items-center gap-1.5 rounded border px-2">
                      <span className="h-4 w-4 rounded border" style={{ background: swatch }} />
                      <span className="text-gray-700">{code}</span>
                      <span className="text-gray-600">{cnt}</span>
                    </li>
                  );
                })}
            </ul>
          )}
        </section>
      </section>

      <aside className="rounded border p-4 space-y-5">
        <section className="space-y-2">
          <h2 className="font-medium">工具</h2>
          <div className="grid grid-cols-2 gap-2">
            {toolButtons.map((btn) => (
              <button
                key={btn.id}
                type="button"
                className={`rounded border px-2 py-1 text-sm ${tool === btn.id ? 'bg-black text-white' : 'hover:bg-gray-50'}`}
                onClick={() => setTool(btn.id)}
              >
                {btn.label}
              </button>
            ))}
          </div>
        </section>

        <section className="space-y-2">
          <div className="flex items-center justify-between">
            <h2 className="font-medium">调色板</h2>
            <div className="flex items-center gap-1 text-xs">
              <button
                type="button"
                className={`rounded border px-2 py-1 ${paletteSource === 'current' ? 'bg-black text-white' : 'hover:bg-gray-50'}`}
                onClick={() => setPaletteSource('current')}
              >
                当前
              </button>
              <button
                type="button"
                className={`rounded border px-2 py-1 ${paletteSource === 'full' ? 'bg-black text-white' : 'hover:bg-gray-50'}`}
                onClick={() => setPaletteSource('full')}
                disabled={!brandPalette}
              >
                全部
              </button>
            </div>
          </div>
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <input
                value={paletteSearch}
                onChange={(e) => setPaletteSearch(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key !== 'Enter') return;
                  e.preventDefault();
                  selectColorByCode();
                }}
                placeholder="输入色号搜索"
                className="h-8 w-full rounded border px-2 text-sm"
              />
              <button
                type="button"
                onClick={selectColorByCode}
                className="h-8 shrink-0 rounded border px-2 text-sm hover:bg-gray-50"
              >
                选择
              </button>
            </div>
            {paletteSearchStatus && <p className="text-xs text-gray-600">{paletteSearchStatus}</p>}
          </div>
          <div className="space-y-2 rounded border p-2">
            <div className="text-xs font-medium text-gray-700">全图替换颜色</div>
            <div className="grid gap-2">
              <input
                value={replaceFromCode}
                onChange={(e) => setReplaceFromCode(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key !== 'Enter') return;
                  e.preventDefault();
                  replaceAllByCode();
                }}
                placeholder="源色号（例如 D11）"
                className="h-8 w-full rounded border px-2 text-sm"
              />
              <input
                value={replaceToCode}
                onChange={(e) => setReplaceToCode(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key !== 'Enter') return;
                  e.preventDefault();
                  replaceAllByCode();
                }}
                placeholder="目标色号（例如 H7）"
                className="h-8 w-full rounded border px-2 text-sm"
              />
            </div>
            <button
              type="button"
              onClick={replaceAllByCode}
              className="h-8 w-full rounded border px-2 text-sm hover:bg-gray-50"
            >
              全部替换
            </button>
            {replaceStatus && <p className="text-xs text-gray-600">{replaceStatus}</p>}
          </div>

          {paletteSource === 'current' ? (
            <div className="h-72 overflow-auto rounded border p-2">
              {filteredCurrentSwatches.length === 0 ? (
                <p className="text-sm text-gray-600">当前调色板中没有匹配颜色。</p>
              ) : (
                <div className="grid grid-cols-8 gap-1">
                  {filteredCurrentSwatches.map((sw) => (
                    <button
                      key={`cur-${sw.index}-${sw.code}`}
                      type="button"
                      title={sw.code}
                      className={`h-6 w-6 rounded border ${selectedIndex === sw.index ? 'ring-2 ring-black' : ''}`}
                      style={{ background: sw.hex }}
                      onClick={() => {
                        setSelectedIndex(sw.index);
                        setSelectedFullColorId(null);
                      }}
                    />
                  ))}
                </div>
              )}
            </div>
          ) : !brandPalette ? (
            <div className="h-72 rounded border p-2 text-sm text-gray-600">旧版图纸不支持完整色卡。</div>
          ) : (
            <div className="h-72 overflow-auto rounded border p-2">
              {filteredFullPaletteColors.length === 0 ? (
                <p className="text-sm text-gray-600">完整色卡中没有匹配颜色。</p>
              ) : (
                <div className="grid grid-cols-8 gap-1">
                  {filteredFullPaletteColors.map((color) => {
                    const selected = selectedFullColorId === color.id;
                    return (
                      <button
                        key={`full-${color.id}-${color.code}`}
                        type="button"
                        title={color.code}
                        className={`h-6 w-6 rounded border ${selected ? 'ring-2 ring-black' : ''}`}
                        style={{ background: `rgb(${color.r}, ${color.g}, ${color.b})` }}
                        onClick={() => {
                          const local = findLocalIndexByBrandColor(color);
                          setSelectedFullColorId(color.id);
                          setSelectedIndex(local >= 0 ? local : null);
                        }}
                      />
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </section>

      </aside>
    </div>
  );
}
