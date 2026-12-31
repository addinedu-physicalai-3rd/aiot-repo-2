# MySQL 비동기 연결 및 커넥션 풀 관리

import logging
import aiomysql

from contextlib import asynccontextmanager
from ..mqtt import config


logger = logging.getLogger(__name__)


@asynccontextmanager
async def mysql_lifespan():
    """
    MySQL 커넥션 풀 생성 및 종료 관리
    """

    logger.info("MySQL 커넥션 풀 생성 시작")

    async with aiomysql.create_pool(
        host=config.MYSQL_HOST,
        port=config.MYSQL_PORT,
        user=config.MYSQL_USER,
        password=config.MYSQL_PASSWORD,
        db=config.MYSQL_DATABASE,

        # 연결 설정
        autocommit=True,
        connect_timeout=5,
        charset="utf8mb4",

        # 커넥션 풀 설정
        minsize=1,
        maxsize=10,
        pool_recycle=3600,

    ) as pool:

        logger.info("MySQL 연결 성공")

        try:
            yield pool

        finally:
            logger.info("MySQL 커넥션 풀 종료")

@asynccontextmanager
async def mysql_cursor(pool):
    async with pool.acquire() as connection:
        async with connection.cursor() as cursor:
            yield cursor
