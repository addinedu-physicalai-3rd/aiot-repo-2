import React, { useState } from 'react';
import { Activity, ChevronDown, History, Lightbulb, Sun, UsersRound, Wrench, Zap } from 'lucide-react';
import { lightingRoomId, lightThreshold, toPwm } from '../data/rooms.js';
import { clock } from '../data/telemetry';
import '../styles/lighting.css';

const filters = { all: '전체', on: '켜짐', off: '꺼짐', auto: '자동' };
const modeName = { auto: '자동', manual: '수동' };

// 점검 중인 공간은 제외하고 조명 제어가 가능한 사무실의 상태만 요약한다.
function LightMetrics({ room }) {
  const metrics = [
    [Lightbulb, '조명 상태', room.brightness > 0 ? '점등' : '소등', '', room.name + ' 기준', 'amber'],
    [Sun, '조도 ADC', room.adc, '', 'CdS 센서 · 0~4095', 'blue'],
    [UsersRound, '현재 재실 인원', room.people, '명', 'AI 재실 추정', 'purple'],
    [Zap, 'PWM 출력', toPwm(room.brightness), '/ 255', 'LED · 8비트 출력', 'green']
  ];
  return <section className="metrics" aria-label={room.name + ' 조명 요약'}>
    {metrics.map(([Icon, label, value, unit, hint, color]) =>
      <article className="metric" key={label}>
        <div><span>{label}</span><i className={color}><Icon size={17}/></i></div>
        <strong>{value} <em>{unit}</em></strong><small>{hint}</small>
      </article>)}
  </section>;
}

// 점검 중인 공간은 이름과 장치 ID를 그대로 보여 주고 모든 조작을 차단한다.
function LightRoom({ room, dispatch }) {
  const { id, name, lightMode } = room;
  const locked = id !== lightingRoomId;
  const brightness = locked ? 0 : room.brightness;
  const on = brightness > 0;
  const reason = lightMode === 'manual' ? '수동 설정'
    : room.adc < lightThreshold ? 'ADC 비례 조절' : '주변 밝기 충분';
  return <article className={'control-panel light-room' + (on ? ' is-lit' : '')} aria-label={name} aria-disabled={locked}>
    <div className="light-line">
      <span className="light-bulb"><Lightbulb size={21}/></span>
      <div className="light-title"><h3>{name}</h3><small>{room.device}</small></div>
      <button className="light-power" role="switch" disabled={locked} aria-checked={on} aria-label={name+' 조명 전원'}
        onClick={() => dispatch({ type: 'light', id, brightness: on ? 0 : 70 })}>
        {!locked && (on ? '점등' : '소등')}<span/>
      </button>
    </div>
    <div inert={locked}>
      <div className="light-sensors">
        <div><span><Sun size={14}/>조도 ADC</span><b>{locked ? '—' : room.adc}</b> / 4095</div>
        <div><span><UsersRound size={14}/>재실 인원</span><b>{locked ? '—' : room.people}</b> 명</div>
      </div>
      <details>
        <summary tabIndex={locked ? -1 : undefined} onClick={locked ? e => e.preventDefault() : undefined}>
          주변 밝기 테스트 <ChevronDown size={15}/>
        </summary>
        <input disabled={locked} type="range" min="0" max="4095" value={room.adc} aria-label={name + ' CdS 센서 ADC'}
          onChange={e => dispatch({ type: 'sensors', id, values: { adc: e.target.valueAsNumber } })}/>
        <div className="light-line"><span>어두움 0</span><span>밝음 4095</span></div>
      </details>
      <div className="light-line light-level">
        <span>밝기 <b>{locked ? '—' : brightness + '%'}</b></span>
        <span>LED PWM <strong>{locked ? '—' : toPwm(brightness)}</strong> / 255</span>
      </div>
      <input disabled={locked} type="range" min="0" max="100" value={brightness} aria-label={name + ' 밝기'}
        onChange={e => dispatch({ type: 'light', id, brightness: e.target.valueAsNumber })}/>
      <div className="light-line light-mode">
        <div className="seg" role="group" aria-label={name+' 조명 모드'}>
          {Object.entries(modeName).map(([mode, label]) => <button key={mode} disabled={locked}
            aria-pressed={!locked && mode === lightMode} onClick={() => dispatch({ type: 'light', id, mode })}>{label}</button>)}
        </div>
        {!locked && <small>{reason}</small>}
      </div>
    </div>
    {locked && <div className="light-maintenance"><span><Wrench size={17} aria-hidden="true"/>(점검중)</span></div>}
  </article>;
}

