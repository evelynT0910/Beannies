from pydantic import BaseModel


class PatternV1(BaseModel):
    width: int
    height: int
    palette: list[int]
    paletteCodes: list[str]
    indices: list[int]
    counts: dict[str, int]
    brandId: str | None = None
