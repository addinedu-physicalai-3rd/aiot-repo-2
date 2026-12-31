
"""InfluxDB 저장 큐 등록 및 데이터 조회"""

from influxdb_client import Point

from .influx_service import latest_sensor_data
from .model import EnvironmentSample


def build_point(sample: EnvironmentSample, measurement: str):
    return (
        Point(measurement)
        .tag("device_id", sample.device_id)
        .field("temperature", sample.temperature)
        .field("humidity", sample.humidity)
        .time(sample.measured_at)
    )


async def enqueue_sample(queue, sample: EnvironmentSample, measurement: str, reading: dict):
    point = build_point(sample, measurement)
    await queue.put((sample.device_id, point, reading))


async def latest_readings(query_api, floor, room):
    return await latest_sensor_data(query_api, floor, room)
