"""기존 FastAPI가 자동 등록하는 1층 API, WebSocket, MQTT 수명주기."""

import asyncio
import os
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Annotated, Literal
from urllib.parse import urlsplit

from fastapi import APIRouter, Depends, FastAPI, HTTPException, Query, Request, WebSocket
from fastapi.middleware.cors import CORSMiddleware
from pydantic import AfterValidator, BaseModel, Field, StringConstraints

from ...infrastructure.mqtt.config import CORS_ORIGINS, MYSQL_USER
from .mqtt import MqttLink, normalize_uid
from .mysql_store import MySQLStore
from .service import Floor1, epoch_ms
from .store import STORAGE_ERRORS, Store

DEFAULT_DB = Path(__file__).resolve().parents[3] / "var" / "floor1" / "db.sqlite3"


def open_store() -> Store | MySQLStore:
    """MYSQL_USER가 있으면 팀 MySQL을 쓰고, 없거나 FLOOR1_DB를 지정하면 SQLite 파일을 쓴다."""
    path = os.getenv("FLOOR1_DB")
    if MYSQL_USER and not path:
        return MySQLStore()
    return Store(path or DEFAULT_DB)


async def _watch(service: Floor1):
    """브라우저가 접속하지 않아도 장치 타임아웃과 비상문 재시도를 처리한다."""
    while True:
        await asyncio.sleep(0.25)
        await service.tick()


@asynccontextmanager
async def lifespan(app: FastAPI):
    store = open_store()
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


def _same_site(websocket: WebSocket) -> bool:
    """이 서버와 같은 주소로 연 화면만 허용해 다른 웹사이트가 상태를 읽지 못하게 한다."""
    origin = websocket.headers.get("origin")
    return (not origin or origin in CORS_ORIGINS
            or urlsplit(origin).hostname == websocket.url.hostname)


async def _service(request: Request) -> AsyncIterator[Floor1]:
    try:
        yield request.app.state.floor1
    except STORAGE_ERRORS as exc:
        raise HTTPException(503, "1층 저장소를 사용할 수 없습니다.") from exc


Controller = Annotated[Floor1, Depends(_service)]
router = APIRouter(lifespan=lifespan)
api = APIRouter(prefix="/api/floor1", tags=["1층 출입·화재"])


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


CardUid = Annotated[str, AfterValidator(normalize_uid)]


@api.get("/cards")
async def cards(service: Controller):
    """실제 출입문을 열 수 있는 카드 목록을 반환한다."""
    return service.store.cards()


@api.put("/cards/{uid}")
async def save_card(uid: CardUid, body: CardOwner, service: Controller):
    """승인한 카드를 저장한다. 이미 있는 카드는 이름만 바꾼다."""
    service.save_card(uid, body.name)
    return {"uid": uid, "name": body.name}


@api.delete("/cards/{uid}", status_code=204)
async def remove_card(uid: CardUid, service: Controller):
    """삭제한 카드로는 더 이상 문을 열 수 없다."""
    service.remove_card(uid)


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
    """별도 인증 없이 접속 즉시 현재 상태와 이후 이벤트를 전송한다."""
    if not _same_site(websocket):
        await websocket.close(code=1008)
        return
    await websocket.accept()
    service = websocket.app.state.floor1
    await service.stream.serve(websocket, service, registration_id)


def create_app() -> FastAPI:
    """외부 환경 DB 없이 1층만 따로 시연할 때 사용하는 실행 진입점."""
    app = FastAPI(title="Floorlink 1층")
    app.add_middleware(CORSMiddleware, allow_origins=CORS_ORIGINS,
                       allow_methods=["GET", "POST", "PUT", "DELETE"],
                       allow_headers=["Content-Type"])
    app.include_router(router)
    return app
