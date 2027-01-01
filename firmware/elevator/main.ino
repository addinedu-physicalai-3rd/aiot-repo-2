// 스마트 빌딩 엘리베이터 (ESP32 DevKit 30핀, 엘리베이터 전용)
// 버튼을 누르면 서버에 알리고, 서버가 보낸 명령대로 움직인다.
// 서버와 끊기면 버튼만으로 혼자 움직인다.
#include <WiFi.h>
#include <AsyncTCP.h>
#include <AsyncMqttClient.h>
#include <ArduinoJson.h>
#if __has_include("elevator_config.h")
#include "elevator_config.h"            // 실제 접속 정보. 저장소에 올라가지 않는다
#else
#include "elevator_config.example.h"
#endif
#include "elevator_logic.h"

// 직접 선언한다. IDE가 자동으로 만드는 선언은 라이브러리보다 앞에 놓여 빌드가 안 된다
void onMqttMessage(char *topic, char *payload, AsyncMqttClientMessageProperties properties,
                   size_t len, size_t index, size_t total);

// ---------- 핀 ----------
const int PIN_MOTOR[4] = {33, 25, 26, 27};   // ULN2003 IN1~IN4
const int PIN_BOTTOM = 14;                   // 1층 바닥 버튼
const int PIN_CALL[FLOORS + 1] = {-1, 32, 13};
const int PIN_GREEN[FLOORS + 1] = {-1, 16, 5};
const int PIN_RED[FLOORS + 1] = {-1, 17, 18};
const int PIN_DOOR[FLOORS + 1] = {-1, 15, 4};
const int PIN_PERSON = 34;                   // PIR 센서 (입력 전용 핀)
const int PIN_DATA = 23;                     // 도트 매트릭스 DIN + 74HC595 DS
const int PIN_CLOCK = 22;                    // 도트 매트릭스 CLK + 74HC595 SHCP
const int PIN_MATRIX = 21;                   // 도트 매트릭스 CS
const int PIN_SEGMENT = 19;                  // 74HC595 STCP

// ---------- 부품에 맞춰 고칠 값 ----------
const bool SEGMENT_COMMON_ANODE = false;     // 7세그먼트가 공통 양극이면 true
const bool MOTOR_REVERSE = false;            // 칸이 반대로 움직이면 true
const int MATRIX_TURN = 0;                   // 도트 글자가 돌아가 보이면 1, 2, 3 (90도씩)
const bool MATRIX_MIRROR = false;            // 도트 글자가 거울처럼 뒤집혀 보이면 true
const int DOOR_CLOSED_ANGLE = 0;
const int DOOR_OPEN_ANGLE = 90;
const unsigned long STEP_US = 1500;          // 한 스텝 시간. 한 층에 약 6.7초
const unsigned long SERVER_LOST_MS = 6000;   // 서버 신호가 이만큼 없으면 혼자 움직인다

Elevator elevator;
AsyncMqttClient mqtt;

struct Message { char text[160]; };
QueueHandle_t messages;                      // 서버 명령을 loop 로 넘기는 줄

unsigned long serverTime = 0;
bool serverSeen = false;
volatile bool mqttJustConnected = false;

// ---------- 모터 ----------
const byte HALF_STEP[8] = {0b0001, 0b0011, 0b0010, 0b0110, 0b0100, 0b1100, 0b1000, 0b1001};
int phase = 0;
unsigned long stepTime = 0;

void runMotor() {
  if (micros() - stepTime < STEP_US) return;
  stepTime = micros();

  int direction = stepMotor(elevator, digitalRead(PIN_BOTTOM) == LOW);
  if (direction == 0) {                      // 멈추면 전기를 끊어 모터가 뜨거워지지 않게 한다
    for (int i = 0; i < 4; i++) digitalWrite(PIN_MOTOR[i], LOW);
    return;
  }
  if (MOTOR_REVERSE) direction = -direction;
  phase = (phase + direction + 8) % 8;
  for (int i = 0; i < 4; i++) digitalWrite(PIN_MOTOR[i], (HALF_STEP[phase] >> i) & 1);
}

// ---------- 문 (서보) ----------
void writeDoor(int floor, bool open) {
  int angle = open ? DOOR_OPEN_ANGLE : DOOR_CLOSED_ANGLE;
  long us = map(angle, 0, 180, 500, 2400);
  ledcWrite(PIN_DOOR[floor], us * 65536 / 20000);   // 50Hz, 16비트
}

