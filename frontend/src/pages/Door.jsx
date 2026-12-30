import React, { lazy, Suspense } from 'react';
import { ArrowRight, DoorOpen, DoorClosed, ScanLine } from 'lucide-react';
import { liveUrl } from '../data/telemetry';
import EventList from '../components/EventList';

const BuildingMap = lazy(() => import('../components/BuildingMap'));

// 출입문 상태와 RFID 태그 시연, 수동 제어를 1층 배치도와 함께 표시한다.
export default function Door({ data, onSimulate }) {
  const v = data?.values;
  const events = data?.events.filter(e => /출입문/.test(e.source)).slice(0,5) || [];
  return <>
    <div className="hero door-map">
      <div className="hero-text">
        <div className="map-label"><span/> 1F · RFID</div>
        <h2>1층 출입문</h2>
        <dl className="map-status" aria-live="polite">
          <div><dt>출입문 상태</dt><dd>{!v ? '수신 대기' : v.door ? '열림' : '닫힘'}</dd></div>
          <div><dt>최근 인증</dt><dd>{v?.access || '—'}</dd></div>
        </dl>
        {!liveUrl && <>
          <div className="door-actions">
            <button className="map-tag" disabled={v.door} onClick={() => onSimulate('openDoor')}><DoorOpen size={16}/>열기</button>
            <button className="map-tag" disabled={!v.door} onClick={() => onSimulate('closeDoor')}><DoorClosed size={16}/>닫기</button>
          </div>
          <button className="map-tag" disabled={v.door} onClick={() => onSimulate('access')}><ScanLine size={16}/>카드 태그 시연</button>
          <p>{v.autoClose ? '인증 승인 · 자동 닫힘 대기 중' : '카드로 열면 4초 뒤에 닫힙니다.'}</p>
        </>}
        <a className="map-link" href="#rfid">RFID 관리 <ArrowRight size={14}/></a>
      </div>
      <Suspense fallback={<div className="map-stage"/>}><BuildingMap selected={1} values={v}/></Suspense>
    </div>
    <div className="section-head"><h2>최근 출입 기록</h2><a className="more" href="#events">이벤트 기록 <ArrowRight size={14}/></a></div>
    <section className="panel"><EventList events={events}/></section>
  </>;
}
