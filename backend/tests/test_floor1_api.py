"""가짜 브로커 연결과 메모리 DB로 1층 HTTP 및 WebSocket 계약을 검증한다."""

import asyncio
import os
from contextlib import asynccontextmanager
from unittest import TestCase
from unittest.mock import AsyncMock, MagicMock, patch

from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

from app.modules.floor1.main import MqttLink, create_app

BASE = "/api/floor1"
REG = BASE + "/rfid/registrations"
WS = "/ws/floor1"


async def connected(_mqtt, service):
    await service.set_connected(True)
    await asyncio.Event().wait()


class Floor1IntegrationTest(TestCase):
    def test_existing_app_registers_both_streams_and_closes_floor1(self):
        from app import main

        @asynccontextmanager
        async def resource(*args, **kwargs):
            yield MagicMock()

        # 외부 서비스는 열지 않고 기존 앱의 자동 등록과 수명주기를 그대로 실행한다.
        self.enterContext(patch.dict(os.environ, FLOOR1_DB=":memory:"))
        self.enterContext(patch.object(main.config, "validate_config"))
        for name in ("influx_lifespan", "mysql_lifespan", "mqtt_lifespan"):
            self.enterContext(patch.object(main, name, resource))
        self.enterContext(patch.object(MqttLink, "run", connected))
        self.enterContext(patch.object(main, "registered_sensor_data", AsyncMock(return_value=[])))
        app = main.create_app()
        with TestClient(app) as client:
            self.assertEqual(client.get("/health").status_code, 200)
            self.assertTrue(client.get(BASE + "/status").json()["mqtt_connected"])
            with client.websocket_connect("/ws/environment") as old:
                self.assertEqual(old.receive_json()["data"], {"sensors": []})
            with client.websocket_connect(WS) as new:
                self.assertEqual(new.receive_json()["type"], "snapshot")
        self.assertFalse(hasattr(app.state, "floor1"))


