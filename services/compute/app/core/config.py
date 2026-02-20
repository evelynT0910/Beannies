import os
from dataclasses import dataclass


@dataclass(frozen=True)
class Settings:
    app_name: str = os.getenv("APP_NAME", "Bead Studio Compute")
    debug: bool = os.getenv("DEBUG", "false").lower() == "true"


settings = Settings()
