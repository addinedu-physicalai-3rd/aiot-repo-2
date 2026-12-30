import { automate, automaticEvents, changeEnvironment, demoSettings } from './environment';

export const levelName = { info: '정보', warn: '주의', alert: '경보' };
export const clock = t => new Date(t).toLocaleTimeString('ko-KR', {hour12:false});
export const day = t => new Date(t).toLocaleDateString('ko-KR', {month:'2-digit',day:'2-digit'});

const base = {
  ...demoSettings,
  temperature: 23.6, humidity: 48, air: 382, fan: false, lux: 320,
  lights: [true, false], people: [2, 6], floor: 1, door: false,
  access: '승인', autoClose: false, liftMotion: 'idle', liftDoor: false,
  fire: false, emergencyDoor: false, exitTarget: false, exitLed: false,
  infrared: 218, threshold: 650, irTest: false
};

const samples = [
  [1,'RFID 인증 승인','1층 출입문','info'],
  [2,'조도 측정값 갱신','조도 센서','info'],
  [2,'재실 인원 갱신','웹캠 · YOLO','info'],
  [1,'미등록 카드 감지','1층 출입문','warn'],
  [2,'공기질 측정값 갱신','공기질 센서','info']
];
// 첫 화면에 표시할 시연용 센서값과 최근 한 시간의 측정 이력, 예시 이벤트를 만든다.
export function seed() {
  const stamp=Date.now();
  const history=Array.from({length:61},(_,i)=>{
    const ago=60-i, wave=Math.sin(ago/7);
    return {at:stamp-ago*60000, values:automate({...base,
      infrared: Math.round(218 + 57*wave + 25*Math.sin(ago*1.7)),
      temperature:Number((base.temperature+1.4*wave-ago/100).toFixed(1)),
      humidity:Math.round(base.humidity+wave*4),air:Math.round(base.air+290*Math.sin(ago/6)+65*Math.sin(ago/3)),
      lux:Math.round(base.lux+195*Math.sin(ago/6)+40*Math.sin(ago/2)),people:[2+Math.round(wave),6+Math.round(3*Math.sin(ago/9))]})};
  });
  return {values:base, history, at:stamp, events:samples.map(([floor,title,source,level],i)=>({
    floor,title,source,level,reason:'센서작동',at:stamp-(i+1)*125000
  }))};
}
// 최근 한 시간의 이력을 유지하고 같은 분에 받은 값은 마지막 측정값으로 교체한다.
export function append(history, snapshot) {
  const minute=Math.floor(snapshot.at/60000);
  const recent=(history||[]).filter(p=>Math.floor(p.at/60000)!==minute && p.at>=snapshot.at-3600000);
  return [...recent,{at:snapshot.at,values:snapshot.values}];
}
// 시연용 센서와 버튼 입력을 한 곳에서 처리한다. 승강기 이동은 기록하지 않는다.
export function simulate(state, action, value) {
  const v = {...state.values};
  const at = Date.now();
  let title, source, floor = 1, level = 'info', reason = '센서작동';
  switch (action) {
    case 'access':
    case 'openDoor':
    case 'closeDoor':
    case 'autoClose': {
      const open = action === 'access' || action === 'openDoor';
      if (open === v.door || (action === 'autoClose' && !v.autoClose)) return state;
      v.door = open;
      v.autoClose = action === 'access';
      if (v.autoClose) v.access = '승인';
      title = open ? '출입문 열림' : '출입문 닫힘';
      reason = v.autoClose ? 'RFID 인증 승인' : action === 'autoClose' ? '자동 닫힘' : '관리자 수동 조작';
      source = 'RFID 출입문';
      break;
    }
    case 'registry':
      source = 'RFID 관리';
      title = value;
      reason = '관리자 조작';
      break;
    case 'lift':
      if (v.liftMotion !== 'idle' || v.liftDoor) return state;
      v.liftMotion = v.floor === 1 ? 'up' : 'down';
      break;
    case 'arrive':
      if (v.liftMotion === 'idle') return state;
      v.floor = 3 - v.floor;
      v.liftMotion = 'idle';
      v.liftDoor = true;
      break;
    case 'liftClose':
      v.liftDoor = false;
      break;
    case 'threshold':
      if (!Number.isInteger(value) || value < 1 || value > 1023 || value === v.threshold) return state;
      v.threshold = value;
      source = '적외선 센서';
      title = '화재 경계값 변경 · ' + value;
      reason = '관리자 설정';
      break;
    case 'irTest':
      if (v.fire) return state;
      v.irTest = !v.irTest;
      v.infrared = v.irTest ? Math.max(870, v.threshold) : 218;
      title = v.irTest ? '적외선 경계값 도달' : '적외선 시연 종료';
      source = '적외선 센서';
      level = v.irTest ? 'warn' : 'info';
      break;
    case 'fire':
      if (!v.fire && v.infrared < v.threshold) return state;
      v.fire = !v.fire;
      v.exitLed = v.fire;
      v.exitTarget = v.fire;
      v.emergencyDoor = v.exitTarget;
      if (!v.fire) {
        v.irTest = false;
        v.infrared = 218;
      }
      title = v.fire ? '화재 확정 · LED 점등 및 비상문 개방' : '경보 해제 · LED 소등 및 비상문 닫힘';
      source = '화재 감지';
      reason = v.fire ? '경계값 도달 후 관리자 확정' : '관리자 해제';
      level = v.fire ? 'alert' : 'info';
      break;
    case 'openExit':
    case 'closeExit': {
      const open = action === 'openExit';
      if (v.emergencyDoor === open || (v.fire && !open)) return state;
      v.exitTarget = open;
      v.emergencyDoor = open;
      source = '비상문';
      title = open ? '비상문 열림' : '비상문 닫힘';
      reason = '관리자 수동 조작';
      break;
    }
    default: {
      const event = changeEnvironment(v, action, value || {}, at);
      if (!event) return state;
      return applyReadings(state, v, at, event);
    }
  }
  return applyReadings(state, v, at, title && {floor, source, title, reason, level, at});
}

