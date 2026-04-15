'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useMemo, useRef, useState } from 'react';

import { drawPatternToCanvas } from '@/features/patterns/pattern.render';
import { importPatternFile, PatternExchangeError } from '@/features/patterns/pattern.exchange';
import { saveQuantizedPattern } from '@/features/patterns/pattern.service';
import { createProject, deleteProject, updateProject } from '@/features/projects/project.service';
import { db, type Pattern, type Project, type ProjectStatus } from '@/services/db/db';

type ProjectFilter = 'all' | 'in_progress' | 'done';

const FILTER_OPTIONS: Array<{ id: ProjectFilter; label: string }> = [
  { id: 'all', label: '全部' },
  { id: 'in_progress', label: '进行中' },
  { id: 'done', label: '已完成' },
];

const STATUS_META: Record<
  ProjectStatus,
  { label: string; badgeClass: string; selectLabel: string }
> = {
  draft: {
    label: '未开始',
    selectLabel: '未开始',
    badgeClass: 'bg-gray-100 text-gray-700 border-gray-200',
  },
  in_progress: {
    label: '进行中',
    selectLabel: '进行中',
    badgeClass: 'bg-amber-100 text-amber-800 border-amber-200',
  },
  done: {
    label: '已完成',
    selectLabel: '已完成',
    badgeClass: 'bg-emerald-100 text-emerald-800 border-emerald-200',
  },
};

function ProjectPatternPreview(props: { pattern?: Pattern }) {
  const { pattern } = props;
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const w = 240;
    const h = 160;
    canvas.width = w;
    canvas.height = h;

    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = '#F8FAFC';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = '#E5E7EB';
    ctx.strokeRect(0.5, 0.5, w - 1, h - 1);

    if (!pattern) {
      ctx.fillStyle = '#6B7280';
      ctx.font = '12px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('暂无图纸预览', w / 2, h / 2);
      return;
    }

    const srcCanvas = document.createElement('canvas');
    srcCanvas.width = Math.max(1, pattern.width);
    srcCanvas.height = Math.max(1, pattern.height);
    const srcCtx = srcCanvas.getContext('2d');
    if (!srcCtx) return;

    drawPatternToCanvas(srcCtx, pattern);

    const pad = 8;
    const maxW = w - pad * 2;
    const maxH = h - pad * 2;
    const scale = Math.min(maxW / srcCanvas.width, maxH / srcCanvas.height);
    const drawW = Math.max(1, Math.floor(srcCanvas.width * scale));
    const drawH = Math.max(1, Math.floor(srcCanvas.height * scale));
    const dx = Math.floor((w - drawW) / 2);
    const dy = Math.floor((h - drawH) / 2);

    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(srcCanvas, dx, dy, drawW, drawH);
  }, [pattern]);

  return (
    <div className="rounded border bg-white p-2">
      <canvas ref={canvasRef} className="block h-auto w-full rounded" style={{ imageRendering: 'pixelated' }} />
    </div>
  );
}

