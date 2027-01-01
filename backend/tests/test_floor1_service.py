"""실물 장치 없이 태그·서보·센서의 순서와 지연을 재현한다."""

import sqlite3
from unittest import IsolatedAsyncioTestCase
from unittest.mock import AsyncMock, Mock, patch

from fastapi import HTTPException

from app.modules.floor1.service import ACK_SECONDS, AUTO_CLOSE_SECONDS, REGISTRATION_SECONDS, RETRY_SECONDS, Floor1
from app.modules.floor1.store import Store

UID = "041AC037"


class Floor1ServiceTest(IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.now = 0
        self.enterContext(patch("app.modules.floor1.service.epoch_ms", side_effect=lambda: self.now * 1000))
        self.db = Store(":memory:")
        self.addCleanup(self.db.close)
        self.mqtt = AsyncMock()
        self.floor = Floor1(self.db, self.mqtt, clock=lambda: self.now)
        self.floor.stream.send = Mock()
        await self.floor.set_connected(True)

    def commands(self, kind):
        return [c.args[1] for c in self.mqtt.publish.await_args_list if c.args[0] == kind]

    async def scan(self, seq, uid=UID):
        await self.floor.ingest("rfid", {"event_id": f"scan-{seq}", "uid": uid})

    async def reply(self, cmd, position):
        await self.floor.ingest("door", {
            "door": cmd["door"], "command_id": cmd["command_id"],
            "event_id": "reply-" + cmd["command_id"], "position": position,
        })

    async def sample(self, second, value=650, event_id=None):
        self.now = second
        await self.floor.ingest("infrared", {"event_id": event_id or f"ir-{second}", "value": value})

    async def test_registration_captures_only_first_and_never_opens(self):
        rid = self.floor.start_registration()["id"]
        with self.assertRaises(HTTPException):
            self.floor.start_registration()
        with self.assertRaises(HTTPException):
            self.floor.confirm_registration(rid, "담당자")
        await self.scan(1)
        await self.scan(2, "12345678")
        frames = [c for c in self.floor.stream.send.call_args_list if c.args[0] == "rfid.registration"]
        self.assertEqual(len(frames), 1)
        self.assertEqual(frames[0].kwargs["registration_id"], rid)
        self.assertEqual(frames[0].args[1]["uid"], UID)
        self.assertEqual(self.floor.registration_status(rid)["uid"], UID)
        self.floor.confirm_registration(rid, "담당자")
        await self.scan(1)  # 등록 완료 후 같은 패킷이 재전송되어도 출입 요청이 아니다.
        self.mqtt.publish.assert_not_awaited()
        self.assertTrue(self.db.registered(UID))
        self.assertFalse(self.db.registered("12345678"))
        events = [c.args[1] for c in self.floor.stream.send.call_args_list if c.args[0] == "event"]
        self.assertEqual(events, self.db.events()[::-1])
        self.assertEqual(len([e for e in events if e["type"] == "rfid.scanned"]), 2)
        self.assertNotIn(UID, str(self.db.events()))

    async def test_expired_registration_denies_unknown_card(self):
        rid = self.floor.start_registration()["id"]
        self.now = REGISTRATION_SECONDS
        await self.scan(3)
        with self.assertRaises(HTTPException) as expired:
            self.floor.registration_status(rid)
        self.assertEqual(expired.exception.status_code, 404)
        self.assertEqual(self.db.events()[0]["result"], "denied")
        self.assertFalse(self.commands("servo"))
        self.assertEqual(self.commands("led")[-1]["color"], "red")

    async def test_authorized_card_waits_for_matching_position(self):
        self.db.register(UID, "담당자")
        await self.scan(1)
        await self.scan(1)
        cmd, = self.commands("servo")
        self.assertEqual((cmd["door"], cmd["action"], cmd["trigger"]), ("entrance", "open", "rfid"))
        await self.reply({**cmd, "command_id": "old"}, "open")
        self.assertFalse(self.commands("led"))
        self.assertEqual(self.floor.snapshot()["doors"]["entrance"]["position"], "unknown")
        await self.reply(cmd, "open")
        await self.reply(cmd, "failed")
        self.assertEqual([c["color"] for c in self.commands("led")], ["green"])
        self.assertEqual(self.floor.snapshot()["doors"]["entrance"]["position"], "open")

    async def test_card_opened_door_closes_after_three_seconds(self):
        self.db.register(UID, "담당자")
        await self.scan(1)
        self.now = 2  # 태그 시각이 아니라 열림을 확인한 시각부터 센다.
        await self.reply(self.commands("servo")[-1], "open")
        self.assertEqual(self.commands("led")[-1]["color"], "green")
        self.assertTrue(self.floor.snapshot()["auto_close"])
        self.now = 2 + AUTO_CLOSE_SECONDS - 0.1
        await self.floor.tick()
        self.assertEqual(len(self.commands("servo")), 1)
        self.now = 2 + AUTO_CLOSE_SECONDS
        await self.floor.tick()
        await self.floor.tick()
        opening, closing = self.commands("servo")
        self.assertEqual((closing["door"], closing["action"], closing["trigger"]), ("entrance", "close", "auto"))
        await self.reply(closing, "closed")
        self.assertEqual(self.commands("led")[-1], {"door": "entrance", "color": "off", "command_id": closing["command_id"]})
        self.assertFalse(self.floor.snapshot()["auto_close"])

    async def test_auto_close_restarts_on_tag_and_ignores_manual_open(self):
        self.db.register(UID, "담당자")
        await self.scan(1)
        await self.reply(self.commands("servo")[-1], "open")
        self.now = 2
        await self.scan(2)
        await self.reply(self.commands("servo")[-1], "open")
        self.now = 4
        await self.floor.tick()
        self.assertEqual(len(self.commands("servo")), 2)
        self.now = 5
        await self.floor.tick()
        self.assertEqual(self.commands("servo")[-1]["trigger"], "auto")
        await self.scan(3)  # 닫히는 중에 태그하면 다시 연다.
        self.assertEqual(self.commands("servo")[-1]["trigger"], "rfid")
        await self.reply(self.commands("servo")[-1], "open")
        await self.reply(await self.floor.command("entrance", "open"), "open")
        count = len(self.commands("servo"))
        self.now = 30
        await self.floor.tick()
        self.assertEqual(len(self.commands("servo")), count)

    async def test_auto_close_waits_for_reconnect(self):
        self.db.register(UID, "담당자")
        await self.scan(1)
        await self.reply(self.commands("servo")[-1], "open")
        await self.floor.set_connected(False)
        self.now = 10
        await self.floor.tick()
        self.assertEqual(len(self.commands("servo")), 1)
        await self.floor.set_connected(True)
        await self.floor.tick()
        self.assertEqual(self.commands("servo")[-1]["trigger"], "auto")

    async def test_denied_position_failure_or_timeout_turns_red(self):
        self.db.register(UID, "담당자")
        for seq, position in enumerate(("closed", "failed", None)):
            await self.scan(seq)
            cmd = self.commands("servo")[-1]
            if position:
                await self.reply(cmd, position)
            else:
                self.now += ACK_SECONDS
                await self.floor.tick()
                await self.reply(cmd, "open")
            self.assertEqual(self.db.events()[0]["type"], "door.failed")
            self.assertIsNone(self.floor.snapshot()["doors"]["entrance"]["pending"])
        self.assertEqual([c["color"] for c in self.commands("led")], ["red"] * 3)

    async def test_late_position_before_next_tick_is_still_a_timeout(self):
        self.db.register(UID, "담당자")
        await self.scan(1)
        cmd, = self.commands("servo")
        self.now = ACK_SECONDS + 0.1
        await self.reply(cmd, "open")
        await self.floor.tick()
        door = self.floor.snapshot()["doors"]["entrance"]
        self.assertIsNone(door["pending"])
        self.assertEqual(door["position"], "unknown")
        self.assertEqual(self.db.events()[0]["type"], "door.failed")
        self.assertEqual([c["color"] for c in self.commands("led")], ["red"])

    async def test_publish_failure_clears_pending_and_returns_unavailable(self):
        self.mqtt.publish.side_effect = ConnectionError("offline")
        with self.assertRaises(HTTPException) as failure:
            await self.floor.command("entrance", "open")
        self.assertEqual(failure.exception.status_code, 503)
        door = self.floor.snapshot()["doors"]["entrance"]
        self.assertIsNone(door["pending"])
        self.assertIsNone(door["led_command"])
        self.assertEqual([e["type"] for e in self.db.events()], ["led.failed", "door.failed"])

    async def test_manual_control_and_unavailable_mqtt(self):
        for key in ("entrance", "emergency"):
            cmd = await self.floor.command(key, "open")
            with self.assertRaises(HTTPException) as conflict:
                await self.floor.command(key, "close")
            self.assertEqual(conflict.exception.status_code, 409)
            await self.reply(cmd, "open")
            self.assertEqual(self.commands("led")[-1]["color"], "green")
            await self.reply(await self.floor.command(key, "close"), "closed")
            self.assertEqual(self.commands("led")[-1]["color"], "off")
        await self.floor.set_connected(False)
        with self.assertRaises(HTTPException) as offline:
            await self.floor.command("entrance", "open")
        self.assertEqual(offline.exception.status_code, 503)

    async def test_green_led_retry_does_not_repeat_servo_movement(self):
        await self.floor.fire_control("confirm")
        opening = self.commands("servo")[0]
        self.mqtt.publish.side_effect = ConnectionError()
        await self.reply(opening, "open")
        self.mqtt.publish.side_effect = None
        self.now += RETRY_SECONDS
        await self.floor.tick()
        self.assertEqual(self.commands("servo"), [opening])
        self.assertEqual([led["color"] for led in self.commands("led")], ["green", "green"])
        self.assertEqual(self.floor.snapshot()["doors"]["emergency"]["led_command"], "green")

    async def test_db_failure_denies_rfid_but_does_not_block_emergency_open(self):
        self.db.register(UID, "담당자")
        with (patch.object(self.db, "registered", side_effect=sqlite3.OperationalError),
              patch.object(self.db, "save_settings", side_effect=sqlite3.OperationalError),
              patch.object(self.db, "record", side_effect=sqlite3.OperationalError),
              self.assertLogs("app.modules.floor1.service", level="ERROR")):
            await self.scan(1)
            self.assertEqual(self.commands("led")[-1]["color"], "red")
            await self.floor.fire_control("confirm")
        self.assertEqual([c["door"] for c in self.commands("servo")], ["emergency"])
        self.assertFalse(self.floor.snapshot()["fire_saved"])
        self.now += RETRY_SECONDS
        await self.floor.tick()
        self.assertEqual(self.db.settings(), (650, True))
        self.assertTrue(self.floor.snapshot()["fire_saved"])

    async def test_only_continuous_distinct_samples_confirm_fire(self):
        for second in range(10):
            await self.sample(second)
        await self.sample(10, event_id="ir-9")
        self.assertFalse(self.floor.fire)
        history = self.floor.ir.history(10000)
        self.assertEqual(len(history), 10)
        self.assertEqual(history[-1], {"at": 9000, "value": 650, "threshold": 650})
        points = [c.args[1] for c in self.floor.stream.send.call_args_list if c.args[0] == "infrared"]
        self.assertEqual([p["at"] for p in points], [p["at"] for p in history])
        await self.sample(11, 649)
        await self.sample(12)
        await self.sample(16)
        self.assertEqual(self.floor.snapshot()["infrared"]["above_ms"], 0)
        await self.sample(17)
        await self.floor.set_threshold(700)
        self.assertEqual(self.db.settings(), (700, False))
        for second in range(18, 28):
            await self.sample(second, 700)
        self.assertFalse(self.commands("servo"))
        await self.sample(28, 700)
        await self.sample(29, 710)
        cmd, = self.commands("servo")
        self.assertEqual((cmd["door"], cmd["action"], cmd["trigger"]), ("emergency", "open", "fire"))
        self.assertEqual(self.db.settings(), (700, True))
        self.assertFalse(self.commands("led"))
        await self.reply(cmd, "open")
        self.assertEqual(self.commands("led")[-1]["color"], "green")
        await self.sample(30, 400)
        self.assertTrue(self.floor.fire)
        await self.floor.fire_control("reset")
        self.assertEqual(self.db.settings(), (700, False))
        self.assertEqual(self.commands("servo"), [cmd])

    async def alarm(self, value=700):
        """0초부터 경계값 이상을 보내 10초에 경보를 울리고 비상문을 연다."""
        for second in range(11):
            await self.sample(second, value)
        self.assertTrue(self.floor.fire)
        await self.reply(self.commands("servo")[-1], "open")

    async def test_reset_above_threshold_counts_ten_seconds_again(self):
        await self.alarm()
        await self.floor.fire_control("reset")
        self.assertFalse(self.floor.fire)
        self.assertEqual(self.db.settings(), (650, False))
        self.assertEqual(self.floor.snapshot()["infrared"]["above_ms"], 0)
        for second in range(11, 21):
            await self.sample(second, 700)
        self.assertFalse(self.floor.fire)
        await self.sample(21, 700)
        self.assertTrue(self.floor.fire)
        self.now = 30  # 센서 신호가 끊기면 해제하지 않는다.
        with self.assertRaises(HTTPException) as stale:
            await self.floor.fire_control("reset")
        self.assertEqual(stale.exception.status_code, 409)
        self.assertTrue(self.floor.fire)

    async def test_threshold_change_during_alarm_keeps_or_clears_it(self):
        await self.alarm()
        for threshold in (600, 700):  # 측정값과 같아도 경계값 이상이다.
            await self.floor.set_threshold(threshold)
            self.assertTrue(self.floor.fire)
            self.assertEqual(self.db.settings(), (threshold, True))
        opened = len(self.commands("servo"))
        await self.floor.set_threshold(701)
        self.assertFalse(self.floor.fire)
        self.assertEqual(self.db.settings(), (701, False))
        self.assertEqual([e["type"] for e in self.db.events(2)], ["fire.reset", "fire.threshold"])
        for second in range(11, 25):
            await self.sample(second, 700)
            await self.floor.tick()
        self.assertFalse(self.floor.fire)
        self.assertEqual(len(self.commands("servo")), opened)

    async def test_threshold_change_without_signal_keeps_alarm(self):
        await self.alarm()
        self.now = 20
        await self.floor.set_threshold(900)
        self.assertTrue(self.floor.fire)
        self.assertEqual(self.db.settings(), (900, True))

    async def test_admin_can_close_exit_during_alarm(self):
        await self.alarm()
        await self.reply(await self.floor.command("emergency", "close"), "closed")
        count = len(self.commands("servo"))
        for second in range(11, 31):  # 경보가 계속돼도 다시 열지 않는다.
            await self.sample(second, 700)
            await self.floor.tick()
        await self.floor.set_connected(False)
        await self.floor.set_connected(True)
        self.assertEqual(len(self.commands("servo")), count)
        self.assertTrue(self.floor.fire)
        await self.reply(await self.floor.command("emergency", "open"), "open")
        self.assertFalse(self.floor.exit_held)
        await self.reply(await self.floor.command("emergency", "close"), "closed")
        await self.sample(31, 700)
        await self.floor.fire_control("reset")
        count = len(self.commands("servo"))
        for second in range(32, 43):  # 새 경보에서는 다시 자동으로 연다.
            await self.sample(second, 700)
        self.assertEqual(len(self.commands("servo")), count + 1)
        self.assertEqual(self.commands("servo")[-1]["trigger"], "fire")

    async def test_failed_close_request_does_not_stop_reopening(self):
        await self.alarm()
        self.mqtt.publish.side_effect = ConnectionError()
        with self.assertRaises(HTTPException):
            await self.floor.command("emergency", "close")
        self.mqtt.publish.side_effect = None
        self.assertFalse(self.floor.exit_held)
        self.now += RETRY_SECONDS
        await self.floor.tick()
        self.assertEqual(self.commands("servo")[-1]["action"], "open")

    async def test_fire_supersedes_close_and_retries_after_failure_or_restart(self):
        closing = await self.floor.command("emergency", "close")
        await self.floor.fire_control("confirm")
        opening = self.commands("servo")[-1]
        await self.reply(closing, "closed")
        self.assertFalse(self.commands("led"))
        await self.reply(opening, "failed")
        await self.floor.tick()
        self.assertEqual(len(self.commands("servo")), 2)
        self.now += RETRY_SECONDS
        await self.floor.tick()
        self.assertEqual(len(self.commands("servo")), 3)
        self.assertEqual(self.commands("servo")[-1]["action"], "open")
        restarted = Floor1(self.db, self.mqtt, clock=lambda: self.now)
        await restarted.set_connected(True)
        self.assertTrue(restarted.fire)
        self.assertEqual(len(self.commands("servo")), 4)
        self.assertEqual(self.commands("servo")[-1]["trigger"], "fire")
