import React, {useState} from 'react';
import DeviceGrid from '../components/DeviceGrid';
import EventList from '../components/EventList';

// 개요에서 층별 시설을 고르고 각 기능의 독립 탭으로 이동한다.
export default function Facilities({ data, summary }) {
  const [floor, setFloor] = useState('전체');
  return <div className="lower">
    <section>
      <div className="section-head"><h2>시설 현황</h2>
        <div className="seg" aria-label="시설 표시 층">{['전체', 1, 2].map(n =>
          <button key={n} aria-pressed={floor === n} onClick={() => setFloor(n)}>{n === '전체' ? n : n+'층'}</button>)}</div>
      </div>
      <DeviceGrid floor={floor} values={data?.values} summary={summary}/>
    </section>
    <section>
      <div className="section-head"><h2>최근 이벤트</h2><a className="more" href="#events">전체 보기 →</a></div>
      <div className="panel"><EventList events={(data?.events || []).slice(0, 6)}/></div>
    </section>
  </div>;
}
