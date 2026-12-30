"""동작 기록. 최근 100건을 메모리에 둔다. 공용 DB 가 준비되면 이 파일만 바꾼다."""
from collections import deque
from datetime import datetime

_logs = deque(maxlen=100)


def add_log(text):
    _logs.appendleft({"time": datetime.now().strftime("%H:%M:%S"), "text": text})


def get_logs():
    return list(_logs)
