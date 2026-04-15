'use client';

import { useRef, useState } from 'react';

import { computeCounts } from '@/features/patterns/pattern.render';
import { COLOR_SET_SIZES } from '@/lib/color/brandPalettes';
import {
  db,
  type InventoryItem,
  type Pattern,
  type Project,
  type ProjectStatus,
} from '@/services/db/db';

const BACKUP_VERSION = '1.0';
const SETTINGS_STORAGE_PREFIX = 'beannies:project:generate-settings:v1:';

type BackupPattern = {
  id: string;
  projectId: string;
  width: number;
  height: number;
  rgba?: number[];
  palette?: number[];
  indices?: number[];
  brandId?: string;
  colorSetSize?: number;
  paletteCodes?: string[];
  counts?: Record<string, number>;
  createdAt: number;
  updatedAt: number;
};

type ProjectGenerateSetting = {
  projectId: string;
  width?: number;
  height?: number;
  lockAspect?: boolean;
  brandId?: string;
  colorSetSize?: number;
  mode?: string;
  quality?: string;
  outlineTone?: string;
  outlineWidth?: number;
};

type BackupPayload = {
  version: string;
  exportedAt: string;
  projects: Project[];
  patterns: BackupPattern[];
  inventory: InventoryItem[];
  projectGenerateSettings: ProjectGenerateSetting[];
};

type Notice = {
  type: 'idle' | 'success' | 'error';
  message: string;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function toTimestamp(value: unknown, fallback: number) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.floor(n);
}

function normalizeColorSetSize(value: unknown): number | undefined {
  const n = Number(value);
  if (!Number.isFinite(n)) return undefined;
  return COLOR_SET_SIZES.includes(n) ? n : undefined;
}

function normalizeCounts(value: unknown): Record<string, number> {
  if (!isRecord(value)) return {};
  const out: Record<string, number> = {};

  for (const [rawCode, rawCount] of Object.entries(value)) {
    const code = String(rawCode).trim();
    if (!code) continue;
    const count = Math.floor(Number(rawCount));
    if (!Number.isFinite(count) || count <= 0) continue;
    out[code] = count;
  }

  return out;
}

function normalizeStringArray(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const out = value
    .map((v) => (typeof v === 'string' ? v.trim() : ''))
    .filter((v) => v.length > 0);
  return out.length > 0 ? out : undefined;
}

function normalizeNumericArray(
  value: unknown,
  min: number,
  max: number,
): number[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const out: number[] = [];
  for (const item of value) {
    const n = Number(item);
    if (!Number.isFinite(n)) continue;
    out.push(Math.max(min, Math.min(max, Math.floor(n))));
  }
  return out.length > 0 ? out : undefined;
}

function normalizeProjectStatus(value: unknown): ProjectStatus {
  if (value === 'draft' || value === 'in_progress' || value === 'done') return value;
  return 'draft';
}

function normalizeProject(value: unknown): Project | null {
  if (!isRecord(value)) return null;
  const id = typeof value.id === 'string' ? value.id.trim() : '';
  if (!id) return null;

  const now = Date.now();
  const createdAt = toTimestamp(value.createdAt, now);
  const updatedAt = toTimestamp(value.updatedAt, createdAt);
  const nameRaw = typeof value.name === 'string' ? value.name.trim() : '';
  const noteRaw = typeof value.note === 'string' ? value.note : undefined;

  return {
    id,
    name: nameRaw || `导入项目 ${id.slice(0, 6)}`,
    note: noteRaw,
    status: normalizeProjectStatus(value.status),
    createdAt,
    updatedAt,
  };
}

