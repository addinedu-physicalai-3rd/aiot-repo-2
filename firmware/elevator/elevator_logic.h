// 엘리베이터 동작 규칙 (핀, 와이파이와 무관한 부분)
// 층 번호는 1, 2 를 쓴다.
#pragma once
#include <string.h>

const int FLOORS = 2;

// ---------- 모형에 맞춰 고칠 값 ----------
const float FLOOR_MM = 103.0;               // 층 높이. 추정값이므로 모형을 잰 뒤 고친다
const float DRUM_MM = 30.0;                 // 줄 감개 지름
const unsigned long DOOR_MOVE_MS = 700;     // 문이 움직이는 시간
const unsigned long DOOR_HOLD_MS = 3000;    // 평소 문을 열어 두는 시간
const unsigned long EMPTY_MS = 3000;        // 비상 때 이 시간 동안 사람이 없으면 문을 닫는다
const unsigned long BLINK_MS = 400;         // 빨강 LED 깜박임 간격

const int BOTTOM_COUNT = 5;                 // 바닥 버튼은 연속 5번 읽혀야 눌린 것으로 본다 (잡음 막기)

const float STEPS_PER_TURN = 4096.0;        // 28BYJ-48 하프스텝 한 바퀴
const long FLOOR_STEPS = (long)(FLOOR_MM / (3.14159265 * DRUM_MM) * STEPS_PER_TURN + 0.5);
const long SLACK_STEPS = FLOOR_STEPS / 10;  // 1층 바닥 버튼을 찾을 때 더 내려가 보는 여유

enum Motion { HOMING, STOPPED, GOING_UP, GOING_DOWN, FAULT };
enum Door { DOOR_CLOSED, DOOR_OPENING, DOOR_OPEN, DOOR_CLOSING };

struct Elevator {
  long pos = 0;                 // 현재 위치. 1층 바닥이 0
  long homingSteps = 0;
  int bottomCount = 0;
  Motion motion = HOMING;       // 전원을 켜면 먼저 1층을 찾는다
  int targetFloor = 1;
  Door door = DOOR_CLOSED;
  int doorFloor = 1;            // 문이 움직이는 층
  unsigned long doorTime = 0;
  int doorOrder = 0;            // 서버의 문 명령. 0 없음, 1 열어 두기, 2 닫아 두기(비상 때)
  int moveOrder = 0;            // 비상 때 서버가 정해 준 층. 0 없음
  bool held = false;            // 서버가 멈추라고 한 상태
  bool call[FLOORS + 1] = {false, false, false};
  bool emergency = false;
  bool fire[FLOORS + 1] = {false, false, false};
  bool personInside = false;
  bool personSeen = false;
  unsigned long personTime = 0;
};

long floorPos(int floor) { return (floor - 1) * FLOOR_STEPS; }

bool isMoving(const Elevator &e) {
  return e.motion == GOING_UP || e.motion == GOING_DOWN;
}

// 가장 가까운 층
int nearestFloor(const Elevator &e) {
  if (e.pos * 2 == FLOOR_STEPS) return e.targetFloor;   // 정확히 가운데면 가던 쪽
  return (e.pos * 2 > FLOOR_STEPS) ? 2 : 1;
}

// 층에 정확히 서 있는가
bool atFloor(const Elevator &e) {
  return e.motion == STOPPED && e.pos == floorPos(nearestFloor(e));
}

// ---------- 문: 엘리베이터가 서 있는 층에서만 움직인다 ----------
bool openDoor(Elevator &e, unsigned long now) {
  if (!atFloor(e)) return false;
  if (e.door == DOOR_OPEN) { e.doorTime = now; return true; }
  if (e.door == DOOR_OPENING) return true;
  e.doorFloor = nearestFloor(e);
  e.door = DOOR_OPENING;
  e.doorTime = now;
  return true;
}

void closeDoor(Elevator &e, unsigned long now) {
  if (e.door == DOOR_CLOSED || e.door == DOOR_CLOSING) return;
  e.door = DOOR_CLOSING;
  e.doorTime = now;
}

void moveTo(Elevator &e, int floor) {
  e.targetFloor = floor;
  if (e.pos < floorPos(floor)) e.motion = GOING_UP;
  else if (e.pos > floorPos(floor)) e.motion = GOING_DOWN;
  else e.motion = STOPPED;
}

