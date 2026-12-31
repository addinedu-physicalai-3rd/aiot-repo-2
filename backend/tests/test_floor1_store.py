"""외부 DB나 ESP32 없이 1층 저장소의 재시작과 중복 수신을 검증한다."""

from contextlib import closing
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase

from app.modules.floor1.store import Store


class Floor1StoreTest(TestCase):
    def test_restart(self):
        with TemporaryDirectory() as directory:
            path = Path(directory) / "private" / "floor1.db"
            with closing(Store(path)) as db:
                self.assertEqual(path.stat().st_mode & 0o077, 0)
                self.assertEqual(db.settings(), (650, False))
                db.save_settings(835, True)
                self.assertTrue(db.register("04B203FA", "담당자"))
                self.assertFalse(db.register("04B203FA", "다른 사용자"))
                self.assertTrue(db.accept_scan("reader-0001"))
                event = db.record({"at": 5000, "type": "rfid.scan", "title": "태그 감지"})

            with closing(Store(str(path))) as db:
                self.assertEqual(db.settings(), (835, True))
                self.assertTrue(db.registered("04B203FA"))
                self.assertFalse(db.accept_scan("reader-0001"))
                self.assertEqual(db.events(), [event])

    def test_event_order_and_limit(self):
        with closing(Store(":memory:")) as db:
            entry = {"at": 4000, "type": "door", "detail": {"open": True}}
            first, second = db.record(entry), db.record(entry)
            self.assertNotIn("id", entry)
            self.assertGreater(second["id"], first["id"])
            self.assertEqual(db.events(limit=1), [second])
            self.assertEqual(db.events(), [second, first])

    def test_recent_distinct_scans(self):
        with closing(Store(":memory:")) as db:
            db.SCAN_WINDOW = 2
            self.assertTrue(db.accept_scan("scan-1"))
            self.assertTrue(db.accept_scan("scan-2"))
            self.assertFalse(db.accept_scan("scan-2"))
            self.assertFalse(db.accept_scan("scan-1"))
            self.assertTrue(db.accept_scan("scan-3"))
            self.assertFalse(db.accept_scan("scan-2"))
            self.assertTrue(db.accept_scan("scan-1"))
