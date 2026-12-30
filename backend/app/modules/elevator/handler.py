"""MQTT 신호를 받아 service 로 넘긴다."""
import asyncio
import json
import os
from contextlib import asynccontextmanager

import aiomqtt

from . import service
from .model import state
from .repository import add_log

MQTT_HOST = os.getenv("MQTT_HOST", "127.0.0.1")
MQTT_PORT = int(os.getenv("MQTT_PORT", "1883"))
MQTT_USERNAME = os.getenv("MQTT_USERNAME") or None      # 브로커가 계정을 요구할 때만 쓴다
MQTT_PASSWORD = os.getenv("MQTT_PASSWORD") or None

TOPIC_STATUS = f"smart-building/telemetry/elevator/{service.DEVICE_ID}"
TOPIC_EVENT = f"smart-building/event/elevator/{service.DEVICE_ID}"
TOPIC_ONLINE = f"smart-building/online/elevator/{service.DEVICE_ID}"
# 화재 서버가 보내는 신호 (팀과 정할 제안값)
# 시작 {"fire": true, "floor": 2}   끝 {"fire": false, "floor": 2}   위치를 모르면 floor 는 0
TOPIC_FIRE = "smart-building/event/fire/+"


def bad_number(text):
    raise ValueError(text)              # NaN, Infinity 는 받지 않는다


async def on_message(topic, text):
    if topic == TOPIC_ONLINE:
        state.online = text == "online"
        add_log("엘리베이터 연결됨" if state.online else "엘리베이터 끊김")
        if state.online:
            await service.send_emergency("다시 연결됨")
        return

    data = json.loads(text, parse_constant=bad_number)
    if not isinstance(data, dict):
        return
    if topic == TOPIC_STATUS:
        state.status = data
    elif topic == TOPIC_EVENT:
        if data.get("event") == "button":
            await service.on_button(data.get("floor", 0))
        elif data.get("event") == "result" and data.get("result") != "ok":
            add_log(f"거절됨: {data.get('cmd')} ({data.get('result')})")
    elif isinstance(data.get("fire"), bool):
        await service.on_fire(data["fire"], data.get("floor", 0))


async def ping():
    """2초마다 서버가 살아 있음을 알린다. 끊기면 ESP32가 혼자 움직인다."""
    while True:
        try:
            await state.client.publish(service.TOPIC_COMMAND, '{"cmd":"ping"}', qos=0)
        except aiomqtt.MqttError as error:
            add_log(f"생존 신호 실패: {error}")     # 다음 차례에 다시 보낸다
        await asyncio.sleep(2)


async def run_mqtt():
    while True:
        ping_task = None
        try:
            async with aiomqtt.Client(
                MQTT_HOST, port=MQTT_PORT, username=MQTT_USERNAME,
                password=MQTT_PASSWORD, identifier="elevator-server",
            ) as client:
                state.client = client
                for topic in (TOPIC_STATUS, TOPIC_EVENT, TOPIC_ONLINE, TOPIC_FIRE):
                    await client.subscribe(topic, qos=1)
                ping_task = asyncio.create_task(ping())
                add_log("MQTT 연결됨")
                async for message in client.messages:
                    topic = str(message.topic)
                    try:
                        await on_message(topic, message.payload.decode(errors="replace"))
                    except service.NotConnected as error:
                        add_log(f"명령을 보내지 못함: {error}")
                    except Exception as error:      # 이상한 신호 하나로 서버가 멈추면 안 된다
                        add_log(f"처리 못 한 신호: {topic} ({type(error).__name__})")
        except Exception as error:
            add_log(f"MQTT 끊김: {error}")
        finally:
            state.client = None
            state.online = False
            if ping_task:
                ping_task.cancel()
        await asyncio.sleep(3)


@asynccontextmanager
async def lifespan(app):
    """서버가 켜져 있는 동안 MQTT 를 받는다."""
    task = asyncio.create_task(run_mqtt())
    yield
    task.cancel()
