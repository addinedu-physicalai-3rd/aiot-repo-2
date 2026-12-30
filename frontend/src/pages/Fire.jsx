import React, { useState } from 'react';
import { Activity, Flame, Lightbulb } from 'lucide-react';
import EmergencyExit from '../components/EmergencyExit';
import { liveUrl } from '../data/telemetry';

const tick = new Intl.DateTimeFormat('en-GB', {hour:'2-digit', minute:'2-digit'});

// 최근 한 시간의 적외선 측정값과 현재 경계값을 같은 눈금으로 비교한다.
function InfraredChart({ data }) {
  const points = data.history.filter(p => Number.isFinite(p.values.infrared));
  if (!points.length) return <p className="empty">적외선 수신 대기</p>;
  const threshold = data.values.threshold;
  const start = data.at - 3600000;
  const max = Math.max(1023, threshold || 0, ...points.map(p => p.values.infrared));
  const y = n => 177 - 154 * n / max;
  const x = at => 43 + 448 * (at - start) / 3600000;
  const line = points.map(p => x(p.at) + ',' + y(p.values.infrared)).join(' ');
  const last = points.at(-1);
  return <svg className="ir-chart" viewBox="0 0 500 210" role="img" aria-label="최근 60분 적외선 수치와 화재 경계값">
    <defs><linearGradient id="ir-fill" x2="0" y2="1"><stop stopColor="#54ae86" stopOpacity=".35"/><stop offset="1" stopColor="#54ae86" stopOpacity=".02"/></linearGradient></defs>
    {[max, Math.round(max / 2), 0].map(n => <g key={n}>
      <text x="35" y={y(n)+4} textAnchor="end">{n}</text><path d={'M43 '+y(n)+'h448'} stroke="#dee7e1"/>
    </g>)}
    <polygon points={x(points[0].at)+',177 '+line+' '+x(last.at)+',177'} fill="url(#ir-fill)"/>
    <polyline points={line} fill="none" stroke="#267457" strokeWidth="2.5" strokeLinejoin="round"/>
    {threshold != null && <path d={'M43 '+y(threshold)+'h448'} stroke="#ca5b38" strokeDasharray="6 4" strokeWidth="1.7"/>}
    <circle cx={x(last.at)} cy={y(last.values.infrared)} r="4.5" fill="#267457"/>
    {[0, 30, 60].map(m => <text key={m} x={43 + m*448/60} y="201" textAnchor={m === 0 ? 'start' : m === 60 ? 'end' : 'middle'}>{tick.format(start+m*60000)}</text>)}
  </svg>;
}

// 시연용 경계값 초과와 화재 확정을 구분하고 확정 시의 장치 상태를 보여 준다.
export default function Fire({ data, onSimulate }) {
  const v = data?.values;
  const [draft, setDraft] = useState(String(v?.threshold ?? ''));
  const [saved, setSaved] = useState(false);
  if (!v) return <p className="empty">센서값 수신 대기</p>;
  const warning = v.infrared != null && v.threshold != null && v.infrared >= v.threshold;
  const result = v.emergencyDoor == null || v.exitTarget == null ? '수신 대기' : v.emergencyDoor === v.exitTarget ? 'PASS' : 'FAIL';

  // 데모 경계값은 브라우저의 현재 시연에만 적용한다.
  function save(event) {
    event.preventDefault();
    onSimulate('threshold', Number(draft));
    setSaved(true);
  }
  return <>
    <div className="control-layout">
      <article className="control-panel">
        <h2><Activity/>적외선 센서 <span className="pill info">1층 · 최근 60분</span></h2>
        <div className="ir-number">{v.infrared ?? '—'} <small>원시값</small><span>경계값 {v.threshold ?? '—'}</span></div>
        <InfraredChart data={data}/>
        {!liveUrl && <form className="threshold" onSubmit={save}>
          <label htmlFor="limit">화재 경계값</label>
          <input id="limit" type="number" required min="1" max="1023" value={draft} onChange={e => {setDraft(e.target.value);setSaved(false);}}/>
          <button className="solid">저장</button>
          <p role="status" className="subtext">{saved && '저장됨 · '}시연 범위 1~1023 · 측정값이 경계값 이상이면 경계 상태가 됩니다.</p>
        </form>}
      </article>
      <article className="control-panel">
        <h2><Flame/>화재 상태 <span role="status" className={'pill '+(v.fire ? 'alert' : warning ? 'warn' : 'info')}>
          {v.fire ? '화재 발생' : warning ? '경계' : '정상'}
        </span></h2>
        <dl className="readings">
          <div><dt><Lightbulb/>비상문 LED</dt><dd>{v.exitLed == null ? '수신 대기' : v.exitLed ? '켜짐' : '꺼짐'}</dd></div>
          <div><dt>비상문 동작 확인</dt><dd className={result === 'FAIL' ? 'danger' : ''}>{result}</dd></div>
        </dl>
        <p className="subtext">비상문 상태가 요청과 일치하면 PASS, 다르면 FAIL입니다.</p>
        {!liveUrl && <>
          <div className="button-row">
            {!v.fire && <button className="action" onClick={() => onSimulate('irTest')}>{v.irTest ? '시연 종료' : '적외선 상승 시연'}</button>}
            <button className="solid alarm-button" disabled={!v.fire && !warning} onClick={() => onSimulate('fire')}>
              {v.fire ? '경보 해제' : '화재 확정'}
            </button>
          </div>
          <div className="command" role="status"><b>아두이노 명령 시연</b>
            <p>{v.fire ? '비상문 LED 켜기 · 비상문 개방' : '화재 확정 대기'}</p>
            <small>실제 장치에는 전송되지 않습니다.</small>
          </div>
        </>}
      </article>
    </div>
    <EmergencyExit values={v} onSimulate={onSimulate}/>
  </>;
}
