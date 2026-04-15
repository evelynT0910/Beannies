import Dexie, { type Table } from 'dexie';

export type ProjectStatus = 'draft' | 'in_progress' | 'done';

export type Project = {
  id: string;
  name: string;
  note?: string;
  status: ProjectStatus;
  createdAt: number;
  updatedAt: number;
};

export type InventoryItem = {
  id: string;
  color: string;
  colorId?: number;
  qty: number;
  updatedAt: number;
};

export type Pattern = {
  id: string;
  projectId: string;

  width: number;
  height: number;

  rgba?: Uint8ClampedArray;

  palette?: Uint8Array;
  indices?: Uint16Array;

  brandId?: string;
  colorSetSize?: number;
  paletteCodes?: string[];
  counts?: Record<string, number>;

  createdAt: number;
  updatedAt: number;
};

export type SubjectHint = {
  x: number;
  y: number;
  w: number;
  h: number;
};

export type ProjectImageDraft = {
  projectId: string;
  blob: Blob;
  name: string;
  type: string;
  lastModified: number;
  size: number;
  subjectHint?: SubjectHint | null;
  updatedAt: number;
};

class BeanniesDB extends Dexie {
  projects!: Table<Project, string>;
  inventory!: Table<InventoryItem, string>;
  patterns!: Table<Pattern, string>;
  projectImageDrafts!: Table<ProjectImageDraft, string>;

  constructor() {
    super('beannies');

    this.version(1).stores({
      projects: 'id, updatedAt, createdAt, status',
      inventory: 'id, color, updatedAt',
    });

    this.version(2).stores({
      projects: 'id, updatedAt, createdAt, status',
      inventory: 'id, color, updatedAt',
      patterns: 'id, projectId, updatedAt, createdAt',
    });

    this.version(3).stores({
      projects: 'id, updatedAt, createdAt, status',
      inventory: 'id, color, updatedAt',
      patterns: 'id, projectId, updatedAt, createdAt',
    });

    this.version(4).stores({
      projects: 'id, updatedAt, createdAt, status',
      inventory: 'id, color, updatedAt',
      patterns: 'id, projectId, brandId, updatedAt, createdAt',
    });

    this.version(5).stores({
      projects: 'id, updatedAt, createdAt, status',
      inventory: 'id, color, updatedAt',
      patterns: 'id, projectId, brandId, updatedAt, createdAt',
      projectImageDrafts: 'projectId, updatedAt',
    });
  }
}

export const db = new BeanniesDB();
