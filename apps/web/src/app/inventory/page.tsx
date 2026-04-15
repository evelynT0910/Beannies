'use client';

import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useMemo, useState } from 'react';

import {
  addInventoryItem,
  deleteInventoryItem,
  updateInventoryItem,
} from '@/features/inventory/inventory.service';
import {
  BRAND_PALETTES,
  DEFAULT_BRAND_ID,
  FULL_BRAND_COLOR_COUNT,
  getBrandColorsBySetSize,
  getBrandPaletteById,
} from '@/lib/color/brandPalettes';
import { db, type InventoryItem } from '@/services/db/db';

const LOW_STOCK_STORAGE_KEY = 'inventory-low-stock-threshold';

type DisplayInventoryRow = {
  item: InventoryItem;
  label: string;
  colorSwatch: string;
  sortKey: string;
  isLegacy: boolean;
};

function toRgb(color: { r: number; g: number; b: number }) {
  return `rgb(${color.r}, ${color.g}, ${color.b})`;
}

export default function InventoryPage() {
  const items = useLiveQuery(async () => db.inventory.orderBy('updatedAt').reverse().toArray(), [], []);

  const [brandId, setBrandId] = useState(DEFAULT_BRAND_ID);
  const [selectedColorId, setSelectedColorId] = useState<number | null>(null);
  const [colorSearch, setColorSearch] = useState('');
  const [colorSearchStatus, setColorSearchStatus] = useState('');
  const [isPaletteModalOpen, setIsPaletteModalOpen] = useState(false);
  const [qty, setQty] = useState<number>(0);
  const [adding, setAdding] = useState(false);
  const [lowStockThreshold, setLowStockThreshold] = useState<number>(50);

  useEffect(() => {
    try {
      const raw = localStorage.getItem(LOW_STOCK_STORAGE_KEY);
      if (!raw) return;
      const parsed = Number(raw);
      if (Number.isFinite(parsed) && parsed >= 0) setLowStockThreshold(Math.floor(parsed));
    } catch {
      // ignore localStorage failures
    }
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(LOW_STOCK_STORAGE_KEY, String(Math.max(0, Math.floor(lowStockThreshold))));
    } catch {
      // ignore localStorage failures
    }
  }, [lowStockThreshold]);

  const brandPalette = useMemo(
    () => getBrandPaletteById(brandId) ?? BRAND_PALETTES[0],
    [brandId],
  );

  const fullPalette = useMemo(
    () => getBrandColorsBySetSize(brandPalette.id, FULL_BRAND_COLOR_COUNT),
    [brandPalette.id],
  );

  useEffect(() => {
    if (fullPalette.length === 0) {
      setSelectedColorId(null);
      return;
    }
    if (selectedColorId === null || !fullPalette.some((c) => c.id === selectedColorId)) {
      setSelectedColorId(fullPalette[0]?.id ?? null);
    }
  }, [fullPalette, selectedColorId]);

  const normalizedColorSearch = colorSearch.trim().toUpperCase();

  const filteredPalette = useMemo(() => {
    if (!normalizedColorSearch) return fullPalette;
    return fullPalette.filter((c) => c.code.toUpperCase().includes(normalizedColorSearch));
  }, [fullPalette, normalizedColorSearch]);

  const selectedColor = useMemo(
    () => fullPalette.find((c) => c.id === selectedColorId) ?? null,
    [fullPalette, selectedColorId],
  );

  const brandColorById = useMemo(() => {
    const map = new Map<number, (typeof fullPalette)[number]>();
    for (const c of fullPalette) map.set(c.id, c);
    return map;
  }, [fullPalette]);

  const displayRows = useMemo<DisplayInventoryRow[]>(() => {
    if (!items) return [];
    return items
      .map((item) => {
        if (typeof item.colorId === 'number') {
          const brandColor = brandColorById.get(item.colorId);
          if (brandColor) {
            return {
              item,
              label: brandColor.code,
              colorSwatch: toRgb(brandColor),
              sortKey: brandColor.code,
              isLegacy: false,
            };
          }
        }

        const legacyColor = item.color || '#000000';
        return {
          item,
          label: legacyColor,
          colorSwatch: legacyColor,
          sortKey: `ZZZ_${legacyColor}`,
          isLegacy: true,
        };
      })
      .sort((a, b) => a.sortKey.localeCompare(b.sortKey, undefined, { numeric: true, sensitivity: 'base' }));
  }, [items, brandColorById]);

  const total = useMemo(() => (items ? items.reduce((sum, it) => sum + it.qty, 0) : 0), [items]);

  const lowStockCount = useMemo(
    () => displayRows.filter((row) => row.item.qty <= lowStockThreshold).length,
    [displayRows, lowStockThreshold],
  );

  function selectPaletteBySearch() {
    const query = normalizedColorSearch;
    if (!query) {
      setColorSearchStatus('请输入色号。');
      return;
    }

    const match =
      fullPalette.find((c) => c.code.toUpperCase() === query) ??
      fullPalette.find((c) => c.code.toUpperCase().includes(query));
    if (!match) {
      setColorSearchStatus(`未找到色号：${colorSearch}`);
      return;
    }

    setSelectedColorId(match.id);
    setColorSearchStatus(`已选中 ${match.code}`);
  }

  async function onAdd() {
    const q = Number(qty);
    if (!selectedColor || !Number.isFinite(q) || q < 0) return;

    setAdding(true);
    try {
      await addInventoryItem({
        color: selectedColor.code,
        colorId: selectedColor.id,
        qty: q,
      });
      setQty(0);
    } finally {
      setAdding(false);
    }
  }

  return (
    <div className="space-y-6">
      <section className="rounded border p-4 space-y-4">
        <div className="grid gap-3 md:grid-cols-[220px_220px_minmax(0,1fr)]">
          <label className="space-y-1">
            <div className="text-sm text-gray-700">品牌</div>
            <select
              className="w-full rounded border px-3 py-2 text-sm"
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

          <label className="space-y-1">
            <div className="text-sm text-gray-700">低库存提醒阈值（≤）</div>
            <input
              type="number"
              min={0}
              value={lowStockThreshold}
              onChange={(e) => {
                const next = Number(e.target.value);
                if (!Number.isFinite(next) || next < 0) return;
                setLowStockThreshold(Math.floor(next));
              }}
              className="w-full rounded border px-3 py-2 text-sm"
            />
          </label>

          <div className="rounded border bg-gray-50 px-3 py-2 text-sm text-gray-700">
            <div>总豆数：{total}</div>
            <div>低库存项：{lowStockCount}</div>
            <div>当前色号显示品牌：{brandPalette.name}</div>
          </div>
        </div>
      </section>

      <section className="rounded border p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-medium">新增库存</h2>
          <div className="text-sm text-gray-600">
            已选色号：{selectedColor ? selectedColor.code : '-'}
          </div>
        </div>

        <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_120px_120px]">
          <div className="space-y-1">
            <button
              type="button"
              onClick={() => setIsPaletteModalOpen(true)}
              className="flex h-11 w-full items-center gap-3 rounded border px-3 text-left hover:bg-gray-50"
            >
              <span
                className="h-6 w-6 shrink-0 rounded border"
                style={{ background: selectedColor ? toRgb(selectedColor) : '#FFFFFF' }}
              />
              <span className="min-w-0 text-sm">
                {selectedColor ? selectedColor.code : '选择颜色'}
              </span>
            </button>
            {colorSearchStatus && <p className="text-xs text-gray-600">{colorSearchStatus}</p>}
          </div>

          <input
            type="number"
            value={qty}
            onChange={(e) => setQty(Number(e.target.value))}
            className="h-11 w-full rounded border px-2 text-sm"
            min={0}
            placeholder="数量"
          />

          <button
            className="h-11 w-full rounded border px-3 text-sm hover:bg-gray-50 disabled:opacity-50"
            onClick={onAdd}
            disabled={adding || !selectedColor}
          >
            {adding ? '添加中...' : '添加'}
          </button>
        </div>
      </section>

      <section className="rounded border p-4 space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="font-medium">库存列表</h2>
          <div className="text-sm text-gray-600">色号显示品牌：{brandPalette.name}</div>
        </div>

        {!items ? (
          <p className="text-sm text-gray-600">加载中...</p>
        ) : items.length === 0 ? (
          <p className="text-sm text-gray-600">还没有库存记录。</p>
        ) : (
          <ul className="space-y-2">
            {displayRows.map((row) => {
              const isLow = row.item.qty <= lowStockThreshold;
              return (
                <li
                  key={row.item.id}
                  className={`flex flex-wrap items-center justify-between gap-3 rounded border p-3 ${
                    isLow ? 'border-amber-300 bg-amber-50/50' : ''
                  }`}
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <span className="h-5 w-5 rounded border" style={{ background: row.colorSwatch }} />

                    <div className="min-w-0">
                      <div className="text-sm font-medium">
                        {row.label}
                        {row.isLegacy ? <span className="ml-2 text-xs text-gray-500">（旧数据）</span> : null}
                      </div>
                      {isLow ? (
                        <div className="text-xs text-amber-700">低库存提醒（≤ {lowStockThreshold}）</div>
                      ) : null}
                    </div>

                    <label className="flex items-center gap-2 text-sm text-gray-600">
                      数量
                      <input
                        className="w-24 rounded border px-2 py-1 text-sm"
                        type="number"
                        min={0}
                        value={row.item.qty}
                        onChange={async (e) => {
                          const next = Number(e.target.value);
                          if (!Number.isFinite(next) || next < 0) return;
                          await updateInventoryItem(row.item.id, { qty: next });
                        }}
                      />
                    </label>
                  </div>

                  <button
                    className="text-sm text-red-600 hover:underline"
                    onClick={async () => {
                      if (!confirm('确定删除这条库存吗？')) return;
                      await deleteInventoryItem(row.item.id);
                    }}
                  >
                    删除
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {isPaletteModalOpen ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
          onClick={() => setIsPaletteModalOpen(false)}
        >
          <div
            className="w-full max-w-4xl rounded border bg-white p-4 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-3 flex items-center justify-between gap-3">
              <div>
                <h3 className="font-medium">选择颜色</h3>
                <p className="text-sm text-gray-600">可输入色号搜索，或直接点击色块选择。</p>
              </div>
              <button
                type="button"
                className="rounded border px-3 py-1 text-sm hover:bg-gray-50"
                onClick={() => setIsPaletteModalOpen(false)}
              >
                关闭
              </button>
            </div>

            <div className="mb-2 space-y-1">
              <div className="flex items-center gap-2">
                <input
                  value={colorSearch}
                  onChange={(e) => setColorSearch(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key !== 'Enter') return;
                    e.preventDefault();
                    selectPaletteBySearch();
                  }}
                  placeholder="输入色号搜索"
                  className="h-9 w-full rounded border px-3 text-sm"
                  autoFocus
                />
                <button
                  type="button"
                  className="h-9 rounded border px-3 text-sm hover:bg-gray-50"
                  onClick={selectPaletteBySearch}
                >
                  选择
                </button>
              </div>
              {colorSearchStatus && <p className="text-xs text-gray-600">{colorSearchStatus}</p>}
            </div>

            <div className="h-[420px] overflow-auto rounded border p-2">
              {filteredPalette.length === 0 ? (
                <p className="text-sm text-gray-600">完整色卡中没有匹配的颜色。</p>
              ) : (
                <div className="grid grid-cols-10 gap-1 sm:grid-cols-12 md:grid-cols-14 lg:grid-cols-16">
                  {filteredPalette.map((c) => {
                    const selected = selectedColorId === c.id;
                    return (
                      <button
                        key={`${c.id}-${c.code}`}
                        type="button"
                        title={c.code}
                        className={`h-8 w-8 rounded border ${selected ? 'ring-2 ring-black' : ''}`}
                        style={{ background: toRgb(c) }}
                        onClick={() => {
                          setSelectedColorId(c.id);
                          setColorSearchStatus(`已选中 ${c.code}`);
                        }}
                      />
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
