"""계정 인증(docs/design-accounts.md 2장). Supabase Auth를 백엔드가 대신 부른다.

비밀번호와 토큰은 로그, 예외, DB에 쓰지 않는다. 예외 메시지에는 상태 코드와 경로만 담는다.
"""

import hashlib
import secrets
import threading
import time
import uuid
from collections import OrderedDict, defaultdict, deque
from dataclasses import dataclass
from typing import Any, Protocol

import httpx

from app.errors import AppError

VERIFY_CACHE_S = 60.0
VERIFY_CACHE_MAX = 1000
ACCESS_TTL_S = 3600


@dataclass(frozen=True)
class User:
    id: str
    email: str
    display_name: str


@dataclass(frozen=True)
class Session:
    access_token: str
    refresh_token: str
    expires_in: int
    user: User

    def __repr__(self) -> str:  # 토큰이 로그나 예외에 실리지 않게 한다.
        return f"Session(user={self.user!r})"


def session_expired() -> AppError:
    return AppError(401, "SESSION_EXPIRED", "로그인이 만료됐어요. 다시 로그인해 주세요.")


def email_taken() -> AppError:
    return AppError(409, "EMAIL_TAKEN", "이미 가입한 이메일이에요. 로그인해 주세요.")


def invalid_credentials() -> AppError:
    return AppError(401, "INVALID_CREDENTIALS", "이메일 또는 비밀번호가 맞지 않아요.")


def auth_unavailable() -> AppError:
    return AppError(503, "AUTH_UNAVAILABLE", "지금은 로그인할 수 없어요. 잠시 뒤에 다시 해 주세요.")


class AuthProvider(Protocol):
    def signup(self, email: str, password: str, display_name: str) -> Session:
        """계정을 만들고 바로 로그인한다."""
        ...

    def login(self, email: str, password: str) -> Session:
        """이메일과 비밀번호로 로그인한다."""
        ...

    def refresh(self, refresh_token: str) -> Session:
        """refresh token으로 새 세션을 받는다."""
        ...

    def verify(self, access_token: str) -> User:
        """access token의 주인. 틀리거나 만료면 401 SESSION_EXPIRED."""
        ...


