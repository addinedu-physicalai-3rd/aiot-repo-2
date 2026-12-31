"""실시간 센서 데이터 WebSocket 라우터."""

from fastapi import APIRouter, WebSocket, WebSocketDisconnect, WebSocketException

from ..mqtt.config import CORS_ORIGINS
from .manager import websocket_manager

router = APIRouter()


@router.websocket("/ws")
@router.websocket("/ws/environment")
async def sensor_stream(websocket: WebSocket) -> None:
    """app.state.sensor_snapshot()에서 초기 목록을 읽고 이후 변경 사항을 전송합니다."""
    origin = websocket.headers.get("origin")
    if origin and origin not in CORS_ORIGINS:
        await websocket.close(code=1008)
        return

    client = await websocket_manager.connect(websocket)
    try:
        sensors = await websocket.app.state.sensor_snapshot()
        websocket_manager.send_snapshot(client, sensors)
        while True:
            message = await websocket.receive()
            if message["type"] == "websocket.disconnect":
                break
    except WebSocketDisconnect:
        pass
    except Exception as exc:
        raise WebSocketException(code=1011) from exc
    finally:
        await websocket_manager.disconnect(websocket)
