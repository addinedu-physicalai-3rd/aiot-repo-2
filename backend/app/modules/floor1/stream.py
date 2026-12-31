"""1층 상태와 이벤트를 연결별로 전달하는 읽기 전용 WebSocket."""

import asyncio

from fastapi import HTTPException, WebSocket, WebSocketDisconnect


class Stream:
    def __init__(self):
        self._clients: dict[asyncio.Queue, tuple[str | None, asyncio.Task]] = {}

    def send(self, kind: str, data: dict, *, registration_id: str | None = None) -> None:
        """등록 진행 상황은 해당 등록 세션을 구독하는 연결에만 보낸다."""
        frame = {"type": kind, "data": data}
        for queue, (session, sender) in tuple(self._clients.items()):
            if registration_id is not None and registration_id != session:
                continue
            try:
                queue.put_nowait(frame)
            except asyncio.QueueFull:
                # 느린 연결만 끊고 재접속 시 최신 상태를 다시 보낸다.
                self._clients.pop(queue)
                sender.cancel()

    async def serve(self, websocket: WebSocket, service, registration_id: str | None = None) -> None:
        """첫 전송 전에 구독을 시작해 초기 상태 다음에 새 이벤트가 이어지도록 한다."""
        queue = asyncio.Queue(maxsize=64)
        queue.put_nowait({"type": "snapshot", "data": service.snapshot()})
        if registration_id is not None:
            try:
                status = service.registration_status(registration_id)
            except HTTPException:
                await websocket.close(code=1008)
                return
            queue.put_nowait({"type": "rfid.registration", "data": status})

        async def transmit():
            while True:
                await websocket.send_json(await queue.get())

        async def listen():
            # 클라이언트 메시지는 무시하고 유휴 연결의 종료만 감지한다.
            while (await websocket.receive())["type"] != "websocket.disconnect":
                pass

        sender = asyncio.create_task(transmit())
        self._clients[queue] = registration_id, sender
        listener = asyncio.create_task(listen())
        try:
            done, _ = await asyncio.wait((sender, listener), return_when=asyncio.FIRST_COMPLETED)
            if sender.cancelled() and not listener.done():
                await websocket.close(code=1013)
            for task in done:
                if not task.cancelled():
                    task.result()
        except (WebSocketDisconnect, OSError):
            pass
        finally:
            self._clients.pop(queue, None)
            sender.cancel()
            listener.cancel()
            await asyncio.gather(sender, listener, return_exceptions=True)