// ---------- 비상 때 설 층 ----------
// 서버가 층을 정해 주면 그 층, 불난 층을 알면 불이 없는 층,
// 모르면 가던 방향의 가장 가까운 층
int emergencyFloor(const Elevator &e) {
  if (e.moveOrder != 0) return e.moveOrder;
  if (e.fire[1] && !e.fire[2]) return 2;
  if (e.fire[2] && !e.fire[1]) return 1;
  if (isMoving(e)) return e.targetFloor;   // 2층 건물이라 가던 방향의 다음 층이 곧 목적지다
  return nearestFloor(e);
}

void startEmergency(Elevator &e, int fireFloor) {
  bool newPlace = fireFloor >= 1 && fireFloor <= FLOORS && !e.fire[fireFloor];
  if (e.emergency && !newPlace) return;    // 같은 신호가 되풀이되면 서버 조작을 지우지 않는다
  e.emergency = true;
  e.held = false;
  e.doorOrder = 0;
  e.moveOrder = 0;
  for (int f = 1; f <= FLOORS; f++) e.call[f] = false;
  if (newPlace) e.fire[fireFloor] = true;
  if (isMoving(e)) moveTo(e, emergencyFloor(e));
}

void clearEmergency(Elevator &e, unsigned long now) {
  e.emergency = false;
  e.doorOrder = 0;
  e.moveOrder = 0;
  for (int f = 1; f <= FLOORS; f++) e.fire[f] = false;
  e.doorTime = now;      // 문이 열려 있었다면 평소처럼 잠시 뒤 닫힌다
}

// ---------- 서버 명령. 잘되면 "ok", 거절하면 이유를 돌려준다 ----------
const char *applyCommand(Elevator &e, const char *cmd, int floor, unsigned long now) {
  if (strcmp(cmd, "emergency") == 0) { startEmergency(e, floor); return "ok"; }
  if (strcmp(cmd, "clear") == 0) { clearEmergency(e, now); return "ok"; }
  if (strcmp(cmd, "home") == 0) {
    if (e.door != DOOR_CLOSED) return "door_not_closed";
    e.held = false;
    e.homingSteps = 0;
    e.motion = HOMING;
    return "ok";
  }
  if (strcmp(cmd, "stop") == 0) { e.held = true; return "ok"; }
  if (strcmp(cmd, "resume") == 0) { e.held = false; return "ok"; }
  if (e.motion == FAULT) return "fault";

  // call: 층 버튼의 호출. move: 서버의 강제 이동 (비상 중에도 된다)
  if (strcmp(cmd, "call") == 0 || strcmp(cmd, "move") == 0) {
    if (floor < 1 || floor > FLOORS) return "bad_floor";
    if (e.emergency && strcmp(cmd, "call") == 0) return "emergency";
    e.doorOrder = 0;
    if (e.emergency) {
      e.moveOrder = floor;
      if (isMoving(e)) moveTo(e, floor);
    } else {
      e.call[floor] = true;
    }
    return "ok";
  }
  if (strcmp(cmd, "door_open") == 0) {
    if (!openDoor(e, now)) return "not_at_floor";
    e.doorOrder = 1;
    return "ok";
  }
  if (strcmp(cmd, "door_close") == 0) {
    e.doorOrder = e.emergency ? 2 : 0;
    closeDoor(e, now);
    return "ok";
  }
  return "unknown_command";
}

// ---------- 서버와 끊긴 순간. 서버가 걸어 둔 정지와 문 명령을 풀어 혼자 움직이게 한다 ----------
void serverLost(Elevator &e, unsigned long now) {
  e.held = false;
  e.doorOrder = 0;
  e.doorTime = now;
}

// ---------- 모터 한 스텝. 돌려줄 값: 1 위로, -1 아래로, 0 정지 ----------
int stepMotor(Elevator &e, bool bottomRead) {
  if (!bottomRead) e.bottomCount = 0;
  else if (e.bottomCount < BOTTOM_COUNT) e.bottomCount++;
  bool bottomPressed = e.bottomCount >= BOTTOM_COUNT;

  if (e.held) return 0;

  if (e.motion == HOMING) {
    if (bottomPressed) { e.pos = 0; e.targetFloor = 1; e.motion = STOPPED; return 0; }
    e.homingSteps++;
    if (e.homingSteps > FLOOR_STEPS + 2 * SLACK_STEPS) { e.motion = FAULT; return 0; }
    return -1;
  }
  if (e.motion == GOING_UP) {
    e.pos++;
    if (e.pos >= floorPos(e.targetFloor)) e.motion = STOPPED;
    return 1;
  }
  if (e.motion == GOING_DOWN) {
    if (e.targetFloor == 1) {              // 1층은 바닥 버튼이 눌려야 도착
      if (bottomPressed) {
        // 1층 근처가 아닌데 눌리면 위치를 믿을 수 없으니 멈춘다. home 명령으로 다시 찾는다
        if (e.pos > SLACK_STEPS) { e.motion = FAULT; return 0; }
        e.pos = 0;
        e.motion = STOPPED;
        return 0;
      }
      if (e.pos <= -SLACK_STEPS) { e.motion = FAULT; return 0; }
      e.pos--;
      return -1;
    }
    e.pos--;
    if (e.pos <= floorPos(e.targetFloor)) e.motion = STOPPED;
    return -1;
  }
  return 0;
}

