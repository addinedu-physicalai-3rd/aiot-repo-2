// 스마트 빌딩 1층 제어 코드 (ESP32 DevKit, WROOM-32)
//
// 필요한 라이브러리: AsyncMqttClient, AsyncTCP (2층과 동일),
//                    ESP32Servo, MFRC522, ArduinoJson 7.x
//
// 시리얼 모니터: 115200 baud
//   stop   : 시리얼 출력과 서보 정지 (통신, LED, RFID, 불꽃 감지는 계속)
//   go     : 다시 시작
//   s190   : 정문(1)을 90도로 한 번 이동, s110으로 닫힘(10도) 복귀
//   s290   : 비상문(2)을 90도로 한 번 이동, s210으로 닫힘(10도) 복귀
//   r1, r0 : 적색 LED 켜기, 끄기 (테스트용, 끌 때까지 켜져 있음. stop 상태에서도 동작)
//   g1, g0 : 녹색 LED 켜기, 끄기 (위와 같음)
//
// MQTT 규격: aiot-repo-2 저장소 floor1 브랜치의
//            backend/app/modules/floor1/README.md

#include <WiFi.h>
#include <AsyncTCP.h>
#include <AsyncMqttClient.h>
#include <SPI.h>
#include <MFRC522.h>
#include <ESP32Servo.h>
#include <ArduinoJson.h>
#include <esp_system.h>

// ==========================================
// 1. 핀 배치
// ==========================================
const int MAIN_DOOR_PIN = 32;
const int EMERGENCY_DOOR_PIN = 33;
const int RFID_SS_PIN = 5;
const int RFID_SCK_PIN = 18;
const int RFID_MISO_PIN = 19;
const int RFID_MOSI_PIN = 23;
const int RFID_RST_PIN = 22;
const int FIRE_SENSOR_PIN = 34;   // ADC1 핀. ADC2 핀은 Wi-Fi와 함께 쓸 수 없다.
const int RED_LED_PIN = 21;
const int GREEN_LED_PIN = 25;

// ==========================================
// 2. Wi-Fi 및 MQTT 설정 (MQTT는 인증 없이 접속)
// ==========================================
const char* WIFI_SSID = "addinedu_201class_2-2.4G";
constexpr char WIFI_PASSWORD[] = "201class2!";
const char* MQTT_HOST = "192.168.0.14";
const int MQTT_PORT = 1883;

// 브로커 접속용 이름. 같은 이름으로 두 보드가 접속하면 먼저 접속한 쪽이
// 끊어지므로 2층(esp32-001), 엘리베이터 보드와 달라야 한다.
const char* MQTT_CLIENT_ID = "esp32-003";

// ESP32가 보내는 토픽
#define TOPIC_ROOT "smart-building/floor1/"
const char* RFID_TOPIC = TOPIC_ROOT "event/rfid";
const char* INFRARED_TOPIC = TOPIC_ROOT "event/infrared";
const char* DOOR_TOPIC = TOPIC_ROOT "event/door";
// ESP32가 받는 토픽
const char* SERVO_COMMAND_TOPIC = TOPIC_ROOT "command/servo";
const char* LED_COMMAND_TOPIC = TOPIC_ROOT "command/led";

// ==========================================
// 3. 시간 및 동작 설정
// ==========================================
const unsigned long REPORT_INTERVAL = 500;    // 시리얼 출력 주기
const unsigned long INFRARED_INTERVAL = 1000; // 불꽃센서 값 발행 주기
const unsigned long RETRY_INTERVAL = 5000;    // Wi-Fi, MQTT 재접속 주기
const unsigned long RED_LED_ON_TIME = 2000;   // 상위 명령으로 켜진 적색 LED의 켜짐 시간
const unsigned long UID_HOLD_TIME = 2000;     // 카드 UID 유지 시간
const unsigned long RFID_INTERVAL = 100;      // 카드 확인 주기
const unsigned long SERVO_STEP_INTERVAL = 15; // 서보가 1도 움직이는 간격
const unsigned long SERIAL_IDLE_TIME = 200;   // 줄바꿈이 없을 때 입력 완료로 보는 시간
const unsigned long DOOR_SETTLE_TIME = 300;   // 마지막 각도 명령 후 도착으로 보는 시간
const unsigned long ACK_LIFETIME = 5000;      // 백엔드가 문 응답을 기다리는 시간
const int MAX_ANGLE = 180;
const int CLOSED_ANGLE = 10;                  // 0도는 서보가 끝에 걸려 떨리고 전류를 많이 쓸 수 있다.
const int UNKNOWN_ANGLE = -1;                 // 부팅 후 아직 움직인 적이 없어 실제 각도를 모름
const int MAIN_DOOR_OPEN_ANGLE = 90;          // 정문의 "open" 각도
const size_t ID_SIZE = 65;                    // command_id 최대 64자 + '\0'

