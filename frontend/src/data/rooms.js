// 공간별 관리는 2층 사무실과 교육실의 예시 데이터만 사용한다.
const spaces = [
  // 호실, 용도, 온도, 습도, CO₂, 재실 인원, 조도 ADC
  ['201', '사무실', 25.1, 56.2, 686, 8, 2900],
  ['202', '교육실', 26.7, 58.8, 940, 14, 1100],
];

export const lightingRoomId = '201';
export const canControlFan = room => room.id === '201';
export const lightThreshold = 2000;
export const alertLimits = { tempMin: 18, tempMax: 28, humMin: 30, humMax: 70, co2Alert: 1000 };
const ventilation = { co2Off: 800, co2On: 1000, medium: 1400, high: 1800, peopleStep: 10 };
export const toPwm = percent => Math.round(percent * 255 / 100);

// 센서 입력 창과 환기 화면에서 같은 필드명, 단위, 입력 범위를 사용한다.
export const sensorFields = [
  ['temp', '온도 (°C)', 0, 50, 0.1],
  ['hum', '습도 (%)', 0, 100, 0.1],
  ['co2', 'CO₂ 농도 (ppm)', 300, 10000],
  ['people', '재실 인원 (명)', 0, 100],
];
export const alertFields = [
  ['tempMin', '온도 하한 (°C)', 0, 50, 0.1],
  ['tempMax', '온도 상한 (°C)', 0, 50, 0.1],
  ['humMin', '습도 하한 (%)', 0, 100, 0.1],
  ['humMax', '습도 상한 (%)', 0, 100, 0.1],
  ['co2Alert', 'CO₂ 경보 (ppm)', 400, 10000],
];
export const fanFields = [
  ['co2On', '작동 CO₂ (ppm)', 400, 5000],
  ['co2Off', '정지 CO₂ (ppm)', 300, 4999],
  ['medium', '중속 기준 (ppm)', 400, 10000],
  ['high', '고속 기준 (ppm)', 400, 10000],
  ['peopleStep', '출력 10%p 추가 인원 (명)', 1, 100],
];

// 환풍기 정지·작동·중속·고속 기준의 순서를 확인한다.
export function validFanPolicy(p) {
  return p.co2Off < p.co2On && p.co2On < p.medium && p.medium < p.high;
}

export function warnings(room) {
  const list = [];
  if (room.temp != null && (room.temp < room.tempMin || room.temp > room.tempMax)) list.push('온도');
  if (room.hum != null && (room.hum < room.humMin || room.hum > room.humMax)) list.push('습도');
  if (room.co2 >= room.co2Alert) list.push('CO₂');
  return list;
}

// 배치도와 환경 요약은 두 공간의 평균 센서값과 전체 재실 인원을 같은 기준으로 계산한다.
export function summarizeRooms(rooms) {
  const total = key => rooms.reduce((sum, room) => sum + room[key], 0);
  return {
    temp: (total('temp') / rooms.length).toFixed(1),
    hum: (total('hum') / rooms.length).toFixed(1),
    co2: Math.round(total('co2') / rooms.length),
    people: total('people'),
    occupied: rooms.filter(room => room.people > 0).length,
    alerts: rooms.flatMap(warnings).length,
    lightRoom: rooms.find(room => room.id === lightingRoomId),
    fanRoom: rooms.find(canControlFan),
  };
}

// 개요의 배치도와 시설 현황에서 2층을 선택하면 같은 항목과 단위를 사용한다.
export function floorReadings({ people, temp, hum, co2, lightRoom, fanRoom }) {
  return {
    people: ['재실 인원', people + '명'],
    temperature: ['평균 온도', temp + ' °C'],
    humidity: ['평균 습도', hum + '%'],
    air: ['평균 CO₂', co2 + ' ppm'],
    lux: ['조도 ADC', lightRoom?.adc ?? '점검중'],
    lights: ['조명 밝기', lightRoom ? lightRoom.brightness + '%' : '점검중'],
    fan: ['환풍기 출력', fanRoom ? fanRoom.speed + '%' : '점검중'],
  };
}

// 카드에서 정책이나 수동 설정을 바꿀 때 보여 줄 예상 밝기와 환기 출력이다.
function preview(room) {
  const next = { ...room };
  if (room.lightMode === 'auto') {
    next.brightness = Math.round(Math.max(0, lightThreshold - room.adc) / lightThreshold * 100);
  }
  if (!canControlFan(room)) {
    next.speed = 0;
  } else if (room.fanMode === 'auto') {
    const active = room.co2 >= room.co2On || (room.speed > 0 && room.co2 > room.co2Off);
    const base = room.co2 >= room.high ? 100 : room.co2 >= room.medium ? 70 : 40;
    next.speed = active ? Math.min(100, base + Math.floor(room.people / room.peopleStep) * 10) : 0;
  }
  return next;
}

