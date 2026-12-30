""" 환경 변수 관리 및 MQTT, InfluxDB 설정 """

import os
from dotenv import load_dotenv

load_dotenv()

# MQTT 설정
MQTT_HOST = os.getenv("MQTT_HOST", "192.168.0.13")
MQTT_PORT = int(os.getenv("MQTT_PORT", "1883"))

MQTT_USERNAME = os.getenv("MQTT_USERNAME")
MQTT_PASSWORD = os.getenv("MQTT_PASSWORD")
MQTT_CLIENT_ID = os.getenv("MQTT_CLIENT_ID")
MQTT_TOPIC = os.getenv("MQTT_TOPIC")

# MySQL 설정
MYSQL_HOST = os.getenv("MYSQL_HOST", "127.0.0.1")
MYSQL_PORT = int(os.getenv("MYSQL_PORT", "3306"))
MYSQL_DATABASE = os.getenv("MYSQL_DATABASE", "test_db")
MYSQL_USER = os.getenv("MYSQL_USER")
MYSQL_PASSWORD = os.getenv("MYSQL_PASSWORD")

# InfluxDB 설정
INFLUX_URL = os.getenv("INFLUX_URL")
INFLUX_TOKEN = os.getenv("INFLUX_TOKEN")
INFLUX_ORG = os.getenv("INFLUX_ORG")
INFLUX_BUCKET = os.getenv("INFLUX_BUCKET")

# React 개발 서버 및 배포 환경의 허용 Origin
CORS_ORIGINS = [
    origin.strip()
    for origin in os.getenv("CORS_ORIGINS", "http://localhost:5173").split(",")
    if origin.strip()
]


def validate_config():
    required = {
        "MQTT_HOST": MQTT_HOST,
        "MQTT_TOPIC": MQTT_TOPIC,
        "INFLUX_URL": INFLUX_URL,
        "INFLUX_TOKEN": INFLUX_TOKEN,
        "INFLUX_ORG": INFLUX_ORG,
        "INFLUX_BUCKET": INFLUX_BUCKET,
        "MYSQL_HOST": MYSQL_HOST,
        "MYSQL_DATABASE": MYSQL_DATABASE,
        "MYSQL_USER": MYSQL_USER,
        "MYSQL_PASSWORD": MYSQL_PASSWORD,
    }
    missing = [name for name, value in required.items() if not value or not value.strip()]
    if missing:
        raise ValueError(f"Missing required configuration: {', '.join(missing)}")

    if not 1 <= MQTT_PORT <= 65535:
        raise ValueError("MQTT_PORT must be between 1 and 65535")

    if not 1 <= MYSQL_PORT <= 65535:
        raise ValueError("MYSQL_PORT must be between 1 and 65535")