function normalizeInventoryItem(value: unknown): InventoryItem | null {
  if (!isRecord(value)) return null;
  const id = typeof value.id === 'string' ? value.id.trim() : '';
  if (!id) return null;

  const color = typeof value.color === 'string' ? value.color.trim() : '';
  const qtyRaw = Math.floor(Number(value.qty));
  const colorIdRaw = Number(value.colorId);

  return {
    id,
    color: color || 'UNKNOWN',
    qty: Number.isFinite(qtyRaw) ? Math.max(0, qtyRaw) : 0,
    colorId: Number.isFinite(colorIdRaw) ? Math.floor(colorIdRaw) : undefined,
    updatedAt: toTimestamp(value.updatedAt, Date.now()),
  };
}

function normalizePattern(value: unknown): Pattern | null {
  if (!isRecord(value)) return null;
  const id = typeof value.id === 'string' ? value.id.trim() : '';
  const projectId = typeof value.projectId === 'string' ? value.projectId.trim() : '';
  if (!id || !projectId) return null;

  const widthRaw = Math.floor(Number(value.width));
  const heightRaw = Math.floor(Number(value.height));
  if (!Number.isFinite(widthRaw) || !Number.isFinite(heightRaw)) return null;
  const width = Math.max(1, widthRaw);
  const height = Math.max(1, heightRaw);

  const rgbaRaw = normalizeNumericArray(value.rgba, 0, 255);
  const paletteRaw = normalizeNumericArray(value.palette, 0, 255);
  const indicesRaw = normalizeNumericArray(value.indices, 0, 65535);
  const hasIndexedChart = Boolean(paletteRaw && indicesRaw);

  const rgba = rgbaRaw ? Uint8ClampedArray.from(rgbaRaw) : undefined;
  const palette = hasIndexedChart ? Uint8Array.from(paletteRaw ?? []) : undefined;
  const indices = hasIndexedChart ? Uint16Array.from(indicesRaw ?? []) : undefined;

  if (!rgba && !hasIndexedChart) return null;

  const paletteCodes = normalizeStringArray(value.paletteCodes);
  let counts = normalizeCounts(value.counts);
  if (Object.keys(counts).length === 0 && palette && indices) {
    counts = computeCounts(palette, indices, paletteCodes);
  }

  const now = Date.now();
  const createdAt = toTimestamp(value.createdAt, now);
  const updatedAt = toTimestamp(value.updatedAt, createdAt);
  const brandId = typeof value.brandId === 'string' && value.brandId.trim()
    ? value.brandId.trim()
    : undefined;

  return {
    id,
    projectId,
    width,
    height,
    rgba,
    palette,
    indices,
    brandId,
    colorSetSize: normalizeColorSetSize(value.colorSetSize),
    paletteCodes,
    counts: Object.keys(counts).length > 0 ? counts : undefined,
    createdAt,
    updatedAt,
  };
}

function getSettingsStorageKey(projectId: string) {
  return `${SETTINGS_STORAGE_PREFIX}${projectId}`;
}

function normalizeProjectGenerateSetting(
  projectId: string,
  value: unknown,
): ProjectGenerateSetting | null {
  if (!isRecord(value)) return null;

  const out: ProjectGenerateSetting = { projectId };
  const width = Math.floor(Number(value.width));
  const height = Math.floor(Number(value.height));
  const outlineWidth = Math.floor(Number(value.outlineWidth));

  if (Number.isFinite(width) && width > 0) out.width = width;
  if (Number.isFinite(height) && height > 0) out.height = height;
  if (typeof value.lockAspect === 'boolean') out.lockAspect = value.lockAspect;
  if (typeof value.brandId === 'string' && value.brandId.trim()) out.brandId = value.brandId.trim();
  const colorSetSize = normalizeColorSetSize(value.colorSetSize);
  if (colorSetSize !== undefined) out.colorSetSize = colorSetSize;
  if (typeof value.mode === 'string' && value.mode.trim()) out.mode = value.mode.trim();
  if (typeof value.quality === 'string' && value.quality.trim()) out.quality = value.quality.trim();
  if (typeof value.outlineTone === 'string' && value.outlineTone.trim()) out.outlineTone = value.outlineTone.trim();
  if (Number.isFinite(outlineWidth) && outlineWidth >= 0) out.outlineWidth = outlineWidth;

  return Object.keys(out).length > 1 ? out : null;
}

