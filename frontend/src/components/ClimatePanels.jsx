import React, { useState } from 'react';
import { Activity, ArrowUpRight, Building2, Droplets, Thermometer, TriangleAlert, UsersRound, Wind, Wrench } from 'lucide-react';
import { canControlFan, warnings } from '../data/rooms';
import '../styles/climate.css';

const sum = (rows, key) => rows.reduce((n, row) => n + row[key], 0);
const average = (rows, key) => sum(rows, key) / rows.length;
const clock = new Intl.DateTimeFormat('en-GB', {hour:'2-digit', minute:'2-digit'});
const day = at => `${new Date(at).getMonth()+1}/${new Date(at).getDate()}`;
const periods = [[1, '1시간'], [24, '24시간'], [168, '7일']];
const series = {
  temp: {name:'평균 온도', unit:'°C', color:'#bd5c27', step:1},
  hum: {name:'평균 습도', unit:'%', color:'#19769c', step:2},
  co2: {name:'평균 CO₂', unit:' ppm', color:'#187256', step:50},
  people: {name:'총 재실 인원', unit:'명', color:'#7561ad', step:1},
  speed: {name:'평균 환풍기 출력', unit:'%', color:'#16756c', step:5}
};

// 공간별 환경값의 평균, 재실 인원 합계, 기준을 벗어난 항목 수를 표시한다.
export function ClimateSummary({summary}) {
  const { temp, hum, co2, people, occupied, alerts } = summary;
  const cards = [
    [Thermometer, '평균 실내 온도', temp, '°C', 'amber', '온도 센서'],
    [Droplets, '평균 상대 습도', hum, '%', 'blue', '습도 센서'],
    [Wind, '평균 CO₂ 농도', co2, 'ppm', 'green', '이산화탄소 센서'],
    [UsersRound, '현재 재실 인원', people, '명', 'purple', `${occupied}개 공간 사용 중`],
    [TriangleAlert, '이상 알림', alerts, '건', alerts ? 'red' : 'green', alerts ? '구역별 주의 항목 확인' : '센서값 정상 범위']
  ];
  return <div className="metrics climate-summary">
    {cards.map(([Icon, title, value, unit, color, note]) => <article className="metric" key={title}>
      <div><span>{title}</span><i className={color}><Icon size={17}/></i></div>
      <strong className={color === 'red' ? 'danger' : ''}>{value ?? '—'} <em>{value != null && unit}</em></strong>
      <small>{value == null ? '측정값 없음' : note}</small>
    </article>)}
  </div>;
}

// 측정값에 맞춰 축을 나누고 온도와 습도는 각각 왼쪽과 오른쪽 눈금을 사용한다.
function makeLine(samples, key) {
  const values = samples.map(s => key === 'people' ? sum(s.rooms, key) : average(s.rooms, key));
  const { step } = series[key];
  const low = Math.floor(Math.min(...values) / step) * step - step;
  const tick = Math.ceil((Math.max(...values) + step - low) / (step * 4)) * step;
  const y = i => 100 * (1 - (values[i] - low) / (4 * tick));
  const label = i => `${Number(values[i].toFixed(1))}${series[key].unit}`;
  return { ...series[key], key, low, tick, y, label };
}

// 시간 간격이 불규칙한 표본에서도 마우스·터치와 키보드로 같은 시점을 탐색한다.
function Plot({samples, start, end, metric}) {
  const [cursor, setCursor] = useState(null);
  if (!samples.length) return <p className="empty">선택한 기간에 기록된 값이 없습니다.</p>;
  const lines = (metric === 'both' ? ['temp','hum'] : [metric]).map(key => makeLine(samples, key));
  const x = at => (at - start) / (end - start) * 100;
  const last = samples.length - 1;
  const index = cursor == null ? last : samples.reduce((best, s, i) =>
    Math.abs(s.at-cursor) < Math.abs(samples[best].at-cursor) ? i : best, 0);
  const at = samples[index].at;
  const stamp = day(at)+' '+clock.format(at);
  function inspect(e) {
    const box = e.currentTarget.getBoundingClientRect();
    setCursor(start + (e.clientX-box.left)/box.width * (end-start));
  }
  function navigate(e) {
    const next = {ArrowLeft:index-1, ArrowDown:index-1, ArrowRight:index+1, ArrowUp:index+1, Home:0, End:last}[e.key];
    if (next == null) return;
    e.preventDefault();
    setCursor(samples[Math.max(0,Math.min(last,next))].at);
  }
  return <>
    <div className="climate-legend">
      <time>{stamp}</time>
      {lines.map(line => <span key={line.key} style={{color:line.color}}>{line.name} <b>{line.label(index)}</b></span>)}
    </div>
    <div className={'climate-plot' + (lines.length > 1 ? ' dual' : '')} tabIndex={0}
      role="slider" aria-label="측정 시각" aria-valuemin={0} aria-valuemax={last} aria-valuenow={index}
      aria-valuetext={[stamp,...lines.map(l=>l.name+' '+l.label(index))].join(', ')}
      onKeyDown={navigate} onBlur={()=>setCursor(null)} onPointerDown={inspect}
      onPointerMove={inspect} onPointerLeave={e=>{if (e.pointerType==='mouse') setCursor(null);}}>
      {[0,1,2,3,4].map(n => <div key={n} className="climate-gridline" style={{bottom:n*25+'%'}}>
        {lines.map(line => <span key={line.key} style={{color:line.color}}>{line.low + n * line.tick}</span>)}
      </div>)}
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
        {lines.map(line => <polyline key={line.key} vectorEffect="non-scaling-stroke" fill="none"
          stroke={line.color} strokeWidth="2.4" strokeLinejoin="round"
          points={samples.map((s,i)=>x(s.at)+','+line.y(i)).join(' ')}/>)}
      </svg>
      <div className="climate-cursor" style={{left:x(at)+'%'}}>
        {lines.map(l => <i key={l.key} style={{background:l.color,top:l.y(index)+'%'}}/>)}
      </div>
      <div className="climate-axis">{[0,.25,.5,.75,1].map(t => {
        const tick = start + (end-start)*t;
        return <span key={t}>{end-start > 86400000 ? day(tick) : clock.format(tick)}</span>;
      })}</div>
    </div>
  </>;
}

