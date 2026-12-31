import React, { useEffect, useState } from 'react';
import Climate from '../../pages/Climate';
import { monitor, reading } from './monitor';

const base = (import.meta.env.VITE_API_URL || '').replace(/\/$/, '');

function useApi(path, interval) {
  const [state, setState] = useState({});
  useEffect(() => {
    const controller = new AbortController();
    let timer;
    async function refresh() {
      try {
        const response = await fetch(base + path, {
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]),
        });
        if (!response.ok) throw new Error(response.status);
        const data = await response.json();
        if (!controller.signal.aborted) setState({path, data, now: Date.now()});
      } catch {
        if (!controller.signal.aborted) setState({path, error: true});
      }
      if (!controller.signal.aborted) timer = setTimeout(refresh, interval);
    }
    refresh();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [path, interval]);
  return state.path === path ? state : {};
}

function FloorMonitor({floor}) {
  const [hours, setHours] = useState(24);
  const [selectedRoom, selectRoom] = useState('');
  const query = new URLSearchParams({floor});
  const locations = useApi('/api/rooms?' + query, 60000);
  const names = locations.data?.map(item => item.room) ?? [];
  const room = names.includes(selectedRoom) ? selectedRoom : '';
  const sensors = useApi('/api/device-sensors?' + query, 10000);
  if (room) query.set('room', room);
  const trend = useApi('/api/environment/trend?' + query + '&period=' + (hours === 168 ? '7d' : hours+'h'), 60000);
  if (locations.error) return <p role="alert">방 목록을 불러올 수 없습니다. 1분 후 다시 시도합니다.</p>;
  if (!locations.data) return <p role="status">방 목록 조회 중…</p>;
  if (!names.length) return <p className="control-panel empty">이 층에는 등록된 방이 없습니다.</p>;
  const scope = room ? [room] : names;
  const history = (trend.data?.data || []).map(row => ({
    at: Date.parse(row.time), rooms: [reading(row)],
  }));
  const message = trend.error ? '추이를 불러올 수 없습니다.' : !trend.data ? '추이 조회 중…' : '';
  return <>
    <div className="climate-filter">
      <label>방 번호
        <select value={room} onChange={event => selectRoom(event.target.value)}>
          <option value="">전체 공간</option>
          {names.map(name => <option key={name} value={name}>{name}</option>)}
        </select>
      </label>
      {sensors.error && <span role="alert">센서 조회 실패 · 10초 후 다시 시도합니다.</span>}
      {!sensors.error && !sensors.data && <span role="status">센서 조회 중…</span>}
    </div>
    <Climate {...monitor(sensors.data ?? [], scope)} history={history} now={trend.now ?? sensors.now}
      live={{hours, setHours, message}}/>
  </>;
}

export default function EnvironmentMonitor({page}) {
  const {data: floors, error} = useApi('/api/floors', 60000);
  const [selected, select] = useState('2');
  const floor = floors?.includes(selected) ? selected : floors?.[0];
  return <>
    <div className="page-title room-title">
      <div><p className="kicker">{page.caption}</p><h1>{page.label}</h1></div>
      {floor && <div className="seg" role="group" aria-label="층 선택">
        {floors.map(id => <button key={id} aria-pressed={id === floor}
          onClick={() => select(id)}>{/^\d+$/.test(id) ? id+'층' : id}</button>)}
      </div>}
    </div>
    {floor ? <FloorMonitor key={floor} floor={floor}/> :
      <p className="control-panel empty" role="status">{error ? '층 정보를 불러올 수 없습니다. API 연결을 확인해 주세요.'
        : floors ? '등록된 층이 없습니다.' : '층 정보 조회 중…'}</p>}
  </>;
}
