"""엘리베이터 API."""
from fastapi import APIRouter, HTTPException

from . import service
from .handler import lifespan
from .model import state
from .repository import get_logs
from .schema import Command, Mode

# app/main.py 가 이 라우터를 등록하면 lifespan 으로 엘리베이터 MQTT 도 함께 켜진다
router = APIRouter(prefix="/api/elevator", tags=["elevator"], lifespan=lifespan)


@router.get("/status")
async def get_status():
    return {"online": state.online, "mode": state.mode, "fires": sorted({floor or service.FIRE_FLOOR for floor in state.fires}),
            "status": state.status, "log": get_logs()}


@router.post("/command")
async def post_command(command: Command):
    if command.cmd == "move" and command.floor == 0:
        raise HTTPException(422, "층을 정해 주세요")
    try:
        return {"id": await service.run_command(command.cmd, command.floor)}
    except service.NotConnected as error:
        raise HTTPException(503, str(error)) from error
    except service.FireActive as error:
        raise HTTPException(409, str(error)) from error


@router.post("/mode")
async def post_mode(mode: Mode):
    service.set_mode(mode.mode)
    return {"mode": state.mode}
