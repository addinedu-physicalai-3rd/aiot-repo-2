"""엘리베이터 판단 규칙. 화재 여부는 판단하지 않고 화재 서버의 신호를 따른다."""


def accept_button(mode):
    """수동 모드에서는 층 버튼을 무시한다."""
    return mode == "auto"


def can_clear(fires):
    """화재 중에는 관리자가 비상을 풀 수 없다."""
    return not fires


def next_fires(fires, burning, floor):
    """화재 신호를 받은 뒤의 불난 층. 0 은 위치를 모르는 불이다."""
    if burning:
        known = fires - {0} if floor else fires     # 모르던 위치가 확인되면 0 을 지운다
        return known | {floor}
    return fires - {floor, 0} if floor else set()
