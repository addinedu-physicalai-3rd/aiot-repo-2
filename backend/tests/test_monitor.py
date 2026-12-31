import json
from datetime import datetime, timezone
from unittest import IsolatedAsyncioTestCase
from unittest.mock import AsyncMock, MagicMock

from app.infrastructure.mqtt.dispatcher import parse_sensor_message
from app.modules.ventilation.main import RegisteredSensorReading, EnvironmentTrend
from app.modules.ventilation.influx_service import registered_sensor_data, environment_trend


class MonitorTest(IsolatedAsyncioTestCase):
    def parse(self, **fields):
        payload = json.dumps(dict(temperature=25, humidity=58, **fields)).encode()
        return parse_sensor_message("smart-building/telemetry/environment/a", payload, datetime.now(timezone.utc))

    def test_optional_fields(self):
        self.assertNotIn("people", self.parse()[1])
        for args in [dict(people=-1), dict(people=2.5), dict(fan_speed=101), dict(co2=True)]:
            with self.assertRaises(ValueError):
                self.parse(**args)
        self.assertNotIn("co2_ppm_estimate", self.parse(co2_ppm_estimate=None)[1])
        with self.assertRaises(ValueError):
            self.parse(co2_ppm_estimate=-1)

    async def test_readings(self):
        point, row = self.parse(people=0, co2_ppm_estimate=815, fan_speed=50)
        self.assertIn("people=0", point.to_line_protocol())
        self.assertIn("co2_ppm_estimate=815", point.to_line_protocol())
        api = AsyncMock()
        table = MagicMock()
        table.records = []
        for field in ["temperature", "humidity", "co2_ppm_estimate", "people", "fan_speed"]:
            record = MagicMock()
            record.values = dict(device_id="a", floor="2", room="201")
            record.get_field.return_value = field
            record.get_value.return_value = row[field]
            record.get_time.return_value = datetime.fromisoformat(row["measured_at"])
            table.records.append(record)
        api.query.return_value = [table]
        pool = MagicMock()
        connection = MagicMock()
        pool.acquire.return_value.__aenter__.return_value = connection
        cursor = connection.cursor.return_value.__aenter__.return_value
        cursor.fetchall = AsyncMock(return_value=[("a", 2, "201")])
        data = await registered_sensor_data(api, pool, "2")
        self.assertEqual(RegisteredSensorReading(**data[0]).people, 0)
        self.assertEqual(RegisteredSensorReading(**data[0]).co2_ppm_estimate, 815)
        for period in ["1h", "24h", "7d"]:
            trend = EnvironmentTrend(period=period, data=await environment_trend(api, period, "2"))
            self.assertEqual(trend.data[0].co2_ppm_estimate, 815)
