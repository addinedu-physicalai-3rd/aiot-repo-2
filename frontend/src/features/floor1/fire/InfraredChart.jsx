import React, { useState } from 'react';
import { chartRanges, chartSegments } from './fire';
import './chart.css';

const clock = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit' });

// 선택한 시간 동안의 적외선 실측값과 현재 경계값을 같은 눈금으로 비교한다.
export default function InfraredChart({ data }) {
  const [range, setRange] = useState(60);
  const { label } = chartRanges.find(item => item.seconds === range);
  const { start, segments } = chartSegments(data.infrared, range * 1000);
  const threshold = data.values.threshold;
  const max = 1023;
  const y = value => 177 - 154 * value / max;
  const x = at => 43 + 448 * (at - start) / (range * 1000);
  const last = data.infrared.at(-1);

  return <>
    <label className="ir-range">표시 시간
      <select value={range} onChange={event => setRange(Number(event.target.value))}>
        {chartRanges.map(item => <option key={item.seconds} value={item.seconds}>{item.label}</option>)}
      </select>
    </label>
    {!last ? <p className="empty">적외선 수신 대기</p> :
      <svg className="ir-chart" viewBox="0 0 500 210" role="img" aria-label={'최근 ' + label + ' 적외선 수치와 화재 경계값'}>
        <defs><linearGradient id="ir-fill" x2="0" y2="1"><stop stopColor="#54ae86" stopOpacity=".35"/><stop offset="1" stopColor="#54ae86" stopOpacity=".02"/></linearGradient></defs>
        {[max, Math.round(max / 2), 0].map(n => <g key={n}>
          <text x="35" y={y(n) + 4} textAnchor="end">{n}</text><path d={'M43 ' + y(n) + 'h448'} stroke="#dee7e1"/>
        </g>)}
        {segments.map(points => {
          const line = points.map(point => x(point.at) + ',' + y(point.value)).join(' ');
          return <g key={points[0].at}>
            <polygon points={x(points[0].at) + ',177 ' + line + ' ' + x(points.at(-1).at) + ',177'} fill="url(#ir-fill)"/>
            <polyline points={line} fill="none" stroke="#267457" strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round"/>
          </g>;
        })}
        {threshold != null && <path d={'M43 ' + y(threshold) + 'h448'} stroke="#ca5b38" strokeDasharray="6 4" strokeWidth="1.7"/>}
        <circle cx={x(last.at)} cy={y(last.value)} r="4.5" fill="#267457"/>
        {[['start', 0], ['middle', 0.5], ['end', 1]].map(([anchor, part]) =>
          <text key={anchor} x={43 + 448 * part} y="201" textAnchor={anchor}>{clock.format(start + range * 1000 * part)}</text>)}
      </svg>}
  </>;
}
