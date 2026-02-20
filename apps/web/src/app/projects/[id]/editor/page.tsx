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
          <h1 className="text-xl font-semibold">Pattern Editor</h1>
          <p className="text-sm text-gray-600">{project ? project.name : 'Loading...'}</p>
        </div>

        <Link
          href={`/projects/${projectId}`}
          className="rounded border px-3 py-1 text-sm hover:bg-gray-50"
        >
          Back
        </Link>
      </div>

      {!pattern ? (
        <p className="text-sm text-gray-600">No saved pattern yet. Generate and save one first.</p>
      ) : (
        <EditorCore key={pattern.id} pattern={pattern} projectId={projectId} />
      )}
    </div>
  );
}

function EditorCore(props: { pattern: Pattern; projectId: string }) {
  const { pattern } = props;

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const layoutRef = useRef<Pick<ChartLayout, 'cellSize' | 'gridLeft' | 'gridTop'> | null>(null);
  const paintingRef = useRef(false);
  const lastPaintedCellRef = useRef<number | null>(null);

  const gridW = pattern.width;
  const gridH = pattern.height;

  const palette = useMemo(() => {
    const pal = toUint8Array(pattern.palette);
    return pal ? new Uint8Array(pal) : null;
  }, [pattern.palette]);

  const initialIndices = useMemo(() => {
    const idx = toUint16Array(pattern.indices);
    return idx ? new Uint16Array(idx) : null;
  }, [pattern.indices]);

  const [localIndices, setLocalIndices] = useState<Uint16Array | null>(initialIndices);
  const [selected, setSelected] = useState(0);
  const [dirty, setDirty] = useState(false);
  const [saveStatus, setSaveStatus] = useState('');

  const editable = Boolean(palette && localIndices);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const cellSize = suggestChartCellSize(gridW, gridH, 760, 10, 24);
    const axisSize = 28;
    const layout = getChartLayout(gridW, gridH, cellSize, axisSize);

    canvas.width = layout.totalWidth;
    canvas.height = layout.totalHeight;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    if (palette && localIndices) {
      drawPatternChartToCanvas(
        ctx,
        {
          width: gridW,
          height: gridH,
          palette,
          indices: localIndices,
          paletteCodes: pattern.paletteCodes,
        },
        { cellSize, axisSize, showLabels: true },
      );

      layoutRef.current = { cellSize, gridLeft: layout.gridLeft, gridTop: layout.gridTop };
    } else {
      drawPatternChartToCanvas(ctx, pattern, { cellSize, axisSize, showLabels: false });
      layoutRef.current = null;
    }
  }, [pattern, palette, localIndices, gridW, gridH]);

  const paletteHex = useMemo(() => (palette ? getPaletteHex({ palette }) : []), [palette]);
  const paletteLabels = useMemo(
    () => (palette ? getPaletteLabels({ palette, paletteCodes: pattern.paletteCodes }) : []),
    [palette, pattern.paletteCodes],
  );

  const counts = useMemo(() => {
    if (palette && localIndices) return computeCounts(palette, localIndices, pattern.paletteCodes);
    return pattern.counts ?? {};
  }, [palette, localIndices, pattern.counts, pattern.paletteCodes]);

  const countColorMap = useMemo(() => {
    const out: Record<string, string> = {};
    for (let i = 0; i < paletteLabels.length; i++) {
      if (!out[paletteLabels[i]] && paletteHex[i]) out[paletteLabels[i]] = paletteHex[i];
    }
    return out;
  }, [paletteLabels, paletteHex]);

  const labelToIndex = useMemo(() => {
    const out: Record<string, number> = {};
    for (let i = 0; i < paletteLabels.length; i++) {
      if (out[paletteLabels[i]] === undefined) out[paletteLabels[i]] = i;
    }
    return out;
  }, [paletteLabels]);

  function paintCell(cellX: number, cellY: number) {
    if (!palette || !localIndices) return;
    const idx = cellY * gridW + cellX;
    if (idx < 0 || idx >= localIndices.length) return;

    if (localIndices[idx] === selected) return;

    const next = new Uint16Array(localIndices);
    next[idx] = selected;

    setLocalIndices(next);
    setDirty(true);
    setSaveStatus('');
  }

  function paintFromPointerEvent(e: React.PointerEvent<HTMLCanvasElement>) {
    const layout = layoutRef.current;
    if (!layout) return;
    const cell = getCellFromPointer(e, gridW, gridH, layout);
    if (!cell) return;

    const flatIndex = cell.cellY * gridW + cell.cellX;
    if (lastPaintedCellRef.current === flatIndex) return;
    lastPaintedCellRef.current = flatIndex;
    paintCell(cell.cellX, cell.cellY);
  }

  async function onSave() {
    if (!editable) return;

    setSaveStatus('Saving...');
    try {
      await updatePatternEdits({
        patternId: pattern.id,
        indices: localIndices as Uint16Array,
        counts,
      });
      setDirty(false);
      setSaveStatus('Saved.');
    } catch (e) {
      setSaveStatus(`Save failed: ${(e as Error).message}`);
    }
  }

  return (
    <div className="grid gap-4 md:grid-cols-3">
      <section className="rounded border p-4 md:col-span-2 space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="font-medium">Canvas</h2>
          <button
            className="rounded border px-3 py-1 text-sm hover:bg-gray-50 disabled:opacity-50"
            onClick={onSave}
            disabled={!dirty || !editable}
          >
            Save
          </button>
        </div>

        {saveStatus && <p className="text-sm text-gray-600">{saveStatus}</p>}

        {!editable ? (
          <p className="text-sm text-gray-600">
            This pattern has no editable palette/indices yet. Regenerate from detail page first.
          </p>
        ) : (
          <div className="space-y-2">
            <div className="text-xs text-gray-600">
              {gridW} x {gridH} | Selected: {paletteLabels[selected] ?? selected} {dirty ? '(unsaved)' : ''}
            </div>

            <div className="overflow-auto rounded border bg-white p-2">
              <canvas
                ref={canvasRef}
                className="block h-auto w-full"
                style={{ imageRendering: 'pixelated', touchAction: 'none' }}
                onPointerDown={(e) => {
                  if (!editable) return;
                  paintingRef.current = true;
                  lastPaintedCellRef.current = null;
                  e.currentTarget.setPointerCapture(e.pointerId);
                  paintFromPointerEvent(e);
                }}
                onPointerMove={(e) => {
                  if (!paintingRef.current) return;
                  paintFromPointerEvent(e);
                }}
                onPointerUp={(e) => {
                  paintingRef.current = false;
                  lastPaintedCellRef.current = null;
                  if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                    e.currentTarget.releasePointerCapture(e.pointerId);
                  }
                }}
                onPointerCancel={(e) => {
                  paintingRef.current = false;
                  lastPaintedCellRef.current = null;
                  if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                    e.currentTarget.releasePointerCapture(e.pointerId);
                  }
                }}
              />
            </div>

            <p className="text-sm text-gray-600">Select a palette color on the right, then click cells to paint.</p>
          </div>
        )}
      </section>

      <section className="rounded border p-4 space-y-6">
        <div>
          <h2 className="mb-2 font-medium">Counts</h2>
          {Object.keys(counts).length === 0 ? (
            <p className="text-sm text-gray-600">No counts available.</p>
          ) : (
            <ul className="space-y-1 text-sm">
              {Object.entries(counts)
                .sort((a, b) =>
                  a[0].localeCompare(b[0], undefined, { numeric: true, sensitivity: 'base' }),
                )
                .map(([code, cnt]) => {
                  const swatch = countColorMap[code] ?? (code.startsWith('#') ? code : '#FFFFFF');
                  const codeIndex = labelToIndex[code];
                  return (
                    <li key={code} className="flex items-center justify-between">
                      <button
                        type="button"
                        className={`flex items-center gap-2 min-w-0 rounded px-1 ${
                          codeIndex === selected ? 'ring-2 ring-black' : ''
                        }`}
                        onClick={() => {
                          if (codeIndex !== undefined) setSelected(codeIndex);
                        }}
                      >
                        <span className="h-4 w-4 rounded border" style={{ background: swatch }} />
                        <span className="text-gray-700 truncate">{code}</span>
                      </button>
                      <span className="text-gray-600">{cnt}</span>
                    </li>
                  );
                })}
            </ul>
          )}
        </div>
      </section>
    </div>
  );
}
