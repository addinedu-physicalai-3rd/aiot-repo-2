"""API 로 받는 값의 형식."""
from typing import Literal

from pydantic import BaseModel


class Command(BaseModel):
    cmd: Literal["move", "door_open", "door_close", "stop", "resume", "home", "emergency", "clear"]
    floor: Literal[0, 1, 2] = 0


class Mode(BaseModel):
    mode: Literal["auto", "manual"]
