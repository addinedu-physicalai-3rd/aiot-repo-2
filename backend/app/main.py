"""Smart Building API의 공통 리소스와 모듈 라우터를 관리합니다."""

import asyncio
import logging
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager, suppress
from functools import partial
from importlib import import_module
from pathlib import Path

from fastapi import APIRouter, FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware

from .infrastructure.database.influxdb import influx_lifespan
from .infrastructure.database.mysql import mysql_lifespan
from .infrastructure.mqtt import config
from .infrastructure.mqtt.manager import mqtt_lifespan
from .infrastructure.mqtt.publisher import MqttPublisher
from .infrastructure.websocket.endpoints import router as websocket_router
from .modules.ventilation.config import VENTILATION_PUBLISH_STATUS
from .modules.ventilation.influx_service import influx_writer, registered_sensor_data
from .modules.ventilation.service import publish_status

logger = logging.getLogger(__name__)
MODULES_DIR = Path(__file__).with_name("modules")



async def lifespan(app: FastAPI) -> AsyncIterator[None]:
    """DB 연결 후 저장 작업과 MQTT 구독을 시작하고 역순으로 종료합니다."""
    config.validate_config()
    queue = asyncio.Queue(maxsize=1000)
    metrics = {
        "mqtt_connected": False,
        "received": 0,
        "stored": 0,
        "invalid": 0,
        "failed": 0,
    }
    publisher = MqttPublisher()
    app.state.queue = queue
    app.state.metrics = metrics
    app.state.mqtt_publisher = publisher

    async with influx_lifespan() as influx, mysql_lifespan() as pool:
        app.state.influx = influx
        app.state.write_api = influx.write_api()
        app.state.query_api = influx.query_api()
        app.state.mysql_pool = pool
        app.state.sensor_snapshot = partial(
            registered_sensor_data, app.state.query_api, pool
        )

        on_stored = partial(publish_status, publisher) if VENTILATION_PUBLISH_STATUS else None
        writer = asyncio.create_task(
            influx_writer(queue, app.state.write_api, metrics, pool, on_stored=on_stored),
            name="influx-writer",
        )
        try:
            async with mqtt_lifespan(queue, metrics, publisher):
                yield
        finally:
            # MQTT 수신이 끝난 뒤 DB 연결을 닫기 전에 남은 데이터를 저장합니다.
            try:
                if not writer.done():
                    await asyncio.wait_for(queue.join(), timeout=10)
            except asyncio.TimeoutError:
                logger.warning("센서 데이터 저장 대기 시간 초과 (큐 잔여량 %d)", queue.qsize())
            finally:
                writer.cancel()
                with suppress(asyncio.CancelledError):
                    await writer


def register_modules(app: FastAPI) -> None:
    """modules/<모듈명>/main.py에서 공개한 router를 한 번씩 등록합니다."""
    for entry in sorted(MODULES_DIR.glob("*/main.py")):
        module = import_module(f".modules.{entry.parent.name}.main", package=__package__)
        router = getattr(module, "router", None)
        if not isinstance(router, APIRouter):
            raise TypeError(f"{module.__name__}.router는 APIRouter여야 합니다.")
        app.include_router(router)


async def root():
    return {"message": "Smart Building API running"}


async def health(request: Request):
    state = request.app.state
    return {**state.metrics, "queue_size": state.queue.qsize()}


def create_app() -> FastAPI:
    """공통 HTTP 경로, WebSocket 및 기능별 라우터를 구성합니다."""
    app = FastAPI(title="Smart Building API", lifespan=lifespan)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=config.CORS_ORIGINS,
        allow_methods=["GET"],
        allow_headers=["*"],
    )
    app.add_api_route("/", root, methods=["GET"])
    app.add_api_route("/health", health, methods=["GET"])
    app.include_router(websocket_router)
    register_modules(app)
    return app


app = create_app()
