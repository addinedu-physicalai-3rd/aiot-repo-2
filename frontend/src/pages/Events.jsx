import React, { useState } from 'react';
import { Download, RotateCcw, Search } from 'lucide-react';
import { clock, levelName } from '../data/telemetry';

// 필터와 화면, 파일 모두 접속한 기기의 같은 현지 날짜를 사용한다.
function dateKey(at) {
  const date = new Date(at);
  return [date.getFullYear(), date.getMonth()+1, date.getDate()].map(n => String(n).padStart(2,'0')).join('-');
}
const columns = ['이벤트명', '발생 사유', '날짜 및 시각', '층수', '등급'];
function cells(event) {
  return [event.title, event.reason || '센서작동', dateKey(event.at)+' '+clock(event.at),
    event.floor ? event.floor+'층' : '—', levelName[event.level]];
}

// 셀 안의 따옴표와 수식 시작 문자를 처리하고 한글을 위한 UTF-8 BOM을 붙인다.
function csvCell(value) {
  const text = /^\s*[=+@-]/.test(value) ? "'" + value : value;
  return '"' + text.replaceAll('"','""') + '"';
}
function download(events) {
  const csv = [columns,...events.map(cells)].map(row => row.map(csvCell).join(',')).join('\r\n');
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob(['\uFEFF',csv], {type:'text/csv;charset=utf-8'}));
  link.download = 'Floorlink-events-'+dateKey(Date.now())+'.csv';
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

// 검색어와 층, 날짜, 등급을 동시에 적용한 목록 그대로 내보낸다.
export default function Events({ events, level, onLevelChange }) {
  const [floor,setFloor] = useState('');
  const [date,setDate] = useState('');
  const [query,setQuery] = useState('');
  const rows = events.filter(e =>
    (level === '전체' || e.level === level) && (!floor || e.floor === Number(floor)) &&
    (!date || dateKey(e.at) === date) &&
    [e.title,e.source,e.reason].join(' ').toLowerCase().includes(query.trim().toLowerCase()));
  function reset() {
    setFloor('');setDate('');setQuery('');onLevelChange('전체');
  }
  return <section className="control-panel log-panel">
    <div className="log-head">
      <h2>이벤트 목록 <span className="pill info">{rows.length}건</span></h2>
      <button className="solid" disabled={!rows.length} onClick={() => download(rows)}><Download size={16}/>CSV 내보내기</button>
    </div>
    <div className="filters">
      <label><Search size={16}/><input type="search" aria-label="이벤트 검색" placeholder="이벤트명, 사유, 장치 검색" value={query} onChange={e => setQuery(e.target.value)}/></label>
      <select aria-label="층수" value={floor} onChange={e => setFloor(e.target.value)}>
        <option value="">전체 층</option><option value="1">1층</option><option value="2">2층</option>
      </select>
      <select aria-label="등급" value={level} onChange={e => onLevelChange(e.target.value)}>
        <option value="전체">전체 등급</option>
        {Object.entries(levelName).map(([key,label]) => <option key={key} value={key}>{label}</option>)}
      </select>
      <input type="date" aria-label="발생 날짜" value={date} onChange={e => setDate(e.target.value)}/>
      <button className="more" onClick={reset}><RotateCcw size={14}/>초기화</button>
    </div>
    <table>
      <thead><tr>{columns.map(name => <th key={name}>{name}</th>)}</tr></thead>
      <tbody>{rows.map((event,i) => <tr key={event.at+'-'+i}>
        {cells(event).map((value,j) => <td key={columns[j]} data-label={columns[j]}>
          {j === 4 ? <span className={'pill '+event.level}>{value}</span> : value}
        </td>)}
      </tr>)}</tbody>
    </table>
    {!rows.length && <p className="empty" role="status">조건에 맞는 이벤트가 없습니다.</p>}
    <p className="subtext">최근 100건 기준 · 엘리베이터 운행 기록 제외</p>
  </section>;
}
