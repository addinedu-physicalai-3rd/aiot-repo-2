"""팀 공용 MySQL에 1층 카드, 화재 설정, 이벤트를 저장한다. store.Store와 같은 메서드를 제공한다."""

import json
import time
import warnings
from pathlib import Path

import pymysql

from ...infrastructure.mqtt import config

SCHEMA = Path(__file__).with_name("schema.sql")


class MySQLStore:
    SCAN_WINDOW = 4096
    TIMEOUT = 2
    RETRY_SECONDS = 5

    def __init__(self, **options):
        self._options = {
            "host": config.MYSQL_HOST, "port": config.MYSQL_PORT, "user": config.MYSQL_USER,
            "password": config.MYSQL_PASSWORD or "", "database": config.MYSQL_DATABASE, **options,
        }
        self._db = None
        self._retry_at = 0.0
        script = "\n".join(line for line in SCHEMA.read_text(encoding="utf-8").splitlines()
                           if not line.startswith("--"))
        with warnings.catch_warnings():
            warnings.simplefilter("ignore")  # 이미 있는 테이블 안내
            for statement in filter(str.strip, script.split(";")):
                self._run(statement)

    def _connection(self):
        """오래 쉬는 동안 서버가 연결을 끊었으면 새로 접속한다."""
        if self._db is not None:
            try:
                self._db.ping(reconnect=False)
                return self._db
            except pymysql.err.Error:
                self.close()
        self._db = pymysql.connect(
            **self._options, charset="utf8mb4", autocommit=True, connect_timeout=self.TIMEOUT,
            read_timeout=self.TIMEOUT, write_timeout=self.TIMEOUT)
        return self._db

    def _run(self, sql: str, params: tuple = ()):
        """DB 장애가 문 제어를 오래 막지 않도록, 실패하면 잠시 접속을 시도하지 않는다."""
        if time.monotonic() < self._retry_at:
            raise pymysql.err.OperationalError("MySQL 재접속 대기 중입니다.")
        try:
            cursor = self._connection().cursor()
            cursor.execute(sql, params)
            return cursor
        except (pymysql.err.OperationalError, pymysql.err.InterfaceError):
            self.close()
            self._retry_at = time.monotonic() + self.RETRY_SECONDS
            raise

    def settings(self) -> tuple[int, bool]:
        threshold, fire = self._run("SELECT threshold, fire FROM floor1_setting WHERE id = 1").fetchone()
        return threshold, bool(fire)

    def save_settings(self, threshold: int, fire: bool) -> None:
        self._run("UPDATE floor1_setting SET threshold = %s, fire = %s WHERE id = 1", (threshold, fire))

    def register(self, uid: str, name: str) -> bool:
        """이미 등록된 카드의 소유자 이름을 덮어쓰지 않는다."""
        return self._run("INSERT IGNORE INTO floor1_card (uid, name) VALUES (%s, %s)", (uid, name)).rowcount == 1

    def cards(self) -> list[dict]:
        rows = self._run("SELECT uid, name FROM floor1_card ORDER BY created_at, uid").fetchall()
        return [{"uid": uid, "name": name} for uid, name in rows]

    def save_card(self, uid: str, name: str) -> bool:
        """카드를 등록하거나 이름을 바꾸고, 새로 등록했는지 반환한다."""
        if self.register(uid, name):
            return True
        self._run("UPDATE floor1_card SET name = %s WHERE uid = %s", (name, uid))
        return False

    def remove_card(self, uid: str) -> bool:
        return self._run("DELETE FROM floor1_card WHERE uid = %s", (uid,)).rowcount == 1

    def registered(self, uid: str) -> bool:
        return self._run("SELECT 1 FROM floor1_card WHERE uid = %s", (uid,)).fetchone() is not None

    def record(self, event: dict) -> dict:
        """이력 조회와 실시간 전송에 동일한 이벤트 번호를 사용한다."""
        payload = json.dumps(event, ensure_ascii=False, allow_nan=False)
        return {**event, "id": self._run("INSERT INTO floor1_event (payload) VALUES (%s)", (payload,)).lastrowid}

    def events(self, limit: int = 100) -> list[dict]:
        rows = self._run("SELECT id, payload FROM floor1_event ORDER BY id DESC LIMIT %s", (limit,)).fetchall()
        return [{**json.loads(payload), "id": key} for key, payload in rows]

    def accept_scan(self, event_id: str) -> bool:
        """최근 태그 이벤트의 MQTT 재전송으로 문이 두 번 열리지 않도록 한다."""
        row = self._run("INSERT IGNORE INTO floor1_scan (event_id) VALUES (%s)", (event_id,))
        if not row.rowcount:
            return False
        self._run("DELETE FROM floor1_scan WHERE seq <= %s", (row.lastrowid - self.SCAN_WINDOW,))
        return True

    def close(self) -> None:
        if self._db is not None and self._db.open:
            self._db.close()
        self._db = None
