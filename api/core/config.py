from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    app_env: str = "dev"
    database_url: str = "sqlite:///../var/dev.db"
    session_ttl_hours: int = 24
    stylist_mode: Literal["auto", "rules"] = "rules"
    llm_api_base: str | None = None
    llm_api_key: str | None = None
    llm_model: str | None = None
    stylist_timeout_sec: float = Field(default=3.0, gt=0, le=15)
    merchant_demo_account: str = ""
    merchant_demo_password: str = ""
    merchant_demo_id: str = "demo-merchant"
    merchant_session_ttl_hours: int = 12

    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")


@lru_cache
def get_settings() -> Settings:
    return Settings()


def ensure_sqlite_parent(database_url: str) -> None:
    prefix = "sqlite:///"
    if database_url.startswith(prefix) and not database_url.startswith("sqlite:////"):
        path = Path(database_url.removeprefix(prefix))
        if path.parent != Path("."):
            path.parent.mkdir(parents=True, exist_ok=True)
