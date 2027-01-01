# 1층 출입·화재 통신 규격

이 모듈은 1층의 RFID 리더기 하나, 적외선 센서 하나, 서보 출입문과 서보 비상문을 담당한다. React와 ESP32는 각각 아래 API와 MQTT 규격을 구현해야 한다. 기존 환경 모니터링용 MQTT 구독과 WebSocket은 그대로 사용한다.

## 실행

기존 서버는 `app.main`이 이 폴더의 `router`를 자동 등록한다. 기존 MySQL과 InfluxDB 설정이 필요하다. 환경 DB 없이 1층만 시연할 때는 아래처럼 별도 실행할 수 있다. 같은 장치에 두 서버를 동시에 연결하지 않는다. 1층 제어기는 한 프로세스, 한 워커로 실행한다.

```bash
# 저장소의 backend/에서 실행
python3 -m venv .venv
source .venv/bin/activate
python -m pip install -r requirements.txt amqtt

# 터미널 1: 비밀번호 없는 MQTT 브로커
amqtt -c app/modules/floor1/broker.yaml

# 터미널 2: 1층 API
MQTT_HOST=127.0.0.1 python -m uvicorn app.modules.floor1.main:create_app --factory --host 0.0.0.0 --port 8000 --workers 1
```

웹 화면은 `frontend/`에서 1층 전용 설정으로 실행한다. 기존 화면 파일은 그대로 두고 출입문, 비상문, 화재, RFID 버튼만 실제 장치에 연결한다. 이 설정 없이 실행하면 기존 시연 화면이 열린다.

```bash
# 터미널 3: React (http://<이 PC의 IP>:5173)
./node_modules/.bin/node node_modules/vite/bin/vite.js --config vite.floor1.config.js
```

- 네트워크에 연결된 실제 장치도 명령을 받을 수 있으므로 테스트에는 격리된 브로커를 사용한다.
- `MQTT_HOST`, `MQTT_PORT`, `MQTT_USERNAME`, `MQTT_PASSWORD`는 기존 백엔드 설정을 공유한다. 기본 브로커는 `192.168.0.13:1883`이므로 이 PC의 브로커를 쓸 때는 위처럼 `MQTT_HOST=127.0.0.1`을 지정한다. 1층 구독 토픽과 클라이언트 ID는 독립적이다.
- HTTP, WebSocket, MQTT 모두 별도 인증이 없다. 같은 네트워크에 있는 사람은 누구나 문을 제어할 수 있으므로 시연용 내부망에서만 사용하고 외부에 공개하지 않는다.
- `MQTT_USERNAME`과 `MQTT_PASSWORD`는 비워 두면 된다. 비밀번호가 필요한 브로커를 쓸 때만 설정한다.
- 등록 카드, 이벤트, 경계값, 확정된 화재 상태는 DB에 저장한다. 등록 대기와 그래프 이력은 메모리에만 유지한다.
  - `MYSQL_USER`가 있으면 팀 MySQL(`MYSQL_HOST`, `MYSQL_PORT`, `MYSQL_DATABASE`, `MYSQL_PASSWORD`)을 사용한다. 시작할 때 [schema.sql](schema.sql)의 `floor1_card`, `floor1_event`, `floor1_setting`, `floor1_scan` 중 없는 테이블만 만든다. 기존 `device` 테이블은 사용하지 않는다.
  - `MYSQL_USER`가 없거나 `FLOOR1_DB`를 지정하면 SQLite 파일을 사용한다. 기본 위치는 Git에서 제외되는 `backend/var/floor1/db.sqlite3`이다. 두 DB 사이에 데이터를 옮기지는 않는다.
  - 접속 정보는 `backend/.env`에 넣는다. [env.example](env.example)의 내용을 복사하면 된다.
- 통합 서버에서 React는 기존 Vite의 같은 출처 `/api` 프록시를 사용한다. 통합 서버의 기존 CORS는 GET만 허용한다. 1층 단독 서버는 설정된 `CORS_ORIGINS`의 제어 요청도 허용한다. WebSocket은 API 서버 주소에 직접 접속한다.

