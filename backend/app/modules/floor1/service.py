"""1층에서 발생하는 태그, 문 동작 확인, 화재 판단을 순서대로 처리한다."""

import asyncio
import logging
import time
from dataclasses import dataclass
from uuid import uuid4

from fastapi import HTTPException

from .infrared import Infrared
from .mqtt import MqttLink
from .store import STORAGE_ERRORS, Store
from .stream import Stream

logger = logging.getLogger(__name__)
DOORS = {"entrance": "출입문", "emergency": "비상문"}
ACK_SECONDS = 5
RETRY_SECONDS = 3
AUTO_CLOSE_SECONDS = 3
REGISTRATION_SECONDS = 60


def epoch_ms() -> int:
    return time.time_ns() // 1_000_000


@dataclass
class Door:
    position: str = "unknown"
    pending: dict | None = None
    deadline: float = 0
    led_command: str | None = None
    led_retry: tuple[float, str, str] | None = None


@dataclass
class Registration:
    id: str
    deadline: float
    expires_at: int
    uid: str | None = None

    def data(self) -> dict:
        return {"id": self.id, "expires_at": self.expires_at, "uid": self.uid,
                "status": "captured" if self.uid else "waiting"}


class Floor1:
    def __init__(self, store: Store, mqtt: MqttLink, clock=time.monotonic):
        self.store, self.mqtt, self.clock = store, mqtt, clock
        self.stream = Stream()
        self.lock = asyncio.Lock()
        self.connected = False
        self.doors = {key: Door() for key in DOORS}
        self.registration: Registration | None = None
        threshold, self.fire = store.settings()
        self.ir = Infrared(threshold)
        self.retry_at = 0.0
        self.fire_save_retry: float | None = None
        self.close_at: float | None = None  # 카드로 연 출입문을 자동으로 닫을 시각
        self.exit_held = False  # 경보 중 관리자가 비상문을 닫으면 그 경보에서는 자동으로 다시 열지 않는다.

    def snapshot(self) -> dict:
        """물리 상태와 실행 대기 중인 명령을 분리해 화면에 전달한다."""
        return {
            "at": epoch_ms(), "mqtt_connected": self.connected,
            "fire": self.fire, "fire_saved": self.fire_save_retry is None,
            "exit_held": self.exit_held, "auto_close": self.close_at is not None,
            "infrared": self.ir.state(self.clock()),
            "doors": {key: {"position": door.position, "pending": door.pending,
                            "led_command": door.led_command}
                      for key, door in self.doors.items()},
        }

    def _notify(self):
        self.stream.send("state", self.snapshot())

    def _event(self, kind, title, source, reason, level="info", **fields):
        event = {
            "at": epoch_ms(), "floor": 1, "type": kind, "title": title,
            "source": source, "reason": reason, "level": level, **fields,
        }
        try:
            event = self.store.record(event)
        except STORAGE_ERRORS:
            # 기록 장애가 있어도 비상문 명령과 실시간 알림은 계속 처리한다.
            logger.error("1층 이벤트를 저장하지 못했습니다 (%s)", kind)
            event["id"] = None
        self.stream.send("event", event)

    async def set_connected(self, connected: bool):
        """연결 공백은 연속 측정에서 제외하고, 재접속 시 확정된 화재에 다시 대응한다."""
        async with self.lock:
            self.connected = connected
            self.ir.invalidate()
            if not connected:
                for door in self.doors.values():
                    door.position = "unknown"
                    door.led_command = None
                    door.led_retry = None
            elif self.fire and not self.exit_held:
                await self._open_exit()
            self._notify()

    def _expire_registration(self):
        if self.registration and self.clock() >= self.registration.deadline:
            self._end_registration("expired")

    def _end_registration(self, status: str):
        rid = self.registration.id
        self.registration = None
        self.stream.send("rfid.registration", {"id": rid, "status": status}, registration_id=rid)

    def registration_status(self, rid: str) -> dict:
        self._expire_registration()
        reg = self.registration
        if not reg or reg.id != rid:
            raise HTTPException(404, "등록 세션이 없거나 만료되었습니다.")
        return reg.data()

    def start_registration(self) -> dict:
        """한 리더기에는 등록 창 하나만 연결하고 첫 번째 태그만 보관한다."""
        self._expire_registration()
        if self.registration:
            raise HTTPException(409, "이미 등록 중인 창이 있습니다.")
        if not self.connected:
            raise HTTPException(503, "MQTT 연결을 기다리고 있습니다.")
        self.registration = Registration(uuid4().hex, self.clock() + REGISTRATION_SECONDS,
                                         epoch_ms() + REGISTRATION_SECONDS * 1000)
        return self.registration.data()

    def cancel_registration(self, rid: str):
        self.registration_status(rid)
        self._end_registration("cancelled")

    def confirm_registration(self, rid: str, name: str):
        uid = self.registration_status(rid)["uid"]
        if not uid:
            raise HTTPException(409, "아직 태그가 감지되지 않았습니다.")
        if not self.store.register(uid, name):
            raise HTTPException(409, "이미 등록된 카드입니다.")
        self._end_registration("registered")
        self._event("rfid.registered", "RFID 등록 승인", "RFID 관리", "관리자 확인")

    def save_card(self, uid: str, name: str):
        """관리 화면에서 승인한 카드로 실제 출입문을 열 수 있게 한다."""
        if self.store.save_card(uid, name):
            self._event("rfid.registered", "RFID 등록 승인", "RFID 관리", "관리자 확인", uid_suffix=uid[-4:])

    def remove_card(self, uid: str):
        if self.store.remove_card(uid):
            self._event("rfid.removed", "RFID 카드 삭제", "RFID 관리", "관리자 확인", uid_suffix=uid[-4:])

    async def _scan(self, uid: str, event_id: str):
        """실제 태그를 즉시 기록하되 UID 원문은 해당 등록 세션에만 전송한다."""
        if not self.store.accept_scan(event_id):
            return
        self._expire_registration()
        if self.registration:
            result = "registration"
        elif not self.store.registered(uid):
            result = "denied"
        elif (pending := self.doors["entrance"].pending) and pending["trigger"] != "auto":
            result = "busy"  # 자동으로 닫히는 중이면 다시 연다.
        else:
            result = "approved"
        reason = {"registration": "등록 모드", "denied": "미등록 카드",
                  "busy": "문 동작 중", "approved": "등록 카드 승인"}[result]
        self._event("rfid.scanned", "RFID 태그 감지", "RFID 출입문", reason,
                    "warn" if result in ("denied", "busy") else "info",
                    event_id=event_id, result=result, uid_suffix=uid[-4:])
        if result == "registration":
            reg = self.registration
            if reg.uid is None:
                reg.uid = uid
                self.stream.send("rfid.registration", reg.data(), registration_id=reg.id)
        elif result == "approved":
            await self._move("entrance", "open", "rfid", event_id)
        else:
            await self._led("entrance", "red", event_id)
        self._notify()

    async def _led(self, key: str, color: str, command_id: str):
        door = self.doors[key]
        try:
            await self.mqtt.publish("led", {"door": key, "color": color, "command_id": command_id})
            door.led_command = color
            door.led_retry = None
        except ConnectionError:
            door.led_command = None
            if not door.led_retry or door.led_retry[2] != command_id:
                self._event("led.failed", "LED 명령 전송 실패", DOORS[key], "MQTT 연결 확인",
                            "warn", command_id=command_id)
            door.led_retry = (self.clock() + RETRY_SECONDS, color, command_id)

    async def _move(self, key: str, action: str, source: str, scan_id: str | None = None):
        """MQTT 전송 성공은 접수만 의미한다. 장치의 위치 응답이 와야 성공으로 기록한다."""
        door = self.doors[key]
        if key == "entrance":
            self.close_at = None
        cmd = {"door": key, "action": action, "trigger": source, "command_id": uuid4().hex}
        if scan_id:
            cmd["scan_id"] = scan_id
        door.pending = cmd
        door.led_retry = None
        door.deadline = self.clock() + ACK_SECONDS
        try:
            await self.mqtt.publish("servo", cmd)
        except ConnectionError:
            await self._finish(key, "failed", "MQTT 명령 전송 실패")
            return None
        self._event("door.requested", "문 열기 요청" if action == "open" else "문 닫기 요청",
                    DOORS[key], source, **cmd)
        return cmd

    async def command(self, key: str, action: str) -> dict:
        async with self.lock:
            if self.doors[key].pending:
                raise HTTPException(409, "이전 문 동작의 결과를 기다리고 있습니다.")
            if not self.connected:
                raise HTTPException(503, "MQTT 연결이 없습니다.")
            cmd = await self._move(key, action, "manual")
            if cmd and key == "emergency":
                self.exit_held = self.fire and action == "close"
            self._notify()
            if not cmd:
                raise HTTPException(503, "서보 명령을 보내지 못했습니다.")
            return cmd

    async def _finish(self, key: str, position: str, reason: str):
        door = self.doors[key]
        cmd, door.pending = door.pending, None
        door.position = "unknown" if position == "failed" else position
        target = "open" if cmd["action"] == "open" else "closed"
        success = position == target
        if key == "emergency" and self.fire and position != "open":
            self.retry_at = self.clock() + RETRY_SECONDS
        if cmd["trigger"] == "rfid" and position == "open":
            self.close_at = self.clock() + AUTO_CLOSE_SECONDS
        self._event("door.confirmed" if success else "door.failed",
                    ("문 열림" if position == "open" else "문 닫힘") if success else "문 동작 실패",
                    DOORS[key], reason, "info" if success else "warn", position=position, **cmd)
        if position == "open":
            color = "green"
        elif key == "entrance" and target == "open":
            color = "red"
        else:
            color = "off"
        await self._led(key, color, cmd["command_id"])

    async def _open_exit(self):
        """화재가 발생하면 진행 중인 닫기 명령보다 개방을 우선한다."""
        door = self.doors["emergency"]
        if door.pending:
            self._event("door.superseded", "기존 명령 대체", "비상문", "화재 개방 우선",
                        "warn", **door.pending)
        await self._move("emergency", "open", "fire")

    def _save_fire(self):
        """DB 일시 장애 시 메모리에서 경보를 유지하고 저장을 재시도한다."""
        try:
            self.store.save_settings(self.ir.threshold, True)
            self.fire_save_retry = None
        except STORAGE_ERRORS:
            logger.error("화재 상태 저장 실패, 재시도 예정")
            self.fire_save_retry = self.clock() + RETRY_SECONDS

    async def _confirm_fire(self, reason: str):
        if self.fire:
            return
        self.fire = True
        self.exit_held = False
        self._save_fire()
        self._event("fire.confirmed", "화재 확정", "화재 감지", reason, "alert")
        self._notify()
        if self.connected:
            await self._open_exit()
        self._notify()

    def _clear_fire(self, reason: str):
        """경보를 해제해도 서보를 자동으로 닫지 않는다."""
        self.fire = self.exit_held = False
        self.fire_save_retry = None
        self._event("fire.reset", "화재 경보 해제", "화재 감지", reason)

    async def fire_control(self, action: str) -> dict:
        async with self.lock:
            if action == "confirm":
                await self._confirm_fire("관리자 확정")
            elif self.fire:
                if not self.ir.fresh(self.clock()):
                    raise HTTPException(409, "센서 신호가 없어 경보를 해제할 수 없습니다.")
                # 아직 경계값 이상이면 10초를 처음부터 다시 세어 경보 여부를 판단한다.
                self.store.save_settings(self.ir.threshold, False)
                self.ir.restart()
                self._clear_fire("관리자 해제")
                self._notify()
            return self.snapshot()

    async def set_threshold(self, threshold: int) -> dict:
        async with self.lock:
            if threshold != self.ir.threshold:
                # 경보 중에는 최신 측정값을 새 경계값과 비교한다. 센서 신호가 없으면 경보를 유지한다.
                cleared = self.fire and self.ir.fresh(self.clock()) and self.ir.latest < threshold
                self.store.save_settings(threshold, self.fire and not cleared)
                self.fire_save_retry = None
                self.ir.threshold = threshold
                self.ir.restart()
                self._event("fire.threshold", "화재 경계값 변경", "적외선 센서",
                            "관리자 설정", threshold=threshold)
                if cleared:
                    self._clear_fire("경계값 변경")
                self._notify()
            return self.ir.state(self.clock())

    async def ingest(self, kind: str, data: dict):
        """검증된 장치 메시지만 처리하고 이전 명령의 지연 응답은 무시한다."""
        async with self.lock:
            if kind == "rfid":
                try:
                    await self._scan(**data)
                except STORAGE_ERRORS:
                    self._event("rfid.scanned", "RFID 태그 감지", "RFID 출입문",
                                "카드 정보 확인 실패", "warn", result="denied", event_id=data["event_id"])
                    await self._led("entrance", "red", data["event_id"])
                    self._notify()
            elif kind == "infrared":
                now, at = self.clock(), epoch_ms()
                if not self.ir.sample(data["event_id"], data["value"], now, at):
                    return
                self.stream.send("infrared", {"at": at, **self.ir.state(now)})
                if self.ir.duration(now) >= self.ir.HOLD:
                    await self._confirm_fire("적외선 경계값 이상 10초 연속 수신")
            elif kind == "door":
                door = self.doors[data["door"]]
                if not door.pending or door.pending["command_id"] != data["command_id"]:
                    return
                # 감시 작업이 실행되기 직전에 도착한 지연 응답에도 같은 기한을 적용한다.
                if self.clock() >= door.deadline:
                    await self._finish(data["door"], "failed", "장치 응답 시간 초과")
                else:
                    await self._finish(data["door"], data["position"], "장치 위치 응답")
                self._notify()

    async def tick(self):
        """측정 누락과 서보 응답 지연을 감시하고 미개방 비상문은 재시도한다. 카드로 연 출입문은 닫는다."""
        async with self.lock:
            self._expire_registration()
            now = self.clock()
            if self.ir.last_at is not None and not self.ir.fresh(now):
                self.ir.invalidate()
                self._notify()
            if self.fire_save_retry is not None and now >= self.fire_save_retry:
                self._save_fire()
                self._notify()
            for key, door in self.doors.items():
                if door.pending and now >= door.deadline:
                    await self._finish(key, "failed", "장치 응답 시간 초과")
                    self._notify()
                elif self.connected and door.led_retry and now >= door.led_retry[0]:
                    _, color, command_id = door.led_retry
                    await self._led(key, color, command_id)
                    self._notify()
            if self.connected and self.close_at is not None and now >= self.close_at:
                await self._move("entrance", "close", "auto")
                self._notify()
            exit_door = self.doors["emergency"]
            if (self.connected and self.fire and not self.exit_held and not exit_door.pending
                    and exit_door.position != "open" and now >= self.retry_at):
                await self._open_exit()
                self._notify()
