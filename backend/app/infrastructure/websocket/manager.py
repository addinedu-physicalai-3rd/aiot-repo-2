"""WebSocket 클라이언트 관리 및 메시지 전송"""

import asyncio
import logging
from dataclasses import dataclass

from fastapi import WebSocket
from fastapi.encoders import jsonable_encoder
from starlette.websockets import WebSocketDisconnect

logger = logging.getLogger(__name__)


@dataclass
class WebSocketClient:
    websocket: WebSocket
    queue: asyncio.Queue[dict]
    ready: asyncio.Event
    snapshot: dict | None = None
    sender_task: asyncio.Task | None = None


class WebSocketManager:
    def __init__(self, queue_size=100):
        self._queue_size = queue_size
        self._clients = {}

    async def connect(self, websocket: WebSocket) -> WebSocketClient:
        await websocket.accept()
        client = WebSocketClient(
            websocket=websocket,
            queue=asyncio.Queue(maxsize=self._queue_size),
            ready=asyncio.Event(),
        )
        self._clients[websocket] = client
        client.sender_task = asyncio.create_task(self._send(client))
        return client

    def send_snapshot(self, client: WebSocketClient, sensors: list[dict]) -> None:
        if self._clients.get(client.websocket) is not client:
            return
        client.snapshot = {"type": "snapshot", "data": {"sensors": jsonable_encoder(sensors)}}
        client.ready.set()

    def publish(self, event: dict) -> None:
        event = jsonable_encoder(event)
        for client in tuple(self._clients.values()):
            try:
                client.queue.put_nowait(event)
            except asyncio.QueueFull:
                self._clients.pop(client.websocket, None)
                if client.sender_task:
                    client.sender_task.cancel()
                asyncio.create_task(self._close_slow_client(client.websocket))
                logger.warning("Disconnected a slow WebSocket client")

    async def disconnect(self, websocket: WebSocket) -> None:
        client = self._clients.pop(websocket, None)
        if client and client.sender_task:
            client.sender_task.cancel()
            await asyncio.gather(client.sender_task, return_exceptions=True)

    async def _send(self, client: WebSocketClient) -> None:
        await client.ready.wait()
        try:
            await client.websocket.send_json(client.snapshot)
            while True:
                event = await client.queue.get()
                try:
                    await client.websocket.send_json(event)
                finally:
                    client.queue.task_done()
        except (WebSocketDisconnect, RuntimeError, OSError):
            self._clients.pop(client.websocket, None)
            logger.debug("WebSocket client disconnected while sending")

    async def _close_slow_client(self, websocket: WebSocket) -> None:
        try:
            await websocket.close(code=1013, reason="Client cannot keep up")
        except (RuntimeError, OSError):
            logger.debug("WebSocket client disconnected before slow-client close")


websocket_manager = WebSocketManager()
