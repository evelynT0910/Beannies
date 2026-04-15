from fastapi import FastAPI

from app.api.v1.routes_full import router as full_router
from app.api.v1.routes_subject import router as subject_router
from app.api.v1.routes_jobs import router as jobs_router


app = FastAPI(title="Bead Studio Compute", version="0.1.0")

app.include_router(full_router, prefix="/v1")
app.include_router(subject_router, prefix="/v1")
app.include_router(jobs_router, prefix="/v1")


@app.get("/healthz")
def healthz():
    return {"ok": True}

