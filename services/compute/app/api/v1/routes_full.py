from __future__ import annotations

from fastapi import APIRouter, File, Form, HTTPException, UploadFile

from app.pipelines.full.pipeline import run_full_pipeline

router = APIRouter()

@router.post("/pattern/full")
async def pattern_full(
    file: UploadFile | None = File(default=None),
    image: UploadFile | None = File(default=None),
    width: int = Form(64),
    height: int = Form(64),
    brandId: str = Form("mard"),
    colorSetSize: int = Form(221),
    preserveAspectRatio: str = Form("true"),
    quality: str = Form("balanced"),
    outlineTone: str = Form("dark"),
    outlineWidth: int = Form(1),
):
    upload = file or image
    if upload is None:
        raise HTTPException(status_code=400, detail="Missing file.")

    try:
        image_bytes = await upload.read()
        result = run_full_pipeline(
            image_bytes=image_bytes,
            width=width,
            height=height,
            brand_id=brandId,
            color_set_size=colorSetSize,
            quality=quality,
            preserve_aspect_ratio=str(preserveAspectRatio).lower() != "false",
            outline_tone=outlineTone,
            outline_width=outlineWidth,
        )
        return result
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
