import test from 'node:test';
import assert from 'node:assert/strict';
import { monitor, reading } from '../src/features/ventilation/monitor.js';

test('장치 평균과 공간별 최신 재실 합계', () => {
  const rows = [
    {room:'201', temperature:25.1, humidity:56.2, people:8, co2_ppm_estimate:686, measured_at:'2026-12-30T10:00Z'},
    {room:'202', temperature:26.7, humidity:58.8, people:14, co2:940},
    {room:'201', people:2, measured_at:'2026-12-30T09:00Z'},
  ];
  assert.deepEqual(monitor(rows).summary, {
    people:22, occupied:2, temp:'25.9', hum:'57.5', co2:'813', alerts:0,
  });
});

test('미수신과 0명을 구분한다', () => {
  assert.equal(monitor([{room:'201', people:0}]).summary.people, 0);
  assert.equal(monitor([{room:'201', people:0}, {room:'202'}]).summary.people, null);
  assert.equal(monitor([{room:'201'}]).summary.alerts, null);
});

test('등록된 방 순서를 유지하고 미수신 공간과 선택한 방을 구분한다', () => {
  const sensors = [{room:'202', temperature:23, people:3}, {room:'203', temperature:30, people:2}];
  const floor = monitor(sensors, ['201', '202']);
  assert.deepEqual(floor.rooms.map(room => room.name), ['201', '202']);
  assert.equal(floor.rooms[0].temp, null);
  assert.equal(floor.summary.people, null);
  const selected = monitor(sensors, ['202']);
  assert.equal(selected.summary.temp, '23.0');
  assert.equal(selected.summary.people, 3);
  assert.equal(selected.devices.length, 1);
});

test('CO₂ estimate is exposed as the existing UI CO₂ value', () => {
  assert.equal(reading({co2_ppm_estimate: 721}).co2, 721);
  assert.equal(reading({co2_ppm_estimate: null, co2: 680}).co2, 680);
});
