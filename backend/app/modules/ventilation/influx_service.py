
# InfluxDB 비동기 데이터 저장

import asyncio
import logging
from datetime import datetime

from ...infrastructure.mqtt import config
from ...infrastructure.database.influxdb import query_tables, write_point
from ...infrastructure.database.mysql import mysql_cursor
from ...infrastructure.websocket.manager import websocket_manager

logger = logging.getLogger(__name__)

TREND_WINDOWS = {
    "1h": "1m",
    "24h": "30m",
    "7d": "3h",
}


def flux_string(value: str) -> str:
    """InfluxDB Flux 쿼리에서 문자열 값을 안전하게 인코딩합니다.

    Args:
        value (str): 인코딩할 문자열

    Returns:
        str: 인코딩된 문자열
    """
    return '"' + "".join(f"\\x{byte:02x}" for byte in value.encode("utf-8")) + '"'


async def latest_sensor_data(query_api, floor=None, room=None):
    """최신 센서 데이터를 조회합니다.

    Args:
        query_api: InfluxDB 쿼리 API 객체
        floor (str, optional): 층 정보
        room (str, optional): 방 정보

    Returns:
        list[dict]: 최신 센서 데이터 목록
    """
    query = f'''
from(bucket: {flux_string(config.INFLUX_BUCKET)})
  |> range(start: -24h)
  |> filter(fn: (r) => exists r.device_id and (r._field == "temperature" or r._field == "humidity"))
  |> group(columns: ["device_id", "_field"])
  |> sort(columns: ["_time"])
  |> last()
'''
    tables = await query_tables(query_api, query)
    sensors = {}
    for table in tables:
        for record in table.records:
            values = record.values
            device_id = values["device_id"]
            measured_at = record.get_time()
            sensor = sensors.setdefault(device_id, {
                "device_id": device_id,
                "floor": None,
                "room": None,
                "temperature": None,
                "humidity": None,
                "measured_at": measured_at,
            })
            sensor[record.get_field()] = record.get_value()
            if measured_at >= sensor["measured_at"]:
                sensor["floor"] = values.get("floor")
                sensor["room"] = values.get("room")
                sensor["measured_at"] = measured_at
    return sorted(
        (
            sensor for sensor in sensors.values()
            if (floor is None or sensor["floor"] == floor)
            and (room is None or sensor["room"] == room)
        ),
        key=lambda sensor: sensor["device_id"],
    )


async def list_device_floors(pool):
    """등록된 장치의 층 정보를 조회합니다.

    Args:
        pool: MySQL 커넥션 풀

    Returns:
        list[str]: 등록된 층 목록
    """
    async with mysql_cursor(pool) as cursor:
        await cursor.execute(
            """
            SELECT floor
            FROM (
                SELECT DISTINCT CAST(floor AS CHAR) AS floor
                FROM device
                WHERE floor IS NOT NULL AND TRIM(CAST(floor AS CHAR)) <> ''
            ) AS floors
            ORDER BY CAST(floor AS UNSIGNED), floor
            """
        )
        return [str(row[0]) for row in await cursor.fetchall()]


async def registered_sensor_data(query_api, pool, floor=None):
    """등록된 장치의 최신 센서 데이터를 조회합니다.

    Args:
        query_api: InfluxDB 쿼리 API 객체
        pool: MySQL 커넥션 풀
        floor (str, optional): 층 정보

    Returns:
        list[dict]: 등록된 장치의 최신 센서 데이터 목록
    """
    conditions = [
        "floor IS NOT NULL",
        "TRIM(CAST(floor AS CHAR)) <> ''",
        "room IS NOT NULL",
        "TRIM(CAST(room AS CHAR)) <> ''",
    ]
    parameters = []
    if floor is not None:
        conditions.append("CAST(floor AS CHAR) = %s")
        parameters.append(floor)

    async with mysql_cursor(pool) as cursor:
        await cursor.execute(
            "SELECT device_id, floor, room FROM device WHERE "
            + " AND ".join(conditions)
            + " ORDER BY floor, room, device_id",
            tuple(parameters),
        )
        devices = await cursor.fetchall()

    if not devices:
        return []

    latest = await latest_sensor_data(query_api)
    latest_by_device = {str(sensor["device_id"]): sensor for sensor in latest}
    return [
        {
            "device_id": str(device_id),
            "floor": str(device_floor),
            "room": str(room),
            "temperature": latest_by_device.get(str(device_id), {}).get("temperature"),
            "humidity": latest_by_device.get(str(device_id), {}).get("humidity"),
            "measured_at": latest_by_device.get(str(device_id), {}).get("measured_at"),
        }
        for device_id, device_floor, room in devices
    ]


