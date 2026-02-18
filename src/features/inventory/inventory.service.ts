import { db, type InventoryItem } from '@/services/db/db';

export async function addInventoryItem(input: { color: string; qty: number }) {
  const item: InventoryItem = {
    id: crypto.randomUUID(),
    color: input.color,
    qty: Math.max(0, Math.floor(input.qty)),
    updatedAt: Date.now(),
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
