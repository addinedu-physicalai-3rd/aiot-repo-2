import React from 'react';
import { clock, day, levelName } from '../data/telemetry';

// 발생 위치와 시각을 표시하고 전체 기록 화면에서는 날짜와 경보 등급도 보여 준다.
export default function EventList({events,full=false}) {
  return <div className={'event-list '+(full?'full':'')}>{events.length?events.map((e,i)=><div className="event" key={e.at+'-'+i}>
    <span className={'event-dot '+e.level}></span><div className="event-main"><b>{e.title}</b><small>{e.floor?e.floor+'층 · ':''}{e.source}</small></div>
    {full&&<span className={'pill '+e.level}>{levelName[e.level]}</span>}<time>{full&&day(e.at)+' '}{clock(e.at)}</time>
  </div>):<p className="empty">표시할 이벤트가 없습니다.</p>}</div>
}
