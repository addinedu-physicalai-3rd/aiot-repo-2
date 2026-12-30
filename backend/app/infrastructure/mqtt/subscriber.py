"""MQTT 구독 및 재연결."""

import asyncio
import logging
from datetime import datetime, timezone

import aiomqtt

from . import config
from .client import create_client
from .dispatcher import dispatch_message
from .publisher import MqttPublisher

logger = logging.getLogger(__name__)


async def mqtt_subscriber(queue, state, publisher: MqttPublisher | None = None):
    """메시지를 수신하고 연결이 끊기면 5초 후 재접속합니다."""
    while True:
        try:
            async with create_client() as client:
                await client.subscribe(config.MQTT_TOPIC, qos=1)
                state["mqtt_connected"] = True
                if publisher is not None:
                    publisher.client = client
                try:
                    async for message in client.messages:
                        topic = str(message.topic)
                        try:
                            await dispatch_message(
                                topic, message.payload, datetime.now(timezone.utc), queue
                            )
                        except (ValueError, TypeError, OverflowError) as exc:
                            state["invalid"] += 1
                            logger.warning("Invalid message on %s: %s", topic, exc)
                            continue
                        state["received"] += 1
                        logger.info("MQTT 메시지 수신 성공: %s", topic)
                finally:
                    state["mqtt_connected"] = False
                    if publisher is not None:
                        publisher.client = None
        except aiomqtt.MqttError as exc:
            logger.warning("MQTT error: %s", exc)
        await asyncio.sleep(5)
