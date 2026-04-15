import { db, type Pattern } from '@/services/db/db';

export async function saveQuantizedPattern(input: {
  projectId: string;
  width: number;
  height: number;
  palette: Uint8Array;
  paletteCodes?: string[];
  indices: Uint16Array;
  counts: Record<string, number>;
  brandId?: string;
  colorSetSize?: number;
  rgba?: Uint8ClampedArray;
}) {
  const now = Date.now();

  const pattern: Pattern = {
    id: crypto.randomUUID(),
    projectId: input.projectId,
    width: input.width,
    height: input.height,
    palette: input.palette,
    paletteCodes: input.paletteCodes,
    indices: input.indices,
    counts: input.counts,
    brandId: input.brandId,
    colorSetSize: input.colorSetSize,
    rgba: input.rgba,
    createdAt: now,
    updatedAt: now,
  };

  await db.patterns.add(pattern);
  return pattern.id;
}

export async function getLatestPatternByProjectId(projectId: string) {
  const arr = await db.patterns.where('projectId').equals(projectId).sortBy('updatedAt');
  if (arr.length === 0) return undefined;
  return arr[arr.length - 1];
}

export async function updatePatternEdits(input: {
  patternId: string;
  indices: Uint16Array;
  counts: Record<string, number>;
  palette?: Uint8Array;
  paletteCodes?: string[];
}) {
  await db.patterns.update(input.patternId, {
    indices: input.indices,
    counts: input.counts,
    palette: input.palette,
    paletteCodes: input.paletteCodes,
    updatedAt: Date.now(),
  });
}