// 기간별 추이와 시간대별 막대그래프에 쓸 예시 표본을 한 번 만든다.
function exampleHistory(rooms, now) {
  const samples = [];
  for (let minutes = 7 * 24 * 60; minutes > 0; minutes -= minutes > 1440 ? 60 : minutes > 60 ? 15 : 5) {
    const at = now - minutes * 60000;
    const daylight = Math.max(0, Math.cos((new Date(at).getHours() - 12) * Math.PI / 12));
    samples.push({ at, rooms: rooms.map((r, i) => {
      const wave = Math.sin(minutes * Math.PI / 720) + 0.25 * Math.sin(minutes / (35 + i)) +
        0.08 * Math.sin(minutes / (6 + i));
      return {
        id: r.id, temp: r.temp + 1.5 * wave, hum: r.hum - 3 * wave + Math.sin(minutes / 85),
        co2: Math.round(r.co2 + 160 * wave), people: Math.round(r.people * (0.65 + 0.35 * wave)),
        speed: r.speed ? Math.round(r.speed + 10 * wave) : 0,
        brightness: Math.round(r.brightness * (1 - 0.65 * daylight))
      };
    }) });
  }
  return samples;
}

export function initialRooms() {
  const now = Date.now();
  const rooms = spaces.map(([id, label, temp, hum, co2, people, adc]) => preview({
    id, name: label + ' ' + id, device: 'FL-' + id,
    temp, hum, co2, people, adc,
    lightMode: id === '202' ? 'manual' : 'auto', brightness: 80,
    ...alertLimits, ...ventilation, fanMode: 'auto', manualSpeed: 60, speed: 0,
  }));
  const events = rooms.filter(room => room.id === lightingRoomId).map(room => {
    const { id, name, lightMode, brightness } = room;
    return { id, name, mode: lightMode, at: now - 90000,
      action: brightness ? '점등 · 밝기 ' + brightness + '%' : '소등' };
  });
  return { now, rooms, history: exampleHistory(rooms, now), events };
}

// 통합 개요와 공간별 관리가 공유하는 미리보기 값은 새로고침하면 초기화된다.
export function updateRooms(state, input) {
  // 점검 중인 조명은 전원·모드와 테스트 조도를 모두 고정한다.
  if ((input.type === 'light' || input.type === 'sensors') && input.id !== lightingRoomId) return state;
  const rooms = state.rooms.map(room => {
    if (input.id !== room.id) return room;
    if (!canControlFan(room) && (input.type === 'fan' || input.type === 'fanPolicy')) return room;
    const r = { ...room };
    if (input.type === 'light') {
      r.lightMode = input.mode ?? 'manual';
      r.brightness = input.brightness ?? r.brightness;
    }
    if (input.type === 'sensors') r.adc = input.values.adc;
    if (input.type === 'environment') {
      // 점검 중에도 환경 센서와 알림 기준은 바꿀 수 있지만 환기 설정은 유지한다.
      const fields = [...sensorFields, ...alertFields, ...(canControlFan(room) ? fanFields : [])];
      for (const [key] of fields) {
        if (Object.hasOwn(input.values, key)) r[key] = input.values[key];
      }
    }
    if (input.type === 'fanPolicy') Object.assign(r, input.policy);
    if (input.type === 'fan') {
      if (input.mode === 'manual' && r.speed) r.manualSpeed = r.speed;
      r.fanMode = input.mode ?? r.fanMode;
      r.manualSpeed = input.manualSpeed ?? r.manualSpeed;
      const powered = input.power ?? (r.speed > 0);
      r.speed = powered ? r.manualSpeed : 0;
    }
    return preview(r);
  });
  if (!rooms.some((room, i) => room !== state.rooms[i])) return state;
  // 같은 분에 슬라이더가 연속으로 움직여도 마지막 출력만 그래프에 남긴다.
  const now = input.at ?? state.now;
  const newMinute = Math.floor(now / 60000) > Math.floor(state.now / 60000);
  const history = newMinute || (input.type === 'environment' && now > state.now)
    ? [...state.history, { at: state.now, rooms: state.rooms }].slice(-800)
    : state.history;
  return { ...state, rooms, history, now };
}