// ==========================================
// 4. 전역 변수
// ==========================================
volatile int floor1_sts = 0;                  // 1: 동작, 0: 정지
int floor1_red_led = 0;
int floor1_green_led = 0;
int floor1_main_door_position = UNKNOWN_ANGLE;      // 정문의 현재 각도
int floor1_emergency_door_position = UNKNOWN_ANGLE; // 비상문의 현재 각도
int floor1_emergency_door_position_range = 90;// 비상문의 "open" 각도
int floor1_fire_sensor_detection = 0;         // 0~4095 (MQTT로는 4로 나눠 0~1023)
char door_uid[24] = "";                       // 빈 문자열이면 카드 없음

// ==========================================
// 5. 내부 자료형과 객체
// ==========================================
// 받은 문 명령과 그 결과. 최근 명령을 기억해 같은 명령이 다시 와도 한 번만 움직인다.
struct DoorCommand {
    char id[ID_SIZE];
    const char* door;         // "entrance" 또는 "emergency"
    const char* result;       // 진행 중이면 nullptr, 끝나면 "open", "closed", "failed"
    unsigned long eventNumber;
    unsigned long receivedAt;
    bool needsSend;
};

struct Door {
    const char* name;
    const char* key;          // MQTT에서 쓰는 이름
    int pin;
    int* position;            // 현재 각도 변수
    Servo servo;
    int target;               // 목표 각도
    unsigned long lastStep;
    unsigned long lastMove;   // 마지막으로 각도를 바꾼 시각
    DoorCommand* command;     // 진행 중인 상위 명령, 없으면 nullptr
};

struct LedTimer {
    int pin;
    int* state;
    unsigned long onTime;
    bool hold;                // true이면 시간이 지나도 끄지 않음
};

struct CardMessage {
    char uid[24];
};

struct CommandMessage {
    bool isServo;             // true: 문 명령, false: LED 명령
    char text[256];
};

Door mainDoor;
Door emergencyDoor;
LedTimer redLed = {RED_LED_PIN, &floor1_red_led, 0, false};
LedTimer greenLed = {GREEN_LED_PIN, &floor1_green_led, 0, false};

MFRC522 rfid(RFID_SS_PIN, RFID_RST_PIN);
AsyncMqttClient mqttClient;
QueueHandle_t cardQueue;      // 카드 읽기 작업에서 loop()로 UID를 넘기는 통로
QueueHandle_t commandQueue;   // MQTT 콜백에서 loop()로 명령을 넘기는 통로

const size_t COMMAND_HISTORY = 8;
DoorCommand doorCommands[COMMAND_HISTORY];
size_t nextCommand = 0;
char lastLedCommand[ID_SIZE] = "";
bool mainDoorGreen = false;       // 백엔드가 열림으로 확인한 문은 true
bool emergencyDoorGreen = false;

// event_id는 재부팅 후에도 겹치면 안 된다. 백엔드가 예전 태그의 ID를 저장해 두고
// 같은 ID를 무시하기 때문이다. 그래서 켤 때마다 바뀌는 난수를 앞에 붙인다.
uint32_t bootId = 0;
unsigned long eventCount = 0;

unsigned long lastReport = 0;
unsigned long lastInfrared = 0;
unsigned long lastWiFiRetry = 0;
unsigned long lastMQTTRetry = 0;
unsigned long uidReadTime = 0;

char serialLine[32];
size_t serialLength = 0;
unsigned long lastSerialChar = 0;

// stop 상태에서는 출력하지 않는다.
void logLine(const char* text) {
    if (floor1_sts == 1) {
        Serial.println(text);
    }
}

bool publishEvent(const char* topic, const char* payload) {
    return mqttClient.connected() && mqttClient.publish(topic, 1, false, payload) != 0;
}

