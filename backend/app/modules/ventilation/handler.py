

"""MQTT 온습도 메시지를 검증하고 서비스에 전달합니다."""

import json
import math
from datetime import datetime

from .model import EnvironmentSample
from .service import process_sample


def decode_sample(topic: str, payload: bytes, received_at: datetime):
    """MQTT 토픽과 페이로드를 디코딩하여 측정값을 반환합니다.

    Returns:
        tuple[str, EnvironmentSample]: 측정 타입과 환경 샘플 객체
    """
    parts = topic.split("/")
    if len(parts) != 4 or parts[:2] != ["smart-building", "telemetry"] or not all(parts):
        raise ValueError("Invalid MQTT topic")

    data = json.loads(payload.decode("utf-8"))
    if not isinstance(data, dict):
        raise ValueError("Sensor payload must be a JSON object")

    values = {}
    for field in ("temperature", "humidity"):
        value = data.get(field)
        if isinstance(value, bool) or not isinstance(value, (int, float)):
            raise ValueError(f"{field} must be a number")
        value = float(value)
        if not math.isfinite(value):
            raise ValueError(f"{field} must be finite")
        values[field] = value

    _, _, measurement, device_id = parts
    return measurement, EnvironmentSample(device_id, **values, measured_at=received_at)



async def handle_message(topic, payload, received_at, queue):
    """MQTT 메시지를 처리하여 저장 큐에 전달합니다.

    Args:
        topic (str): MQTT 토픽
        payload (bytes): MQTT 페이로드
        received_at (datetime): 메시지 수신 시각
        queue: 저장 큐
    """
    measurement, sample = decode_sample(topic, payload, received_at)
    await process_sample(queue, sample, measurement)
