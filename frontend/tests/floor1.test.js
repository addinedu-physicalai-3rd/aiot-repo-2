import test from 'node:test';
import assert from 'node:assert/strict';
import { doorFailure, doorRequest, doorValues } from '../src/features/floor1/door/door.js';
import { chartSegments, fireRequest, fireValues, recordInfrared } from '../src/features/floor1/fire/fire.js';
import { accessValue, cardChanges, mergeCards } from '../src/features/floor1/rfid/cards.js';
import { createReader } from '../src/features/floor1/rfid/reader.js';
import { applyFrame, initialState, isOnline, mergeEvents, statusText } from '../src/features/floor1/server/state.js';

const infrared = { at: 60000, value: 0, threshold: 650, fresh: true };
const door = (position, action) => ({ position, pending: action ? { action } : null, led_command: null });
const snapshot = changes => ({
  mqtt_connected: true, fire: false, infrared,
  doors: { entrance: door('closed'), emergency: door('unknown') }, ...changes,
});
const live = changes => applyFrame(initialState, { type: 'snapshot', data: snapshot(changes) });

test('문은 장치가 응답한 위치만 표시하고 기존 버튼을 서보 명령으로 바꾼다', () => {
  assert.deepEqual([doorValues(snapshot()).door, doorValues(snapshot()).emergencyDoor], [false, null]);
  assert.equal(doorValues(null).emergencyDoor, null);
  const confirmed = [{ type: 'door.confirmed', door: 'emergency', position: 'open' }];
  assert.equal(doorValues(snapshot(), confirmed).emergencyDoor, true);
  assert.equal(doorValues(snapshot({ doors: { entrance: door('closed'), emergency: door('closed') } }), confirmed).emergencyDoor, false);
  assert.equal(doorValues(snapshot({ fire: true })).exitTarget, true);
  assert.deepEqual([doorValues(snapshot()).autoClose, doorValues(snapshot({ auto_close: true })).autoClose], [false, true]);
  const held = { fire: true, exit_held: true, doors: { entrance: door('closed'), emergency: door('closed') } };
  assert.equal(doorValues(snapshot(held)).exitTarget, false);
  assert.deepEqual(doorRequest('closeExit'), ['doors/emergency', { method: 'POST', body: { action: 'close' } }]);
  assert.equal(doorFailure({ type: 'door.failed', door: 'emergency', reason: '시간 초과' }), '비상문 동작 실패 · 시간 초과');
  assert.equal(doorFailure({ type: 'door.confirmed', door: 'emergency' }), '');
});

test('센서값 0과 미수신을 구분하고 시연 수치는 실제 화재 상태를 바꾸지 않는다', () => {
  assert.equal(fireValues(snapshot()).infrared, 0);
  assert.equal(fireValues(snapshot({ infrared: { ...infrared, fresh: false } })).infrared, null);
  const testing = fireValues(snapshot(), true);
  assert.deepEqual([testing.infrared, testing.fire], [870, false]);
  assert.equal(fireRequest('fire', undefined, false)[0], 'fire/confirm');
  assert.equal(fireRequest('fire', undefined, true)[0], 'fire/reset');
});

test('적외선 실측값은 초마다 하나씩 최근 10분만 시간순으로 유지한다', () => {
  const live = recordInfrared([], [{ at: 700000, value: 3, threshold: 650 }]);
  const merged = recordInfrared(live, [{ at: 0, value: 1 }, { at: 100000, value: 2 }, { at: 700000, value: 3 }]);
  assert.deepEqual(merged, [{ at: 100000, value: 2 }, { at: 700000, value: 3 }]);
  assert.deepEqual(recordInfrared(merged, [{ at: 700900, value: 4 }]).at(-1), { at: 700900, value: 4 });
});

test('적외선 그래프는 선택한 시간만 그리고 신호가 끊긴 구간은 잇지 않는다', () => {
  const points = [0, 50, 51, 55, 56, 60].map(second => ({ at: second * 1000, value: second }));
  const values = duration => chartSegments(points, duration).segments.map(part => part.map(point => point.value));
  assert.deepEqual(values(10000), [[50, 51], [55, 56], [60]]);
  assert.deepEqual(values(60000), [[0], [50, 51], [55, 56], [60]]);
  assert.equal(chartSegments(points, 10000).start, 50000);
  assert.deepEqual(chartSegments([], 10000).segments, []);
});

test('서버에 있는 카드만 승인 상태로 표시하고 바뀐 카드만 서버에 보낸다', () => {
  const rows = [
    { id: 'sample-1', name: '예시', uid: '041AC037', status: 'approved' },
    { id: 'a', name: '이전', uid: 'AAAAAAAA', status: 'pending' },
    { id: 'b', name: '미등록', uid: 'BBBBBBBB', status: 'approved' },
  ];
  const merged = mergeCards(rows, [{ uid: 'AAAAAAAA', name: '새 이름' }, { uid: 'CCCCCCCC', name: '다른 PC' }]);
  assert.deepEqual(merged.map(row => [row.uid, row.name, row.status]),
    [['CCCCCCCC', '다른 PC', 'approved'], ['AAAAAAAA', '새 이름', 'approved'], ['BBBBBBBB', '미등록', 'pending']]);
  assert.deepEqual(cardChanges(merged.map(row => ({ ...row, status: 'approved' })).slice(1), [{ uid: 'AAAAAAAA', name: '새 이름' }, { uid: 'CCCCCCCC', name: '다른 PC' }]),
    { save: [{ uid: 'BBBBBBBB', name: '미등록' }], remove: ['CCCCCCCC'] });
  assert.equal(accessValue([{ type: 'rfid.scanned', result: 'denied' }]), '거부');
  assert.equal(accessValue([]), '대기');
});

test('등록 창을 닫으면 카드 대기를 서버에서도 취소한다', async t => {
  const calls = [];
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  globalThis.fetch = async (url, { method }) => {
    calls.push(method + ' ' + url.replace('/api/floor1/rfid/registrations', ''));
    if (method === 'DELETE') return new Response(null, { status: 204 });
    return Response.json(method === 'POST' ? { id: 'r1' } : { uid: null });
  };
  const reader = createReader();
  const receive = () => assert.fail('태그가 없으면 호출하지 않는다.');
  reader.addEventListener('rfid', receive);
  await new Promise(resolve => setTimeout(resolve, 50));
  reader.removeEventListener('rfid', receive);
  await new Promise(resolve => setTimeout(resolve, 50));
  assert.deepEqual(calls, ['POST ', 'GET /r1', 'DELETE /r1']);
});

test('연결 단절과 장치 무응답을 구분하고 이벤트 중복을 제거한다', () => {
  assert.equal(statusText(initialState), '1층 서버 연결 중');
  assert.equal(statusText(applyFrame(live(), { type: 'closed' })), '1층 서버 연결 끊김');
  assert.equal(statusText(live({ mqtt_connected: false })), 'MQTT 브로커 연결 끊김');
  assert.equal(isOnline(live({ mqtt_connected: false })), false);
  assert.equal(statusText(live({ infrared: { ...infrared, fresh: false } })), 'ESP32 신호 없음');
  assert.equal(statusText(live({ doors: { entrance: door('closed', 'open'), emergency: door('unknown') } })), '출입문 열림 확인 중');
  assert.equal(mergeEvents([{ id: 1, at: 1 }], [{ id: 1, at: 1 }]).length, 1);
});
