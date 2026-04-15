import { db, type ProjectImageDraft, type SubjectHint } from '@/services/db/db';

export async function saveProjectImageDraft(input: {
  projectId: string;
  file: File;
  subjectHint?: SubjectHint | null;
}) {
  const draft: ProjectImageDraft = {
    projectId: input.projectId,
    blob: input.file,
    name: input.file.name,
    type: input.file.type || 'application/octet-stream',
    lastModified: input.file.lastModified ?? Date.now(),
    size: input.file.size,
    subjectHint: input.subjectHint ?? null,
    updatedAt: Date.now(),
  };

  await db.projectImageDrafts.put(draft);
}

export async function getProjectImageDraft(projectId: string) {
  return db.projectImageDrafts.get(projectId);
}

export async function clearProjectImageDraft(projectId: string) {
  await db.projectImageDrafts.delete(projectId);
}

export function toFile(draft: ProjectImageDraft) {
  return new File([draft.blob], draft.name || 'image.png', {
    type: draft.type || 'application/octet-stream',
    lastModified: draft.lastModified ?? draft.updatedAt,
  });
}
