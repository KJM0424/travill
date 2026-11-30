from datetime import date

from app.recognition.ratelimit import RateLimiter


class Clock:
    def __init__(self):
        self.now = 1000.0
        self.today = date(2026, 12, 1)


def limiter(clock, **kwargs):
    defaults = {"per_ip_per_minute": 10, "per_trip": 30, "daily": 300}
    return RateLimiter(**{**defaults, **kwargs}, clock=lambda: clock.now, today=lambda: clock.today)


def test_ip_limit_per_minute_then_recovers():
    clock = Clock()
    rl = limiter(clock)
    assert all(rl.allow("1.1.1.1", f"t{i}") for i in range(10))
    assert not rl.allow("1.1.1.1", "t99")
    assert rl.allow("2.2.2.2", "t99")
    clock.now += 61
    assert rl.allow("1.1.1.1", "t99")


def test_trip_limit_across_ips():
    clock = Clock()
    rl = limiter(clock)
    for i in range(30):
        assert rl.allow(f"10.0.0.{i}", "trip")
    assert not rl.allow("10.0.1.1", "trip")
    assert rl.allow("10.0.1.1", "other")


def test_daily_limit_resets_next_day():
    clock = Clock()
    rl = limiter(clock, daily=3)
    assert all(rl.allow(f"ip{i}", f"t{i}") for i in range(3))
    assert not rl.allow("ip9", "t9")
    clock.today = date(2026, 12, 2)
    assert rl.allow("ip9", "t9")


def test_rejected_request_is_not_counted():
    clock = Clock()
    rl = limiter(clock, per_trip=1)
    assert rl.allow("ip", "trip")
    for _ in range(20):
        assert not rl.allow("ip", "trip")
    # IP 한도(분당 10)는 거절된 요청으로 차지 않는다.
    assert rl.allow("ip", "other")