// ---------- 표시 ----------
const byte DIGITS[3] = {0b00000000, 0b00000110, 0b01011011};   // 빈칸, 1, 2 (a가 맨 아랫자리)
const byte LETTER_E = 0b01111001;

void writeSegment(byte pattern) {
  if (SEGMENT_COMMON_ANODE) pattern = ~pattern;
  digitalWrite(PIN_SEGMENT, LOW);
  shiftOut(PIN_DATA, PIN_CLOCK, MSBFIRST, pattern);
  digitalWrite(PIN_SEGMENT, HIGH);
}

void writeMatrix(byte address, byte value) {
  digitalWrite(PIN_MATRIX, LOW);
  shiftOut(PIN_DATA, PIN_CLOCK, MSBFIRST, address);
  shiftOut(PIN_DATA, PIN_CLOCK, MSBFIRST, value);
  digitalWrite(PIN_MATRIX, HIGH);
}

const byte PIC_1F[8] = {0b01001111, 0b11001000, 0b01001000, 0b01001110, 0b01001000, 0b01001000, 0b11101000, 0b00000000};
const byte PIC_2F[8] = {0b11001111, 0b00101000, 0b00101000, 0b01001110, 0b10001000, 0b10001000, 0b11101000, 0b00000000};
const byte PIC_UP[8] = {0b00011000, 0b00111100, 0b01111110, 0b11111111, 0b00011000, 0b00011000, 0b00011000, 0b00000000};
const byte PIC_WARN[8] = {0b00011000, 0b00011000, 0b00011000, 0b00011000, 0b00011000, 0b00000000, 0b00011000, 0b00011000};

// 모듈을 단 방향에 맞게 그림을 돌린다
void turnPicture(byte picture[8]) {
  for (int turn = 0; turn < MATRIX_TURN; turn++) {
    byte turned[8] = {0, 0, 0, 0, 0, 0, 0, 0};
    for (int row = 0; row < 8; row++)
      for (int col = 0; col < 8; col++)
        if ((picture[row] >> (7 - col)) & 1) turned[col] |= 1 << row;
    memcpy(picture, turned, 8);
  }
  if (!MATRIX_MIRROR) return;
  for (int row = 0; row < 8; row++) {
    byte mirrored = 0;
    for (int col = 0; col < 8; col++) if ((picture[row] >> col) & 1) mirrored |= 0x80 >> col;
    picture[row] = mirrored;
  }
}

byte shownMatrix[8];
byte shownSegment = 0xFF;

void showDisplays(unsigned long now) {
  int here = nearestFloor(elevator);
  bool blink = (now / 500) % 2 == 0;

  // 7세그먼트: 층 번호. 비상이면 층 번호와 E 를 번갈아 보여 준다
  byte segment = DIGITS[here];
  if (elevator.motion == HOMING) segment = DIGITS[0];
  if (elevator.motion == FAULT || (elevator.emergency && blink)) segment = LETTER_E;
  if (segment != shownSegment) { writeSegment(segment); shownSegment = segment; }

  // 도트 매트릭스: 층, 흐르는 화살표, 문
  byte picture[8];
  int flow = (now / 150) % 8;
  int gap = 0;                                // 문 그림이 벌어진 정도 0~3. 다 열려도 양쪽 끝 줄은 켜 둔다
  if (elevator.door == DOOR_OPEN) gap = 3;
  if (elevator.door == DOOR_OPENING) gap = min(3UL, (now - elevator.doorTime) * 4 / DOOR_MOVE_MS);
  if (elevator.door == DOOR_CLOSING) gap = 3 - min(3UL, (now - elevator.doorTime) * 4 / DOOR_MOVE_MS);

  for (int row = 0; row < 8; row++) {
    if (elevator.emergency && blink) picture[row] = PIC_WARN[row];
    else if (elevator.motion == GOING_UP) picture[row] = PIC_UP[(row + flow) % 8];
    else if (elevator.motion == GOING_DOWN || elevator.motion == HOMING) picture[row] = PIC_UP[(7 - row + flow) % 8];
    else if (elevator.door != DOOR_CLOSED) picture[row] = (byte)(0xF0 << gap) | (byte)(0x0F >> gap);
    else picture[row] = (here == 1) ? PIC_1F[row] : PIC_2F[row];
  }
  turnPicture(picture);
  for (int row = 0; row < 8; row++) {
    if (picture[row] != shownMatrix[row]) { writeMatrix(row + 1, picture[row]); shownMatrix[row] = picture[row]; }
  }
}

