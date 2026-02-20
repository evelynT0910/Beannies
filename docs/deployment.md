# Deployment

## Current
- Web app: `apps/web` (Next.js)
- Compute service: `services/compute` (FastAPI)
- Web supports compute proxy with fallback to local TS quantization.

## Local Development
### 1. Configure web env
Create `apps/web/.env.local`:
```bash
COMPUTE_BASE_URL=http://127.0.0.1:8000
```

### 2. Start compute service
From repo root:
```bash
cd services/compute
python -m pip install -r requirements.txt
python -m uvicorn app.main:app --host 0.0.0.0 --port 8000 --reload
```

### 3. Start web app
From repo root:
```bash
npm run dev
```

### 4. Smoke checks
- Compute health: `GET http://127.0.0.1:8000/healthz`
- Web generate route: use project page "Generate & Save"
- When compute is online, generation uses `/v1/pattern/full|subject`; otherwise fallback runs in web route.

## Production Notes
- Deploy web and compute as separate services.
- Set `COMPUTE_BASE_URL` in web runtime env to internal/private compute URL.
- Keep `services/compute/app/models/brand_palettes.json` synced with `apps/web/src/data/brand-palettes.json` by running:
- Keep `services/compute/app/models/brand_palettes.json` and `services/compute/app/models/mard_sets.json` synced from web data by running:
```bash
node infra/scripts/export-palettes.ts
```

## Next
- Add async job queue (`/v1/jobs`) for large images.
- Add object storage for exported charts and previews.
