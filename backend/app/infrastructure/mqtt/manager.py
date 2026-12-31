

"""MQTT 연결, 연결 해제, 재연결 및 생명주기 관리."""

import asyncio
from contextlib import asynccontextmanager, suppress

from .publisher import MqttPublisher
from .subscriber import mqtt_subscriber


@asynccontextmanager
async def mqtt_lifespan(queue, state, publisher: MqttPublisher):
    """앱 종료 시 수신 또는 재연결 대기를 취소하고 연결 정리를 기다립니다."""
    task = asyncio.create_task(mqtt_subscriber(queue, state, publisher), name="mqtt")
    try:
        yield
    finally:
        task.cancel()
        with suppress(asyncio.CancelledError):
            await task