## 페이지에서 호출할 HTTP API

기본 경로는 `/api/floor1`이다. `at`, `expires_at`은 Unix 밀리초다.

| 메서드와 경로 | 요청과 결과 |
| --- | --- |
| GET `/status` | MQTT 연결, 문 위치와 진행 중인 명령, LED 명령, 화재 상태와 최근 센서값 |
| POST `/doors/entrance` | 출입문에 `{"action":"open"}` 또는 `{"action":"close"}` 전송 |
| POST `/doors/emergency` | 비상문에 같은 형식으로 전송. 화재 중에도 닫을 수 있고, 닫으면 그 경보에서는 자동으로 다시 열지 않음 |
| GET `/events?limit=100` | 최근 이벤트부터 반환. 1~500개 |
| POST `/rfid/registrations` | 등록 버튼 클릭 시 빈 본문으로 요청. 반환된 `id`로 등록 창 연결 |
| GET `/rfid/registrations/{id}` | 등록 대기 또는 감지된 UID 확인 |
| POST `/rfid/registrations/{id}/confirm` | `{"name":"홍길동"}`으로 확인하여 등록 승인. 서버가 읽은 UID만 등록 |
| DELETE `/rfid/registrations/{id}` | 등록 취소. 다시 태그하려면 새 등록 세션 생성 |
| GET `/cards` | 출입이 승인된 카드의 `{uid,name}` 목록 |
| PUT `/cards/{uid}` | `{"name":"홍길동"}`으로 카드 승인 또는 이름 변경 |
| DELETE `/cards/{uid}` | 카드 삭제 |
| PUT `/fire/threshold` | `{"threshold":650}`. 허용 범위는 1~1023, 초기값은 650. 경보 중에 바꾸면 최신 센서값이 새 경계값 미만일 때 경보를 해제하고, 아니면 유지 |
| GET `/fire/history` | 최근 60분간 초당 마지막 `{at,value,threshold}` 목록을 시간순으로 반환 |
| POST `/fire/confirm` | 관리자가 즉시 화재를 확정하고 비상문 개방 요청 |
| POST `/fire/reset` | 센서값이 경계값 이상이어도 경보 해제. 계속 이상이면 10초를 처음부터 다시 세어 재경보. 센서 신호가 없으면 409. 문 닫기는 별도 명령 |

문 제어의 HTTP 202 응답은 명령 접수 단계다. 응답의 `command_id`에 해당하는 `door.confirmed` 또는 `door.failed` 이벤트를 확인한다. 같은 문에 대한 동시 명령은 409, MQTT 미연결 또는 전송 실패는 503을 반환한다.

## 실시간 수신

1. 일반 대시보드는 `ws://127.0.0.1:8000/ws/floor1`에 연결한다. RFID 등록 창은 `/ws/floor1?registration_id={id}`를 사용한다.
2. 연결하면 바로 `snapshot`을 받는다. 접속한 화면의 주소가 API 서버와 같은 호스트이거나 `CORS_ORIGINS`에 있어야 한다. 제어 명령은 HTTP로만 보낸다.
3. 프레임은 `{"type":"...","data":{...}}` 형태다. 최초 `snapshot`과 이후 `state`의 내용은 `/status`와 같다. `event`는 이력에 추가하고 `infrared`는 그래프에 반영한다.
4. 등록 창의 `rfid.registration`에서 `data.status`가 `captured`이면 `data.uid`로 팝업을 채운다. 등록 대기는 60초, 동시에 하나만 허용한다. 대기 중 태그는 문을 열지 않고 최초 UID만 채운다. 일반 출입 기록에는 UID 끝 네 자리만 남긴다.
5. 재접속 시 `/events`와 `/fire/history`를 다시 조회한다. 이벤트는 `id`로 중복을 제거한다. 저장 장애 때 실시간으로만 전달한 이벤트의 `id`는 null이다.

