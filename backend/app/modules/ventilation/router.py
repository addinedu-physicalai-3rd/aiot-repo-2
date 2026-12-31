



"""환기 상태 조회 REST API"""

from fastapi import APIRouter, Request

from .schema import VentilationStatus
from .service import get_status

router = APIRouter(prefix="/api/ventilation", tags=["ventilation"])


@router.get("/status", response_model=list[VentilationStatus])
async def ventilation_status(request: Request, floor: str | None = None, room: str | None = None):
    """최근 24시간 내 장치별 최신 온습도와 환기 권장 여부를 조회합니다."""
    return await get_status(request.app.state.query_api, floor, room)
