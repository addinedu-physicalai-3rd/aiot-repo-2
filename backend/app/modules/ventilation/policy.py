"""온습도 기반 환기 필요 여부 판단"""

from . import config




def recommend_ventilation(temperature: float, humidity: float) -> bool:
    """온도 또는 상대습도가 설정값 이상이면 환기를 권장합니다."""
    return (
        temperature >= config.VENTILATION_TEMPERATURE_C
        or humidity >= config.VENTILATION_HUMIDITY_PERCENT
    )
