"""개별 모듈 초기화 및 라우터 제공"""


from datetime import datetime
from typing import Literal

from fastapi import APIRouter, Query, Request
from pydantic import BaseModel

from .influx_service import (
    environment_trend,
    latest_sensor_data,
    registered_sensor_data,
)
from .mysql_service import list_device_floors, list_device_rooms
from .router import router as ventilation_router

router = APIRouter()
router.include_router(ventilation_router)


class SensorReading(BaseModel):
    device_id: str
    floor: str | None
    room: str | None
    temperature: float | None
    humidity: float | None
    measured_at: datetime


class OptionalMetrics(BaseModel):
    co2: float | None = None
    co2_ppm_estimate: float | None = None
    people: int | None = None
    fan_speed: float | None = None


class RegisteredSensorReading(OptionalMetrics):
    device_id: str
    floor: str
    room: str
    temperature: float | None
    humidity: float | None
    measured_at: datetime | None


class AverageReading(BaseModel):
    average_temperature: float | None
    average_humidity: float | None
    sensor_count: int


class RoomSummary(AverageReading):
    floor: str | None
    room: str | None


class EnvironmentSummary(AverageReading):
    rooms: list[RoomSummary]


class TrendPoint(OptionalMetrics):
    time: datetime
    temperature: float | None
    humidity: float | None


class EnvironmentTrend(BaseModel):
    period: Literal["1h", "24h", "7d"]
    data: list[TrendPoint]


def average_readings(sensors):
    """"""
    temperatures = [sensor["temperature"] for sensor in sensors if sensor["temperature"] is not None]
    humidities = [sensor["humidity"] for sensor in sensors if sensor["humidity"] is not None]
    return {
        "average_temperature": sum(temperatures) / len(temperatures) if temperatures else None,
        "average_humidity": sum(humidities) / len(humidities) if humidities else None,
        "sensor_count": len(sensors),
    }


@router.get("/api/environment/summary", response_model=EnvironmentSummary)
async def environment_summary(
    request: Request,
    floor: str | None = Query(default=None, min_length=1, max_length=128),
    room: str | None = Query(default=None, min_length=1, max_length=128),
):
    """
    환경 센서 데이터의 요약 정보를 반환합니다.
    - 평균 온도
    - 평균 습도
    - 센서 수
    """
    sensors = await latest_sensor_data(request.app.state.query_api, floor=floor, room=room)
    rooms = {}
    for sensor in sensors:
        key = (sensor["floor"], sensor["room"])
        rooms.setdefault(key, []).append(sensor)
    return {
        **average_readings(sensors),
        "rooms": [
            {"floor": location[0], "room": location[1], **average_readings(readings)}
            for location, readings in sorted(
                rooms.items(), key=lambda item: (item[0][0] or "", item[0][1] or "")
            )
        ],
    }


@router.get("/api/environment/trend", response_model=EnvironmentTrend)
async def get_environment_trend(
    request: Request,
    period: Literal["1h", "24h", "7d"] = "24h",
    floor: str | None = Query(default=None, min_length=1, max_length=128),
    room: str | None = Query(default=None, min_length=1, max_length=128),
):
    """
    환경 센서 데이터의 추세 정보를 반환합니다.
    - period: "1h", "24h", "7d" 중 하나
    - data: 시간별 평균 온도 및 습도
    """
    data = await environment_trend(request.app.state.query_api, period, floor=floor, room=room)
    return {"period": period, "data": data}


@router.get("/api/sensors", response_model=list[SensorReading])
async def get_sensors(
    request: Request,
    floor: str | None = Query(default=None, min_length=1, max_length=128),
    room: str | None = Query(default=None, min_length=1, max_length=128),
):
    """
    모든 센서의 최신 데이터를 반환합니다.
    - device_id: 센서 장치 ID
    - floor: 센서가 위치한 층
    - room: 센서가 위치한 방
    - temperature: 온도
    - humidity: 습도
    - measured_at: 측정 시각
    """
    return await latest_sensor_data(request.app.state.query_api, floor=floor, room=room)


@router.get("/api/floors", response_model=list[str])
async def get_floors(request: Request):
    """모든 층 정보를 반환합니다."""
    return await list_device_floors(request.app.state.mysql_pool)


@router.get("/api/rooms", response_model=list[dict[str, str]])
async def get_rooms(
    request: Request,
    floor: str | None = Query(default=None, min_length=1, max_length=128),
):
    """등록된 층과 방 번호를 조회합니다. floor를 지정하면 해당 층만 반환합니다."""
    return await list_device_rooms(request.app.state.mysql_pool, floor)


@router.get("/api/device-sensors", response_model=list[RegisteredSensorReading])
async def get_registered_sensors(
    request: Request,
    floor: str | None = Query(default=None, min_length=1, max_length=128),
): 
    """등록된 센서 정보를 반환합니다."""
    return await registered_sensor_data(
        request.app.state.query_api,
        request.app.state.mysql_pool,
        floor=floor,
    )
