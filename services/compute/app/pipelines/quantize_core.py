from __future__ import annotations

from collections import Counter, deque
from dataclasses import dataclass
from typing import Literal

import cv2
import numpy as np

from app.models.brand_palettes import (
    DEFAULT_COLOR_SET_SIZE,
    get_brand_palette,
    get_brand_palette_colors_by_set_size,
)

QuantizeMode = Literal["full", "subject"]
QuantizeQuality = Literal["clean", "balanced", "detailed"]
OutlineTone = Literal["none", "dark", "black"]
SubjectBias = Literal["foreground", "balanced", "background"]

BLANK_INDEX = np.uint16(0xFFFF)


@dataclass(frozen=True)
class SubjectBox:
    x: int
    y: int
    w: int
    h: int


def _clamp_int(value: float | int, min_value: int, max_value: int) -> int:
    if value != value:  # NaN
        return min_value
    return max(min_value, min(max_value, int(value)))


def _mode_preset(mode: QuantizeMode, quality: QuantizeQuality) -> dict[str, int | float]:
    if mode == "subject":
        if quality == "clean":
            return {
                "k": 12,
                "island_area": 8,
                "mode_radius": 2,
                "mode_passes": 2,
                "subject_core_ratio": 0.45,
                "bg_connectivity_threshold": 26,
                "close_passes": 2,
            }
        if quality == "detailed":
            return {
                "k": 28,
                "island_area": 4,
                "mode_radius": 1,
                "mode_passes": 1,
                "subject_core_ratio": 0.35,
                "bg_connectivity_threshold": 34,
                "close_passes": 1,
            }
        return {
            "k": 18,
            "island_area": 6,
            "mode_radius": 1,
            "mode_passes": 1,
            "subject_core_ratio": 0.4,
            "bg_connectivity_threshold": 30,
            "close_passes": 1,
        }

    if quality == "clean":
        return {"k": 16, "island_area": 8, "mode_radius": 2, "mode_passes": 2}
    if quality == "detailed":
        return {"k": 32, "island_area": 4, "mode_radius": 1, "mode_passes": 1}
    return {"k": 24, "island_area": 6, "mode_radius": 1, "mode_passes": 1}


def _compute_aspect_fit_size(src_w: int, src_h: int, max_w: int, max_h: int) -> tuple[int, int]:
    if src_w <= 0 or src_h <= 0:
        return max_w, max_h
    scale = min(max_w / src_w, max_h / src_h)
    width = _clamp_int(round(src_w * scale), 1, 256)
    height = _clamp_int(round(src_h * scale), 1, 256)
    return width, height


def _decode_image_rgba(image_bytes: bytes) -> np.ndarray:
    encoded = np.frombuffer(image_bytes, dtype=np.uint8)
    image = cv2.imdecode(encoded, cv2.IMREAD_UNCHANGED)
    if image is None:
        raise ValueError("Invalid image bytes.")

    if image.ndim == 2:
        image = cv2.cvtColor(image, cv2.COLOR_GRAY2BGRA)
    elif image.ndim == 3 and image.shape[2] == 3:
        image = cv2.cvtColor(image, cv2.COLOR_BGR2BGRA)
    elif image.ndim == 3 and image.shape[2] == 4:
        pass
    else:
        raise ValueError("Unsupported image format.")

    return cv2.cvtColor(image, cv2.COLOR_BGRA2RGBA)


def _resize_rgba(
    rgba: np.ndarray, width: int, height: int, preserve_aspect_ratio: bool
) -> np.ndarray:
    src_h, src_w = rgba.shape[:2]
    if preserve_aspect_ratio:
        out_w, out_h = _compute_aspect_fit_size(src_w, src_h, width, height)
    else:
        out_w, out_h = width, height
    interpolation = cv2.INTER_AREA if out_w < src_w or out_h < src_h else cv2.INTER_CUBIC
    return cv2.resize(rgba, (out_w, out_h), interpolation=interpolation)