void showLeds(unsigned long now) {
  for (int f = 1; f <= FLOORS; f++) {
    digitalWrite(PIN_GREEN[f], greenOn(elevator, f));
    digitalWrite(PIN_RED[f], redOn(elevator, f, now));
    writeDoor(f, doorShouldBeOpen(elevator, f));
  }
}

// ---------- 서버로 보내기 ----------
bool serverAlive() {
  return mqtt.connected() && serverSeen && millis() - serverTime < SERVER_LOST_MS;
}

void publishStatus() {
  static String lastText = "";
  static unsigned long lastTime = 0;

  JsonDocument doc;
  doc["device_id"] = MQTT_CLIENT_ID;
  doc["floor"] = nearestFloor(elevator);
  doc["at_floor"] = atFloor(elevator);
  doc["target"] = elevator.targetFloor;
  doc["motion"] = motionName(elevator);
  doc["drive"] = driveName(elevator);
  doc["travel_ms"] = FLOOR_STEPS * STEP_US / 1000;          // 한 층 이동 시간. 화면이 같은 속도로 움직인다
  doc["door"] = doorName(elevator);
  doc["emergency"] = elevator.emergency;
  doc["person"] = elevator.personInside;
  doc["call1"] = elevator.call[1];
  doc["call2"] = elevator.call[2];
  doc["control"] = serverAlive() ? "server" : "local";
  String text;
  serializeJson(doc, text);

  // 바뀌면 바로, 그대로면 5초마다 보낸다
  if (!mqttJustConnected && text == lastText && millis() - lastTime < 5000) return;
  if (!mqtt.connected()) return;
  if (mqtt.publish(TOPIC_STATUS, 1, true, text.c_str()) == 0) return;
  mqttJustConnected = false;
  lastText = text;
  lastTime = millis();
}

void publishButton(int floor) {
  JsonDocument doc;
  doc["event"] = "button";
  doc["floor"] = floor;
  String text;
  serializeJson(doc, text);
  mqtt.publish(TOPIC_EVENT, 1, false, text.c_str());
}

void publishResult(long id, const char *cmd, const char *result) {
  JsonDocument doc;
  doc["event"] = "result";
  doc["id"] = id;
  doc["cmd"] = cmd;
  doc["result"] = result;
  String text;
  serializeJson(doc, text);
  mqtt.publish(TOPIC_EVENT, 1, false, text.c_str());
}

// ---------- 서버에서 받기 ----------
void onMqttConnect(bool sessionPresent) {
  mqtt.subscribe(TOPIC_COMMAND, 1);
  mqtt.publish(TOPIC_ONLINE, 1, true, "online");
  mqttJustConnected = true;
}

void onMqttMessage(char *topic, char *payload, AsyncMqttClientMessageProperties properties,
                   size_t len, size_t index, size_t total) {
  Message message;
  if (properties.retain) return;                              // 예전에 남은 명령으로 움직이지 않는다
  if (index != 0 || len != total || len >= sizeof(message.text)) return;
  memcpy(message.text, payload, len);
  message.text[len] = '\0';
  xQueueSend(messages, &message, 0);
}

void readServer() {
  Message message;
  while (xQueueReceive(messages, &message, 0) == pdTRUE) {
    JsonDocument doc;
    if (deserializeJson(doc, message.text)) continue;         // JSON 이 아니면 버린다
    serverTime = millis();
    serverSeen = true;
    const char *cmd = doc["cmd"] | "";
    if (strcmp(cmd, "ping") == 0) continue;                   // 서버가 살아 있다는 신호
    const char *result = applyCommand(elevator, cmd, doc["floor"] | 0, millis());
    publishResult(doc["id"] | 0, cmd, result);
    Serial.printf("server: %s -> %s\n", cmd, result);
  }
}

void keepConnection() {
  static unsigned long lastTry = 0;
  if (mqtt.connected() || WiFi.status() != WL_CONNECTED) return;
  if (millis() - lastTry < 3000) return;
  lastTry = millis();
  mqtt.connect();
}

// ---------- 버튼 ----------
void readButtons() {
  static bool lastDown[FLOORS + 1] = {false, false, false};
  static unsigned long changeTime[FLOORS + 1] = {0, 0, 0};
  for (int f = 1; f <= FLOORS; f++) {
    bool down = digitalRead(PIN_CALL[f]) == LOW;
    if (down == lastDown[f] || millis() - changeTime[f] < 50) continue;
    lastDown[f] = down;
    changeTime[f] = millis();
    if (!down) continue;
    if (serverAlive()) publishButton(f);                      // 서버가 판단한다
    else applyCommand(elevator, "call", f, millis());         // 서버가 없으면 혼자 처리한다
  }
}

