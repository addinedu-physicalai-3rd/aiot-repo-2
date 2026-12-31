"""MQTT 클라이언트 생성."""

import aiomqtt

from . import config


def create_client() -> aiomqtt.Client:
    """MQTT 클라이언트 생성 함수
    Returns:
        aiomqtt.Client: 생성된 MQTT 클라이언트 인스턴스
    """
    return aiomqtt.Client(
        hostname=config.MQTT_HOST,
        port=config.MQTT_PORT,
        username=config.MQTT_USERNAME,
        password=config.MQTT_PASSWORD,
        identifier=config.MQTT_CLIENT_ID,
        max_queued_incoming_messages=1000,
    )
