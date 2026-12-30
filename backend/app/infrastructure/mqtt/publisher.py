# MQTT 메시지 발행

"""구독 연결을 공유하는 MQTT 발행기."""

import json

import aiomqtt


class MqttPublisher:
    def __init__(self):
        self.client: aiomqtt.Client | None = None

    async def publish(self, topic: str, payload: dict | str | bytes, *,
                      qos: int = 1, retain: bool = False) -> None:
        client = self.client
        if client is None:
            raise ConnectionError("MQTT broker is disconnected")
        if isinstance(payload, dict):
            payload = json.dumps(payload, ensure_ascii=False, allow_nan=False)
        await client.publish(topic, payload, qos=qos, retain=retain)
        

    async def connect(self, client: aiomqtt.Client) -> None:
        self.client = client

    async def disconnect(self) -> None:
        if self.client is not None:
            await self.client.disconnect()
            self.client = None
