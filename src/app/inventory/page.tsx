'use client';

import { useLiveQuery } from 'dexie-react-hooks';
import { useMemo, useState } from 'react';
import { db } from '@/services/db/db';
import {
  addInventoryItem,
  deleteInventoryItem,
  updateInventoryItem,
} from '@/features/inventory/inventory.service';

export default function InventoryPage() {
  const items = useLiveQuery(
    async () => db.inventory.orderBy('updatedAt').reverse().toArray(),
    [],
    [],
  );

  const [color, setColor] = useState('#000000');
  const [qty, setQty] = useState<number>(0);
  const [adding, setAdding] = useState(false);

  const total = useMemo(() => (items ? items.reduce((sum, it) => sum + it.qty, 0) : 0), [items]);

  async function onAdd() {
    const q = Number(qty);
    if (!Number.isFinite(q) || q < 0) return;

    setAdding(true);
    try {
      await addInventoryItem({ color, qty: q });
      setQty(0);
    } finally {
      setAdding(false);
    }
  }

  return (
    <div className="space-y-6">
      <h1 className="text-xl font-semibold">Inventory</h1>

      <section className="rounded border p-4 space-y-3">
        <h2 className="font-medium">Add Item</h2>
        <div className="flex items-center gap-3">
          <input
            type="color"
            value={color}
            onChange={(e) => setColor(e.target.value)}
            className="h-10 w-14"
          />
          <input
            type="number"
            value={qty}
            onChange={(e) => setQty(Number(e.target.value))}
            className="w-28 rounded border px-2 py-1 text-sm"
            min={0}
          />
          <button
            className="rounded border px-3 py-1 text-sm hover:bg-gray-50 disabled:opacity-50"
            onClick={onAdd}
            disabled={adding}
          >
            {adding ? 'Adding...' : 'Add'}
          </button>
        </div>
      </section>

      <section className="rounded border p-4 space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="font-medium">Items</h2>
          <div className="text-sm text-gray-600">Total beads: {total}</div>
        </div>

        {!items ? (
          <p className="text-sm text-gray-600">Loading...</p>
        ) : items.length === 0 ? (
          <p className="text-sm text-gray-600">还没有库存记录。</p>
        ) : (
          <ul className="space-y-2">
            {items.map((it) => (
              <li key={it.id} className="flex items-center justify-between rounded border p-3">
                <div className="flex items-center gap-3">
                  <span className="h-5 w-5 rounded border" style={{ background: it.color }} />
                  <span className="text-sm">{it.color}</span>

                  <label className="flex items-center gap-2 text-sm text-gray-600">
                    ×
                    <input
                      className="w-24 rounded border px-2 py-1 text-sm"
                      type="number"
                      min={0}
                      value={it.qty}
                      onChange={async (e) => {
                        const next = Number(e.target.value);
                        if (!Number.isFinite(next) || next < 0) return;
                        await updateInventoryItem(it.id, { qty: next });
                      }}
                    />
                  </label>
                </div>

                <button
                  className="text-sm text-red-600 hover:underline"
                  onClick={async () => {
                    if (!confirm('Remove this item?')) return;
                    await deleteInventoryItem(it.id);
                  }}
                >
                  Remove
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
