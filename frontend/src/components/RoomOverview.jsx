import React from 'react';
import { ArrowUpRight, Fan, Lightbulb } from 'lucide-react';
import { toPwm } from '../data/rooms';
import { ClimatePanels, ClimateSummary } from './ClimatePanels';
import '../styles/room-overview.css';

// 제어 가능한 공간의 현재 모드와 출력을 보여 주고 해당 관리 탭으로 연결한다.
function EquipmentCard({ href, icon: Icon, title, room, mode, readings }) {
  return <a className="control-panel" href={href}>
    <h2><Icon/>{title}<ArrowUpRight size={17} aria-hidden="true"/></h2>
    <p className="subtext">{room.name} · {mode === 'auto' ? '자동' : '수동'} 모드</p>
    <dl>
      {readings.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
    </dl>
  </a>;
}

// 2층 전체의 환경 요약과 사무실 장비 상태를 한눈에 비교한다.
export default function RoomOverview({ sample, summary, selectRoom }) {
  const { rooms, history, now } = sample;
  const { lightRoom, fanRoom } = summary;
  return <>
    <div className="section-head">
      <h2>2층 주요 지표</h2>
      <a className="more" href="#climate">환경·재실 모니터링 <ArrowUpRight size={15}/></a>
    </div>
    <div className="climate">
      <ClimateSummary summary={summary}/>
      <section className="overview-equipment" aria-label="2층 장비 상태">
        {lightRoom && <EquipmentCard href="#lighting" icon={Lightbulb} title="조명 모니터링"
          room={lightRoom} mode={lightRoom.lightMode} readings={[
            ['조명 상태', lightRoom.brightness > 0 ? '점등' : '소등'],
            ['밝기', lightRoom.brightness + '%'],
            ['조도 ADC', lightRoom.adc],
            ['PWM 출력', toPwm(lightRoom.brightness) + ' / 255'],
          ]}/>}
        {fanRoom && <EquipmentCard href="#ventilation" icon={Fan} title="스마트 환기 제어"
          room={fanRoom} mode={fanRoom.fanMode} readings={[
            ['운전 상태', fanRoom.speed > 0 ? '운전 중' : '정지'],
            ['환풍기 출력', fanRoom.speed + '%'],
            ['CO₂ 농도', fanRoom.co2 + ' ppm'],
            ['PWM 출력', toPwm(fanRoom.speed) + ' / 255'],
          ]}/>}
      </section>
      <ClimatePanels rooms={rooms} history={history} now={now} selectRoom={selectRoom}/>
    </div>
  </>;
}