// ==========================================
// 6. 서보
// ==========================================
void setupDoor(Door& door, const char* name, const char* key, int pin, int* position) {
    door.name = name;
    door.key = key;
    door.pin = pin;
    door.command = nullptr;
    door.lastMove = 0;
    door.position = position;
    door.target = *position;
    door.lastStep = 0;
}

// 부팅만으로 문이 움직이지 않도록 첫 명령을 받았을 때 서보 출력을 시작한다.
bool attachDoor(Door& door) {
    if (door.servo.attached()) {
        return true;
    }
    door.servo.setPeriodHertz(50);
    door.servo.attach(door.pin, 500, 2400);
    if (!door.servo.attached()) {
        Serial.printf("%s servo attach failed (GPIO %d)\n", door.name, door.pin);
        return false;
    }
    return true;
}

// 진행 중인 상위 명령의 결과를 정한다. 실제 발행은 sendDoorResults()가 한다.
void finishCommand(Door& door, const char* result) {
    if (door.command == nullptr) {
        return;
    }
    door.command->result = result;
    door.command->eventNumber = ++eventCount;
    door.command->needsSend = true;
    door.command = nullptr;
}

// 1도씩 움직여야 stop이 왔을 때 그 자리에서 멈출 수 있다.
void updateDoor(Door& door) {
    if (floor1_sts == 0 || millis() - door.lastStep < SERVO_STEP_INTERVAL) {
        return;
    }
    door.lastStep = millis();

    if (*door.position == door.target) {
        // SG90은 위치 피드백이 없다. 마지막 PWM 출력 후 안정화 시간으로 완료를 추정한다.
        if (door.command && millis() - door.lastMove >= DOOR_SETTLE_TIME) {
            finishCommand(door, door.target == CLOSED_ANGLE ? "closed" : "open");
        }
        return;
    }

    *door.position += (door.target > *door.position) ? 1 : -1;
    door.servo.write(*door.position);
    door.lastMove = millis();
}

// MQTT와 시리얼 모두 지정한 각도에서 멈춘다. 끝에 도달해도 방향을 바꾸지 않는다.
void moveDoor(Door& door, int angle) {
    door.target = angle;
    door.lastMove = millis();
    // 부팅 후 첫 이동은 시작 각도를 모르므로 목표 각도로 바로 보낸다.
    if (*door.position == UNKNOWN_ANGLE && angle != UNKNOWN_ANGLE) {
        *door.position = angle;
        door.servo.write(angle);
    }
}

void freezeDoor(Door& door) {
    finishCommand(door, "failed");
    moveDoor(door, *door.position);
}

// ==========================================
// 7. LED
// ==========================================
void setLed(LedTimer& led, int value, bool hold = false) {
    *led.state = value;
    led.hold = hold;
    led.onTime = millis();
    digitalWrite(led.pin, value ? HIGH : LOW);
}

// 녹색 LED 하나를 두 문이 함께 쓰므로, 둘 중 하나라도 열려 있으면 켠다.
void showDoorGreen() {
    setLed(greenLed, (mainDoorGreen || emergencyDoorGreen) ? 1 : 0, true);
}

// 적색은 백엔드가 끄는 명령을 따로 보내지 않으므로 2초 뒤 스스로 끈다.
void updateRedLed() {
    if (floor1_red_led == 1 && !redLed.hold && millis() - redLed.onTime >= RED_LED_ON_TIME) {
        setLed(redLed, 0);
        showDoorGreen();
    }
}

// ==========================================
// 8. RFID
// ==========================================
// 연결이 끊긴 동안 읽은 카드는 버린다. 나중에 보내면 뒤늦게 문이 열릴 수 있다.
void publishTag() {
    char payload[128];
    int length = snprintf(payload, sizeof(payload),
                          "{\"event_id\":\"tag-%08lx-%lu\",\"uid\":\"%s\"}",
                          (unsigned long)bootId, ++eventCount, door_uid);
    if (length >= (int)sizeof(payload) || !publishEvent(RFID_TOPIC, payload)) {
        logLine("RFID tag not sent (MQTT)");
    }
}

