# API

## Web API
### `POST /api/pattern/generate`
Location: `apps/web/src/app/api/pattern/generate/route.ts`

Request is `multipart/form-data`.

Fields:
- `file`: image file, required
- `width`: target max width, `1..256`
- `height`: target max height, `1..256`
- `preserveAspectRatio`: `true | false`
- `brandId`: e.g. `mard`, `coco`, `manman`, `panpan`, `mixiaowo`
- `colorSetSize`: official set size (e.g. `24/48/.../221/295`)
- `mode`: `full | subject`
- `quality`: `clean | balanced | detailed`
- `outlineTone`: `none | dark | black`
- `outlineWidth`: `0..2`
- `subjectBias`: `foreground | balanced | background` (subject mode only)
- `subjectBoxX`: `0..1` (subject mode only, optional)
- `subjectBoxY`: `0..1` (subject mode only, optional)
- `subjectBoxW`: `0..1` (subject mode only, optional)
- `subjectBoxH`: `0..1` (subject mode only, optional)

Behavior:
- If `COMPUTE_BASE_URL` is configured and backend returns valid payload, web uses compute result.
- If compute is unavailable or payload invalid, web falls back to local TS quantization.

Response:
```json
{
  "width": 64,
  "height": 64,
  "palette": [250, 245, 205, 252, 254, 214],
  "paletteCodes": ["A1", "A2"],
  "indices": [0, 1, 65535, 1],
  "counts": { "A1": 100, "A2": 200 },
  "brandId": "mard"
}
```

## Compute API
Base: `services/compute/app/main.py`

### `POST /v1/pattern/full`
Request is `multipart/form-data`.

Fields:
- `file` (or `image`): image file
- `width`, `height`
- `brandId`
- `colorSetSize`
- `preserveAspectRatio`
- `quality`
- `outlineTone`
- `outlineWidth`

Pipeline:
- full-image quantization: K pre-quantize -> brand map -> boundary outline -> island/mode postprocess

### `POST /v1/pattern/subject`
Request is `multipart/form-data`.

Fields:
- All fields from full endpoint
- `colorSetSize`
- `subjectBias`
- `subjectBoxX`, `subjectBoxY`, `subjectBoxW`, `subjectBoxH` (normalized, optional)

Pipeline:
- subject extraction with bbox/core seeds, foreground bias, connected-background constraints, postprocess keep-main-component

### `GET /v1/jobs/{job_id}`
Current status endpoint scaffold for future async job orchestration.