// 마지막 측정 시각을 기준으로 선택한 기간의 공간별 표본을 모은다.
function Trends({rooms, history, now, live}) {
  const localPeriod = useState(24);
  const [hours, setHours] = live ? [live.hours, live.setHours] : localPeriod;
  const [metric, setMetric] = useState('both');
  const end = live ? now : history.at(-1)?.at ?? now;
  const start = end - hours * 3600000;
  const included = metric === 'speed' ? rooms.filter(canControlFan) : rooms;
  const ids = new Set(included.map(r => r.id));
  const keys = metric === 'both' ? ['temp', 'hum'] : [metric];
  const samples = live ? history.filter(s => s.at >= start && s.at <= end &&
    keys.every(key => Number.isFinite(s.rooms[0][key]))) : history.filter(s => s.at >= start)
    .map(s => ({at:s.at, rooms:s.rooms.filter(r => ids.has(r.id))})).filter(s => s.rooms.length);
  return <section className="control-panel climate-trends">
    <div className="climate-heading">
      <h2><Activity/>환경 데이터 추이</h2>
      <div className="seg" role="group" aria-label="조회 기간">
        {periods.map(([n,name]) => <button key={n} aria-pressed={n===hours} onClick={()=>setHours(n)}>{name}</button>)}
      </div>
    </div>
    <select aria-label="분석 데이터" value={metric} onChange={e=>setMetric(e.target.value)}>
      {live && <><option value="temp">온도</option><option value="hum">습도</option></>}
      <option value="both">온도 · 습도</option><option value="co2">CO₂ 농도</option>
      <option value="people">재실 인원</option><option value="speed">환풍기 출력</option>
    </select>
    {live?.message ? <p className="empty">{live.message}</p> : <Plot key={hours+metric} samples={samples} start={start} end={end} metric={metric}/>}
  </section>;
}

// 주의 항목을 공간별로 묶고 같은 공간의 환기 제어 탭으로 연결한다.
function Zones({rooms, selectRoom}) {
  return <section className="control-panel climate-zones">
    <h2><Building2/>구역별 환경 <span className="pill">{rooms.length}개 공간</span></h2>
    {rooms.map(r => {
      const issues = warnings(r);
      const enabled = !r.live && canControlFan(r);
      const missing = r.temp == null || r.hum == null || r.co2 == null;
      const content = <>
        <div className="climate-zone-head">
          <b>{r.name}</b>
          {/* 점검 상태와 센서 경고는 동시에 표시할 수 있다. */}
          {!r.live && !enabled && <span className="pill warn"><Wrench size={13} aria-hidden="true"/>점검중</span>}
          {issues.length > 0 && <span className="pill warn">{issues.join(' · ')} 주의</span>}
          {r.live && missing && <span className="pill idle">{r.temp == null && r.hum == null && r.co2 == null ? '측정 대기' : '일부 미수신'}</span>}
          {(enabled || (r.live && !missing)) && !issues.length && <span className="pill">정상</span>}
        </div>
        <dl className="climate-readings">
          <div><dt>온도</dt><dd>{r.temp == null ? '—' : r.temp.toFixed(1)+' °C'}</dd></div>
          <div><dt>습도</dt><dd>{r.hum == null ? '—' : r.hum.toFixed(1)+' %'}</dd></div>
          <div><dt>CO₂</dt><dd>{r.co2 == null ? '—' : r.co2+' ppm'}</dd></div>
        </dl>
        <div className="climate-zone-foot">
          <span><UsersRound size={15}/>{r.people == null ? '—' : r.people+'명 재실'}</span>
          {r.live ? null : enabled ? <span>환기 제어 <ArrowUpRight size={15}/></span> : <span>환기 제어 불가</span>}
        </div>
      </>;
      return enabled
        ? <a key={r.id} className="climate-zone" href="#ventilation" onClick={()=>selectRoom(r.id)}
            aria-label={r.name+' 환기 제어'}>{content}</a>
        : <div key={r.id} className="climate-zone">{content}</div>;
    })}
  </section>;
}

// 개요와 환경 모니터링에서 측정 이력과 구역별 상태를 같은 기준으로 표시한다.
export function ClimatePanels({rooms, history, now, selectRoom, live}) {
  return <div className="climate-layout">
    <Trends rooms={rooms} history={history} now={now} live={live}/>
    <Zones rooms={rooms} selectRoom={selectRoom}/>
  </div>;
}
