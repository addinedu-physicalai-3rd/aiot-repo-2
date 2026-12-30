// 시연용 기준값이다. 실측 모드에서는 게이트웨이의 측정값과 장치 상태를 그대로 사용한다.
export const demoSettings = {
  limits: {temperature: 27, humidity: 65, air: 600, lux: 250},
  fanMode: 'auto', lightMode: 'auto', fanSpeed: 0, brightness: 0, overrides: {}
};

// 설정한 상한에 도달한 센서가 하나라도 있으면 두 팬을 함께 돌린다.
export function ventilationReasons(v) {
  if (!v.limits) return [];
  return [['temperature','온도'],['humidity','습도'],['air','공기질']]
    .filter(([field]) => v[field] >= v.limits[field]).map(([, name]) => name);
}

// 시연 모드에서만 재실·조도에 따른 조광과 환풍기 속도를 계산한다.
export function automate(v) {
  const triggers = ventilationReasons(v);
  const fanSpeed = v.fanMode === 'auto'
    ? (triggers.length ? Math.min(100, 40 + 5*v.people[1] + 10*(triggers.length-1)) : 0)
    : v.fanSpeed;
  const brightness = v.lightMode === 'auto'
    ? (v.people[1] && v.lux < v.limits.lux ? Math.round(100 - 70*v.lux/v.limits.lux) : 0)
    : v.brightness;
  return {...v, fanSpeed, brightness, fan: fanSpeed > 0, lights: [v.lights[0], brightness > 0]};
}

const names = {temperature:'온도', humidity:'습도', air:'공기질', lux:'조도'};
export const units = {temperature:'°C', humidity:'%', air:'', lux:' lx'};

// 온습도는 수동으로 고정한 시연값이 없을 때만 주기적으로 변한다.
export function demoClimate(phase) {
  return {
    temperature: Number((23.6+Math.sin(phase)*0.8).toFixed(1)),
    humidity: Math.round(48+Math.sin(phase/2)*3)
  };
}

// 각 탭의 시연 조작을 측정값과 이벤트 한 건으로 변환한다.
export function changeEnvironment(v, action, input, at) {
  let title, source, floor = 2, reason = '관리자 설정';
  const {field, amount} = input;
  switch (action) {
    case 'reading':
    case 'limit': {
      if (!Object.hasOwn(names,field) || !Number.isFinite(amount)) return;
      source = names[field]+' 센서';
      if (action === 'limit') {
        v.limits = {...v.limits, [field]:amount};
        title = names[field]+' 기준값 변경 · '+amount+units[field];
      } else {
        v[field] = amount;
        if (field === 'temperature' || field === 'humidity') v.overrides = {...v.overrides, [field]:amount};
        title = names[field]+' 측정값 변경 · '+amount+units[field];
        reason = '센서작동';
      }
      break;
    }
    case 'resume':
      v.overrides = {...v.overrides};
      delete v.overrides[field];
      v[field] = demoClimate(at/90000)[field];
      title = names[field]+' 자동 변화 재개';
      source = names[field]+' 센서';
      break;
    case 'occupancy':
      floor = input.floor;
      if (![1,2].includes(floor) || !Number.isInteger(amount) || amount < 0) return;
      v.people = [...v.people];
      v.people[floor-1] = amount;
      title = '재실 인원 '+amount+'명 감지';
      reason = '센서작동';
      source = '웹캠 · YOLO';
      break;
    case 'output': {
      const fan = field === 'fan';
      const mode = fan ? 'fanMode' : 'lightMode';
      const level = fan ? 'fanSpeed' : 'brightness';
      source = fan ? '환풍기' : '스마트 조명';
      v[mode] = input.mode;
      if (amount != null) v[level] = amount;
      title = source + (input.mode === 'auto' ? ' 자동 전환' : ' 수동 설정 · '+v[level]+'%');
      break;
    }
    default: return;
  }
  return {floor, title, source, reason, at, level:'info'};
}

// 다른 탭에서 센서값이 바뀌어 장치가 자동으로 켜지거나 꺼진 경우도 이력에 남긴다.
export function automaticEvents(prev, next, at) {
  const events = [];
  if (next.fanMode === 'auto' && prev.fan !== next.fan) {
    const reason = next.fan ? ventilationReasons(next).join('·')+' 기준 도달' : '환경 기준 미만';
    events.push({source:'환풍기', title:next.fan ? '환풍기 자동 가동' : '환풍기 자동 정지', reason});
  }
  if (next.lightMode === 'auto' && prev.lights[1] !== next.lights[1]) {
    const reason = !next.people[1] ? '2층 재실 인원 없음' : next.lights[1] ? '조도 기준 미만' : '조도 기준 도달';
    events.push({source:'스마트 조명', title:next.lights[1] ? '조명 자동 점등' : '조명 자동 소등', reason});
  }
  return events.map(event => ({...event, at, floor:2, level:'info'}));
}