export default function ProjectsPage() {
  const router = useRouter();
  const data = useLiveQuery(
    async () => {
      const [projects, patterns] = await Promise.all([
        db.projects.orderBy('updatedAt').reverse().toArray(),
        db.patterns.orderBy('updatedAt').reverse().toArray(),
      ]);

      const latestPatternByProjectId: Record<string, Pattern> = {};
      for (const pattern of patterns) {
        if (!latestPatternByProjectId[pattern.projectId]) {
          latestPatternByProjectId[pattern.projectId] = pattern;
        }
      }

      return { projects, latestPatternByProjectId };
    },
    [],
    { projects: [] as Project[], latestPatternByProjectId: {} as Record<string, Pattern> },
  );

  const [name, setName] = useState('');
  const [note, setNote] = useState('');
  const [creating, setCreating] = useState(false);
  const [importing, setImporting] = useState(false);
  const [importStatus, setImportStatus] = useState('');
  const [statusFilter, setStatusFilter] = useState<ProjectFilter>('all');
  const importFileRef = useRef<HTMLInputElement | null>(null);

  const projects = data.projects;
  const latestPatternByProjectId = data.latestPatternByProjectId;

  const statusCounts = useMemo(() => {
    const counts: Record<ProjectFilter, number> = {
      all: projects.length,
      in_progress: 0,
      done: 0,
    };
    for (const p of projects) {
      if (p.status === 'in_progress') counts.in_progress += 1;
      if (p.status === 'done') counts.done += 1;
    }
    return counts;
  }, [projects]);

  const filteredProjects = useMemo(() => {
    if (statusFilter === 'all') return projects;
    return projects.filter((p) => p.status === statusFilter);
  }, [projects, statusFilter]);

  async function onCreate() {
    const trimmed = name.trim();
    if (!trimmed) return;

    setCreating(true);
    try {
      const projectId = await createProject({ name: trimmed, note });
      setName('');
      setNote('');
      router.push(`/projects/${projectId}`);
    } finally {
      setCreating(false);
    }
  }

  async function onImportPattern(file: File | null) {
    if (!file) return;
    setImporting(true);
    setImportStatus('');

    try {
      const imported = await importPatternFile(file);
      const projectId = await createProject({
        name: imported.projectName,
        note: `导入来源：${file.name}（${imported.source.toUpperCase()}）`,
      });

      await saveQuantizedPattern({
        projectId,
        width: imported.width,
        height: imported.height,
        palette: imported.palette,
        paletteCodes: imported.paletteCodes,
        indices: imported.indices,
        counts: imported.counts,
        brandId: imported.brandId,
        colorSetSize: imported.colorSetSize,
      });

      if (imported.warnings.length > 0) {
        setImportStatus(`导入完成，含 ${imported.warnings.length} 条提示。`);
      } else {
        setImportStatus('导入成功。');
      }

      router.push(`/projects/${projectId}`);
    } catch (error) {
      if (error instanceof PatternExchangeError) {
        setImportStatus(error.message);
      } else {
        setImportStatus(`导入失败：${(error as Error).message}`);
      }
    } finally {
      setImporting(false);
    }
  }

  return (
    <div className="space-y-6">
      <section className="rounded border p-4 space-y-3">
        <h2 className="font-medium">新建项目</h2>

        <div className="grid gap-3 md:grid-cols-3">
          <label className="space-y-1 md:col-span-1">
            <div className="text-sm text-gray-700">名称</div>
            <input
              className="w-full rounded border px-3 py-2 text-sm"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="例如：Kirby Sunset"
            />
          </label>

          <label className="space-y-1 md:col-span-2">
            <div className="text-sm text-gray-700">备注（可选）</div>
            <input
              className="w-full rounded border px-3 py-2 text-sm"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="记录一些你想备注的信息"
            />
          </label>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            className="rounded border px-3 py-2 text-sm hover:bg-gray-50 disabled:opacity-50"
            onClick={onCreate}
            disabled={creating || name.trim().length === 0}
          >
            {creating ? '创建中...' : '创建'}
          </button>
          <button
            type="button"
            className="rounded border bg-black px-3 py-2 text-sm text-white hover:opacity-90 disabled:opacity-50"
            onClick={() => importFileRef.current?.click()}
            disabled={importing}
          >
            {importing ? '导入中...' : '导入图纸文件'}
          </button>
          <input
            ref={importFileRef}
            type="file"
            accept=".zip,.json,application/json,application/zip,.png,.pdf"
            className="hidden"
            onChange={(e) => {
              void onImportPattern(e.target.files?.[0] ?? null);
              e.currentTarget.value = '';
            }}
          />
        </div>
        <p className="text-xs text-gray-600">
          导入会新建项目。ZIP/JSON 可继续编辑；PNG/PDF 仅可查看与打印。
        </p>
        {importStatus && <p className="text-sm text-gray-600">{importStatus}</p>}
      </section>

      <section className="rounded border p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-medium">项目列表</h2>
          <div className="inline-flex flex-wrap gap-2">
            {FILTER_OPTIONS.map((opt) => {
              const active = statusFilter === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  className={`rounded border px-3 py-2 text-sm ${
                    active ? 'bg-black text-white border-black' : 'hover:bg-gray-50'
                  }`}
                  onClick={() => setStatusFilter(opt.id)}
                >
                  {opt.label} ({statusCounts[opt.id] ?? 0})
                </button>
              );
            })}
          </div>
        </div>

        {projects.length === 0 ? (
          <p className="text-sm text-gray-600">还没有项目，先创建一个吧。</p>
        ) : filteredProjects.length === 0 ? (
          <p className="text-sm text-gray-600">当前状态下暂无项目。</p>
        ) : (
          <ul className="grid gap-4 xl:grid-cols-2">
            {filteredProjects.map((p) => {
              const latestPattern = latestPatternByProjectId[p.id];
              const statusMeta = STATUS_META[p.status];

              return (
                <li key={p.id} className="rounded border p-4">
                  <div className="grid gap-4 sm:grid-cols-[240px_minmax(0,1fr)]">
                    <div>
                      <ProjectPatternPreview pattern={latestPattern} />
                    </div>

                    <div className="min-w-0 space-y-3">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <div className="truncate text-base font-medium">{p.name}</div>
                          <div className="text-sm text-gray-600">
                            更新时间：{new Date(p.updatedAt).toLocaleString()}
                          </div>
                        </div>
                      </div>

                      <div className="ml-auto flex w-[11.5rem] items-center gap-2">
                        <span className="text-sm text-gray-700">状态</span>
                        <span className="relative h-8 w-7 shrink-0">
                          <select
                            className="h-full w-full appearance-none rounded border bg-white text-xs [text-indent:-9999px]"
                            value={p.status}
                            aria-label="修改状态"
                            title={statusMeta.selectLabel}
                            onChange={async (e) => {
                              const next = e.target.value as ProjectStatus;
                              await updateProject(p.id, { status: next });
                            }}
                          >
                            <option value="draft">{STATUS_META.draft.selectLabel}</option>
                            <option value="in_progress">{STATUS_META.in_progress.selectLabel}</option>
                            <option value="done">{STATUS_META.done.selectLabel}</option>
                          </select>
                          <span
                            aria-hidden="true"
                            className="pointer-events-none absolute inset-0 flex items-center justify-center text-gray-700"
                          >
                            <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" fill="none">
                              <path d="M4 6l4 4 4-4" stroke="currentColor" strokeWidth="2.25" strokeLinecap="round" strokeLinejoin="round" />
                            </svg>
                          </span>
                        </span>
                        <span
                          className={`ml-auto inline-flex h-8 items-center justify-center rounded-full border px-3 text-sm leading-none ${statusMeta.badgeClass}`}
                        >
                          {statusMeta.label}
                        </span>
                      </div>

                      {p.note ? <p className="text-sm text-gray-700 line-clamp-2">{p.note}</p> : <p className="text-sm text-gray-500">无备注。</p>}

                      <div className="ml-auto flex w-[11.5rem] items-center gap-2">
                        <Link
                          href={`/projects/${p.id}`}
                          className="inline-flex h-9 w-20 items-center justify-center rounded border text-sm leading-none text-center hover:bg-gray-50"
                        >
                          打开
                        </Link>

                        <button
                          type="button"
                          className="inline-flex h-9 w-24 items-center justify-center rounded border border-red-200 text-sm leading-none text-red-700 hover:bg-red-50"
                          onClick={async () => {
                            if (!confirm('确定删除该项目吗？')) return;
                            await deleteProject(p.id);
                          }}
                        >
                          删除
                        </button>
                      </div>
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}


