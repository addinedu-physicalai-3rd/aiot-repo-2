"""실제 브로커에 접속하지 않고 1층 MQTT 규격과 연결 수명주기를 검사한다."""

import asyncio
import json
from types import SimpleNamespace
from unittest import IsolatedAsyncioTestCase
from unittest.mock import AsyncMock, MagicMock, call, patch

from app.modules.floor1 import mqtt


def message(kind, payload, *, retained=False):
    return SimpleNamespace(
        topic=f"smart-building/floor1/event/{kind}", retain=retained,
        payload=payload if isinstance(payload, bytes) else json.dumps(payload).encode(),
    )


class Floor1MqttTests(IsolatedAsyncioTestCase):
    def setUp(self):
        self.link = mqtt.MqttLink()
        self.service = AsyncMock()

    def test_uid(self):
        for length in (4, 7, 10):
            self.assertEqual(mqtt.normalize_uid(":".join(["af"] * length)), "AF" * length)
        for uid in (None, "", "AA-BB-CC", "abcdef1234", "ZZ-AA-CC-FF", "FF--11-22-AA"):
            with self.assertRaises(ValueError):
                mqtt.normalize_uid(uid)

    async def test_only_live_well_formed_events(self):
        door = dict(event_id="door:1", command_id="cmd-1", door="entrance", position="open")
        tag = dict(event_id="tag-1", uid="04:1a:c0:37")
        ir = dict(event_id="ir.1", value=1023)
        with self.assertLogs(mqtt.logger, "WARNING") as logs:
            for event in (
                message("rfid", tag, retained=True),
                message("rfid", {**tag, "event_id": "invalid id"}),
                message("door", {**door, "command_id": ""}),
                message("door", {**door, "door": "other"}),
                message("door", {**door, "position": "opening"}),
                message("rfid", b"not JSON"),
                message("infrared", {"value": 100}),
                message("infrared", {**ir, "value": False}),
                message("infrared", {**ir, "value": 1024}),
                message("other", tag),
                message("rfid", tag),
                message("infrared", ir),
                message("door", door),
            ):
                await self.link._receive(event, self.service)
        self.assertNotIn(tag["uid"], "".join(logs.output))
        self.assertEqual(self.service.ingest.await_args_list, [
            call("rfid", {**tag, "uid": "041AC037"}), call("infrared", ir), call("door", door),
        ])

    async def test_reconnect_after_denied_subscription_and_cancel(self):
        ready = asyncio.Event()

        async def events():
            yield message("infrared", {"event_id": "a", "value": 0})
            ready.set()
            await asyncio.Event().wait()

        client = MagicMock()
        client.__aenter__.return_value = client
        client.subscribe = AsyncMock(side_effect=[(1, 128, 1), (1, 1, 1)])
        client.publish = AsyncMock()
        client.messages = events()
        with (
            patch.object(mqtt.aiomqtt, "Client", return_value=client) as factory,
            patch.object(mqtt.asyncio, "sleep", new_callable=AsyncMock),
            self.assertLogs(mqtt.logger, "WARNING"),
        ):
            task = asyncio.create_task(self.link.run(self.service))
            try:
                await asyncio.wait_for(ready.wait(), 1)
                self.assertEqual(factory.call_count, 2)
                self.assertNotEqual(factory.call_args.kwargs["identifier"], mqtt.config.MQTT_CLIENT_ID)
                client.subscribe.assert_awaited_with([(topic, 1) for topic in mqtt.EVENTS])
                self.service.set_connected.assert_awaited_once_with(True)
                self.service.ingest.assert_awaited_once_with("infrared", {"event_id": "a", "value": 0})
                command = {"door": "entrance", "command_id": "cmd-1"}
                await self.link.publish("servo", command)
                client.publish.assert_awaited_once_with(
                    "smart-building/floor1/command/servo", json.dumps(command),
                    qos=1, retain=False, timeout=2,
                )
                client.publish.side_effect = mqtt.aiomqtt.MqttError("timeout")
                with self.assertRaises(ConnectionError):
                    await self.link.publish("led", {})
            finally:
                task.cancel()
                with self.assertRaises(asyncio.CancelledError):
                    await task

        self.service.set_connected.assert_awaited_with(False)
        with self.assertRaises(ConnectionError):
            await self.link.publish("servo", {})
