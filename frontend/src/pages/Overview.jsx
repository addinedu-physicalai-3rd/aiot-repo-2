import React, { lazy, Suspense } from 'react';
import { ArrowRight, DoorOpen, ScanLine, ShieldCheck, Thermometer, UsersRound } from 'lucide-react';
import { liveUrl } from '../data/telemetry';
import { floorReadings, summarizeRooms } from '../data/rooms';
import RoomOverview from '../components/RoomOverview';
import Facilities from './Facilities';
import EmergencyExit from '../components/EmergencyExit';
import Trends from '../components/Trends';

// 3D 장면을 불러오는 동안 나머지 관제 화면을 먼저 표시한다.
const BuildingMap = lazy(() => import('../components/BuildingMap'));

// 1층은 건물 설비값을, 2층은 공간별 관리의 센서값과 제어 출력을 표시한다.
function MapStatus({ floor, values, summary }) {
  if (floor === 1 && !values) return <p>센서값 수신 대기</p>;
  const moving = { up: '상승 중', down: '하강 중' }[values?.liftMotion];
  const rows = floor === 1 ? [
    ['재실 인원', values.people[0] + '명'],
    ['엘리베이터', values.floor + '층' + (moving ? ' · '+moving : '')],
    ['RFID 출입문', values.door ? '열림' : '닫힘'],
    ['비상문', values.emergencyDoor == null ? '수신 대기' : values.emergencyDoor ? '열림' : '닫힘'],
    ['불꽃 센서', values.fire ? '감지' : '감지 없음'],
  ] : Object.values(floorReadings(summary));
  return <dl className="map-status">
    {rows.map(([name, state]) => <div key={name}><dt>{name}</dt><dd>{state}</dd></div>)}
    {values?.fire && <div className="map-alarm"><dt>1층 화재</dt><dd>경보</dd></div>}
  </dl>;
}

// 1층을 선택하면 기존 건물 종합 지표와 출입·화재 설비를 보여 준다.
function BuildingOverview({ data, onSimulate, summary }) {
  const v = data?.values;
  // 최근 측정값으로 재실 인원, 온도, 출입문, 화재 상태 카드의 내용을 구성한다.
  const metrics = [
    [UsersRound, '재실 인원', v && v.people[0] + v.people[1], '명', v ? '1F ' + v.people[0] + '명  ·  2F ' + v.people[1] + '명' : '인원 수신 대기', 'purple'],
    [Thermometer, '실내 온도', v?.temperature, '°C', v ? '상대 습도 ' + v.humidity + '%' : '환경 수신 대기', 'amber'],
    [DoorOpen, 'RFID 출입문', v && (v.door ? '열림' : '닫힘'), '', v ? '최근 인증 ' + v.access : '출입 수신 대기', 'blue'],
    [ShieldCheck, '화재 감지', v && (v.fire ? '경보' : '정상'), '', v ? (v.fire ? '불꽃 감지' : '감지 없음') : '상태 수신 대기', v?.fire ? 'red' : 'green']
  ];
  return <>
    <div className="section-head"><h2>주요 지표</h2><small>1층 · 2층 종합</small></div>
    <section className="metrics">
      {metrics.map(([Icon, title, value, unit, caption, color]) => (
        <article key={title} className="metric">
          <div><span>{title}</span><i className={color}><Icon size={17}/></i></div>
          <strong>{value ?? '—'} <em>{unit}</em></strong><small>{caption}</small>
        </article>
      ))}
    </section>
    <EmergencyExit values={v} onSimulate={onSimulate}/>
    <Trends data={data}/>
    <Facilities data={data} summary={summary}/>
  </>;
}

// 3D 배치도는 유지하고 선택한 층에 맞춰 하단의 데이터 영역을 교체한다.
export default function Overview({ data, floor, onFloorChange, onSimulate, sample, selectRoom }) {
  const v = data?.values;
  const summary = summarizeRooms(sample.rooms);
  return <>
    <section className="hero">
      <div className="hero-text">
        <div className="map-label"><span/> BUILDING MAP</div>
        <h2>층별 배치도</h2>
        <div className="seg dark" role="group" aria-label="층 선택">
          {[1, 2].map(n => (
            <button aria-pressed={floor === n} key={n} onClick={() => onFloorChange(n)}>
              {n}층
            </button>
          ))}
        </div>
        <MapStatus floor={floor} values={v} summary={summary}/>
        <div className="map-actions">
          {/* 데모에서는 배치도를 보면서 RFID 출입문을 열고 닫는다. */}
          {floor === 1 && !liveUrl && v && (
            <button className="map-tag" onClick={() => onSimulate(v.door ? 'closeDoor' : 'access')}>
              <ScanLine size={14}/>{v.door ? '출입문 닫기' : '카드 태그 시연'}
            </button>
          )}
          {floor === 2 && <><a className="map-link" href="#ventilation">스마트 환기 제어 <ArrowRight size={14}/></a>
            <a className="map-link" href="#lighting">조명 모니터링 <ArrowRight size={14}/></a></>}
          {floor === 1 && <a className="map-link" href="#door">출입문 <ArrowRight size={14}/></a>}
        </div>
      </div>
      <Suspense fallback={<div className="map-stage" aria-label="배치도 로딩 중"/>}>
        <BuildingMap selected={floor} values={floor === 2 ? summary : v}/>
      </Suspense>
    </section>
    {floor === 2
      ? <RoomOverview sample={sample} summary={summary} selectRoom={selectRoom}/>
      : <BuildingOverview data={data} onSimulate={onSimulate} summary={summary}/>}
  </>;
}
