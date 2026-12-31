from datetime import datetime

from pydantic import BaseModel


class VentilationStatus(BaseModel):
    device_id: str
    floor: str | None
    room: str | None
    temperature: float | None
    humidity: float | None
    co2_ppm_estimate: float | None = None
    measured_at: datetime
    ventilation_recommended: bool | None
