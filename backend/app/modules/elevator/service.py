"""엘리베이터에 명령을 보내고, 버튼과 화재 신호를 처리한다."""
import json
import os

import aiomqtt

from .model import state
from .policy import accept_button, can_clear, next_fires
from .repository import add_log

DEVICE_ID = os.getenv("ELEVATOR_DEVICE_ID", "esp32-elevator")
FIRE_FLOOR = 1          # 화재 신호에 층이 없으면 1층으로 본다 (팀 결정). 2층 화재도 처리한다
TOPIC_COMMAND = f"smart-building/command/elevator/{DEVICE_ID}"


class NotConnected(Exception):
    """브로커나 엘리베이터가 끊겨 명령을 보내지 못했다."""


class FireActive(Exception):
    """화재 중이라 비상을 풀 수 없다."""


async def send(cmd, floor=0, why="관리자"):
    """엘리베이터에 명령을 보내고 명령 번호를 돌려준다."""
    if state.client is None:
        raise NotConnected("MQTT 브로커에 연결되지 않았습니다")
    if not state.online:
        raise NotConnected("엘리베이터가 연결되지 않았습니다")
    number = state.next_id
    state.next_id += 1
    message = {"id": number, "cmd": cmd, "floor": floor}
    try:
        await state.client.publish(TOPIC_COMMAND, json.dumps(message), qos=1)
    except aiomqtt.MqttError as error:
        raise NotConnected(f"명령을 보내지 못했습니다: {error}") from error
    add_log(f"{why} → {cmd}" + (f" {floor}층" if floor else ""))
    return number


async def send_emergency(why):
    """지금 비상 상태를 엘리베이터에 그대로 알린다. 끊겼다가 다시 연결됐을 때도 쓴다."""
    if state.clear_later:
        await send("clear", why=why)
        state.clear_later = False
    for floor in sorted(state.fires):
        await send("emergency", floor or FIRE_FLOOR, why=why)
    if state.manual_emergency and not state.fires:
        await send("emergency", 0, why=why)


async def on_fire(burning, floor=0):
    """화재 서버의 신호를 받아 처리한다. 화재 모듈에서 바로 불러도 된다."""
    if floor not in (1, 2):
        floor = 0
    had_fire = bool(state.fires)
    guessed = 0 in state.fires          # 층을 몰라 1층으로 보고 있었는지
    state.fires = next_fires(state.fires, burning, floor)
    corrected = guessed and 0 not in state.fires
    if burning and not corrected:
        await send("emergency", floor or FIRE_FLOOR, why="화재 서버")
    elif burning or had_fire:
        state.clear_later = True
        await send_emergency("화재 서버")      # 풀고, 남아 있거나 새로 확인된 층으로 다시 비상


async def on_button(floor):
    """층 버튼: 갈지 말지를 서버가 정한다."""
    if not accept_button(state.mode):
        add_log(f"{floor}층 버튼 (수동 모드라 무시)")
        return
    await send("call", floor, why=f"{floor}층 버튼")


async def run_command(cmd, floor):
    """관리자 명령. 비상 중에도 엘리베이터를 움직일 수 있다."""
    if cmd == "emergency":              # 화재가 아닌 비상. 화재는 화재 서버만 알린다
        state.manual_emergency = True
        return await send("emergency")
    if cmd == "clear":
        if not can_clear(state.fires):
            raise FireActive("화재 중입니다. 화재 서버가 해제해야 합니다")
        state.manual_emergency = False
        state.clear_later = True
        number = await send("clear")
        state.clear_later = False
        return number
    return await send(cmd, floor)


def set_mode(mode):
    state.mode = mode
    add_log("자동 모드" if mode == "auto" else "수동 모드")
