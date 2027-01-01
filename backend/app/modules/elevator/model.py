"""서버가 기억하는 엘리베이터 상태."""


class ElevatorState:
    def __init__(self):
        self.client = None              # MQTT 연결. 끊기면 None
        self.online = False             # ESP32 연결 여부
        self.status = {}                # ESP32가 보낸 마지막 상태
        self.mode = "auto"              # auto: 버튼대로 보냄, manual: 관리자 명령만 보냄
        self.fires = set()              # 화재 서버가 알려 준 불난 층 (모르면 0)
        self.manual_emergency = False   # 관리자가 누른, 화재가 아닌 비상
        self.clear_later = False        # 끊겨 있어 못 보낸 해제
        self.next_id = 1


state = ElevatorState()