def _rgb_dist2(a: tuple[float, float, float], b: tuple[float, float, float]) -> float:
    dr = a[0] - b[0]
    dg = a[1] - b[1]
    db = a[2] - b[2]
    return dr * dr + dg * dg + db * db


def _estimate_border_bg(rgba: np.ndarray, alpha_threshold: int) -> tuple[float, float, float]:
    h, w = rgba.shape[:2]
    samples: list[tuple[float, float, float]] = []

    def add(x: int, y: int) -> None:
        px = rgba[y, x]
        if int(px[3]) < alpha_threshold:
            return
        samples.append((float(px[0]), float(px[1]), float(px[2])))

    for x in range(w):
        add(x, 0)
        add(x, h - 1)
    for y in range(1, h - 1):
        add(0, y)
        add(w - 1, y)

    if not samples:
        return (255.0, 255.0, 255.0)
    arr = np.asarray(samples, dtype=np.float32)
    mean = arr.mean(axis=0)
    return (float(mean[0]), float(mean[1]), float(mean[2]))


def _build_edge_connected_background_mask(
    rgba: np.ndarray,
    alpha_threshold: int,
    inside_box: np.ndarray,
    threshold: int,
) -> np.ndarray:
    h, w = rgba.shape[:2]
    total = h * w
    visited = np.zeros(total, dtype=np.uint8)
    q: deque[int] = deque()
    bg_ref = _estimate_border_bg(rgba, alpha_threshold)
    threshold_sq = float(threshold * threshold)

    flat_rgba = rgba.reshape(-1, 4)
    flat_inside = inside_box.reshape(-1)

    def try_push(index: int, forced: bool = False) -> None:
        if index < 0 or index >= total:
            return
        if visited[index]:
            return
        if forced:
            visited[index] = 1
            q.append(index)
            return

        px = flat_rgba[index]
        if int(px[3]) < alpha_threshold:
            visited[index] = 1
            q.append(index)
            return
        d2 = _rgb_dist2((float(px[0]), float(px[1]), float(px[2])), bg_ref)
        if d2 <= threshold_sq:
            visited[index] = 1
            q.append(index)

    for x in range(w):
        try_push(x)
        try_push((h - 1) * w + x)
    for y in range(1, h - 1):
        try_push(y * w)
        try_push(y * w + (w - 1))

    outside = np.flatnonzero(flat_inside == 0)
    for i in outside.tolist():
        try_push(int(i), forced=True)

    while q:
        p = q.popleft()
        x = p % w
        y = p // w
        if x > 0:
            try_push(p - 1)
        if x + 1 < w:
            try_push(p + 1)
        if y > 0:
            try_push(p - w)
        if y + 1 < h:
            try_push(p + w)

    return visited.reshape(h, w).astype(bool)


def _fit_diag_gaussian_from_mask(
    lab: np.ndarray, alpha: np.ndarray, alpha_threshold: int, mask: np.ndarray, label: int
) -> tuple[np.ndarray, np.ndarray]:
    valid = (alpha >= alpha_threshold) & (mask == label)
    if not np.any(valid):
        return np.array([50.0, 0.0, 0.0], dtype=np.float32), np.array([400.0, 400.0, 400.0], dtype=np.float32)
    pts = lab[valid]
    mean = pts.mean(axis=0)
    var = pts.var(axis=0)
    var = np.maximum(var, 20.0)
    return mean.astype(np.float32), var.astype(np.float32)


def _gaussian_energy(lab_pixel: np.ndarray, mean: np.ndarray, var: np.ndarray) -> float:
    d = lab_pixel - mean
    return float(np.sum((d * d) / var) + np.sum(np.log(var)))


def _binary_dilate(src: np.ndarray, area: np.ndarray) -> np.ndarray:
    h, w = src.shape
    out = np.zeros_like(src, dtype=np.uint8)
    for y in range(h):
        y0 = max(0, y - 1)
        y1 = min(h - 1, y + 1)
        for x in range(w):
            if not area[y, x]:
                continue
            x0 = max(0, x - 1)
            x1 = min(w - 1, x + 1)
            region = src[y0 : y1 + 1, x0 : x1 + 1]
            out[y, x] = 1 if np.any(region) else 0
    return out


