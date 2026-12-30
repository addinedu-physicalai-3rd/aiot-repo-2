import React from 'react';
import { Fan, Table2 } from 'lucide-react';
import { canControlFan, summarizeRooms } from '../data/rooms';
import { ClimatePanels, ClimateSummary } from '../components/ClimatePanels';

// 장치별 원본 측정값과 제어 결과를 단위와 함께 표시한다.
export default function Climate({rooms, history, now, selectRoom, devices = rooms, summary, live}) {
  if (!rooms.length) return <p className="empty">등록된 공간이 없습니다.</p>;
  return <div className="climate">
    <ClimateSummary summary={summary ?? summarizeRooms(rooms)}/>
    <ClimatePanels rooms={rooms} history={history} now={now} selectRoom={selectRoom} live={live}/>
    <section className="control-panel log-panel climate-data">
      <h2><Table2/>센서 데이터</h2>
      <table aria-label="공간별 센서 데이터">
        <thead><tr>{['공간','장치 ID','온도','습도','CO₂','재실 인원','환풍기'].map(title=><th key={title}>{title}</th>)}</tr></thead>
        <tbody>
          {!devices.length && <tr><td colSpan={7}>표시할 장치 데이터가 없습니다.</td></tr>}
          {devices.map(r => <tr key={r.id}>
          <td data-label="공간">{r.name}</td><td data-label="장치 ID"><code>{r.device}</code>{live && <small style={{display:'block'}}>{Number.isFinite(r.at) ? new Date(r.at).toLocaleString('ko-KR') : '측정 대기'}</small>}</td>
          <td data-label="온도">{r.temp == null ? '—' : r.temp.toFixed(1)+' °C'}</td><td data-label="습도">{r.hum == null ? '—' : r.hum.toFixed(1)+' %'}</td>
          <td data-label="CO₂">{r.co2 == null ? '—' : r.co2+' ppm'}</td><td data-label="재실 인원">{r.people == null ? '—' : r.people+'명'}</td>
          <td data-label="환풍기">{live && r.speed == null ? '—' : live || canControlFan(r)
            ? <span className={'pill' + (r.speed ? '' : ' idle')}><Fan size={14}/>{r.speed ? '가동 '+r.speed+'%' : '정지'}</span>
            : <span className="pill idle">점검중</span>}</td>
        </tr>)}</tbody>
      </table>
    </section>
  </div>;
}
