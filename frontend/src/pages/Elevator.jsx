import React, { lazy, Suspense, useEffect, useState } from 'react';
import { ArrowUp, ArrowDown, ArrowDownUp, DoorClosed, DoorOpen } from 'lucide-react';
import { liveUrl } from '../data/telemetry';
import { caption, elevatorUrl, useElevator } from '../hooks/useElevator';
import ElevatorControl from '../components/ElevatorControl';

const ElevatorScene = lazy(() => import('../components/ElevatorScene'));

// 통합 게이트웨이(SSE)로만 받을 때의 값을 엘리베이터 상태 모양으로 바꾼다.
function fromTelemetry({ floor, liftMotion, liftDoor, fire } = {}) {
  if (!floor) return {};
  const motion = !liftMotion || liftMotion === 'idle' ? 'stop' : liftMotion;
  return { floor, motion, target: motion === 'stop' ? floor : motion === 'up' ? 2 : 1, at_floor: motion === 'stop',
    door: liftDoor ? 'open' : 'closed', emergency: fire };
}

// 실물 엘리베이터가 스스로 움직이면 그 상태를 받아 화면에 똑같이 보여 준다.
export default function Elevator({ values, onSimulate }) {
  const elevator = useElevator();
  const [flat, setFlat] = useState(false);
  const gateway = !elevatorUrl && Boolean(liveUrl);
  const { data } = elevator;
  const status = gateway ? fromTelemetry(values) : (data?.online && { ...data.status, nearest: true }) || {};
  const fires = gateway ? [] : data?.fires || [];
  const { floor, motion, door, target } = status;
  const moving = motion === 'up' || motion === 'down';
  const opened = door === 'open' || door === 'opening';
  const Direction = moving ? (motion === 'up' ? ArrowUp : ArrowDown) : ArrowDownUp;
  const Door = opened ? DoorOpen : DoorClosed;
  const state = { stop: '정지', up: '상승 중', down: '하강 중', held: '서버가 정지시킴', homing: '1층 찾는 중', fault: '고장' }[motion];
  const demo = Boolean(data?.demo) && !gateway;

  // 시연 중에는 통합 개요의 층 표시도 같은 층으로 맞춘다.
  useEffect(() => {
    if (demo && status.at_floor && values?.liftMotion === 'idle' && !values.liftDoor && values.floor !== floor) onSimulate('lift');
  }, [demo, status.at_floor, floor, values?.liftMotion, values?.liftDoor, values?.floor]);

  return <section className="control-layout">
    <div className={flat ? 'lift-scene' : 'lift-scene lift-photo'}>
      {flat ? <div className="shaft" aria-hidden="true">
        {[2,1].map(n => <div key={n} className={floor === n ? 'landing here' : 'landing'}>{n}F</div>)}
        {floor && <div className={'cabin' + (opened ? ' open' : '')}
          style={{ transform: (moving ? target : floor) === 2 ? 'translateY(-126px)' : 'none' }}>
          <span>{moving ? (motion === 'up' ? '▲' : '▼') : floor + 'F'}</span>
          <div className="lift-panels"/>
        </div>}
      </div> : <>
        <Suspense fallback={null}>
          <ElevatorScene state={{ ...status, fires }} onFail={() => setFlat(true)}/>
        </Suspense>
        <p className={'lift-caption' + (status.emergency ? ' alert' : '')} aria-hidden="true">{caption(status, fires)}</p>
      </>}
    </div>
    <article className="control-panel">
      <h2>운행 현황 <span className="pill info">1층 ↔ 2층</span></h2>
      <dl className="readings" aria-live="polite">
        <div><dt>현재 층</dt><dd>{floor ? floor+'층' : '수신 대기'}</dd></div>
        <div><dt><Direction/>이동 상태</dt><dd>{state || '수신 대기'}</dd></div>
        <div><dt><Door/>엘리베이터 문</dt><dd>{door == null ? '수신 대기' : opened ? '열림' : '닫힘'}</dd></div>
      </dl>
      {!gateway && <ElevatorControl {...elevator}/>}
    </article>
  </section>;
}
