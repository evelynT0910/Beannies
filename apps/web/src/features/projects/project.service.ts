import { db, type Project, type ProjectStatus } from '@/services/db/db';

export async function createProject(input: { name: string; note?: string }) {
  const now = Date.now();
  const project: Project = {
    id: crypto.randomUUID(),
    name: input.name.trim(),
    note: input.note?.trim() || '',
    status: 'draft',
    createdAt: now,
    updatedAt: now,
  };
  await db.projects.add(project);
  return project.id;
}

export async function updateProject(
  id: string,
  patch: Partial<Pick<Project, 'name' | 'note' | 'status'>>,
) {
  await db.projects.update(id, { ...patch, updatedAt: Date.now() });
}

export async function deleteProject(id: string) {
  await db.projects.delete(id);
}

export async function getProject(id: string) {
  return db.projects.get(id);
}

export type { Project, ProjectStatus };