function listStoredGenerateSettings(): ProjectGenerateSetting[] {
  if (typeof window === 'undefined') return [];
  const out: ProjectGenerateSetting[] = [];

  for (let i = 0; i < window.localStorage.length; i++) {
    const key = window.localStorage.key(i);
    if (!key || !key.startsWith(SETTINGS_STORAGE_PREFIX)) continue;
    const projectId = key.slice(SETTINGS_STORAGE_PREFIX.length).trim();
    if (!projectId) continue;
    const raw = window.localStorage.getItem(key);
    if (!raw) continue;
    try {
      const parsed = JSON.parse(raw) as unknown;
      const normalized = normalizeProjectGenerateSetting(projectId, parsed);
      if (normalized) out.push(normalized);
    } catch {
      // Ignore malformed local setting payloads.
    }
  }

  return out;
}

function persistProjectGenerateSetting(setting: ProjectGenerateSetting) {
  if (typeof window === 'undefined') return;
  const { projectId, ...payload } = setting;
  if (Object.keys(payload).length === 0) return;
  window.localStorage.setItem(getSettingsStorageKey(projectId), JSON.stringify(payload));
}

function clearAllGenerateSettings() {
  if (typeof window === 'undefined') return;
  const keysToDelete: string[] = [];
  for (let i = 0; i < window.localStorage.length; i++) {
    const key = window.localStorage.key(i);
    if (key && key.startsWith(SETTINGS_STORAGE_PREFIX)) keysToDelete.push(key);
  }
  for (const key of keysToDelete) {
    window.localStorage.removeItem(key);
  }
}

