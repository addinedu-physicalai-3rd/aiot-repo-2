// 환경 및 환기 제어를 위한 메인 코드

// ESP32 온습도 센서 데이터 MQTT 전송
// - ESP32에서 온습도를 2초 간격으로 측정하고, 측정한 데이터를 JSON 형식으로 변환하여 
// Ubuntu PC의 Mosquitto MQTT Broker에 발행(Publish)하도록 구현한다.

#include <WiFi.h>              // ESP32 Wi-Fi 네트워크 연결
#include <AsyncMqttClient.h>   // MQTT Broker 연결 및 메시지 발행 및 구독 지원
#include <DHT.h>               // DHT 온습도 센서 측정
#include <AsyncTCP.h>          // 비동기 TCP 연결, AsyncMqttClient의 네트워크 통신 지원


// ==========================================
// 1. 온습도 센서 설정
// ==========================================
const int DHT_PIN = 15;  // GPIO35 is input-only; DHT requires bidirectional data.
// 온습도 센서 종류
#define DHT_TYPE DHT11 

// 온습도센서 객체 생성
DHT dht(DHT_PIN, DHT_TYPE);


// ==========================================
// 2. Wi-Fi 접속 정보
// ==========================================
// ESP32 supports 2.4 GHz Wi-Fi only. Replace these placeholders locally.
const char* WIFI_SSID = "addinedu_201class_2-2.4G";
const char* WIFI_PASSWORD = "201class2!";


// ==========================================
// 3. MQTT Broker 접속 정보
// ==========================================
const char* MQTT_HOST = "192.168.0.13";  // port mapping
const int MQTT_PORT = 1883;


// MQTT Broker에 접속하는 ESP32 장치별로 고유한 클라이언트 ID를 설정한다. 
#define DEVICE_ID "esp32-001"

const char* MQTT_CLIENT_ID = DEVICE_ID;

// smart-building/telemetry/{measurement}/{device_id}
// influxdb Database에 맞게 토픽 경로를 설정한다.
const char* MQTT_TOPIC =
    "smart-building/telemetry/environment/" DEVICE_ID;


// 네트워크 및 MQTT 객체 생성
AsyncMqttClient mqttClient  ;



// ==========================================
// 4. 시간 설정
// ==========================================
const unsigned long READ_INTERVAL = 2000;    // 센서 데이터 측정 주기
const unsigned long RETRY_INTERVAL = 5000;   // Wi-Fi 및 MQTT 재접속 주기

unsigned long lastReadTime = 0;
unsigned long lastWiFiRetry = 0;
unsigned long lastMQTTRetry = 0;


// ==========================================
// 5. Wi-Fi 연결 관리
// ==========================================
void connectWiFi() {
    if (WiFi.status() == WL_CONNECTED) {
        return;
    }

    if (millis() - lastWiFiRetry < RETRY_INTERVAL) {
        return;
    }

    lastWiFiRetry = millis();

    Serial.println("Connecting to Wi-Fi...");
    // 이전 접속 시도를 정리한 뒤 다시 시작한다.
    WiFi.disconnect();
    WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
}

// 주요 reason: 201=AP를 찾지 못함, 15 또는 202=비밀번호/인증 실패
void onWiFiDisconnected(WiFiEvent_t event, WiFiEventInfo_t info) {
    Serial.printf("Wi-Fi Disconnected, reason: %d\n",
                  info.wifi_sta_disconnected.reason);
}


// ==========================================
// 6. MQTT Broker 연결 관리
// ==========================================
void connectMQTT() {
    if (WiFi.status() != WL_CONNECTED) {
        return;
    }

    if (mqttClient.connected()) {
        return;
    }

    if (millis() - lastMQTTRetry < RETRY_INTERVAL) {
        return;
    }

    lastMQTTRetry = millis();

    Serial.println("Connecting to MQTT Broker...");

    mqttClient.connect();
}


void onMqttConnect(bool sessionPresent) {
    Serial.println("MQTT Connected");
}

// reason: 0=TCP 연결 실패/끊김, 2=Client ID 거부, 3=브로커 사용 불가,
//         4=계정 형식 오류, 5=인증 거부
void onMqttDisconnect(AsyncMqttClientDisconnectReason reason) {
    Serial.printf("MQTT Disconnected, reason: %d\n", static_cast<int>(reason));
}


// ==========================================
// 7. MQTT 메시지 발행
// ==========================================
void publishSensorData(float temperature, float humidity) {

    char payload[256];

    // JSON 데이터 생성
    snprintf(
        payload,
        sizeof(payload),
        "{\"device_id\":\"esp32-001\","
        "\"temperature\":%.2f,"
        "\"humidity\":%.2f}",
        temperature,
        humidity
    );

    // MQTT Broker 연결 확인
    if (!mqttClient.connected()) {
        Serial.println("MQTT Not Connected");
        return;
    }

    // MQTT 메시지 전송
    if (mqttClient.publish(MQTT_TOPIC, 0, false, payload) > 0) {
        Serial.println("MQTT Published:");
        Serial.println(payload);
    } else {
        Serial.println("MQTT Publish Failed");
    }
}

// ==========================================
// 8. 온습도 측정
// ==========================================
void readSensor() {

    float temperature = dht.readTemperature();
    float humidity = dht.readHumidity();

    // 센서 측정 오류 확인
    if (isnan(temperature) || isnan(humidity)) {
        Serial.println("Sensor Read Failed");
        return;
    }

    Serial.print("Temperature: ");
    Serial.print(temperature);
    Serial.println(" C");

    Serial.print("Humidity: ");
    Serial.print(humidity);
    Serial.println(" %");

    // 측정 데이터 MQTT 전송
    publishSensorData(temperature, humidity);
}



// ==========================================
// 9. 초기화
// ==========================================
void setup() {
    Serial.begin(115200);

    // 온습도 센서 초기화
    dht.begin();

    // Wi-Fi 초기화 및 접속
    WiFi.mode(WIFI_STA);
    WiFi.setAutoReconnect(false);  // 재접속은 connectWiFi()에서만 처리한다.
    WiFi.onEvent(onWiFiDisconnected, ARDUINO_EVENT_WIFI_STA_DISCONNECTED);
    WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
    lastWiFiRetry = millis();

    // MQTT Client ID 설정
    mqttClient.setClientId(MQTT_CLIENT_ID);
    mqttClient.setServer(MQTT_HOST, MQTT_PORT);
    mqttClient.onConnect(onMqttConnect);
    mqttClient.onDisconnect(onMqttDisconnect);
    lastMQTTRetry = millis() - RETRY_INTERVAL;

    Serial.println("Smart Building Sensor Started");
}

// ==========================================
// 10. 메인 반복 처리
// ==========================================
void loop() {

    // Wi-Fi 연결 관리
    connectWiFi();

    // MQTT 연결 관리
    connectMQTT();

    // 2초 간격으로 온습도 측정
    unsigned long currentTime = millis();

    if (currentTime - lastReadTime >= READ_INTERVAL) {

        lastReadTime = currentTime;

        readSensor();
    }
}