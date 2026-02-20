'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '@/services/db/db';
import { createProject, deleteProject } from '@/features/projects/project.service';
import { useState } from 'react';

export default function ProjectsPage() {
  const router = useRouter();
  const projects = useLiveQuery(
    async () => db.projects.orderBy('updatedAt').reverse().toArray(),
    [],
    [],
  );

  const [name, setName] = useState('');
  const [note, setNote] = useState('');
  const [creating, setCreating] = useState(false);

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

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-semibold">Projects</h1>
      </div>

      <section className="rounded border p-4 space-y-3">
        <h2 className="font-medium">New Project</h2>

        <div className="grid gap-3 md:grid-cols-3">
          <label className="space-y-1 md:col-span-1">
            <div className="text-sm text-gray-700">Name</div>
            <input
              className="w-full rounded border px-3 py-2 text-sm"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Kirby Sunset"
            />
          </label>

          <label className="space-y-1 md:col-span-2">
            <div className="text-sm text-gray-700">Note (optional)</div>
            <input
              className="w-full rounded border px-3 py-2 text-sm"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Anything you want to remember..."
            />
          </label>
        </div>

        <button
          className="rounded border px-3 py-1 text-sm hover:bg-gray-50 disabled:opacity-50"
          onClick={onCreate}
          disabled={creating || name.trim().length === 0}
        >
          {creating ? 'Creating...' : 'Create'}
        </button>
      </section>

      <section className="space-y-2">
        <h2 className="font-medium">Your Projects</h2>

        {!projects ? (
          <p className="text-sm text-gray-600">Loading...</p>
        ) : projects.length === 0 ? (
          <p className="text-sm text-gray-600">No projects yet. Create one first.</p>
        ) : (
          <ul className="space-y-2">
            {projects.map((p) => (
              <li key={p.id} className="rounded border p-3 hover:bg-gray-50">
                <div className="flex items-center justify-between gap-3">
                  <Link href={`/projects/${p.id}`} className="min-w-0 flex-1">
                    <div className="truncate font-medium">{p.name}</div>
                    <div className="text-sm text-gray-600">
                      Updated: {new Date(p.updatedAt).toLocaleString()}
                    </div>
                  </Link>

                  <button
                    className="text-sm text-red-600 hover:underline"
                    onClick={async () => {
                      if (!confirm('Delete this project?')) return;
                      await deleteProject(p.id);
                    }}
                  >
                    Delete
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
