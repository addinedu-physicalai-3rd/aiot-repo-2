"""별도 테스트용 MySQL이 있을 때만 실행한다. 1층 테이블을 지우므로 팀 DB를 지정하지 않는다.

FLOOR1_TEST_MYSQL_PORT=33061 MYSQL_USER=<사용자> MYSQL_PASSWORD=<비밀번호> python -m unittest tests.test_floor1_mysql
"""

import os
from unittest import TestCase, skipUnless

import pymysql

from app.modules.floor1.mysql_store import MySQLStore

PORT = os.getenv("FLOOR1_TEST_MYSQL_PORT")
TABLES = ("floor1_card", "floor1_event", "floor1_setting", "floor1_scan")


@skipUnless(PORT, "테스트용 MySQL 미지정")
class MySQLStoreTest(TestCase):
    def open(self):
        store = MySQLStore(host="127.0.0.1", port=int(PORT))
        self.addCleanup(store.close)
        return store

    def setUp(self):
        db = self.open()
        for table in TABLES:
            db._run(f"DROP TABLE IF EXISTS {table}")

    def test_restart_keeps_data(self):
        db = self.open()
        self.assertEqual(db.settings(), (650, False))
        db.save_settings(835, True)
        self.assertTrue(db.save_card("04B203FA", "담당자"))
        self.assertFalse(db.save_card("04B203FA", "새 이름"))
        self.assertFalse(db.register("04B203FA", "다른 사용자"))
        self.assertTrue(db.accept_scan("reader-1"))
        event = db.record({"at": 5000, "type": "rfid.scanned", "title": "태그 감지"})
        db.close()

        db = self.open()
        self.assertEqual(db.settings(), (835, True))
        self.assertEqual(db.cards(), [{"uid": "04B203FA", "name": "새 이름"}])
        self.assertFalse(db.accept_scan("reader-1"))
        self.assertTrue(db.accept_scan("Reader-1"))
        self.assertEqual(db.events(), [event])
        self.assertTrue(db.remove_card("04B203FA"))
        self.assertFalse(db.registered("04B203FA"))

    def test_event_order_and_reconnect(self):
        db = self.open()
        ids = [db.record({"at": at, "type": "door.confirmed"})["id"] for at in range(3)]
        db._db.close()   # 서버가 유휴 연결을 끊은 상황
        self.assertEqual([event["id"] for event in db.events(2)], ids[:0:-1])

    def test_failure_does_not_block_next_command(self):
        db = self.open()
        db.close()
        db._options["port"] = 1
        with self.assertRaises(pymysql.err.OperationalError):
            db.settings()
        with self.assertRaisesRegex(pymysql.err.OperationalError, "재접속 대기"):
            db.settings()
