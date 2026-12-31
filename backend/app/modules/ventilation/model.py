from dataclasses import dataclass
from datetime import datetime


@dataclass(frozen=True)
class EnvironmentSample:
    device_id: str
    temperature: float
    humidity: float
    measured_at: datetime
