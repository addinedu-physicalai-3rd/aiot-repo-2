import React from 'react';
import { ArrowUp, ArrowDown, ArrowDownUp, DoorClosed, DoorOpen } from 'lucide-react';
import { liveUrl } from '../data/telemetry';

// 층 이동 및 문 상태를 동일한 승강기 모형에 표시한다.
export default function Elevator({ values, onSimulate }) {
  const { floor, liftMotion, liftDoor } = values || {};
  const moving = liftMotion === 'up' || liftMotion === 'down';
  const Direction = moving ? (liftMotion === 'up' ? ArrowUp : ArrowDown) : ArrowDownUp;
  const Door = liftDoor ? DoorOpen : DoorClosed;
  const state = { idle: '정지', up: '상승 중', down: '하강 중' }[liftMotion];
  const destination = moving ? 3 - floor : floor;
  return <section className="control-layout">
    <div className="lift-scene">
      <div className="map-label"><span/> ELEVATOR 01</div>
      <div className="shaft" aria-hidden="true">
        {[2,1].map(n => <div key={n} className={floor === n ? 'landing here' : 'landing'}>{n}F</div>)}
        {floor && <div className={'cabin' + (liftDoor ? ' open' : '')}
          style={{ transform: destination === 2 ? 'translateY(-126px)' : 'none' }}>
          <span>{moving ? (liftMotion === 'up' ? '▲' : '▼') : floor + 'F'}</span>
          <div className="lift-panels"/>
        </div>}
      </div>
    </div>
    <article className="control-panel">
      <h2>운행 현황 <span className="pill info">1층 ↔ 2층</span></h2>
      <dl className="readings" aria-live="polite">
        <div><dt>현재 층</dt><dd>{floor ? floor+'층' : '수신 대기'}</dd></div>
        <div><dt><Direction/>이동 상태</dt><dd>{state || '수신 대기'}</dd></div>
        <div><dt><Door/>엘리베이터 문</dt><dd>{liftDoor == null ? '수신 대기' : liftDoor ? '열림' : '닫힘'}</dd></div>
      </dl>
      {!liveUrl && <>
        <button className="solid" disabled={moving || liftDoor} onClick={() => onSimulate('lift')}>
          <Direction size={16}/>{moving ? destination+'층으로 이동 중' : liftDoor ? '문 닫힘 대기' : (3-floor)+'층 호출 시연'}
        </button>
        <p className="subtext">도착하면 문이 열리고 3초 뒤에 닫힙니다.</p>
      </>}
    </article>
  </section>;
}
