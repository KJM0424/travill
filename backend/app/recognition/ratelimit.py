"""사진 인식 요청 제한(서버 메모리). 재시작하면 초기화된다."""

import threading
import time
from collections import defaultdict, deque
from collections.abc import Callable
from datetime import date

WINDOW_S = 60.0


class RateLimiter:
    """IP당 분당, 여행당 누적, 서버 전체 하루 한도를 한 번에 검사한다."""

    def __init__(
        self,
        per_ip_per_minute: int = 10,
        per_trip: int = 30,
        daily: int = 300,
        clock: Callable[[], float] = time.monotonic,
        today: Callable[[], date] = date.today,
    ):
        self._per_ip = per_ip_per_minute
        self._per_trip = per_trip
        self._daily = daily
        self._clock = clock
        self._today = today
        self._lock = threading.Lock()
        self._ip_hits: dict[str, deque[float]] = defaultdict(deque)
        self._trip_counts: dict[str, int] = defaultdict(int)
        self._day: date | None = None
        self._day_count = 0

    def allow(self, client_ip: str, trip_id: str) -> bool:
        """세 한도를 모두 통과하면 한 건으로 세고 True. 하나라도 넘으면 세지 않고 False."""
        with self._lock:
            now, today = self._clock(), self._today()
            if self._day != today:
                self._day, self._day_count = today, 0
            hits = self._ip_hits[client_ip]
            while hits and now - hits[0] >= WINDOW_S:
                hits.popleft()
            if (
                len(hits) >= self._per_ip
                or self._trip_counts[trip_id] >= self._per_trip
                or self._day_count >= self._daily
            ):
                if not hits:
                    del self._ip_hits[client_ip]
                return False
            hits.append(now)
            self._trip_counts[trip_id] += 1
            self._day_count += 1
            return True
