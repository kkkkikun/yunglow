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
    stylist_timeout_sec: float = Field(default=3.0, gt=0, le=60)
    # 智能搭配 Agent 配置（留空时自动复用 LLM_* 配置）
    agent_provider: Literal["openai_compatible", "deepseek", "qwen", "local"] = "openai_compatible"
    agent_runtime: Literal["pydantic_ai", "rules"] = "pydantic_ai"
    agent_model: str | None = None
    agent_api_base: str | None = None
    agent_api_key: str | None = None
    agent_max_steps: int = Field(default=6, ge=1, le=20)
    agent_max_tool_calls: int = Field(default=10, ge=1, le=30)
    agent_max_tokens: int = Field(default=40000, ge=256, le=128000)
    agent_timeout: float = Field(default=45.0, gt=0, le=120)
    agent_temperature: float = Field(default=0.3, ge=0.0, le=1.5)
    agent_max_retries: int = Field(default=2, ge=0, le=5)
    stylist_conversation_ttl_hours: int = Field(default=24, ge=1, le=168)
    stylist_max_history_turns: int = Field(default=12, ge=2, le=50)
    merchant_demo_account: str = ""
    merchant_demo_password: str = ""
    merchant_demo_id: str = "demo-merchant"
    merchant_session_ttl_hours: int = 12

    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    @property
    def resolved_agent_api_base(self) -> str | None:
        return (self.agent_api_base or self.llm_api_base or "").strip() or None

    @property
    def resolved_agent_api_key(self) -> str | None:
        return (self.agent_api_key or self.llm_api_key or "").strip() or None

    @property
    def resolved_agent_model(self) -> str | None:
        return (self.agent_model or self.llm_model or "").strip() or None

    @property
    def agent_model_configured(self) -> bool:
        return bool(
            self.resolved_agent_api_base
            and self.resolved_agent_api_key
            and self.resolved_agent_model
        )


@lru_cache
def get_settings() -> Settings:
    return Settings()


def ensure_sqlite_parent(database_url: str) -> None:
    prefix = "sqlite:///"
    if database_url.startswith(prefix) and not database_url.startswith("sqlite:////"):
        path = Path(database_url.removeprefix(prefix))
        if path.parent != Path("."):
            path.parent.mkdir(parents=True, exist_ok=True)
