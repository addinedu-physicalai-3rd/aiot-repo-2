"""환기 모듈의 MySQL 장치 위치 조회."""

from ...infrastructure.database.mysql import mysql_cursor


async def list_device_floors(pool) -> list[str]:
    """방 번호 등록 여부와 관계없이 중복 없는 층 목록을 반환합니다."""
    async with mysql_cursor(pool) as cursor:
        await cursor.execute("""
            SELECT floor FROM (
                SELECT DISTINCT TRIM(CAST(floor AS CHAR)) AS floor
                FROM device
                WHERE TRIM(CAST(floor AS CHAR)) <> ''
            ) AS floors
            ORDER BY CAST(floor AS SIGNED), floor
        """)
        return [str(row[0]) for row in await cursor.fetchall()]


def _location_filter(floor: str | None):
    conditions = "TRIM(CAST(floor AS CHAR)) <> '' AND TRIM(CAST(room AS CHAR)) <> ''"
    if floor is None:
        return conditions, ()
    return conditions + " AND TRIM(CAST(floor AS CHAR)) = %s", (floor.strip(),)


async def list_device_rooms(pool, floor: str | None = None) -> list[dict[str, str]]:
    """전체 또는 지정한 층의 방 번호를 층·방 조합당 한 번씩 반환합니다."""
    conditions, params = _location_filter(floor)
    async with mysql_cursor(pool) as cursor:
        await cursor.execute(
            f"""
            SELECT floor, room FROM (
                SELECT DISTINCT TRIM(CAST(floor AS CHAR)) AS floor,
                                TRIM(CAST(room AS CHAR)) AS room
                FROM device WHERE {conditions}
            ) AS rooms
            ORDER BY CAST(floor AS SIGNED), floor, CAST(room AS SIGNED), room
            """,
            params,
        )
        return [
            {"floor": str(level), "room": str(room)}
            for level, room in await cursor.fetchall()
        ]


async def list_device_locations(pool, floor: str | None = None):
    """층과 방이 등록된 장치를 센서 데이터와 결합할 수 있도록 조회합니다."""
    conditions, params = _location_filter(floor)
    async with mysql_cursor(pool) as cursor:
        await cursor.execute(
            f"""
            SELECT device_id, TRIM(CAST(floor AS CHAR)), TRIM(CAST(room AS CHAR))
            FROM device WHERE {conditions}
            ORDER BY floor, room, device_id
            """,
            params,
        )
        return await cursor.fetchall()


async def device_location(pool, device_id: str) -> tuple[str, str] | None:
    """장치가 설치된 층과 방을 반환합니다. 위치가 없으면 None을 반환합니다."""
    conditions, _ = _location_filter(None)
    async with mysql_cursor(pool) as cursor:
        await cursor.execute(
            f"""
            SELECT TRIM(CAST(floor AS CHAR)), TRIM(CAST(room AS CHAR))
            FROM device WHERE device_id = %s AND {conditions}
            """,
            (device_id,),
        )
        return await cursor.fetchone()
