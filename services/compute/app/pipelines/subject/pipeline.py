from __future__ import annotations

from app.pipelines.quantize_core import run_quantize_pipeline


def run_subject_pipeline(
    *,
    image_bytes: bytes,
    width: int,
    height: int,
    brand_id: str,
    color_set_size: int,
    quality: str,
    preserve_aspect_ratio: bool,
    outline_tone: str,
    outline_width: int,
    subject_bias: str,
    subject_box_norm: tuple[float, float, float, float] | None = None,
) -> dict:
    return run_quantize_pipeline(
        image_bytes=image_bytes,
        width=width,
        height=height,
        brand_id=brand_id,
        color_set_size=color_set_size,
        mode="subject",
        quality=quality if quality in {"clean", "balanced", "detailed"} else "balanced",
        preserve_aspect_ratio=preserve_aspect_ratio,
        outline_tone=outline_tone if outline_tone in {"none", "dark", "black"} else "dark",
        outline_width=outline_width,
        subject_bias=subject_bias
        if subject_bias in {"foreground", "balanced", "background"}
        else "foreground",
        subject_box_norm=subject_box_norm,
    )