async def environment_trend(query_api, period, floor=None, room=None):
    """환경 트렌드를 조회합니다.

    Args:
        query_api: InfluxDB 쿼리 API 객체
        period (str): 조회 기간 (예: '1h', '1d')
        floor (str, optional): 층 정보
        room (str, optional): 방 정보

    Returns:
        list[dict]: 시간별 환경 트렌드 데이터 목록
    """
    window = TREND_WINDOWS[period]
    location_filters = ""
    if floor is not None:
        location_filters += f'  |> filter(fn: (r) => exists r.floor and r.floor == {flux_string(floor)})\n'
    if room is not None:
        location_filters += f'  |> filter(fn: (r) => exists r.room and r.room == {flux_string(room)})\n'
    query = f'''
from(bucket: {flux_string(config.INFLUX_BUCKET)})
  |> range(start: -{period})
  |> filter(fn: (r) => exists r.device_id and (r._field == "temperature" or r._field == "humidity"))
{location_filters}\
  |> group(columns: ["_field"])
  |> aggregateWindow(every: {window}, fn: mean, createEmpty: false)
'''
    tables = await query_tables(query_api, query)
    points = {}
    for table in tables:
        for record in table.records:
            timestamp: datetime = record.get_time()
            point = points.setdefault(timestamp, {
                "time": timestamp,
                "temperature": None,
                "humidity": None,
            })
            point[record.get_field()] = record.get_value()
    return [points[timestamp] for timestamp in sorted(points)]


async def device_location(pool, device_id):
    """장치의 위치 정보를 조회합니다.

    Args:
        pool: MySQL 커넥션 풀
        device_id (str): 장치 ID

    Returns:
        tuple[str, str] | None: (층, 방) 정보, 존재하지 않으면 None 반환
    """
    async with mysql_cursor(pool) as cursor:
        await cursor.execute(
            "SELECT floor, room FROM device WHERE device_id = %s",
            (device_id,),
        )
        return await cursor.fetchone()


async def influx_writer(queue, write_api, state, pool, on_stored=None):
    """InfluxDB에 센서 데이터를 비동기로 저장합니다.

    Queue에서 센서 데이터를 가져와 InfluxDB에 비동기로 저장합니다.
    저장 실패 시 최대 3회 재시도하며, 최종 실패 시 failed 카운터를 증가시킵니다.

    Args:
        queue: 저장할 센서 데이터가 담긴 asyncio.Queue
        write_api: InfluxDB 비동기 WriteAPI
        state: 저장 성공/실패 카운터를 저장하는 딕셔너리
        pool: MySQL 커넥션 풀
    """

    while True:

        # Queue에서 센서 데이터 가져오기
        device_id, point, reading = await queue.get()
        location = None
        try:
            for attempt in range(3):
                try:
                    if location is None:
                        location = await asyncio.wait_for(device_location(pool, device_id), timeout=5)
                        if not location or any(v is None or not str(v).strip() for v in location):
                            state["invalid"] += 1
                            logger.warning("Missing device location for %s", device_id)
                            break
                        floor, room = location
                        point.tag("floor", str(floor)).tag("room", str(room))

                    result = await write_point(write_api, point)

                    if not result:
                        raise RuntimeError("Write failed")
                except Exception:
                    if attempt == 2:
                        state["failed"] += 1
                        logger.exception("Point dropped after retries for %s", device_id)
                    else:
                        await asyncio.sleep(2 ** attempt)
                    continue

                state["stored"] += 1
                logger.info("Stored sensor point")
                reading["floor"] = str(floor)
                reading["room"] = str(room)
                try:
                    websocket_manager.publish({
                        "type": "sensor.reading",
                        "data": reading,
                    })
                except Exception:
                    logger.exception("Could not publish sensor update for %s", device_id)
                if on_stored:
                    try:
                        await on_stored(reading)
                    except Exception:
                        logger.exception("Could not publish status for %s", device_id)
                break

        finally:
            queue.task_done()
