import { db, type InventoryItem } from '@/services/db/db';

export async function addInventoryItem(input: { color: string; qty: number; colorId?: number }) {
  const qty = Math.max(0, Math.floor(input.qty));
  const now = Date.now();

  let existing: InventoryItem | undefined;
  if (typeof input.colorId === 'number') {
    const all = await db.inventory.toArray();
    existing = all.find((it) => it.colorId === input.colorId);
  } else {
    existing = await db.inventory.where('color').equals(input.color).first();
  }

  if (existing) {
    await db.inventory.update(existing.id, {
      qty: Math.max(0, Math.floor(existing.qty + qty)),
      color: input.color,
      colorId: input.colorId,
      updatedAt: now,
    });
    return existing.id;
  }

  const item: InventoryItem = {
    id: crypto.randomUUID(),
    color: input.color,
    colorId: input.colorId,
    qty,
    updatedAt: now,
  };
  await db.inventory.add(item);
  return item.id;
}

export async function updateInventoryItem(id: string, patch: Partial<Pick<InventoryItem, 'qty'>>) {
  await db.inventory.update(id, { ...patch, updatedAt: Date.now() });
}

export async function deleteInventoryItem(id: string) {
  await db.inventory.delete(id);
}

export type { InventoryItem };
