import { doorNames } from '../door/door.js';
import { recordInfrared } from '../fire/fire.js';

export const initialState = { phase: 'connecting', snapshot: null, events: [], infrared: [] };

// 이력과 실시간 이벤트를 합치고, 이미 받은 이벤트는 한 번만 남긴다.
export function mergeEvents(current, incoming) {
  const events = new Map();
  for (const event of [...current, ...incoming]) {
    events.set(event.id ?? [event.type, event.at, event.command_id].join('/'), event);
  }
  return [...events.values()].sort((a, b) => b.at - a.at || b.id - a.id).slice(0, 100);
}

export function applyFrame(state, { type, data }) {
  switch (type) {
    case 'snapshot':
    case 'state': return { ...state, phase: 'live', snapshot: data };
    case 'closed': return { ...state, phase: 'closed', snapshot: null };
    case 'event': return { ...state, events: mergeEvents(state.events, [data]) };
    case 'infrared': return state.snapshot ? {
      ...state, snapshot: { ...state.snapshot, infrared: data }, infrared: recordInfrared(state.infrared, [data]),
    } : state;
    default: return state;
  }
}

export const isOnline = state => state.phase === 'live' && state.snapshot.mqtt_connected;

// 화면 위쪽에 연결 상태와 진행 중인 문 동작을 한 줄로 보여 준다.
export function statusText(state) {
  if (state.phase === 'connecting') return '1층 서버 연결 중';
  if (state.phase === 'closed') return '1층 서버 연결 끊김';
  if (!state.snapshot.mqtt_connected) return 'MQTT 브로커 연결 끊김';
  for (const [key, name] of Object.entries(doorNames)) {
    const pending = state.snapshot.doors[key].pending;
    if (pending) return name + (pending.action === 'open' ? ' 열림 확인 중' : ' 닫힘 확인 중');
  }
  return state.snapshot.infrared.fresh ? '1층 장치 연결됨' : 'ESP32 신호 없음';
}
