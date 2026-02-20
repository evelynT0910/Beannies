from __future__ import annotations

from fastapi import APIRouter, File, Form, HTTPException, UploadFile

from app.pipelines.subject.pipeline import run_subject_pipeline

router = APIRouter()

@router.post("/pattern/subject")
async def pattern_subject(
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
    subjectBias: str = Form("foreground"),
    subjectBoxX: float | None = Form(default=None),
    subjectBoxY: float | None = Form(default=None),
    subjectBoxW: float | None = Form(default=None),
    subjectBoxH: float | None = Form(default=None),
):
    upload = file or image
    if upload is None:
        raise HTTPException(status_code=400, detail="Missing file.")

    subject_box_norm: tuple[float, float, float, float] | None = None
    if (
        subjectBoxX is not None
        and subjectBoxY is not None
        and subjectBoxW is not None
        and subjectBoxH is not None
        and subjectBoxW > 0
        and subjectBoxH > 0
    ):
        subject_box_norm = (subjectBoxX, subjectBoxY, subjectBoxW, subjectBoxH)

    try:
        image_bytes = await upload.read()
        result = run_subject_pipeline(
            image_bytes=image_bytes,
            width=width,
            height=height,
            brand_id=brandId,
            color_set_size=colorSetSize,
            quality=quality,
            preserve_aspect_ratio=str(preserveAspectRatio).lower() != "false",
            outline_tone=outlineTone,
            outline_width=outlineWidth,
            subject_bias=subjectBias,
            subject_box_norm=subject_box_norm,
        )
        return result
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