// RC522는 응답을 기다리느라 한 번에 수십 ms를 쓸 수 있다. loop()에서 읽으면 그동안
// 서보가 멈췄다가 움직이므로, 별도 작업(rfidTask)에서 읽고 UID만 넘긴다.
// setup() 이후 rfid 객체는 이 작업에서만 사용한다.
void pollCard() {
    if (!rfid.PICC_IsNewCardPresent() || !rfid.PICC_ReadCardSerial()) {
        return;
    }

    CardMessage card;
    card.uid[0] = '\0';
    for (byte i = 0; i < rfid.uid.size && i < 10; i++) {
        snprintf(card.uid + i * 2, 3, "%02X", rfid.uid.uidByte[i]);
    }
    rfid.PICC_HaltA();
    rfid.PCD_StopCrypto1();
    xQueueSend(cardQueue, &card, 0);
}

void rfidTask(void* parameter) {
    for (;;) {
        pollCard();
        vTaskDelay(pdMS_TO_TICKS(RFID_INTERVAL));
    }
}

void updateRfid() {
    if (door_uid[0] != '\0' && millis() - uidReadTime >= UID_HOLD_TIME) {
        door_uid[0] = '\0';
    }

    CardMessage card;
    while (xQueueReceive(cardQueue, &card, 0) == pdTRUE) {
        strlcpy(door_uid, card.uid, sizeof(door_uid));
        uidReadTime = millis();
        publishTag();
    }
}

// ==========================================
// 9. 상위 명령 처리
// ==========================================
// 백엔드 규격의 ID: 영문, 숫자, . _ : - 로 된 1~64자
bool isValidId(const char* id) {
    size_t length = strlen(id);
    if (length == 0 || length >= ID_SIZE) {
        return false;
    }
    for (size_t i = 0; i < length; i++) {
        if (!isalnum((unsigned char)id[i]) && strchr("._:-", id[i]) == nullptr) {
            return false;
        }
    }
    return true;
}

// 진행 중인 명령이 쓰는 칸은 건너뛰고 가장 오래된 칸을 쓴다.
DoorCommand& newDoorCommand(const char* id, const char* door) {
    while (&doorCommands[nextCommand] == mainDoor.command ||
           &doorCommands[nextCommand] == emergencyDoor.command) {
        nextCommand = (nextCommand + 1) % COMMAND_HISTORY;
    }
    DoorCommand& command = doorCommands[nextCommand];
    nextCommand = (nextCommand + 1) % COMMAND_HISTORY;
    strlcpy(command.id, id, sizeof(command.id));
    command.door = door;
    command.result = nullptr;
    command.receivedAt = millis();
    command.needsSend = false;
    return command;
}

void handleServoCommand(JsonDocument& doc) {
    const char* id = doc["command_id"] | "";
    const char* key = doc["door"] | "";
    const char* action = doc["action"] | "";
    bool isMain = strcmp(key, "entrance") == 0;
    bool isOpen = strcmp(action, "open") == 0;
    if (!isValidId(id) || (!isMain && strcmp(key, "emergency") != 0) ||
        (!isOpen && strcmp(action, "close") != 0)) {
        logLine("Ignored: invalid servo command");
        return;
    }

    // 이미 받은 명령이면 다시 움직이지 않고, 끝난 명령이면 결과만 다시 보낸다.
    for (DoorCommand& old : doorCommands) {
        if (strcmp(old.id, id) == 0) {
            if (old.result != nullptr && strcmp(old.door, key) == 0) {
                old.receivedAt = millis();   // 재수신한 명령에는 저장된 결과만 다시 발행한다.
                old.needsSend = true;
            }
            return;
        }
    }

    // 새 명령은 진행 중이던 명령을 대체한다. 화재 개방이 앞선 닫기보다 우선하게 된다.
    Door& door = isMain ? mainDoor : emergencyDoor;
    finishCommand(door, "failed");
    door.command = &newDoorCommand(id, door.key);

    if (floor1_sts == 0 || !attachDoor(door)) {
        finishCommand(door, "failed");
        return;
    }
    int openAngle = isMain ? MAIN_DOOR_OPEN_ANGLE : floor1_emergency_door_position_range;
    moveDoor(door, isOpen ? openAngle : CLOSED_ANGLE);
    Serial.printf("Servo %s %s command_id=%s\n", key, action, id);
}