def _binary_erode(src: np.ndarray, area: np.ndarray) -> np.ndarray:
    h, w = src.shape
    out = np.zeros_like(src, dtype=np.uint8)
    for y in range(h):
        y0 = max(0, y - 1)
        y1 = min(h - 1, y + 1)
        for x in range(w):
            if not area[y, x]:
                continue
            keep = True
            for ny in range(y0, y1 + 1):
                x0 = max(0, x - 1)
                x1 = min(w - 1, x + 1)
                for nx in range(x0, x1 + 1):
                    if (not area[ny, nx]) or (not src[ny, nx]):
                        keep = False
                        break
                if not keep:
                    break
            out[y, x] = 1 if keep else 0
    return out


def _binary_close(mask: np.ndarray, area: np.ndarray, passes: int) -> np.ndarray:
    out = mask.astype(np.uint8)
    for _ in range(max(1, passes)):
        out = _binary_dilate(out, area)
        out = _binary_erode(out, area)
    return out


def _fill_holes(mask: np.ndarray, area: np.ndarray) -> np.ndarray:
    h, w = mask.shape
    total = h * w
    flat_mask = mask.reshape(-1).astype(np.uint8)
    flat_area = area.reshape(-1).astype(np.uint8)
    visited = np.zeros(total, dtype=np.uint8)
    q: deque[int] = deque()

    def try_push(index: int) -> None:
        if index < 0 or index >= total:
            return
        if visited[index]:
            return
        if flat_mask[index]:
            return
        visited[index] = 1
        q.append(index)

    for x in range(w):
        try_push(x)
        try_push((h - 1) * w + x)
    for y in range(1, h - 1):
        try_push(y * w)
        try_push(y * w + (w - 1))

    outside = np.flatnonzero(flat_area == 0)
    for i in outside.tolist():
        try_push(int(i))

    while q:
        p = q.popleft()
        x = p % w
        y = p // w
        if x > 0:
            try_push(p - 1)
        if x + 1 < w:
            try_push(p + 1)
        if y > 0:
            try_push(p - w)
        if y + 1 < h:
            try_push(p + w)

    out = flat_mask.copy()
    for i in range(total):
        if flat_area[i] and (not out[i]) and (not visited[i]):
            out[i] = 1
    return out.reshape(h, w)


def _keep_primary_foreground_component(
    mask: np.ndarray,
    area: np.ndarray,
    center_x: int,
    center_y: int,
) -> np.ndarray:
    h, w = mask.shape
    total = h * w
    flat_mask = mask.reshape(-1).astype(np.uint8)
    flat_area = area.reshape(-1).astype(np.uint8)
    visited = np.zeros(total, dtype=np.uint8)
    center_idx = _clamp_int(center_y, 0, h - 1) * w + _clamp_int(center_x, 0, w - 1)

    best_comp: list[int] = []
    best_area = -1
    best_has_center = False

    for i in range(total):
        if not flat_area[i] or not flat_mask[i] or visited[i]:
            continue
        q: deque[int] = deque([i])
        visited[i] = 1
        comp: list[int] = []
        has_center = False

        while q:
            p = q.popleft()
            comp.append(p)
            if p == center_idx:
                has_center = True
            x = p % w
            y = p // w
            neighbors = (
                p - w if y > 0 else -1,
                p + w if y + 1 < h else -1,
                p - 1 if x > 0 else -1,
                p + 1 if x + 1 < w else -1,
            )
            for ni in neighbors:
                if ni < 0:
                    continue
                if visited[ni] or (not flat_area[ni]) or (not flat_mask[ni]):
                    continue
                visited[ni] = 1
                q.append(ni)

        should_replace = (has_center and not best_has_center) or (
            has_center == best_has_center and len(comp) > best_area
        )
        if should_replace:
            best_comp = comp
            best_area = len(comp)
            best_has_center = has_center

    out = np.zeros(total, dtype=np.uint8)
    if best_comp:
        out[np.asarray(best_comp, dtype=np.int32)] = 1
    return out.reshape(h, w)


