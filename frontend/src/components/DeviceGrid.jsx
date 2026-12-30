import React from 'react';
import { ArrowDownUp, ArrowUpRight, Droplets, Fan, Flame, Lightbulb, ScanLine, Sun, Thermometer, UsersRound, Wind } from 'lucide-react';
import { units } from '../data/environment';
import { floorReadings } from '../data/rooms';

// 통합 개요의 시설 카드에 현재 상태와 단위를 표시한다.
function reading(id, v, floor) {
  if (!v) return '—';
  switch (id) {
    case 'door': return v.door ? '열림' : '닫힘';
    case 'elevator': return v.floor+'층';
    case 'fire': return v.fire ? '화재 발생' : '정상';
    case 'people': return (floor === 1 ? v.people[0] : v.people[0]+v.people[1])+'명';
    case 'fan': return v.fan ? '가동' : '정지';
    case 'lights': return v.lights[1] ? '점등' : '소등';
    default: return v[id]+units[id];
  }
}
const devices = [
  {id:'door', icon:ScanLine, label:'RFID 출입문', floors:[1]},
  {id:'elevator', icon:ArrowDownUp, label:'엘리베이터', floors:[1,2]},
  {id:'fire', icon:Flame, label:'화재 감지', floors:[1]},
  {id:'temperature', icon:Thermometer, label:'온도', floors:[2], page:'climate'},
  {id:'humidity', icon:Droplets, label:'습도', floors:[2], page:'climate'},
  {id:'people', icon:UsersRound, label:'재실 인원', floors:[1,2], page:'climate'},
  {id:'air', icon:Wind, label:'공기질', floors:[2], page:'climate'},
  {id:'fan', icon:Fan, label:'환풍기', floors:[2], page:'ventilation'},
  {id:'lux', icon:Sun, label:'조도', floors:[2], page:'lighting'},
  {id:'lights', icon:Lightbulb, label:'스마트 조명', floors:[2], page:'lighting'}
];

// 시설 카드를 누르면 해당 상태를 조작하거나 이력을 볼 수 있는 페이지로 이동한다.
export default function DeviceGrid({ values, floor, summary }) {
  const readings = floor === 2 ? floorReadings(summary) : {};
  return <div className="mini-grid">
    {devices.filter(d => floor === '전체' || d.floors.includes(floor)).map(({ id, page, floors, label, icon:Icon }) =>
      <a key={id} className="device" href={'#'+(page ?? id)}>
        <div className="device-head"><span className="iconbox"><Icon size={18}/></span>
          <small>{floors.map(f => f+'층').join(' · ')}</small><ArrowUpRight size={14}/>
        </div>
        <h3>{readings[id]?.[0] ?? label}</h3>
        <strong className={id === 'fire' && values?.fire ? 'danger' : ''}>
          {readings[id]?.[1] ?? reading(id, values, floor)}
        </strong>
      </a>)}
  </div>;
}
