"""기존 FastAPI가 자동 등록하는 1층 API, WebSocket, MQTT 수명주기."""

import asyncio
import os
import secrets
import sqlite3
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, FastAPI, HTTPException, Query, Request, WebSocket
from fastapi.middleware.cors import CORSMiddleware
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pydantic import BaseModel, Field, StringConstraints
from starlette.websockets import WebSocketDisconnect

from ...infrastructure.mqtt.config import CORS_ORIGINS
from .mqtt import MqttLink
from .service import Floor1, epoch_ms
from .store import Store

DEFAULT_DB = Path(__file__).resolve().parents[3] / "var" / "floor1" / "db.sqlite3"


async def _watch(service: Floor1):
    """브라우저가 접속하지 않아도 장치 타임아웃과 비상문 재시도를 처리한다."""
    while True:
        await asyncio.sleep(0.25)
        await service.tick()


@asynccontextmanager
async def lifespan(app: FastAPI):
    store = Store(os.getenv("FLOOR1_DB", str(DEFAULT_DB)))
    try:
        mqtt = MqttLink()
        service = Floor1(store, mqtt)
        app.state.floor1 = service
        tasks = [asyncio.create_task(mqtt.run(service), name="floor1-mqtt"),
                 asyncio.create_task(_watch(service), name="floor1-watch")]
        try:
            yield
        finally:
            for task in tasks:
                task.cancel()
            await asyncio.gather(*tasks, return_exceptions=True)
            del app.state.floor1
    finally:
        store.close()


def _authorized(value: str) -> bool:
    token = os.getenv("FLOOR1_API_TOKEN", "")
    return bool(token) and secrets.compare_digest(value.encode(), token.encode())


async def _require_admin(credentials: Annotated[
    HTTPAuthorizationCredentials | None, Depends(HTTPBearer(auto_error=False))
]):
    """실제 문 제어와 UID 조회에는 관리자 인증이 필요하다."""
    if not os.getenv("FLOOR1_API_TOKEN"):
        raise HTTPException(503, "서버에서 FLOOR1_API_TOKEN을 설정해 주세요.")
    if not credentials or not _authorized(credentials.credentials):
        raise HTTPException(401, "관리자 인증이 필요합니다.", headers={"WWW-Authenticate": "Bearer"})


async def _service(request: Request) -> AsyncIterator[Floor1]:
    try:
        yield request.app.state.floor1
    except sqlite3.Error as exc:
        raise HTTPException(503, "1층 저장소를 사용할 수 없습니다.") from exc


Controller = Annotated[Floor1, Depends(_service)]
router = APIRouter(lifespan=lifespan)
api = APIRouter(prefix="/api/floor1", tags=["1층 출입·화재"], dependencies=[Depends(_require_admin)])


class DoorCommand(BaseModel, extra="forbid"):
    action: Literal["open", "close"]


class Threshold(BaseModel, extra="forbid"):
    threshold: int = Field(ge=1, le=1023, strict=True)


class CardOwner(BaseModel, extra="forbid"):
    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=40)]


@api.get("/status")
async def status(service: Controller):
    """문 위치와 대기 명령, 화재 상태, 적외선 측정값을 조회한다."""
    return service.snapshot()


@api.post("/doors/{door}", status_code=202)
async def control_door(door: Literal["entrance", "emergency"], body: DoorCommand, service: Controller):
    """서보 명령을 전달한다. 최종 결과는 동일한 command_id의 이벤트로 확인한다."""
    return await service.command(door, body.action)


@api.get("/events")
async def events(service: Controller, limit: int = Query(100, ge=1, le=500)):
    """RFID 태그, 문 동작 및 화재 기록을 최신순으로 조회한다."""
    return service.store.events(limit)


@api.post("/rfid/registrations", status_code=201)
async def begin_registration(service: Controller):
    """등록 창이 다음 태그의 UID를 기다리도록 한다."""
    return service.start_registration()


@api.get("/rfid/registrations/{rid}")
async def registration(rid: str, service: Controller):
    """등록 중 연결이 끊긴 경우 첫 번째 태그의 UID를 다시 받는다."""
    return service.registration_status(rid)


@api.delete("/rfid/registrations/{rid}", status_code=204)
async def cancel_registration(rid: str, service: Controller):
    """창을 닫을 때 등록 대기를 취소한다."""
    service.cancel_registration(rid)


@api.post("/rfid/registrations/{rid}/confirm", status_code=201)
async def register_card(rid: str, body: CardOwner, service: Controller):
    """관리자가 확인한 태그만 출입 가능한 카드로 등록한다."""
    service.confirm_registration(rid, body.name)
    return {"status": "registered"}


@api.put("/fire/threshold")
async def threshold(body: Threshold, service: Controller):
    """적외선 경계값을 저장하고 연속 측정 구간을 새로 시작한다."""
    return await service.set_threshold(body.threshold)


@api.get("/fire/history")
async def history(service: Controller):
    """최근 한 시간의 적외선 수치와 당시 경계값을 시간순으로 반환한다."""
    return service.ir.history(epoch_ms())


@api.post("/fire/{action}")
async def fire_control(action: Literal["confirm", "reset"], service: Controller):
    """관리자 화재 확정 또는 경보 해제. 해제 시 비상문을 자동으로 닫지 않는다."""
    return await service.fire_control(action)


router.include_router(api)


@router.websocket("/ws/floor1")
async def stream(websocket: WebSocket, registration_id: str | None = None):
    """토큰은 URL에 넣지 않고 첫 WS 메시지로 받아 인증한다."""
    origin = websocket.headers.get("origin")
    if (origin and origin not in CORS_ORIGINS) or not os.getenv("FLOOR1_API_TOKEN"):
        await websocket.close(code=1008)
        return
    await websocket.accept()
    try:
        auth = await asyncio.wait_for(websocket.receive_json(), timeout=5)
    except WebSocketDisconnect:
        return
    except (ValueError, KeyError, asyncio.TimeoutError):
        await websocket.close(code=1008)
        return
    if not isinstance(auth, dict) or not isinstance(auth.get("token"), str) or not _authorized(auth["token"]):
        await websocket.close(code=1008)
        return
    service = websocket.app.state.floor1
    await service.stream.serve(websocket, service, registration_id)


def create_app() -> FastAPI:
    """외부 환경 DB 없이 1층만 따로 시연할 때 사용하는 실행 진입점."""
    app = FastAPI(title="Floorlink 1층")
    app.add_middleware(CORSMiddleware, allow_origins=CORS_ORIGINS,
                       allow_methods=["GET", "POST", "PUT", "DELETE"],
                       allow_headers=["Authorization", "Content-Type"])
    app.include_router(router)
    return app