// 센서값, 자동 제어 결과, 그래프, 이벤트를 동일한 시각으로 갱신한다.
export function applyReadings(state, readings, at, event) {
  const values = automate(readings);
  const changes = automaticEvents(state.values, values, at);
  if (event) changes.push(event);
  const events = changes.length ? [...changes,...state.events].slice(0,100) : state.events;
  return {values, at, history:append(state.history,{values,at}), events};
}

// 이전 게이트웨이가 보낸 층 표시기 기록도 개요와 내보내기에서 제외한다.
function isElevator(event) {
  return /엘리베이터|승강기|층 표시기|\b(?:lift|elevator)\b/i.test([event.type,event.source,event.title].join(' '));
}

// 센서 게이트웨이가 측정값을 보내는 SSE 주소를 환경 변수에서 읽는다.
export const liveUrl=(import.meta.env.VITE_TELEMETRY_URL || '').trim();
const pair=(x,test)=>Array.isArray(x)&&x.length===2&&x.every(test);
const flag=x=>typeof x==='boolean';
// 수신한 센서값과 이벤트 형식을 검사하고 최근 이벤트 100건을 최신순으로 정리한다.
export function parseSnapshot(input) {
  const {values:v,events,at}=JSON.parse(input);
  if(!v || !Number.isFinite(at) || !Array.isArray(events) ||
    !Number.isFinite(v.temperature) || !Number.isFinite(v.humidity) ||
    !Number.isFinite(v.air) || !Number.isFinite(v.lux) ||
    ![1,2].includes(v.floor) || !['승인','거부','대기'].includes(v.access) ||
    [v.emergencyDoor,v.liftDoor,v.exitTarget,v.exitLed].some(x => x != null && !flag(x)) ||
    [v.infrared,v.threshold].some(x => x != null && (!Number.isFinite(x) || x < 0)) ||
    (v.liftMotion != null && !['idle','up','down'].includes(v.liftMotion)) ||
    ![v.fan,v.door,v.fire].every(flag) || !pair(v.lights,flag) ||
    !pair(v.people,n=>Number.isInteger(n)&&n>=0)) throw Error('snapshot');
  if(!events.every(e=>e && ([1,2].includes(e.floor) || ['A','B'].includes(e.building)) && Object.hasOwn(levelName,e.level) &&
    (e.reason == null || typeof e.reason === 'string') && typeof e.title==='string' && typeof e.source==='string' && Number.isFinite(e.at))) throw Error('events');
  return {values:v,events:events.filter(e=>!isElevator(e))
    .map(e=>({...e, reason:e.reason?.trim() || '센서작동'})).sort((a,b)=>b.at-a.at).slice(0,100),at};
}
