"""토픽에 따라 메시지를 처리하고 저장 큐로 전달합니다."""

import json
import math
from datetime import datetime

from influxdb_client import Point


def parse_sensor_message(topic: str, payload: bytes, received_at: datetime) -> tuple[Point, dict]:
    """
    MQTT 센서 메시지를 파싱하여 InfluxDB Point와 읽기용 딕셔너리를 반환합니다.

    topic: MQTT 토픽 문자열
    payload: MQTT 메시지 바이트
    received_at: 메시지 수신 시각 (UTC)

    반환값:
        tuple[Point, dict]: InfluxDB Point와 읽기용 딕셔너리
    """
    parts = topic.split("/")
    if len(parts) != 4 or parts[:2] != ["smart-building", "telemetry"] or not all(parts):
        raise ValueError("Invalid MQTT topic")

    data = json.loads(payload.decode("utf-8"))
    if not isinstance(data, dict):
        raise ValueError("Sensor payload must be a JSON object")

    values = {}
    for field in ("temperature", "humidity", "co2", "co2_ppm_estimate", "people", "fan_speed"):
        if field not in data and field not in ("temperature", "humidity"):
            continue
        value = data.get(field)
        if value is None and field == "co2_ppm_estimate":
            continue
        if isinstance(value, bool) or not isinstance(value, (int, float)):
            raise ValueError(f"{field} must be a number")
        value = float(value)
        if not math.isfinite(value):
            raise ValueError(f"{field} must be finite")
        if field in ("co2", "co2_ppm_estimate", "people", "fan_speed") and value < 0:
            raise ValueError(f"{field} must be nonnegative")
        if field == "people" and not value.is_integer():
            raise ValueError("people must be an integer")
        if field == "fan_speed" and value > 100:
            raise ValueError("fan_speed must be a percentage")
        values[field] = value

    _, _, measurement, device_id = parts
    point = Point(measurement).tag("device_id", device_id).time(received_at)
    for field, value in values.items():
        point.field(field, value)
    reading = {
        "device_id": device_id,
        **values,
        "measured_at": received_at.isoformat(),
    }
    return point, reading


def parse_message(topic: str, payload: bytes, received_at: datetime) -> Point:
    return parse_sensor_message(topic, payload, received_at)[0]


async def dispatch_message(topic: str, payload: bytes, received_at: datetime, queue):
    if topic.startswith("smart-building/telemetry/"):
        point, reading = parse_sensor_message(topic, payload, received_at)
        await queue.put((reading["device_id"], point, reading))
        return
    raise ValueError(f"Unsupported MQTT topic: {topic}")
