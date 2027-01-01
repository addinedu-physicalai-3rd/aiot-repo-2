// 실물이 없을 때 화면을 보여 주는 가상 엘리베이터. 규칙은 firmware/elevator/elevator_logic.h 와 같다.
// 실물이 연결되면 쓰지 않는다.
const TRAVEL = 6700, DOOR_MOVE = 700, DOOR_HOLD = 3000, EMPTY = 3000;

const e = {
  pos: 0, motion: 'stop', target: 1, held: false,
  door: 'closed', doorTime: 0, doorOrder: 0, moveOrder: 0,
  call: { 1: false, 2: false }, emergency: false, fires: new Set(),
  hand: false, person: false, personTime: 0, mode: 'auto', log: []
};
const near = () => e.pos === 0.5 ? e.target : e.pos > 0.5 ? 2 : 1;
const atFloor = () => e.motion === 'stop' && (e.pos === 0 || e.pos === 1);
const moving = () => e.motion === 'up' || e.motion === 'down';
const note = text => { e.log = [{ time: new Date().toLocaleTimeString('ko-KR', { hour12: false }), text }, ...e.log].slice(0, 100); };

function moveTo(floor) {
  e.target = floor;
  e.motion = e.pos < floor - 1 ? 'up' : e.pos > floor - 1 ? 'down' : 'stop';
}
function openDoor(now) {
  if (!atFloor()) return false;
  if (e.door === 'open') e.doorTime = now;
  else if (e.door !== 'opening') { e.door = 'opening'; e.doorTime = now; }
  return true;
}
function closeDoor(now) {
  if (e.door === 'closed' || e.door === 'closing') return;
  e.door = 'closing'; e.doorTime = now;
}
function safeFloor() {
  if (e.moveOrder) return e.moveOrder;
  if (e.fires.has(1) !== e.fires.has(2)) return e.fires.has(1) ? 2 : 1;
  return moving() ? e.target : near();
}
function startEmergency(floor) {
  const news = floor > 0 && !e.fires.has(floor);
  if (e.emergency && !news) return;
  Object.assign(e, { emergency: true, held: false, doorOrder: 0, moveOrder: 0, call: { 1: false, 2: false } });
  if (news) e.fires.add(floor);
  if (moving()) moveTo(safeFloor());
}

// 버튼, 화재 신호, 관리자 명령을 처리하고 거절하면 이유를 돌려준다.
export function demoCommand(cmd, floor = 0) {
  const now = Date.now();
  if (cmd === 'mode') { e.mode = floor; return ''; }
  if (cmd === 'hand') { e.hand = floor; return ''; }
  if (cmd === 'clear' && e.fires.size) return '화재 중입니다. 화재 서버가 해제해야 합니다';
  note(({ call: '층 버튼', fire: '화재 서버', fireEnd: '화재 서버' }[cmd] || '관리자') + ' → ' + cmd + (floor ? ' ' + floor + '층' : ''));
  switch (cmd) {
    case 'fire': startEmergency(floor); break;
    case 'emergency': startEmergency(0); break;
    case 'fireEnd':
    case 'clear':
      Object.assign(e, { emergency: false, doorOrder: 0, moveOrder: 0, doorTime: now });
      e.fires.clear();
      break;
    case 'stop': e.held = true; break;
    case 'resume': e.held = false; break;
    case 'home': if (e.door !== 'closed') return '문이 닫힌 뒤에 할 수 있습니다'; e.held = false; e.motion = 'homing'; e.target = 1; break;
    case 'call':
      if (e.emergency) return '비상 중에는 층 버튼을 받지 않습니다';
      if (e.mode === 'manual') return '수동 모드라 층 버튼을 무시합니다';
      e.doorOrder = 0; e.call[floor] = true;
      break;
    case 'move':
      e.doorOrder = 0;
      if (!e.emergency) e.call[floor] = true;
      else { e.moveOrder = floor; if (moving()) moveTo(floor); }
      break;
    case 'door_open': if (!openDoor(now)) return '층에 서 있을 때만 문을 열 수 있습니다'; e.doorOrder = 1; break;
    case 'door_close': e.doorOrder = e.emergency ? 2 : 0; closeDoor(now); break;
  }
  return '';
}

export function demoStep(elapsed) {
  const now = Date.now();
  if (e.hand) { e.person = true; e.personTime = now; }
  else if (now - e.personTime >= EMPTY) e.person = false;
  if (e.motion !== 'stop' && !e.held) {
    const goal = e.target - 1, step = Math.min(elapsed / TRAVEL, Math.abs(goal - e.pos));
    e.pos += e.motion === 'up' ? step : -step;
    if (Math.abs(goal - e.pos) < 1e-6) { e.pos = goal; e.motion = 'stop'; }
  }
  if (e.door === 'opening' && now - e.doorTime >= DOOR_MOVE) { e.door = 'open'; e.doorTime = now; }
  if (e.door === 'closing' && now - e.doorTime >= DOOR_MOVE) e.door = 'closed';
  if (e.motion === 'stop' && !e.held) decide(now);
  return snapshot();
}
function decide(now) {
  if (e.emergency) {
    const goal = safeFloor();
    if (e.pos !== goal - 1) { if (e.door === 'closed') moveTo(goal); else closeDoor(now); return; }
    if (e.doorOrder === 1 || (e.doorOrder !== 2 && e.person)) openDoor(now); else closeDoor(now);
    return;
  }
  const here = near(), other = 3 - here;
  if (e.call[here]) { e.call[here] = false; openDoor(now); return; }
  if (e.door === 'open' && e.doorOrder !== 1 && now - e.doorTime >= DOOR_HOLD) closeDoor(now);
  if (e.door === 'closed' && e.call[other]) moveTo(other);
}
// 서버의 /api/elevator/status 와 같은 모양
function snapshot() {
  return { online: true, demo: true, mode: e.mode, fires: [...e.fires].sort(), hand: e.hand, log: e.log, status: {
    floor: near(), target: e.target, at_floor: atFloor(), motion: e.held ? 'held' : e.motion, drive: e.motion, travel_ms: TRAVEL, door: e.door,
    emergency: e.emergency, person: e.person, call1: e.call[1], call2: e.call[2]
  } };
}