void handleLedCommand(JsonDocument& doc) {
    const char* id = doc["command_id"] | "";
    const char* key = doc["door"] | "";
    const char* color = doc["color"] | "";
    bool isMain = strcmp(key, "entrance") == 0;
    bool red = strcmp(color, "red") == 0;
    bool green = strcmp(color, "green") == 0;
    if (!isValidId(id) || (!isMain && strcmp(key, "emergency") != 0) ||
        (!red && !green && strcmp(color, "off") != 0)) {
        logLine("Ignored: invalid LED command");
        return;
    }
    if (strcmp(id, lastLedCommand) == 0) {
        return;
    }
    strlcpy(lastLedCommand, id, sizeof(lastLedCommand));

    if (red) {
        // 카드 거부나 문 열기 실패. 2초 동안 적색만 켜고 원래 녹색 상태로 돌아간다.
        setLed(greenLed, 0);
        setLed(redLed, 1);
        return;
    }
    // green: 그 문이 열림, off: 그 문이 닫힘
    if (isMain) {
        mainDoorGreen = green;
    } else {
        emergencyDoorGreen = green;
    }
    setLed(redLed, 0);
    showDoorGreen();
}

void handleCommand(const CommandMessage& message) {
    JsonDocument doc;
    if (deserializeJson(doc, message.text) || !doc.is<JsonObject>()) {
        logLine("Ignored: invalid JSON command");
        return;
    }
    if (message.isServo) {
        handleServoCommand(doc);
    } else {
        handleLedCommand(doc);
    }
}

void processCommands() {
    CommandMessage message;
    while (xQueueReceive(commandQueue, &message, 0) == pdTRUE) {
        handleCommand(message);
    }
}

// ==========================================
// 10. 시리얼 명령 처리
// ==========================================
void handleSerialCommand(const char* text) {
    if (strcasecmp(text, "stop") == 0) {
        freezeDoor(mainDoor);
        freezeDoor(emergencyDoor);
        Serial.println("STOP");
        floor1_sts = 0;
        return;
    }
    if (strcasecmp(text, "go") == 0) {
        floor1_sts = 1;
        Serial.println("GO");
        return;
    }
    // LED 테스트: r1, r0, g1, g0
    char color = tolower((unsigned char)text[0]);
    if ((color == 'r' || color == 'g') &&
        (text[1] == '0' || text[1] == '1') && text[2] == '\0') {
        int value = text[1] - '0';
        setLed(color == 'r' ? redLed : greenLed, value, value == 1);
        Serial.printf("%s LED: %s\n", color == 'r' ? "Red" : "Green", value ? "ON" : "OFF");
        return;
    }

    if (floor1_sts == 0) {
        Serial.println("Stopped. Enter go first.");
        return;
    }

    // s + 서보 번호(1 또는 2) + 각도(0~180)
    size_t length = strlen(text);
    bool valid = (text[0] == 's' || text[0] == 'S') &&
                 (text[1] == '1' || text[1] == '2') &&
                 length >= 3 && length <= 5;
    for (size_t i = 2; valid && i < length; i++) {
        valid = isdigit((unsigned char)text[i]);
    }
    int angle = valid ? atoi(text + 2) : -1;
    if (angle < 0 || angle > MAX_ANGLE) {
        Serial.println("Ignored. Use stop, go, s1<0~180>, s2<0~180>, r1, r0, g1, g0");
        return;
    }

    Door& door = (text[1] == '1') ? mainDoor : emergencyDoor;
    if (door.command || !attachDoor(door)) {
        Serial.println("Ignored: servo busy or not attached");
        return;
    }
    moveDoor(door, angle);
    Serial.printf("%s target: %d\n", door.name, angle);
}

void finishSerialLine() {
    if (serialLength == 0) {
        return;
    }
    serialLine[serialLength] = '\0';
    serialLength = 0;
    handleSerialCommand(serialLine);
}

void readSerial() {
    while (Serial.available() > 0) {
        char c = Serial.read();
        lastSerialChar = millis();
        if (c == '\n' || c == '\r') {
            finishSerialLine();
        } else if (c != ' ' && serialLength < sizeof(serialLine) - 1) {
            serialLine[serialLength++] = c;
        }
    }
    // 시리얼 모니터가 "줄바꿈 없음"으로 설정된 경우
    if (serialLength > 0 && millis() - lastSerialChar >= SERIAL_IDLE_TIME) {
        finishSerialLine();
    }
}

// ==========================================
// 11. Wi-Fi 및 MQTT 연결 관리
// ==========================================
void connectWiFi() {
    if (WiFi.status() == WL_CONNECTED || millis() - lastWiFiRetry < RETRY_INTERVAL) {
        return;
    }
    lastWiFiRetry = millis();
    logLine("Connecting to Wi-Fi...");
    WiFi.disconnect();
    WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
}