export default function BackupPage() {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [importText, setImportText] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>({ type: 'idle', message: '' });

  async function downloadJson() {
    setBusy(true);
    setNotice({ type: 'idle', message: '' });
    try {
      const [projects, patterns, inventory] = await Promise.all([
        db.projects.toArray(),
        db.patterns.toArray(),
        db.inventory.toArray(),
      ]);

      const projectGenerateSettings = listStoredGenerateSettings();
      const settingByProjectId = new Map(projectGenerateSettings.map((s) => [s.projectId, s]));

      const exportedPatterns: BackupPattern[] = patterns.map((pattern) => {
        const settings = settingByProjectId.get(pattern.projectId);
        const brandId =
          (typeof pattern.brandId === 'string' && pattern.brandId.trim()) ||
          (typeof settings?.brandId === 'string' && settings.brandId.trim()) ||
          undefined;
        const colorSetSize =
          normalizeColorSetSize(pattern.colorSetSize) ??
          normalizeColorSetSize(settings?.colorSetSize);

        let counts = normalizeCounts(pattern.counts);
        if (Object.keys(counts).length === 0 && pattern.palette && pattern.indices) {
          counts = computeCounts(pattern.palette, pattern.indices, pattern.paletteCodes);
        }

        return {
          id: pattern.id,
          projectId: pattern.projectId,
          width: pattern.width,
          height: pattern.height,
          rgba: pattern.rgba ? Array.from(pattern.rgba) : undefined,
          palette: pattern.palette ? Array.from(pattern.palette) : undefined,
          indices: pattern.indices ? Array.from(pattern.indices) : undefined,
          brandId,
          colorSetSize,
          paletteCodes: pattern.paletteCodes,
          counts: Object.keys(counts).length > 0 ? counts : undefined,
          createdAt: pattern.createdAt,
          updatedAt: pattern.updatedAt,
        };
      });

      const payload: BackupPayload = {
        version: BACKUP_VERSION,
        exportedAt: new Date().toISOString(),
        projects,
        patterns: exportedPatterns,
        inventory,
        projectGenerateSettings,
      };

      const blob = new Blob([JSON.stringify(payload, null, 2)], {
        type: 'application/json',
      });
      const now = new Date();
      const stamp = [
        now.getFullYear(),
        String(now.getMonth() + 1).padStart(2, '0'),
        String(now.getDate()).padStart(2, '0'),
      ].join('');
      const fileName = `beannies-backup-${stamp}.json`;
      const url = URL.createObjectURL(blob);

      const a = document.createElement('a');
      a.href = url;
      a.download = fileName;
      a.click();

      URL.revokeObjectURL(url);
      setNotice({
        type: 'success',
        message: `导出完成：${projects.length} 个项目，${patterns.length} 张图纸，${inventory.length} 条库存。`,
      });
    } catch (error) {
      setNotice({
        type: 'error',
        message: `导出失败：${(error as Error).message}`,
      });
    } finally {
      setBusy(false);
    }
  }

  async function onPickImportFile(file: File | null) {
    if (!file) return;
    try {
      const text = await file.text();
      setImportText(text);
      setNotice({ type: 'success', message: `已加载文件：${file.name}` });
    } catch (error) {
      setNotice({ type: 'error', message: `文件读取失败：${(error as Error).message}` });
    }
  }

  async function importJson(replaceExisting: boolean) {
    const raw = importText.trim();
    if (!raw) {
      setNotice({ type: 'error', message: '请先粘贴或加载备份 JSON。' });
      return;
    }

    if (replaceExisting) {
      const ok = window.confirm(
        '替换模式会清空现有项目、图纸、库存和生成设置，确认继续吗？',
      );
      if (!ok) return;
    }

    setBusy(true);
    setNotice({ type: 'idle', message: '' });

    try {
      const parsed = JSON.parse(raw) as unknown;
      if (!isRecord(parsed)) throw new Error('JSON 根节点必须是对象。');

      const rawProjects = Array.isArray(parsed.projects) ? parsed.projects : [];
      const rawPatterns = Array.isArray(parsed.patterns) ? parsed.patterns : [];
      const rawInventory = Array.isArray(parsed.inventory) ? parsed.inventory : [];
      const rawSettings = Array.isArray(parsed.projectGenerateSettings)
        ? parsed.projectGenerateSettings
        : [];

      const projectMap = new Map<string, Project>();
      for (const item of rawProjects) {
        const normalized = normalizeProject(item);
        if (normalized) projectMap.set(normalized.id, normalized);
      }

      const patterns: Pattern[] = [];
      for (const item of rawPatterns) {
        const normalized = normalizePattern(item);
        if (!normalized) continue;
        patterns.push(normalized);
        if (!projectMap.has(normalized.projectId)) {
          projectMap.set(normalized.projectId, {
            id: normalized.projectId,
            name: `导入项目 ${normalized.projectId.slice(0, 6)}`,
            status: 'draft',
            createdAt: normalized.createdAt,
            updatedAt: normalized.updatedAt,
          });
        }
      }

      const inventory: InventoryItem[] = [];
      for (const item of rawInventory) {
        const normalized = normalizeInventoryItem(item);
        if (normalized) inventory.push(normalized);
      }

      const settingMap = new Map<string, ProjectGenerateSetting>();
      for (const item of rawSettings) {
        if (!isRecord(item)) continue;
        const projectId = typeof item.projectId === 'string' ? item.projectId.trim() : '';
        if (!projectId) continue;
        const normalized = normalizeProjectGenerateSetting(projectId, item);
        if (!normalized) continue;
        settingMap.set(projectId, normalized);
      }

      for (const pattern of patterns) {
        if (!pattern.brandId && pattern.colorSetSize === undefined) continue;
        const existing = settingMap.get(pattern.projectId) ?? { projectId: pattern.projectId };
        if (pattern.brandId && !existing.brandId) existing.brandId = pattern.brandId;
        if (pattern.colorSetSize !== undefined && existing.colorSetSize === undefined) {
          existing.colorSetSize = pattern.colorSetSize;
        }
        settingMap.set(pattern.projectId, existing);
      }

      const projects = Array.from(projectMap.values());

      await db.transaction(
        'rw',
        db.projects,
        db.patterns,
        db.inventory,
        db.projectImageDrafts,
        async () => {
          if (replaceExisting) {
            await db.projectImageDrafts.clear();
            await db.patterns.clear();
            await db.inventory.clear();
            await db.projects.clear();
          }

          if (projects.length > 0) await db.projects.bulkPut(projects);
          if (patterns.length > 0) await db.patterns.bulkPut(patterns);
          if (inventory.length > 0) await db.inventory.bulkPut(inventory);
        },
      );

      if (replaceExisting) clearAllGenerateSettings();
      for (const setting of settingMap.values()) {
        persistProjectGenerateSetting(setting);
      }

      setNotice({
        type: 'success',
        message: `导入完成：${projects.length} 个项目，${patterns.length} 张图纸，${inventory.length} 条库存。`,
      });
    } catch (error) {
      setNotice({ type: 'error', message: `导入失败：${(error as Error).message}` });
    } finally {
      setBusy(false);
    }
  }

  const noticeClass =
    notice.type === 'error'
      ? 'text-sm text-red-700'
      : notice.type === 'success'
      ? 'text-sm text-green-700'
      : 'text-sm text-gray-600';

  return (
    <div className="space-y-6">
      <p className="text-sm text-gray-600">
        此页面用于整库备份与恢复（项目、图纸、库存、生成设置）。
        日常图纸分享与可编辑交换，请使用项目详情导出和项目页导入。
      </p>

      <section className="space-y-3 rounded border p-4">
        <h2 className="font-medium">完整导出</h2>
        <p className="text-sm text-gray-600">
          导出内容包含项目、图纸、库存和已保存的生成设置。
          图纸数据包含网格数据、色号与数量统计、品牌与色卡规格。
        </p>
        <button
          type="button"
          className="rounded border px-3 py-1 text-sm hover:bg-gray-50 disabled:opacity-50"
          onClick={() => void downloadJson()}
          disabled={busy}
        >
          {busy ? '处理中...' : '下载 JSON'}
        </button>
      </section>

      <section className="space-y-3 rounded border p-4">
        <h2 className="font-medium">完整导入</h2>
        <p className="text-sm text-gray-600">
          支持合并导入和替换导入。替换导入会先清空当前数据。
        </p>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            className="rounded border px-3 py-1 text-sm hover:bg-gray-50 disabled:opacity-50"
            onClick={() => fileInputRef.current?.click()}
            disabled={busy}
          >
            加载 JSON 文件
          </button>
          <button
            type="button"
            className="rounded border px-3 py-1 text-sm hover:bg-gray-50 disabled:opacity-50"
            onClick={() => setImportText('')}
            disabled={busy}
          >
            清空文本
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept="application/json,.json"
            className="hidden"
            onChange={(e) => {
              void onPickImportFile(e.target.files?.[0] ?? null);
              e.currentTarget.value = '';
            }}
          />
        </div>

        <textarea
          className="h-48 w-full rounded border p-2 text-sm"
          value={importText}
          onChange={(e) => setImportText(e.target.value)}
          placeholder="在此粘贴备份 JSON..."
        />

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            className="rounded border px-3 py-1 text-sm hover:bg-gray-50 disabled:opacity-50"
            onClick={() => void importJson(false)}
            disabled={busy}
          >
            {busy ? '处理中...' : '导入（合并）'}
          </button>
          <button
            type="button"
            className="rounded border border-red-200 px-3 py-1 text-sm text-red-700 hover:bg-red-50 disabled:opacity-50"
            onClick={() => void importJson(true)}
            disabled={busy}
          >
            {busy ? '处理中...' : '导入（替换）'}
          </button>
        </div>
      </section>

      {notice.message && <p className={noticeClass}>{notice.message}</p>}
    </div>
  );
}

