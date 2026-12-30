import React, { useState } from 'react';
import { Unplug } from 'lucide-react';
import { canControlFan } from '../data/rooms';
import { LightingMonitor } from './Lighting';
import Climate from './Climate';
import Ventilation from './Ventilation';
import SensorInput from '../components/SensorInput';

// 1층에는 장비가 없으므로 예시 측정값과 조작부를 표시하지 않는다.
function NotInstalled({ pageId }) {
  const equipment = {
    lighting: '조명 설비가',
    climate: '환경·재실 센서가',
    ventilation: '환기 설비가',
  };
  return <section role="status" className="control-panel room-uninstalled">
    <Unplug size={32} aria-hidden="true"/>
    <h2>미설치</h2>
    <p>1층에는 {equipment[pageId]} 설치되어 있지 않습니다.</p>
  </section>;
}

// 공간별 관리의 세 화면에서 선택한 층과 센서 값을 공유한다.
export default function RoomManagement({ page, sample, selected, selectRoom, dispatch }) {
  const { rooms, events, history, now } = sample;
  const [floor, setFloor] = useState(2);
  const lighting = page.id === 'lighting';
  // 환경 탭에서 교육실을 보고 있었더라도 환기 탭은 제어 가능한 공간으로 연다.
  const selectable = page.id === 'ventilation' ? rooms.filter(canControlFan) : rooms;
  const room = selectable.find(r => r.id === selected) ?? selectable[0];

  return <>
    <div className="page-title room-title">
      <div><p className="kicker">{page.caption}</p><h1>{page.label}</h1></div>
      <div className={lighting ? 'room-tools' : 'room-tools with-sensors'}>
        <div className="seg" role="group" aria-label="층 선택">
          {[1, 2].map(n => <button key={n} aria-pressed={floor === n}
            onClick={() => setFloor(n)}>{n}층</button>)}
        </div>
        {!lighting && floor === 2 && room && <SensorInput key={page.id} rooms={selectable} room={room}
          onApply={(id, values) => {
            selectRoom(id);
            dispatch({ type: 'environment', id, values });
          }}/>}
      </div>
    </div>
    {floor === 1 ? <NotInstalled pageId={page.id}/>
      : lighting ? <LightingMonitor {...{rooms, events, history, now, dispatch}}/>
      : page.id === 'climate' ? <Climate {...{rooms, history, now, selectRoom}}/>
      : <Ventilation {...{rooms, room, selectRoom, dispatch}}/>}
  </>;
}