// 운영 중인 사무실의 오늘 표본과 제어 이력만 사용한다.
function LightHistory({ room, history, events, now }) {
  const recent = events.filter(event => event.id === room.id).slice(0, 4);
  const start = new Date(now).setHours(0, 0, 0, 0);
  const hours = Array.from({ length: 24 }, () => ({ count: 0, sum: 0 }));
  for (const sample of history) {
    if (sample.at < start || sample.at > now) continue;
    const hour = hours[new Date(sample.at).getHours()];
    for (const r of sample.rooms) {
      if (r.id === room.id) {
        hour.sum += toPwm(r.brightness);
        hour.count++;
      }
    }
  }
  return <div className="lower light-history">
    <section className="control-panel">
      <h2><Activity/>시간대별 평균 PWM 출력</h2>
      <p className="subtext">오늘 00시부터 현재까지 · {room.name} 기준</p>
      <div className="light-plot" role="img" aria-label="시간별 LED 평균 출력 막대그래프">
        {[255,192,128,64,0].map(n => <span key={n} style={{ bottom: n / 255 * 100 + '%' }}><small>{n}</small></span>)}
        {hours.map(({ count, sum }, i) => {
          const value = count ? Math.round(sum / count) : null;
          return <div key={i} title={i+'시 · '+(count ? '평균 PWM '+value : '기록 없음')}>
            {count > 0 && <i style={{ height: value / 255 * 100 + '%' }}/>}
            {i % 4 === 0 && <small>{i}시</small>}
          </div>;
        })}
      </div>
    </section>
    <section className="control-panel">
      <h2><History/>제어 이력 예시</h2>
      {recent.length === 0 && <p className="subtext">{room.name}의 조명 제어 이력이 없습니다.</p>}
      {recent.map(({ at, name, mode, action }, index) => <div key={index} className="event">
        <span className="event-dot"/>
        <div className="event-main"><b>{name} · {modeName[mode]}</b><small>{action}</small></div>
        <time>{clock(at)}</time>
      </div>)}
    </section>
  </div>;
}

// 운영 중인 사무실을 먼저 표시하고 점검 중인 공간은 전체 목록에만 포함한다.
export function LightingMonitor({ rooms, events, history, now, dispatch }) {
  const [filter, setFilter] = useState('all');
  const active = rooms.find(room => room.id === lightingRoomId);
  const shown = [];
  if (active && (filter === 'all' ||
    (filter === 'auto' ? active.lightMode === 'auto' : (active.brightness > 0) === (filter === 'on')))) {
    shown.push(active);
  }
  if (filter === 'all') shown.push(...rooms.filter(room => room !== active));
  return <div className="light-monitor">
    {active && <LightMetrics room={active}/>}
    <div className="section-head light-head">
      <h2>공간별 조명 제어</h2>
      <div className="seg" role="group" aria-label="조명 상태 필터">
        {Object.entries(filters).map(([value,label]) => <button key={value}
          aria-pressed={filter === value} onClick={() => setFilter(value)}>{label}</button>)}
      </div>
    </div>
    <div className="light-grid">
      {shown.map(room => <LightRoom key={room.id} room={room} dispatch={dispatch}/>)}
    </div>
    {!shown.length && <p className="empty" role="status">필터에 맞는 공간이 없습니다.</p>}
    {active && <LightHistory room={active} history={history} events={events} now={now}/>}
  </div>;
}
