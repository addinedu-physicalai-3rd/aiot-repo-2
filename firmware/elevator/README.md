# 엘리베이터

ESP32 한 대가 1층과 2층을 오가는 엘리베이터를 움직이고, 서버가 감시하고 지휘합니다. 담당: 안성남

![엘리베이터 동작 (그림으로 만든 GIF)](docs/motion.gif)

| 위치 | 내용 |
| --- | --- |
| `firmware/elevator/` | ESP32 코드. `main.ino`는 핀과 통신, `elevator_logic.h`는 동작 규칙 |
| `backend/app/modules/elevator/` | 감시와 지휘 API, MQTT 수신 |
| `frontend/src/pages/Elevator.jsx` | 관제 화면. 3D 모형은 `js/building/elevatorModel.js` |

## ESP32에 올리기

1. `elevator_config.example.h`를 `elevator_config.h`로 복사하고 와이파이와 브로커 주소를 넣습니다. `elevator_config.h`는 저장소에 올라가지 않습니다.
2. 라이브러리 `AsyncMqttClient`, `Async TCP`, `ArduinoJson`을 설치합니다. 보드 패키지는 esp32 3.x입니다.
3. 아두이노 IDE에서 `elevator.ino`를 열고 보드를 `DOIT ESP32 DEVKIT V1`로 골라 업로드합니다.
4. 모형을 잰 뒤 `elevator_logic.h`의 `FLOOR_MM`(층 높이)과 `DRUM_MM`(줄 감개 지름)을 고칩니다. 지금 값은 추정값입니다.

### 배선

![배선](docs/wiring.jpg)

| 부품 | GPIO |
| --- | --- |
| 스텝 모터 (ULN2003 IN1~IN4) | 33, 25, 26, 27 |
| 1층 바닥 버튼 | 14 |
| 호출 버튼 1층 / 2층 | 32 / 13 |
| 녹색 LED 1층 / 2층 | 16 / 5 |
| 빨강 LED 1층 / 2층 | 17 / 18 |
| 문 서보 1층 / 2층 | 15 / 4 |
| 사람 감지 센서 (PIR) | 34 |
| 도트 매트릭스 DIN / CLK / CS | 23 / 22 / 21 |
| 7세그먼트 74HC595 DS / SHCP / STCP | 23 / 22 / 19 |

## 서버 켜기 (우분투)

팀 서버를 켜면 엘리베이터도 함께 켜집니다. MQTT 주소는 `backend/.env`의 `MQTT_HOST`를 씁니다.

```sh
cd backend
pip install -r requirements.txt
python run.py
```

DB 없이 엘리베이터만 켜려면 마지막 줄 대신 `python -m app.modules.elevator`를 실행합니다. 이 방식은 그 PC에서만 접속됩니다.
로그인 기능이 없으므로 `run.py`로 켜면 같은 네트워크의 누구나 엘리베이터에 명령할 수 있습니다.

| API | 내용 |
| --- | --- |
| `GET /api/elevator/status` | 연결, 층, 문, 비상, 최근 기록 |
| `POST /api/elevator/command` | `{"cmd":"move","floor":2}`. 명령: move, door_open, door_close, stop, resume, home, emergency, clear |
| `POST /api/elevator/mode` | `{"mode":"auto"}` 또는 `{"mode":"manual"}` |

## 화면 켜기

서버를 켠 PC에서 `npm run dev`를 실행하고 `#elevator`를 엽니다. 화면은 아파트 엘리베이터 감시 카메라 영상처럼 보이는 3D 그림입니다(1층 외부, 2층 외부, 내부). 실물이 스스로 움직이면 그 상태를 받아 똑같이 움직이고, 사람 감지 센서가 켜져 있는 동안 칸 안에서 사람이 걸어 다닙니다. 서버가 없으면 같은 규칙으로 움직이는 가상 엘리베이터가 나오고, 층 버튼과 센서, 화재 신호를 흉내 낼 수 있습니다.

## MQTT 토픽

| 토픽 | 방향 |
| --- | --- |
| `smart-building/telemetry/elevator/esp32-elevator` | ESP32 → 서버. 상태 |
| `smart-building/event/elevator/esp32-elevator` | ESP32 → 서버. 버튼, 명령 결과 |
| `smart-building/online/elevator/esp32-elevator` | ESP32 → 서버. 연결 여부 |
| `smart-building/command/elevator/esp32-elevator` | 서버 → ESP32. 명령 |
| `smart-building/event/fire/+` | 화재 서버 → 엘리베이터 서버. 시작 `{"fire":true}`, 끝 `{"fire":false}`. 2층 화재는 `"floor":2`를 함께 보냅니다. **임시값이며, 화재 쪽 신호가 정해지면 거기에 맞춥니다** |

## 동작 규칙

- 층 버튼을 누르면 녹색 LED가 켜지고, 도착하면 꺼진 뒤 문이 열렸다가 3초 뒤 닫힙니다.
- 빨강 LED는 서 있는 층에서 켜져 있습니다. 이동 중에는 가까운 층의 LED가 깜박입니다.
- 비상이면 가던 방향의 가까운 층에 섭니다. 화재는 1층에서 나는 것이 기본이라 2층으로 대피하고, 2층 화재라고 알려 오면 1층으로 대피합니다.
- 비상으로 멈춘 뒤에는 사람이 있으면 문을 열고 없으면 닫습니다. 사람 감지 센서는 엘리베이터 바깥에 두고 손을 움직여 인식시킵니다.
- 화재는 엘리베이터가 판단하지 않습니다. 화재 서버의 신호를 받아 처리합니다.
- 서버와 끊기면 층 버튼만으로 혼자 움직입니다.

![동작 흐름](docs/flow.jpg)

![LED와 문](docs/led-door.jpg)
