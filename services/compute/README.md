# Bead Studio Compute

FastAPI compute service for pattern generation.

## Run
```bash
python -m pip install -r requirements.txt
python -m uvicorn app.main:app --host 0.0.0.0 --port 8000 --reload
```

## Endpoints
- `POST /v1/pattern/full`
- `POST /v1/pattern/subject`
- `GET /v1/jobs/{job_id}`
- `GET /healthz`

## Notes
- Input is `multipart/form-data`.
- Output payload matches web route contract:
  - `width`, `height`
  - `palette` (flat RGB array)
  - `paletteCodes`
  - `indices`
  - `counts`
  - `brandId`
