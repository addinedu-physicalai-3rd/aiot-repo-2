# InfluxDB 비동기 클라이언트 연결 관리

import logging

from contextlib import asynccontextmanager
from influxdb_client.client.influxdb_client_async import (
    InfluxDBClientAsync,
)

from ..mqtt import config


logger = logging.getLogger(__name__)


@asynccontextmanager
async def influx_lifespan():
    """
    InfluxDB 클라이언트 생성 및 종료 관리
    """

    logger.info("InfluxDB 클라이언트 생성 시작")

    async with InfluxDBClientAsync(
        url=config.INFLUX_URL,
        token=config.INFLUX_TOKEN,
        org=config.INFLUX_ORG,
        timeout=5000,
    ) as client:

        logger.info("InfluxDB 클라이언트 생성 완료")

        try:
            yield client

        finally:
            logger.info("InfluxDB 클라이언트 종료")

async def query_tables(query_api, query):
    return await query_api.query(query=query, org=config.INFLUX_ORG)


async def write_point(write_api, point):
    return await write_api.write(bucket=config.INFLUX_BUCKET, org=config.INFLUX_ORG, record=point)