class Floor1ApiTest(TestCase):
    def setUp(self):
        self.enterContext(patch.dict(os.environ, FLOOR1_DB=":memory:"))
        self.enterContext(patch.object(MqttLink, "run", connected))
        self.publish = self.enterContext(patch.object(MqttLink, "publish", new_callable=AsyncMock))
        app = create_app()
        self.client = self.enterContext(TestClient(app))
        self.service = app.state.floor1

    def send(self, kind, **fields):
        # SQLite와 WebSocket은 서버가 실행 중인 루프에서만 사용한다.
        self.client.portal.call(self.service.ingest, kind, fields)

    def test_open_access_and_validation(self):
        with self.assertRaises(WebSocketDisconnect):
            with self.client.websocket_connect(WS, headers={"Origin": "https://other.invalid"}):
                self.fail("허용되지 않은 Origin")
        # 다른 PC가 LAN 주소로 연 화면도 별도 설정 없이 연결한다.
        lan = {"Host": "192.168.0.50:8000", "Origin": "http://192.168.0.50:5173"}
        with self.client.websocket_connect(WS, headers=lan) as ws:
            self.assertEqual(ws.receive_json()["type"], "snapshot")
        for threshold in (0, 1024, True, 3.14):
            self.assertEqual(self.client.put(BASE + "/fire/threshold",
                                             json={"threshold": threshold}).status_code, 422)
        self.assertEqual(self.client.post(BASE + "/doors/other", json={"action": "open"}).status_code, 422)
        self.publish.assert_not_awaited()

    def test_tag_is_visible_only_in_the_registration_window(self):
        rid = self.client.post(REG).json()["id"]
        with (self.client.websocket_connect(WS) as dashboard,
              self.client.websocket_connect(WS + "?registration_id=" + rid) as popup):
            for ws in (dashboard, popup):
                self.assertEqual(ws.receive_json()["type"], "snapshot")
            self.assertEqual(popup.receive_json()["data"]["status"], "waiting")
            self.send("rfid", event_id="reader.1", uid="041AC037")
            event = dashboard.receive_json()
            self.assertEqual(event["data"]["type"], "rfid.scanned")
            self.assertNotIn("041AC037", str(event))
            self.assertEqual(dashboard.receive_json()["type"], "state")
            self.assertEqual(popup.receive_json(), event)
            captured = popup.receive_json()
            self.assertEqual(captured["type"], "rfid.registration")
            self.assertEqual(captured["data"]["uid"], "041AC037")
            self.assertEqual(self.client.get(REG + "/" + rid).json(), captured["data"])
            self.publish.assert_not_awaited()
            result = self.client.post(f"{REG}/{rid}/confirm", json={"name": "담당자"})
            self.assertEqual(result.status_code, 201)
            self.send("rfid", event_id="reader.2", uid="041AC037")
            self.assertEqual(self.publish.await_args.args[1]["action"], "open")
            self.assertNotIn("041AC037", self.client.get(BASE + "/events").text)

    def test_command_status_and_fire_history(self):
        initial = self.client.post(BASE + "/doors/emergency", json={"action": "close"})
        self.assertEqual(initial.status_code, 202)
        self.assertEqual(self.client.get(BASE + "/status").json()["doors"]["emergency"]["pending"],
                         initial.json())
        self.assertEqual(self.client.put(BASE + "/fire/threshold", json={"threshold": 780}).status_code, 200)
        with self.client.websocket_connect(WS) as ws:
            self.assertEqual(ws.receive_json()["type"], "snapshot")
            self.send("infrared", event_id="ir1", value=810)
            frame = ws.receive_json()
            self.assertEqual(frame["type"], "infrared")
            self.assertTrue(frame["data"]["warning"])
            self.assertEqual(self.client.get(BASE + "/fire/history").json(), [
                {"at": frame["data"]["at"], "value": 810, "threshold": 780}])
        self.assertTrue(self.client.post(BASE + "/fire/confirm").json()["fire"])
        opening = self.publish.await_args.args[1]
        self.send("door", event_id="d1", door="emergency", command_id=opening["command_id"], position="open")
        self.assertEqual(self.client.post(BASE + "/doors/emergency", json={"action": "close"}).status_code, 202)
        self.assertTrue(self.client.get(BASE + "/status").json()["exit_held"])
        # 센서값이 아직 경계값 이상이어도 해제한다.
        self.assertFalse(self.client.post(BASE + "/fire/reset").json()["fire"])
        self.client.post(BASE + "/fire/confirm")
        self.assertEqual(self.client.put(BASE + "/fire/threshold", json={"threshold": 820}).status_code, 200)
        self.assertFalse(self.client.get(BASE + "/status").json()["fire"])

    def test_registration_cancel(self):
        rid = self.client.post(REG).json()["id"]
        self.assertEqual(self.client.delete(f"{REG}/{rid}").status_code, 204)
        self.assertEqual(self.client.get(f"{REG}/{rid}").status_code, 404)
        self.assertEqual(self.client.post(REG).status_code, 201)

    def test_saved_card_opens_door_until_removed(self):
        card = BASE + "/cards/04:1a:c0:37"
        self.assertEqual(self.client.put(card, json={"name": "담당자"}).json()["uid"], "041AC037")
        self.client.put(card, json={"name": "새 이름"})
        self.assertEqual(self.client.get(BASE + "/cards").json(), [{"uid": "041AC037", "name": "새 이름"}])
        self.send("rfid", event_id="reader.1", uid="041AC037")
        self.assertEqual(self.publish.await_args.args[1]["action"], "open")
        self.assertEqual(self.client.delete(card).status_code, 204)
        self.assertEqual(self.client.get(BASE + "/cards").json(), [])
        self.send("rfid", event_id="reader.2", uid="041AC037")
        self.assertEqual(self.publish.await_args.args[1]["color"], "red")
        kinds = [event["type"] for event in self.client.get(BASE + "/events").json()]
        self.assertEqual((kinds.count("rfid.registered"), kinds.count("rfid.removed")), (1, 1))
        self.assertEqual(self.client.put(BASE + "/cards/zz", json={"name": "오류"}).status_code, 422)