## ESP32 MQTT 메시지

공통 접두사는 `smart-building/floor1/`이다. JSON은 UTF-8로 보내고 retain은 끈다. QoS 1을 권장한다. 매번 고유한 `event_id`를 넣고 재전송일 때만 같은 값을 사용한다. ID는 영문·숫자와 `._:-` 조합으로 1~64자다. 예시에 없는 필드는 보내지 않는다.

| 장치 방향 | 접두사 뒤 토픽 | 예시 |
| --- | --- | --- |
| 발행 | `event/rfid` | `{"event_id":"tag-101","uid":"04:1A:C0:37"}` |
| 발행 | `event/infrared` | `{"event_id":"ir-201","value":712}` |
| 구독 | `command/servo` | `{"command_id":"cmd-301","door":"entrance","action":"open","trigger":"rfid","scan_id":"tag-101"}` |
| 발행 | `event/door` | `{"event_id":"ack-401","command_id":"cmd-301","door":"entrance","position":"open"}` |
| 구독 | `command/led` | `{"command_id":"cmd-301","door":"entrance","color":"green"}` |

- UID는 4·7·10바이트 16진수다. 등록된 카드는 출입문 개방을 요청하고, 미등록 카드에는 빨간 LED 명령을 보낸다.
- `door`는 `entrance` 또는 `emergency`, `trigger`는 `rfid`, `manual`, `fire`, `auto`(자동 닫힘) 중 하나다. `scan_id`는 RFID 요청에만 붙는다. 펌웨어가 문별로 `open`과 `close`를 실제 서보 각도로 변환한다.
- 같은 명령 재수신 시 토픽과 `command_id`를 함께 비교한다. 서보와 LED 명령이 같은 ID를 공유할 수 있다. 화재 개방 명령은 앞선 닫기 명령에 우선한다.
- 서보 동작 후 실제 위치를 확인하고 5초 이내에 같은 `command_id`로 `open`, `closed`, `failed` 중 하나를 응답한다. 서보에 각도를 썼다는 사실만으로 개방 성공을 보고하지 않는다.
- 등록된 카드로 연 출입문은 장치가 `open`을 응답하고 3초 뒤에 `auto` 닫기 명령을 보낸다. 그 전에 다시 태그하면 3초를 다시 센다. 관리자가 연 문은 자동으로 닫지 않는다. 대기 중이면 `/status`의 `auto_close`가 true다.
- 확인된 개방은 초록 LED, 닫힘은 소등이다. RFID 개방 실패·무응답은 빨간 LED다. 색상은 `green`, `red`, `off`이며 `led_command`는 마지막 발행 결과다. 별도 LED 실측값은 없다.
- 적외선은 0~1023 정수로 초당 한 번 발행한다. 경계값 이상인 고유 측정값이 10초 이상 이어지면 화재를 확정한다. 경계값 미만, 수신 간격 2.5초 초과, 연결 단절 또는 경계값 변경 시 시간을 다시 센다.
- 확정된 화재는 센서값이 내려가도 자동 해제되지 않으며, 관리자가 해제하거나 경계값을 센서값보다 높게 바꿔야 해제된다. 비상문 개방 실패나 무응답은 3초 후 재시도하며, 재접속 시에도 개방을 다시 요청한다. 경보 중 관리자가 비상문을 닫으면(`/status`의 `exit_held`) 다시 열기를 누르거나 새 경보가 확정될 때까지 재시도하지 않는다. 이 표시는 메모리에만 있어 서버를 재시작하면 비상문을 다시 연다. 실제 설비 검증은 별도로 필요하다.

## 테스트

백엔드 테스트 환경에는 FastAPI TestClient용 `httpx2`도 필요하다. `backend/`에서 아래 명령을 실행한다. 이 테스트는 실제 장치에 명령을 보내지 않는다.

```bash
python -m pip install httpx2
python -m unittest discover -s tests -p 'test_floor1*.py' -v
```
