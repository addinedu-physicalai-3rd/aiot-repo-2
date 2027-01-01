"""서버의 단조 시계로 연속 초과 시간을 판정하고 그래프용 실측값을 보관한다."""

from collections import deque


class Infrared:
    HOLD = 10.0
    MAX_GAP = 2.5  # 초당 한 번 발행하는 장치에서 장시간 무응답을 초과 시간에 넣지 않는다.

    def __init__(self, threshold: int):
        self.threshold = threshold
        self.latest: int | None = None
        self.last_at: float | None = None
        self.high_since: float | None = None
        self.points: deque[dict] = deque(maxlen=3601)
        self._seen: dict[str, None] = {}

    def invalidate(self) -> None:
        self.last_at = self.high_since = None

    def restart(self) -> None:
        """최근 측정값은 유지하고 경계값을 넘은 시간만 0초부터 다시 센다."""
        self.high_since = None

    def fresh(self, now: float) -> bool:
        return self.last_at is not None and now - self.last_at <= self.MAX_GAP

    def sample(self, event_id: str, value: int, now: float, at: int) -> bool:
        """중복 패킷은 경계 지속 시간이나 그래프를 갱신하지 않는다."""
        if event_id in self._seen:
            return False
        self._seen[event_id] = None
        if len(self._seen) > 4096:
            self._seen.pop(next(iter(self._seen)))

        if value < self.threshold:
            self.high_since = None
        elif not self.fresh(now) or self.high_since is None:
            self.high_since = now
        self.last_at, self.latest = now, value
        # 실시간 스트림은 전부 전달하고 이력은 초당 마지막 값으로 제한한다.
        if self.points and self.points[-1]["at"] // 1000 == at // 1000:
            self.points.pop()
        self.points.append({"at": at, "value": value, "threshold": self.threshold})
        return True

    def history(self, at: int) -> list[dict]:
        return [point for point in self.points if point["at"] >= at - 3_600_000]

    def duration(self, now: float) -> float:
        # 다음 측정이 오기 전에는 시간이 지나도 마지막으로 확인된 구간까지만 인정한다.
        if self.high_since is None or not self.fresh(now):
            return 0.0
        return self.last_at - self.high_since

    def state(self, now: float) -> dict:
        return {
            "value": self.latest, "threshold": self.threshold, "fresh": self.fresh(now),
            "warning": self.fresh(now) and self.high_since is not None,
            "above_ms": int(self.duration(now) * 1000),
        }