class MemoryAuth:
    """REPO=memory용. 재시작하면 사라진다."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._users: dict[str, tuple[User, bytes, bytes]] = {}  # email → (user, salt, hash)
        self._access: dict[str, tuple[str, float]] = {}  # token → (email, 만료)
        self._refresh: dict[str, str] = {}

    def signup(self, email: str, password: str, display_name: str) -> Session:
        """계정을 만들고 바로 로그인한다."""
        with self._lock:
            if email in self._users:
                raise email_taken()
            salt = secrets.token_bytes(16)
            user = User(str(uuid.uuid4()), email, display_name)
            self._users[email] = (user, salt, _hash_password(password, salt))
            return self._issue(email)

    def login(self, email: str, password: str) -> Session:
        """이메일과 비밀번호로 로그인한다."""
        with self._lock:
            found = self._users.get(email)
            if found is None or not secrets.compare_digest(_hash_password(password, found[1]), found[2]):
                raise invalid_credentials()
            return self._issue(email)

    def refresh(self, refresh_token: str) -> Session:
        """refresh token은 한 번만 쓸 수 있다."""
        with self._lock:
            email = self._refresh.pop(refresh_token, None)
            if email is None:
                raise session_expired()
            return self._issue(email)

    def verify(self, access_token: str) -> User:
        """access token의 주인."""
        with self._lock:
            found = self._access.get(access_token)
            if found is None or found[1] < time.time():
                raise session_expired()
            return self._users[found[0]][0]

    def _issue(self, email: str) -> Session:
        access, refresh = secrets.token_urlsafe(32), secrets.token_urlsafe(32)
        self._access[access] = (email, time.time() + ACCESS_TTL_S)
        self._refresh[refresh] = email
        return Session(access, refresh, ACCESS_TTL_S, self._users[email][0])


def _hash_password(password: str, salt: bytes) -> bytes:
    return hashlib.pbkdf2_hmac("sha256", password.encode(), salt, 100_000)


class SupabaseAuth:
    """Supabase Auth(GoTrue) REST. 가입은 service key의 admin API로 확인 메일 없이 만든다."""

    def __init__(
        self,
        url: str,
        service_key: str,
        *,
        timeout_s: float = 10,
        transport: httpx.BaseTransport | None = None,
    ) -> None:
        self._service_key = service_key
        self._client = httpx.Client(
            base_url=f"{url.rstrip('/')}/auth/v1",
            headers={"apikey": service_key},
            timeout=timeout_s,
            transport=transport,
        )
        self._cache = VerifyCache()

    def _post(self, path: str, body: dict[str, Any], *, params: dict[str, str] | None = None,
              bearer: str | None = None) -> httpx.Response:
        headers = {"Authorization": f"Bearer {bearer}"} if bearer else None
        try:
            return self._client.post(path, params=params, json=body, headers=headers)
        except httpx.HTTPError:
            raise auth_unavailable() from None

    def signup(self, email: str, password: str, display_name: str) -> Session:
        """admin API로 확인된 계정을 만든 뒤 로그인한다."""
        response = self._post(
            "/admin/users",
            {"email": email, "password": password, "email_confirm": True,
             "user_metadata": {"display_name": display_name}},
            bearer=self._service_key,
        )
        if response.status_code in (400, 409, 422) and _error_code(response) in (
            "email_exists", "user_already_exists"
        ):
            raise email_taken()
        if response.status_code == 422:
            raise AppError(422, "INVALID_REQUEST", "비밀번호가 너무 쉬워요. 다른 비밀번호를 써 주세요.")
        if response.status_code >= 300:
            raise auth_unavailable()
        return self.login(email, password)

    def login(self, email: str, password: str) -> Session:
        """grant_type=password."""
        response = self._post("/token", {"email": email, "password": password},
                              params={"grant_type": "password"})
        if response.status_code in (400, 401):
            raise invalid_credentials()
        return self._session(response)

    def refresh(self, refresh_token: str) -> Session:
        """grant_type=refresh_token."""
        response = self._post("/token", {"refresh_token": refresh_token},
                              params={"grant_type": "refresh_token"})
        if response.status_code in (400, 401, 403):
            raise session_expired()
        return self._session(response)

    def verify(self, access_token: str) -> User:
        """GET /user. 결과를 60초 동안 둔다."""
        cached = self._cache.get(access_token)
        if cached is not None:
            return cached
        try:
            response = self._client.get("/user", headers={"Authorization": f"Bearer {access_token}"})
        except httpx.HTTPError:
            raise auth_unavailable() from None
        if response.status_code in (401, 403, 404):
            raise session_expired()
        if response.status_code >= 300:
            raise auth_unavailable()
        user = _user(response.json())
        self._cache.put(access_token, user)
        return user

    def _session(self, response: httpx.Response) -> Session:
        if response.status_code >= 300:
            raise auth_unavailable()
        data = response.json()
        return Session(data["access_token"], data["refresh_token"], int(data.get("expires_in", 3600)),
                       _user(data["user"]))


def _error_code(response: httpx.Response) -> str:
    try:
        data = response.json()
    except ValueError:
        return ""
    return str(data.get("error_code") or data.get("code") or "")


def _user(data: dict[str, Any]) -> User:
    meta = data.get("user_metadata") or {}
    email = (data.get("email") or "").lower()
    return User(data["id"], email, meta.get("display_name") or email.split("@")[0])


class VerifyCache:
    """토큰의 SHA-256 → (User, 만료). 최대 1,000개, 오래된 것부터 버린다."""

    def __init__(self, ttl_s: float = VERIFY_CACHE_S, max_size: int = VERIFY_CACHE_MAX) -> None:
        self._ttl, self._max = ttl_s, max_size
        self._items: OrderedDict[str, tuple[User, float]] = OrderedDict()
        self._lock = threading.Lock()

    def get(self, token: str) -> User | None:
        """남아 있는 결과."""
        key = hashlib.sha256(token.encode()).hexdigest()
        with self._lock:
            found = self._items.get(key)
            if found is None or found[1] < time.monotonic():
                self._items.pop(key, None)
                return None
            return found[0]

    def put(self, token: str, user: User) -> None:
        """결과를 둔다."""
        key = hashlib.sha256(token.encode()).hexdigest()
        with self._lock:
            self._items[key] = (user, time.monotonic() + self._ttl)
            self._items.move_to_end(key)
            while len(self._items) > self._max:
                self._items.popitem(last=False)


class MinuteLimiter:
    """키(IP)당 분당 횟수 제한."""

    def __init__(self, per_minute: int = 10) -> None:
        self._per_minute = per_minute
        self._hits: dict[str, deque[float]] = defaultdict(deque)
        self._lock = threading.Lock()

    def allow(self, key: str) -> bool:
        """한도 안이면 한 번으로 세고 True."""
        now = time.monotonic()
        with self._lock:
            hits = self._hits[key]
            while hits and now - hits[0] >= 60:
                hits.popleft()
            if len(hits) >= self._per_minute:
                return False
            hits.append(now)
            return True
