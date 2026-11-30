"""환경 변수. 트랙 B의 최소 파일이다. 합칠 때 트랙 A의 것을 쓴다(이름은 설계 10장)."""

from functools import lru_cache

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    anthropic_api_key: str = ""
    recognizer: str = "claude"
    recognizer_model: str = "claude-haiku-5-5"
    prompt_version: str = "v2"
    recognizer_timeout_s: float = 20
    supabase_url: str = ""
    supabase_service_role_key: str = ""
    log_hmac_key: str = ""
    web_origins: str = "http://localhost:3000"
    repo: str = "supabase"
    recognize_daily_limit: int = 300


@lru_cache
def get_settings() -> Settings:
    """프로세스에서 한 번 읽은 설정을 돌려준다."""
    return Settings()
