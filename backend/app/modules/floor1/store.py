"""1층 출입 카드, 화재 설정, 이벤트를 한 서버 프로세스에서 관리한다."""

import json
import os
from pathlib import Path
import sqlite3

import pymysql

STORAGE_ERRORS = (sqlite3.Error, pymysql.err.MySQLError)


class Store:
    """서버를 재시작해도 승인 카드와 화재 확정 상태를 유지한다."""

    SCAN_WINDOW = 4096

    def __init__(self, path: str | Path):
        if str(path) != ":memory:":
            # SQLite가 기본 권한으로 생성하기 전에 소유자 전용 파일을 준비한다.
            Path(path).parent.mkdir(mode=0o700, parents=True, exist_ok=True)
            fd = os.open(path, os.O_CREAT | os.O_RDWR | getattr(os, "O_NOFOLLOW", 0), 0o600)
            try:
                if os.fstat(fd).st_mode & 0o077:
                    raise PermissionError("1층 데이터베이스 파일은 소유자만 접근할 수 있어야 합니다.")
            finally:
                os.close(fd)

        self._db = sqlite3.connect(path, timeout=0.25)
        try:
            self._db.executescript("""
                CREATE TABLE IF NOT EXISTS settings (
                    id INTEGER PRIMARY KEY CHECK (id = 1),
                    threshold INTEGER NOT NULL CHECK (threshold BETWEEN 1 AND 1023),
                    fire INTEGER NOT NULL CHECK (fire IN (0, 1))
                );
                INSERT OR IGNORE INTO settings VALUES (1, 650, 0);
                CREATE TABLE IF NOT EXISTS cards (
                    uid TEXT PRIMARY KEY NOT NULL, name TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS events (
                    id INTEGER PRIMARY KEY, payload TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS scans (
                    seq INTEGER PRIMARY KEY, event_id TEXT NOT NULL UNIQUE
                );
            """)
        except sqlite3.Error:
            self._db.close()
            raise

    def settings(self) -> tuple[int, bool]:
        threshold, fire = self._db.execute("SELECT threshold, fire FROM settings").fetchone()
        return threshold, bool(fire)

    def save_settings(self, threshold: int, fire: bool) -> None:
        with self._db:
            self._db.execute("UPDATE settings SET threshold = ?, fire = ?", (threshold, fire))

    def register(self, uid: str, name: str) -> bool:
        """이미 등록된 카드의 소유자 이름을 덮어쓰지 않는다."""
        with self._db:
            return self._db.execute(
                "INSERT INTO cards VALUES (?, ?) ON CONFLICT(uid) DO NOTHING", (uid, name)
            ).rowcount == 1

    def cards(self) -> list[dict]:
        rows = self._db.execute("SELECT uid, name FROM cards ORDER BY rowid")
        return [{"uid": uid, "name": name} for uid, name in rows]

    def save_card(self, uid: str, name: str) -> bool:
        """카드를 등록하거나 이름을 바꾸고, 새로 등록했는지 반환한다."""
        with self._db:
            added = not self.registered(uid)
            self._db.execute(
                "INSERT INTO cards VALUES (?, ?) ON CONFLICT(uid) DO UPDATE SET name = excluded.name",
                (uid, name),
            )
            return added

    def remove_card(self, uid: str) -> bool:
        with self._db:
            return self._db.execute("DELETE FROM cards WHERE uid = ?", (uid,)).rowcount == 1

    def registered(self, uid: str) -> bool:
        return self._db.execute("SELECT 1 FROM cards WHERE uid = ?", (uid,)).fetchone() is not None

    def record(self, event: dict) -> dict:
        """이력 조회와 실시간 전송에 동일한 이벤트 번호를 사용한다."""
        payload = json.dumps(event, ensure_ascii=False, allow_nan=False)
        with self._db:
            row = self._db.execute("INSERT INTO events (payload) VALUES (?)", (payload,))
            return {**event, "id": row.lastrowid}

    def events(self, limit: int = 100) -> list[dict]:
        rows = self._db.execute("SELECT id, payload FROM events ORDER BY id DESC LIMIT ?", (limit,))
        return [{**json.loads(payload), "id": key} for key, payload in rows]

    def accept_scan(self, event_id: str) -> bool:
        """최근 태그 이벤트의 MQTT 재전송으로 문이 두 번 열리지 않도록 한다."""
        with self._db:
            row = self._db.execute(
                "INSERT INTO scans (event_id) VALUES (?) ON CONFLICT(event_id) DO NOTHING",
                (event_id,),
            )
            if not row.rowcount:
                return False
            self._db.execute("DELETE FROM scans WHERE seq <= ?", (row.lastrowid - self.SCAN_WINDOW,))
            return True

    def close(self) -> None:
        self._db.close()