void connectMQTT() {
    if (WiFi.status() != WL_CONNECTED || mqttClient.connected() ||
        millis() - lastMQTTRetry < RETRY_INTERVAL) {
        return;
    }
    lastMQTTRetry = millis();
    if (floor1_sts) {
        Serial.printf("MQTT connecting %s:%d as %s\n", MQTT_HOST, MQTT_PORT, MQTT_CLIENT_ID);
    }
    mqttClient.connect();
}

// 연결 성공과 각 명령 토픽의 구독 승인을 구별해서 출력한다.
uint16_t servoSubscription = 0;
uint16_t ledSubscription = 0;

void onMqttConnect(bool sessionPresent) {
    logLine("MQTT Connected");
    servoSubscription = mqttClient.subscribe(SERVO_COMMAND_TOPIC, 1);
    ledSubscription = mqttClient.subscribe(LED_COMMAND_TOPIC, 1);
    if (!servoSubscription || !ledSubscription) {
        logLine("MQTT subscription request failed");
    }
}

void onMqttSubscribe(uint16_t packetId, uint8_t qos) {
    if (floor1_sts && (packetId == servoSubscription || packetId == ledSubscription)) {
        Serial.printf("MQTT %s %s\n", qos <= 2 ? "subscribed" : "subscription denied",
                      packetId == servoSubscription ? SERVO_COMMAND_TOPIC : LED_COMMAND_TOPIC);
    }
}

void onMqttDisconnect(AsyncMqttClientDisconnectReason reason) {
    if (reason == AsyncMqttClientDisconnectReason::MQTT_MALFORMED_CREDENTIALS ||
        reason == AsyncMqttClientDisconnectReason::MQTT_NOT_AUTHORIZED) {
        logLine("MQTT rejected. Broker must allow anonymous access.");
        return;
    }
    char text[48];
    snprintf(text, sizeof(text), "MQTT Disconnected, reason: %d", static_cast<int>(reason));
    logLine(text);
}

void onMqttMessage(char* topic, char* payload,
                   AsyncMqttClientMessageProperties properties,
                   size_t len, size_t index, size_t total) {
    // TCP에서 분할된 명령은 같은 토픽의 연속된 조각을 모두 받은 뒤에만 처리한다.
    static CommandMessage message;
    static size_t received = 0;
    static size_t expected = 0;
    const bool isServo = strcmp(topic, SERVO_COMMAND_TOPIC) == 0;
    if (index == 0) {
        received = 0;
        expected = total;
        message.isServo = isServo;
    }
    if (properties.retain || (!isServo && strcmp(topic, LED_COMMAND_TOPIC) != 0) ||
        message.isServo != isServo || !len || total >= sizeof(message.text) ||
        total != expected || index != received || index > total || len > total - index) {
        received = 0;
        logLine("Ignored: retained or invalid MQTT packet");
        return;
    }
    memcpy(message.text + index, payload, len);
    received += len;
    if (received < total) {
        return;
    }
    received = 0;
    message.text[total] = '\0';
    if (xQueueSend(commandQueue, &message, 0) != pdTRUE) {
        logLine("Ignored: command queue full");
    }
}

// ==========================================
// 12. 상태 출력 및 이벤트 발행
// ==========================================
int fireSensorForMqtt() {
    return floor1_fire_sensor_detection / 4;   // 0~4095를 백엔드 범위 0~1023으로
}

void report() {
    if (floor1_sts == 0) {
        return;
    }
    Serial.printf("RFID: %s | Main door: %d | Emergency door: %d | Fire: %d (MQTT %d)\n",
                  (door_uid[0] != '\0') ? door_uid : "non tag",
                  floor1_main_door_position, floor1_emergency_door_position,
                  floor1_fire_sensor_detection, fireSensorForMqtt());
}

void publishInfrared() {
    char payload[96];
    snprintf(payload, sizeof(payload), "{\"event_id\":\"ir-%08lx-%lu\",\"value\":%d}",
             (unsigned long)bootId, ++eventCount, fireSensorForMqtt());
    publishEvent(INFRARED_TOPIC, payload);
}

