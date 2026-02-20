# Bead Studio

Monorepo structure for production-focused bead pattern generation and editing.

## Layout

- `apps/web`: Next.js application (UI, editor, lightweight API routes)
- `services/compute`: Python FastAPI compute service (heavy pipelines)
- `packages/shared`: shared types and utilities
- `infra`: local/devops deployment assets
- `docs`: product and technical specs

## Quick Start (Web)

1. `cd apps/web`
2. `npm install`
3. `npm run dev`

Or from repo root:

1. `npm run dev`

## Current State

- Existing app has been moved to `apps/web`.
- Compute service is scaffolded in `services/compute` for gradual migration of heavy algorithms.
- Shared types/utilities scaffolded in `packages/shared`.

