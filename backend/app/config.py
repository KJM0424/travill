"""환경 변수 (docs/design.md 10장)."""

from functools import lru_cache
from typing import Literal

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    anthropic_api_key: str = ""
    recognizer: Literal["claude", "gemini", "mock"] = "claude"
    recognizer_model: str = "claude-haiku-5-5"
    prompt_version: str = "v2"
    recognizer_timeout_s: float = 20
    supabase_url: str = ""
    supabase_service_role_key: str = ""
    supabase_timeout_s: float = 10
    log_hmac_key: str = ""
    web_origins: str = "http://localhost:3000"
    repo: Literal["supabase", "memory"] = "supabase"
    recognize_daily_limit: int = 300

    @property
    def origins(self) -> list[str]:
        """CORS 허용 출처 목록."""
        return [o.strip() for o in self.web_origins.split(",") if o.strip()]

    def missing_required(self) -> list[str]:
        """서버를 띄울 수 없게 하는 빈 환경 변수 이름. 값은 돌려주지 않는다."""
        if self.repo != "supabase":
            return []
        required = {
            "SUPABASE_URL": self.supabase_url,
            "SUPABASE_SERVICE_ROLE_KEY": self.supabase_service_role_key,
            "LOG_HMAC_KEY": self.log_hmac_key,
        }
        return [name for name, value in required.items() if not value]


@lru_cache
def get_settings() -> Settings:
    """프로세스에서 한 번 읽은 설정."""
    return Settings()