void sendDoorResults() {
    for (DoorCommand& command : doorCommands) {
        if (!command.needsSend) {
            continue;
        }
        if (millis() - command.receivedAt >= ACK_LIFETIME) {
            command.needsSend = false;   // 백엔드가 이미 시간 초과로 처리했다.
            continue;
        }
        char payload[256];
        snprintf(payload, sizeof(payload),
                 "{\"event_id\":\"door-%08lx-%lu\",\"command_id\":\"%s\","
                 "\"door\":\"%s\",\"position\":\"%s\"}",
                 (unsigned long)bootId, command.eventNumber, command.id,
                 command.door, command.result);
        if (publishEvent(DOOR_TOPIC, payload)) {
            command.needsSend = false;
            if (floor1_sts) {
                Serial.printf("Door result queued %s %s command_id=%s\n",
                              command.door, command.result, command.id);
            }
        }
    }
}

// ==========================================
// 13. 초기화
// ==========================================
// 보드가 스스로 재시작하는 원인을 시리얼 모니터에서 구분한다.
const char* resetReason() {
    switch (esp_reset_reason()) {
        case ESP_RST_POWERON:  return "power on";
        case ESP_RST_EXT:      return "EN pin";
        case ESP_RST_SW:       return "software restart";
        case ESP_RST_PANIC:    return "PANIC (firmware crash)";
        case ESP_RST_INT_WDT:
        case ESP_RST_TASK_WDT:
        case ESP_RST_WDT:      return "WATCHDOG (firmware stuck)";
        case ESP_RST_BROWNOUT: return "BROWNOUT (power supply too weak)";
        default:               return "unknown";
    }
}

void setup() {
    Serial.begin(115200);
    Serial.printf("\nReset reason: %s\n", resetReason());

    pinMode(RED_LED_PIN, OUTPUT);
    pinMode(GREEN_LED_PIN, OUTPUT);
    setLed(redLed, 0);
    setLed(greenLed, 0);
    pinMode(FIRE_SENSOR_PIN, INPUT);

    setupDoor(mainDoor, "Main door", "entrance", MAIN_DOOR_PIN, &floor1_main_door_position);
    setupDoor(emergencyDoor, "Emergency door", "emergency", EMERGENCY_DOOR_PIN,
              &floor1_emergency_door_position);

    SPI.begin(RFID_SCK_PIN, RFID_MISO_PIN, RFID_MOSI_PIN, RFID_SS_PIN);
    rfid.PCD_Init();
    byte version = rfid.PCD_ReadRegister(MFRC522::VersionReg);
    Serial.printf("RC522 version: 0x%02X\n", version);   // 정상: 0x91, 0x92 등
    if (version == 0x00 || version == 0xFF) {
        Serial.println("RC522 not found. Check wiring.");
    }

    commandQueue = xQueueCreate(8, sizeof(CommandMessage));
    cardQueue = xQueueCreate(2, sizeof(CardMessage));

    WiFi.mode(WIFI_STA);
    WiFi.setAutoReconnect(false);   // 재접속은 connectWiFi()에서만 처리한다.
    WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
    lastWiFiRetry = millis();
    bootId = esp_random();

    mqttClient.setClientId(MQTT_CLIENT_ID);
    mqttClient.setCleanSession(true);
    mqttClient.setServer(MQTT_HOST, MQTT_PORT);
    mqttClient.onConnect(onMqttConnect);
    mqttClient.onDisconnect(onMqttDisconnect);
    mqttClient.onSubscribe(onMqttSubscribe);
    mqttClient.onMessage(onMqttMessage);
    lastMQTTRetry = millis() - RETRY_INTERVAL;

    // loop()는 코어 1에서 돌기 때문에 카드 읽기는 코어 0에 맡긴다.
    xTaskCreatePinnedToCore(rfidTask, "rfid", 4096, nullptr, 1, nullptr, 0);

    floor1_sts = 1;
    Serial.println("Floor 1 Started");
}

// ==========================================
// 14. 메인 반복 처리 (delay를 쓰지 않는다)
// ==========================================
void loop() {
    connectWiFi();
    connectMQTT();
    readSerial();
    processCommands();

    updateDoor(mainDoor);
    updateDoor(emergencyDoor);
    updateRedLed();
    updateRfid();
    floor1_fire_sensor_detection = analogRead(FIRE_SENSOR_PIN);

    sendDoorResults();
    if (millis() - lastInfrared >= INFRARED_INTERVAL) {
        lastInfrared = millis();
        publishInfrared();
    }
    if (millis() - lastReport >= REPORT_INTERVAL) {
        lastReport = millis();
        report();
    }
}