// 부품이 오기 전 시험용: 시리얼 모니터에 글자를 보낸다
// 1,2 호출  o,c 문 열기/닫기  s,r 정지/재개  f,g 화재 서버 신호 흉내(1층/2층)  e 다른 비상  x 비상 해제  h 1층 찾기
void readSerial() {
  if (!Serial.available()) return;
  char key = Serial.read();
  const char *result = "";
  if (key == '1' || key == '2') result = applyCommand(elevator, "call", key - '0', millis());
  if (key == 'o') result = applyCommand(elevator, "door_open", 0, millis());
  if (key == 'c') result = applyCommand(elevator, "door_close", 0, millis());
  if (key == 's') result = applyCommand(elevator, "stop", 0, millis());
  if (key == 'r') result = applyCommand(elevator, "resume", 0, millis());
  if (key == 'f') result = applyCommand(elevator, "emergency", 1, millis());
  if (key == 'g') result = applyCommand(elevator, "emergency", 2, millis());
  if (key == 'e') result = applyCommand(elevator, "emergency", 0, millis());
  if (key == 'x') result = applyCommand(elevator, "clear", 0, millis());
  if (key == 'h') result = applyCommand(elevator, "home", 0, millis());
  if (result[0] != '\0') Serial.println(result);
}

void setup() {
  Serial.begin(115200);
  messages = xQueueCreate(8, sizeof(Message));

  for (int i = 0; i < 4; i++) pinMode(PIN_MOTOR[i], OUTPUT);
  pinMode(PIN_BOTTOM, INPUT_PULLUP);
  pinMode(PIN_PERSON, INPUT);
  for (int f = 1; f <= FLOORS; f++) {
    pinMode(PIN_CALL[f], INPUT_PULLUP);
    pinMode(PIN_GREEN[f], OUTPUT);
    pinMode(PIN_RED[f], OUTPUT);
    ledcAttach(PIN_DOOR[f], 50, 16);
    writeDoor(f, false);
  }
  delay(DOOR_MOVE_MS + 300);                  // 열린 채 꺼졌을 수 있으니 문이 닫힌 뒤에 움직인다
  pinMode(PIN_DATA, OUTPUT);
  pinMode(PIN_CLOCK, OUTPUT);
  pinMode(PIN_MATRIX, OUTPUT);
  pinMode(PIN_SEGMENT, OUTPUT);
  digitalWrite(PIN_MATRIX, HIGH);
  writeMatrix(0x0F, 0);                       // 시험 모드 끄기
  writeMatrix(0x09, 0);                       // 숫자 해석 끄기
  writeMatrix(0x0B, 7);                       // 8줄 모두 사용
  writeMatrix(0x0A, 3);                       // 밝기
  for (int row = 0; row < 8; row++) { writeMatrix(row + 1, 0); shownMatrix[row] = 0; }
  writeMatrix(0x0C, 1);                       // 켜기

  mqtt.onConnect(onMqttConnect);
  mqtt.onMessage(onMqttMessage);
  mqtt.setServer(MQTT_HOST, MQTT_PORT);
  mqtt.setClientId(MQTT_CLIENT_ID);
  if (MQTT_USERNAME[0] != '\0') mqtt.setCredentials(MQTT_USERNAME, MQTT_PASSWORD);
  mqtt.setWill(TOPIC_ONLINE, 1, true, "offline");
  WiFi.mode(WIFI_STA);
  WiFi.setAutoReconnect(true);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
}

// 서버가 끊기는 순간을 한 번만 알아챈다
void checkServer() {
  static bool wasAlive = false;
  bool alive = serverAlive();
  if (wasAlive && !alive) serverLost(elevator, millis());
  wasAlive = alive;
}

void loop() {
  runMotor();
  readServer();
  checkServer();
  readButtons();
  readSerial();
  updateElevator(elevator, millis(), digitalRead(PIN_PERSON) == HIGH);
  runMotor();

  static unsigned long showTime = 0;          // 표시는 20ms마다면 충분하다
  if (millis() - showTime < 20) return;
  showTime = millis();
  showLeds(millis());
  showDisplays(millis());
  publishStatus();
  keepConnection();
}
