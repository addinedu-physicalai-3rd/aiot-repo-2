// 이 파일을 elevator_config.h 로 복사한 뒤 실제 값을 넣는다. elevator_config.h 는 저장소에 올라가지 않는다.
#pragma once
#define DEVICE_ID "esp32-elevator"               // 다른 ESP32와 겹치면 안 된다

const char *WIFI_SSID = "***";                   // 2.4GHz 만 된다
const char *WIFI_PASSWORD = "***";

const char *MQTT_HOST = "192.168.0.13";          // MQTT 브로커 PC 주소
const int MQTT_PORT = 1883;
const char *MQTT_USERNAME = "";                  // 브로커가 계정을 요구할 때만 넣는다
const char *MQTT_PASSWORD = "";
const char *MQTT_CLIENT_ID = DEVICE_ID;

const char *TOPIC_STATUS = "smart-building/telemetry/elevator/" DEVICE_ID;
const char *TOPIC_EVENT = "smart-building/event/elevator/" DEVICE_ID;
const char *TOPIC_ONLINE = "smart-building/online/elevator/" DEVICE_ID;
const char *TOPIC_COMMAND = "smart-building/command/elevator/" DEVICE_ID;
