"""엘리베이터 API."""
from fastapi import APIRouter, HTTPException

from . import service
from .model import state
from .repository import get_logs
from .schema import Command, Mode

router = APIRouter(prefix="/elevator", tags=["elevator"])


@router.get("/status")
async def get_status():
    return {"online": state.online, "mode": state.mode, "fires": sorted(state.fires),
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