def _build_subject_mask(
    rgba: np.ndarray,
    alpha_threshold: int,
    subject_box: SubjectBox | None,
    subject_core_ratio: float,
    bg_connectivity_threshold: int,
    subject_bias: SubjectBias,
    close_passes: int,
) -> np.ndarray:
    h, w = rgba.shape[:2]
    alpha = rgba[:, :, 3]

    if subject_box is None:
        box = (0, 0, w - 1, h - 1)
    else:
        x0 = _clamp_int(subject_box.x, 0, w - 1)
        y0 = _clamp_int(subject_box.y, 0, h - 1)
        x1 = _clamp_int(subject_box.x + subject_box.w - 1, 0, w - 1)
        y1 = _clamp_int(subject_box.y + subject_box.h - 1, 0, h - 1)
        box = (x0, y0, x1, y1)

    x0, y0, x1, y1 = box
    inside_box = np.zeros((h, w), dtype=bool)
    inside_box[y0 : y1 + 1, x0 : x1 + 1] = True
    area_mask = inside_box & (alpha >= alpha_threshold)

    hard_bg = _build_edge_connected_background_mask(
        rgba, alpha_threshold, inside_box, bg_connectivity_threshold
    )

    bw = x1 - x0 + 1
    bh = y1 - y0 + 1
    ratio = min(0.8, max(0.2, subject_core_ratio))
    cw = max(1, int(round(bw * ratio)))
    ch = max(1, int(round(bh * ratio)))
    cx0 = x0 + (bw - cw) // 2
    cy0 = y0 + (bh - ch) // 2
    cx1 = cx0 + cw - 1
    cy1 = cy0 + ch - 1

    hard_fg = np.zeros((h, w), dtype=np.uint8)
    for y in range(cy0, cy1 + 1):
        for x in range(cx0, cx1 + 1):
            if area_mask[y, x] and (not hard_bg[y, x]):
                hard_fg[y, x] = 1

    if int(np.sum(hard_fg)) == 0:
        cx = (cx0 + cx1) // 2
        cy = (cy0 + cy1) // 2
        if area_mask[cy, cx] and (not hard_bg[cy, cx]):
            hard_fg[cy, cx] = 1

    rgb = rgba[:, :, :3]
    lab = cv2.cvtColor(rgb, cv2.COLOR_RGB2LAB).astype(np.float32)
    mask = np.zeros((h, w), dtype=np.uint8)
    mask[area_mask & (~hard_bg)] = 1
    mask[hard_fg.astype(bool)] = 1

    lab_flat = lab.reshape(-1, 3)
    alpha_flat = alpha.reshape(-1)
    mask_flat = mask.reshape(-1)
    hard_bg_flat = hard_bg.reshape(-1)
    area_flat = area_mask.reshape(-1)
    hard_fg_flat = hard_fg.reshape(-1)

    lam = 6.0
    iterations = 6
    bg_prior = 2.2 if subject_bias == "foreground" else 1.0 if subject_bias == "balanced" else 0.0
    next_mask = mask_flat.copy()

    for _ in range(iterations):
        fg_mean, fg_var = _fit_diag_gaussian_from_mask(lab_flat, alpha_flat, alpha_threshold, mask_flat, 1)
        bg_mean, bg_var = _fit_diag_gaussian_from_mask(lab_flat, alpha_flat, alpha_threshold, mask_flat, 0)
        next_mask[:] = mask_flat

        for y in range(h):
            for x in range(w):
                i = y * w + x
                if hard_bg_flat[i] or (not area_flat[i]):
                    next_mask[i] = 0
                    continue
                if hard_fg_flat[i]:
                    next_mask[i] = 1
                    continue

                smooth_fg = 0.0
                smooth_bg = 0.0
                neighbors = (
                    i - w if y > 0 else -1,
                    i + w if y + 1 < h else -1,
                    i - 1 if x > 0 else -1,
                    i + 1 if x + 1 < w else -1,
                )
                for ni in neighbors:
                    if ni < 0:
                        continue
                    if mask_flat[ni] == 1:
                        smooth_bg += lam
                    else:
                        smooth_fg += lam

                px = lab_flat[i]
                e_fg = _gaussian_energy(px, fg_mean, fg_var) + smooth_fg
                e_bg = _gaussian_energy(px, bg_mean, bg_var) + smooth_bg + bg_prior
                next_mask[i] = 1 if e_fg <= e_bg else 0

        mask_flat[:] = next_mask

    refined = _keep_primary_foreground_component(
        mask_flat.reshape(h, w), area_mask, (cx0 + cx1) // 2, (cy0 + cy1) // 2
    )
    refined = _binary_close(refined, area_mask, max(1, close_passes))
    refined = _fill_holes(refined, area_mask)
    refined = _keep_primary_foreground_component(
        refined, area_mask, (cx0 + cx1) // 2, (cy0 + cy1) // 2
    )

    fg_count = int(np.sum(refined))
    total = h * w
    if fg_count < max(1, total // 100):
        return (alpha >= alpha_threshold).astype(np.uint8)
    return refined.astype(np.uint8)


def _pick_sample_indices(indices: np.ndarray, max_samples: int = 6000) -> np.ndarray:
    if indices.size <= max_samples:
        return indices
    step = int(np.ceil(indices.size / max_samples))
    return indices[::step]


def _run_kmeans(samples: np.ndarray, k: int) -> np.ndarray:
    cluster_count = max(1, min(k, samples.shape[0]))
    if cluster_count == 1:
        return np.mean(samples, axis=0, keepdims=True)
    criteria = (cv2.TERM_CRITERIA_EPS + cv2.TERM_CRITERIA_MAX_ITER, 20, 0.5)
    _, _, centers = cv2.kmeans(
        samples.astype(np.float32),
        cluster_count,
        None,
        criteria,
        3,
        cv2.KMEANS_PP_CENTERS,
    )
    return centers.astype(np.float32)


def _nearest_palette_indices(points: np.ndarray, palette_lab: np.ndarray) -> np.ndarray:
    diff = points[:, None, :] - palette_lab[None, :, :]
    dist = np.sum(diff * diff, axis=2)
    return np.argmin(dist, axis=1).astype(np.uint16)


def _build_boundary_mask(indices: np.ndarray, active: np.ndarray) -> np.ndarray:
    h, w = active.shape
    boundary = np.zeros((h, w), dtype=np.uint8)
    vals = indices.reshape(h, w)

    diff = active[1:, :] & active[:-1, :] & (vals[1:, :] != vals[:-1, :])
    boundary[1:, :] |= diff
    boundary[:-1, :] |= diff

    diff = active[:, 1:] & active[:, :-1] & (vals[:, 1:] != vals[:, :-1])
    boundary[:, 1:] |= diff
    boundary[:, :-1] |= diff
    return boundary


def _dilate_mask_in_area(seed: np.ndarray, area: np.ndarray, radius: int) -> np.ndarray:
    if radius <= 0:
        return seed.copy().astype(np.uint8)
    h, w = seed.shape
    curr = seed.copy().astype(np.uint8)
    next_mask = curr.copy()
    for _ in range(radius):
        next_mask[:] = curr
        ys, xs = np.where(curr > 0)
        for y, x in zip(ys.tolist(), xs.tolist()):
            if y > 0 and area[y - 1, x]:
                next_mask[y - 1, x] = 1
            if y + 1 < h and area[y + 1, x]:
                next_mask[y + 1, x] = 1
            if x > 0 and area[y, x - 1]:
                next_mask[y, x - 1] = 1
            if x + 1 < w and area[y, x + 1]:
                next_mask[y, x + 1] = 1
        curr, next_mask = next_mask, curr
    return curr


def _cleanup_islands(
    indices: np.ndarray, editable: np.ndarray, width: int, height: int, max_area: int
) -> None:
    if max_area <= 0:
        return
    visited = np.zeros(width * height, dtype=np.uint8)
    labels = indices.reshape(-1)
    editable_flat = editable.reshape(-1)

    for i in range(width * height):
        if (not editable_flat[i]) or visited[i]:
            continue
        label = labels[i]
        q: deque[int] = deque([i])
        visited[i] = 1
        component: list[int] = []
        neighbor_votes: Counter[int] = Counter()

        while q:
            p = q.popleft()
            component.append(p)
            x = p % width
            y = p // width
            neighbors = (
                p - width if y > 0 else -1,
                p + width if y + 1 < height else -1,
                p - 1 if x > 0 else -1,
                p + 1 if x + 1 < width else -1,
            )
            for ni in neighbors:
                if ni < 0:
                    continue
                if not editable_flat[ni]:
                    neighbor_votes[int(labels[ni])] += 1
                    continue
                if visited[ni] or labels[ni] != label:
                    continue
                visited[ni] = 1
                q.append(ni)

        if len(component) > max_area:
            continue

        replacement = int(label)
        if neighbor_votes:
            replacement = max(neighbor_votes.items(), key=lambda kv: kv[1])[0]
        labels[np.asarray(component, dtype=np.int32)] = replacement


def _mode_filter(
    indices: np.ndarray,
    editable: np.ndarray,
    width: int,
    height: int,
    radius: int,
    passes: int,
) -> None:
    if radius <= 0 or passes <= 0:
        return
    curr = indices.reshape(height, width).copy()
    next_idx = curr.copy()

    for _ in range(passes):
        next_idx[:] = curr
        for y in range(height):
            y0 = max(0, y - radius)
            y1 = min(height - 1, y + radius)
            for x in range(width):
                if not editable[y, x]:
                    continue
                x0 = max(0, x - radius)
                x1 = min(width - 1, x + radius)
                region = curr[y0 : y1 + 1, x0 : x1 + 1]
                region_mask = editable[y0 : y1 + 1, x0 : x1 + 1]
                values = region[region_mask]
                if values.size == 0:
                    continue
                labels, counts = np.unique(values, return_counts=True)
                next_idx[y, x] = labels[np.argmax(counts)]
        curr, next_idx = next_idx, curr

    indices[:] = curr.reshape(-1)


def run_quantize_pipeline(
    *,
    image_bytes: bytes,
    width: int,
    height: int,
    brand_id: str,
    mode: QuantizeMode,
    quality: QuantizeQuality,
    preserve_aspect_ratio: bool = True,
    color_set_size: int = DEFAULT_COLOR_SET_SIZE,
    outline_tone: OutlineTone = "dark",
    outline_width: int = 1,
    alpha_threshold: int = 1,
    subject_bias: SubjectBias = "foreground",
    subject_box_norm: tuple[float, float, float, float] | None = None,
    subject_core_ratio: float | None = None,
    bg_connectivity_threshold: int | None = None,
) -> dict:
    width = _clamp_int(width, 1, 256)
    height = _clamp_int(height, 1, 256)
    alpha_threshold = _clamp_int(alpha_threshold, 0, 255)
    outline_width = _clamp_int(outline_width, 0, 2)

    rgba = _decode_image_rgba(image_bytes)
    rgba = _resize_rgba(rgba, width, height, preserve_aspect_ratio)
    out_h, out_w = rgba.shape[:2]

    brand = get_brand_palette(brand_id)
    color_set_size = _clamp_int(color_set_size, 1, 295)
    colors = get_brand_palette_colors_by_set_size(brand.id, color_set_size)
    if not colors:
        raise ValueError("Brand palette is empty.")

    palette = np.zeros((len(colors), 3), dtype=np.uint8)
    palette_codes: list[str] = []
    for i, c in enumerate(colors):
        palette[i, 0] = c.r
        palette[i, 1] = c.g
        palette[i, 2] = c.b
        palette_codes.append(c.code)

    palette_lab = cv2.cvtColor(palette.reshape(1, -1, 3), cv2.COLOR_RGB2LAB).reshape(-1, 3).astype(np.float32)
    cfg = _mode_preset(mode, quality)

    subject_box = None
    if subject_box_norm is not None:
        bx, by, bw, bh = subject_box_norm
        if bw > 0 and bh > 0:
            subject_box = SubjectBox(
                x=_clamp_int(bx * out_w, 0, out_w - 1),
                y=_clamp_int(by * out_h, 0, out_h - 1),
                w=_clamp_int(bw * out_w, 1, out_w),
                h=_clamp_int(bh * out_h, 1, out_h),
            )

    if mode == "subject":
        active = _build_subject_mask(
            rgba,
            alpha_threshold,
            subject_box,
            float(subject_core_ratio if subject_core_ratio is not None else cfg.get("subject_core_ratio", 0.4)),
            int(bg_connectivity_threshold if bg_connectivity_threshold is not None else cfg.get("bg_connectivity_threshold", 30)),
            subject_bias,
            int(cfg.get("close_passes", 1)),
        ).astype(bool)
    else:
        active = (rgba[:, :, 3] >= alpha_threshold)

    total = out_w * out_h
    indices = np.full(total, BLANK_INDEX, dtype=np.uint16)
    active_flat = active.reshape(-1)
    active_idx = np.flatnonzero(active_flat)
    if active_idx.size == 0:
        return {
            "width": out_w,
            "height": out_h,
            "palette": palette.reshape(-1).astype(int).tolist(),
            "paletteCodes": palette_codes,
            "indices": indices.astype(int).tolist(),
            "counts": {},
            "brandId": brand.id,
        }

    lab = cv2.cvtColor(rgba[:, :, :3], cv2.COLOR_RGB2LAB).astype(np.float32)
    lab_flat = lab.reshape(-1, 3)
    sample_idx = _pick_sample_indices(active_idx, 6000)
    sample_points = lab_flat[sample_idx]
    centers = _run_kmeans(sample_points, int(min(int(cfg["k"]), sample_points.shape[0])))

    active_points = lab_flat[active_idx]
    diff = active_points[:, None, :] - centers[None, :, :]
    cluster_idx = np.argmin(np.sum(diff * diff, axis=2), axis=1)
    cluster_to_brand = _nearest_palette_indices(centers, palette_lab)
    indices[active_idx] = cluster_to_brand[cluster_idx]

    boundary = _build_boundary_mask(indices, active).astype(bool)
    editable = active & (~boundary)

    _cleanup_islands(indices, editable, out_w, out_h, int(cfg["island_area"]))
    _mode_filter(
        indices,
        editable,
        out_w,
        out_h,
        int(cfg["mode_radius"]),
        int(cfg["mode_passes"]),
    )

    if outline_tone != "none" and outline_width > 0:
        outline_rgb = np.array([[8, 8, 8]], dtype=np.uint8) if outline_tone == "black" else np.array([[54, 54, 54]], dtype=np.uint8)
        outline_lab = cv2.cvtColor(outline_rgb.reshape(1, 1, 3), cv2.COLOR_RGB2LAB).reshape(1, 3).astype(np.float32)
        outline_index = int(_nearest_palette_indices(outline_lab, palette_lab)[0])

        if mode == "subject":
            all_area = np.ones((out_h, out_w), dtype=np.uint8)
            dilated = _dilate_mask_in_area(active.astype(np.uint8), all_area, outline_width).astype(bool)
            outside = dilated & (~active)
            indices[outside.reshape(-1)] = np.uint16(outline_index)
        else:
            b = _build_boundary_mask(indices, active).astype(np.uint8)
            thick = _dilate_mask_in_area(b, active.astype(np.uint8), outline_width - 1).astype(bool)
            indices[thick.reshape(-1)] = np.uint16(outline_index)

    counts: dict[str, int] = {}
    valid = np.flatnonzero(indices < len(palette_codes))
    for idx in indices[valid].tolist():
        code = palette_codes[int(idx)]
        counts[code] = counts.get(code, 0) + 1

    return {
        "width": out_w,
        "height": out_h,
        "palette": palette.reshape(-1).astype(int).tolist(),
        "paletteCodes": palette_codes,
        "indices": indices.astype(int).tolist(),
        "counts": counts,
        "brandId": brand.id,
    }
