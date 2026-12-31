"""기존 환경 센서와 별도로 1층 출입·화재 이벤트를 구독하고 장치 명령을 보낸다."""

import asyncio
import json
import logging
import re
from typing import Annotated, Literal
from uuid import uuid4

import aiomqtt
from pydantic import AfterValidator, BaseModel, Field, ValidationError

from ...infrastructure.mqtt import config

logger = logging.getLogger(__name__)
ROOT = "smart-building/floor1"
Identifier = Annotated[str, Field(pattern=r"^[A-Za-z0-9._:-]{1,64}$")]
UID_BYTES = re.compile(r"[0-9a-fA-F]{2}(?:[ :-]?[0-9a-fA-F]{2}){3,9}")


def normalize_uid(uid: str) -> str:
    """4·7·10바이트 UID를 대문자 16진수로 통일한다."""
    if not isinstance(uid, str) or not UID_BYTES.fullmatch(uid):
        raise ValueError("RFID UID 형식이 잘못되었습니다.")
    value = re.sub(r"[ :-]", "", uid).upper()
    if len(value) not in (8, 14, 20):
        raise ValueError("RFID UID 길이가 잘못되었습니다.")
    return value


class _Event(BaseModel, extra="forbid", strict=True):
    event_id: Identifier


class _Tag(_Event):
    uid: Annotated[str, AfterValidator(normalize_uid)]


class _Infrared(_Event):
    value: int = Field(ge=0, le=1023)


class _Door(_Event):
    door: Literal["entrance", "emergency"]
    command_id: Identifier
    position: Literal["open", "closed", "failed"]


EVENTS = {
    f"{ROOT}/event/rfid": _Tag,
    f"{ROOT}/event/infrared": _Infrared,
    f"{ROOT}/event/door": _Door,
}


class MqttLink:
    def __init__(self):
        # 같은 브로커를 쓰는 환기 모듈의 세션을 끊지 않도록 ID를 분리한다.
        self._identifier = f"floor1-{uuid4().hex[:16]}"
        self._client: aiomqtt.Client | None = None

    async def run(self, service) -> None:
        """모든 입력 토픽의 구독 승인을 받은 뒤에만 명령을 허용한다."""
        while True:
            try:
                async with aiomqtt.Client(
                    hostname=config.MQTT_HOST,
                    port=config.MQTT_PORT,
                    username=config.MQTT_USERNAME,
                    password=config.MQTT_PASSWORD,
                    identifier=self._identifier,
                    max_queued_incoming_messages=256,
                ) as client:
                    granted = await client.subscribe([(topic, 1) for topic in EVENTS])
                    if len(granted) != len(EVENTS) or any(code >= 128 for code in granted):
                        raise ConnectionError("1층 MQTT 토픽 구독이 거부되었습니다.")
                    self._client = client
                    try:
                        await service.set_connected(True)
                        async for message in client.messages:
                            await self._receive(message, service)
                    finally:
                        self._client = None
                        await service.set_connected(False)
            except (aiomqtt.MqttError, OSError) as exc:
                logger.warning("1층 MQTT 재연결 대기 (%s)", type(exc).__name__)
            await asyncio.sleep(3)

    async def _receive(self, message: aiomqtt.Message, service) -> None:
        """재접속 시 오래된 태그나 센서값으로 문이 열리지 않도록 retained 메시지를 건너뛴다."""
        topic = str(message.topic)
        schema = EVENTS.get(topic)
        if message.retain or schema is None or len(message.payload) > 1024:
            return
        try:
            event = schema.model_validate_json(message.payload)
        except ValidationError:
            # 검증 예외와 본문에는 UID가 포함될 수 있다.
            logger.warning("잘못된 1층 이벤트 무시 (%s)", topic)
            return
        await service.ingest(topic.rsplit("/", 1)[1], event.model_dump())

    async def publish(self, kind: str, data: dict) -> None:
        """제어 명령은 보관하지 않으며 브로커 수신 확인까지만 기다린다."""
        if kind not in ("servo", "led"):
            raise ValueError("지원하지 않는 1층 명령입니다.")
        client = self._client
        if client is None:
            raise ConnectionError("1층 MQTT가 연결되지 않았습니다.")
        payload = json.dumps(data, ensure_ascii=False, allow_nan=False)
        try:
            await client.publish(
                f"{ROOT}/command/{kind}", payload, qos=1, retain=False, timeout=2
            )
        except (aiomqtt.MqttError, OSError) as exc:
            raise ConnectionError("1층 MQTT 명령 전송에 실패했습니다.") from exc