// ---------- loop 마다 부르는 판단 ----------
void updateElevator(Elevator &e, unsigned long now, bool sensor) {
  // 센서가 잠깐 끊겨도 EMPTY_MS 동안은 사람이 있는 것으로 본다
  if (sensor) { e.personSeen = true; e.personTime = now; }
  if (e.personSeen && now - e.personTime >= EMPTY_MS) e.personSeen = false;
  e.personInside = e.personSeen;

  // 문 움직임이 끝났는지
  if (e.door == DOOR_OPENING && now - e.doorTime >= DOOR_MOVE_MS) { e.door = DOOR_OPEN; e.doorTime = now; }
  if (e.door == DOOR_CLOSING && now - e.doorTime >= DOOR_MOVE_MS) e.door = DOOR_CLOSED;

  if (e.motion != STOPPED) return;         // 이동, 1층 찾기, 고장 중에는 아래 판단을 하지 않는다

  if (e.held) return;                      // 서버가 멈추라고 했다

  if (e.emergency) {
    int goal = emergencyFloor(e);
    if (e.pos != floorPos(goal)) {         // 층 사이에 있거나 불난 층에 있다
      if (e.door == DOOR_CLOSED) moveTo(e, goal);
      else closeDoor(e, now);
      return;
    }
    bool open = e.personInside;            // 안에 사람이 있으면 열고, 없으면 닫는다
    if (e.doorOrder == 1) open = true;     // 서버가 명령하면 그대로 따른다
    if (e.doorOrder == 2) open = false;
    if (open) openDoor(e, now);
    else closeDoor(e, now);
    return;
  }

  int here = nearestFloor(e);
  int other = (here == 1) ? 2 : 1;

  if (e.call[here]) {                      // 지금 있는 층에서 부르면 문만 연다
    e.call[here] = false;
    openDoor(e, now);
    return;
  }
  if (e.door == DOOR_OPEN && e.doorOrder != 1 && now - e.doorTime >= DOOR_HOLD_MS) closeDoor(e, now);
  if (e.door == DOOR_CLOSED && e.call[other]) moveTo(e, other);
}

// ---------- 표시 ----------
// 빨강: 층에 서 있으면 그 층이 켜져 있고, 층 사이에서는 깜박인다.
// 중간을 지나기 전에는 떠난 층, 지난 뒤에는 다가가는 층이 깜박인다
bool redOn(const Elevator &e, int floor, unsigned long now) {
  if (e.motion == HOMING || e.motion == FAULT) return false;
  if (floor != nearestFloor(e)) return false;
  if (atFloor(e)) return true;
  return (now / BLINK_MS) % 2 == 0;
}

// 녹색: 부른 층이 도착할 때까지 켜져 있다
bool greenOn(const Elevator &e, int floor) { return e.call[floor]; }

// 서보: 엘리베이터가 있는 층의 문만 열린다
bool doorShouldBeOpen(const Elevator &e, int floor) {
  if (floor != e.doorFloor) return false;
  return e.door == DOOR_OPENING || e.door == DOOR_OPEN;
}

// 정지 명령과 상관없이 하던 이동
const char *driveName(const Elevator &e) {
  if (e.motion == FAULT) return "fault";
  if (e.motion == HOMING) return "homing";
  if (e.motion == GOING_UP) return "up";
  if (e.motion == GOING_DOWN) return "down";
  return "stop";
}

const char *motionName(const Elevator &e) {
  if (e.held && e.motion != FAULT) return "held";
  return driveName(e);
}

const char *doorName(const Elevator &e) {
  if (e.door == DOOR_OPENING) return "opening";
  if (e.door == DOOR_OPEN) return "open";
  if (e.door == DOOR_CLOSING) return "closing";
  return "closed";
}
