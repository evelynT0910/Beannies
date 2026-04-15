# Pattern Format v1

```json
{
  "width": 64,
  "height": 64,
  "palette": [0, 0, 0, 255, 255, 255],
  "paletteCodes": ["H1", "H2"],
  "indices": [0, 1, 1, 65535],
  "counts": { "H1": 100, "H2": 200 },
  "brandId": "mard"
}
```

Rules:
- `width`/`height`: final chart size after resize.
- `palette`: flat RGB array, length is `paletteColorCount * 3`.
- `paletteCodes`: same order as `palette` entries, one code per color.
- `indices`: row-major grid, length must be `width * height`.
- `counts`: usage count keyed by color code, for summary/statistics UI.
- `brandId`: selected brand id used when generating this pattern.

Special values:
- `BLANK_INDEX = 65535`: blank/transparent pixel (no color fill, no code text).

Index mapping:
- color index `i` maps to RGB:
  - `r = palette[i * 3]`
  - `g = palette[i * 3 + 1]`
  - `b = palette[i * 3 + 2]`
- code text is `paletteCodes[i]`.

Validation checklist:
- `palette.length % 3 === 0`
- `paletteCodes.length === palette.length / 3`
- `indices.length === width * height`
- each non-blank `indices[k]` satisfies `0 <= indices[k] < paletteCodes.length`
- `sum(counts.values())` equals non-blank pixel count
