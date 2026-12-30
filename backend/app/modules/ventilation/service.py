
"""비즈니스 로직 및 MQTT 상태 발행"""

from dataclasses import asdict

from . import repository
from .model import EnvironmentSample
from .policy import recommend_ventilation


def recommendation(temperature, humidity):
    """환기 권장 여부를 반환합니다.

    Args:
        temperature (float): 온도
        humidity (float): 상대습도

    Returns:
        bool | None: 환기 권장 여부, 온도나 습도가 None이면 None 반환
    """
    if temperature is None or humidity is None:
        return None
    return recommend_ventilation(temperature, humidity)


async def process_sample(queue, sample: EnvironmentSample, measurement: str):
    """환경 샘플을 처리하여 저장 큐에 전달합니다.

    Args:
        queue: 저장 큐
        sample (EnvironmentSample): 환경 샘플 객체
        measurement (str): 측정 타입
    """
    reading = asdict(sample)
    reading["measured_at"] = sample.measured_at.isoformat()
    if measurement == "environment":
        reading["ventilation_recommended"] = recommendation(sample.temperature, sample.humidity)
    await repository.enqueue_sample(queue, sample, measurement, reading)


async def get_status(query_api, floor=None, room=None):
    """환기 권장 상태를 포함한 최신 환경 샘플을 조회합니다.

    Args:
        query_api: 쿼리 API 객체
        floor (str, optional): 층 정보
        room (str, optional): 방 정보

    Returns:
        list[dict]: 최신 환경 샘플 목록
    """
    readings = await repository.latest_readings(query_api, floor, room)
    return [
        {**row, "ventilation_recommended": recommendation(row["temperature"], row["humidity"])}
        for row in readings
    ]


async def publish_status(publisher, reading):
    """저장이 완료된 실내 환경 측정값의 환기 권장 상태만 발행합니다.

    Args:
        publisher: 메시지 발행 객체
        reading (dict): 환경 샘플 읽기 값
    """
    if "ventilation_recommended" in reading:
        await publisher.publish("smart-building/status/ventilation", reading)
