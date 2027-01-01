

// ESP32 온습도 및 공기질 센서 데이터 MQTT 전송
// - ESP32에서 센서 데이터를 2초 간격으로 측정하고, JSON 형식으로 변환하여
// Ubuntu PC의 Mosquitto MQTT Broker에 발행(Publish)하도록 구현한다.


#include <Preferences.h>
#include <WiFi.h>              // ESP32 Wi-Fi 네트워크 연결
#include <AsyncMqttClient.h>   // MQTT Broker 연결 및 메시지 발행 및 구독 지원
#include <DHT.h>               // DHT 온습도 센서 측정
#include <AsyncTCP.h>          // 비동기 TCP 연결, AsyncMqttClient의 네트워크 통신 지원


// ==========================================
// 1. 센서 설정
// ==========================================
const int DHT_PIN = 15;  // GPIO35 is input-only; DHT requires bidirectional data.
const int MQ135_PIN = 34;
// MQ-135 AO → 10 kΩ → GPIO34 → 10 kΩ → GND 분압 회로 기준.
// 센서 측정 회로 전압과 실제 분압비에 맞게 수정 후 다시 보정한다.
constexpr float MQ135_SUPPLY_MV = 5000.0f;
constexpr float MQ135_DIVIDER = 0.5f;
Preferences calibration;
float referenceRatio = NAN;
float referencePpm = NAN;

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


// 고정된 부하 저항에서 Rs/RL = Vc/Vout - 1.
// 예열 후 기준 CO2 측정기 값을 시리얼 모니터에 입력한다 (예: CAL 420 + Enter).
void handleCalibration() {
    static String line;
    while (Serial.available()) {
        char c = Serial.read();
        if (c != '\n' && c != '\r') {
            if (line.length() < 64) line += c;
            continue;
        }
        if (line.isEmpty()) continue;
        float ppm;
        char extra;
        int fields = sscanf(line.c_str(), "CAL %f %c", &ppm, &extra);
        line = "";
        if (fields != 1 || !isfinite(ppm) || ppm <= 0) {
            Serial.println("Usage: CAL <reference ppm>");
            continue;
        }
        float mv = 0;
        for (int i = 0; i < 32; ++i) mv += analogReadMilliVolts(MQ135_PIN);
        mv /= 32;
        if (mv < 150 || mv >= 3100 || mv >= MQ135_SUPPLY_MV * MQ135_DIVIDER) {
            Serial.println("Calibration failed: check MQ-135 voltage");
            continue;
        }
        float values[] = {MQ135_SUPPLY_MV * MQ135_DIVIDER / mv - 1, ppm};
        if (calibration.putBytes("reference", values, sizeof(values)) != sizeof(values)) {
            Serial.println("Calibration save failed");
            continue;
        }
        referenceRatio = values[0];
        referencePpm = ppm;
        Serial.printf("Calibration saved: %.1f ppm at %.1f mV\n", ppm, mv);
    }
}

// GeorgK/MQ135 CO2 곡선을 기준점에 맞춰 정규화한다. 다른 가스에도 반응한다.
float estimateCO2(float mv) {
    if (mv < 150 || mv >= 3100 || mv >= MQ135_SUPPLY_MV * MQ135_DIVIDER ||
        !(referenceRatio > 0 && referencePpm > 0)) return NAN;
    float ratio = MQ135_SUPPLY_MV * MQ135_DIVIDER / mv - 1;
    return referencePpm * powf(referenceRatio / ratio, 2.769034857f);
}

// ==========================================
// 7. MQTT 메시지 발행
// ==========================================
void publishSensorData(float temperature, float humidity, int airQualityRaw, float ppm) {
    char ppmJson[48] = "null";
    if (isfinite(ppm)) snprintf(ppmJson, sizeof(ppmJson), "%.2f", ppm);

    char payload[256];

    // JSON 데이터 생성
    snprintf(
        payload,
        sizeof(payload),
        "{\"device_id\":\"esp32-001\","
        "\"temperature\":%.2f,"
        "\"humidity\":%.2f,"
        "\"air_quality_raw\":%d,\"co2_ppm_estimate\":%s}",
        temperature,
        humidity,
        airQualityRaw,
        ppmJson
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
// 8. 센서 측정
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

    int airQualityRaw = analogRead(MQ135_PIN);
    Serial.printf("MQ-135 raw: %d\n", airQualityRaw);

    float mv = analogReadMilliVolts(MQ135_PIN);
    float ppm = estimateCO2(mv);
    if (isfinite(ppm)) Serial.printf("Estimated CO2: %.2f ppm\n", ppm);
    else Serial.printf("MQ-135: %.0f mV, check voltage and calibration\n", mv);

    // 측정 데이터 MQTT 전송
    publishSensorData(temperature, humidity, airQualityRaw, ppm);
}



// ==========================================
// 9. 초기화
// ==========================================
void setup() {
    Serial.begin(115200);

    // 온습도 센서 초기화
    dht.begin();

    pinMode(MQ135_PIN, INPUT);
    analogReadResolution(12);
    analogSetPinAttenuation(MQ135_PIN, ADC_11db);
    float values[2];
    if (calibration.begin("mq135", false) &&
        calibration.getBytesLength("reference") == sizeof(values) &&
        calibration.getBytes("reference", values, sizeof(values)) == sizeof(values)) {
        referenceRatio = values[0];
        referencePpm = values[1];
    } else {
        Serial.println("MQ-135 needs calibration: CAL <reference ppm>");
    }

    // Wi-Fi 초기화 및 접속
    WiFi.mode(WIFI_STA);
    WiFi.setAutoReconnect(false);  // 재접속은 connectWiFi()에서만 처리한다.
    WiFi.onEvent(onWiFiDisconnected, ARDUINO_EVENT_WIFI_STA_DISCONNECTED);
    WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
    lastWiFiRetry = millis();

    // MQTT Client ID 설정
    mqttClient.setClientId(MQTT_CLIENT_ID);
    mqttClient.setServer(MQTT_HOST, MQTT_PORT);
    //mqttClient.setCredentials("esp32-user", "1111");
    mqttClient.onConnect(onMqttConnect);
    mqttClient.onDisconnect(onMqttDisconnect);
    lastMQTTRetry = millis() - RETRY_INTERVAL;

    Serial.println("Smart Building Sensor Started");
}

// ==========================================
// 10. 메인 반복 처리
// ==========================================
void loop() {
    handleCalibration();

    // Wi-Fi 연결 관리
    connectWiFi();

    // MQTT 연결 관리
    connectMQTT();

    // 2초 간격으로 센서 측정
    unsigned long currentTime = millis();

    if (currentTime - lastReadTime >= READ_INTERVAL) {

        lastReadTime = currentTime;

        readSensor();
    }
}
