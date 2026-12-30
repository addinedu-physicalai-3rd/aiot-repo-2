import React, { useRef, useState } from 'react';
import { ArrowDownRight, Check, Fan, SlidersHorizontal, UsersRound, Wind, Wrench } from 'lucide-react';
import { canControlFan, fanFields, toPwm, validFanPolicy } from '../data/rooms.js';
import '../styles/ventilation.css';

// 각 공간의 환풍기 출력과 현재 센서값을 한 버튼에 모아 제어 대상을 선택한다.
function FanCard({ room, selected, onSelect }) {
  const { name, device, speed, co2, people, fanMode } = room;
  const locked = !canControlFan(room);
  return <button type="button" className="vent-card" aria-pressed={selected} disabled={locked}
    aria-controls="vent-controls" onClick={onSelect}>
    <span className="vent-line">
      <span><b>{name}</b><small>{device}</small></span>
      {!locked && <span className={'pill ' + (fanMode === 'auto' ? '' : 'demo')}>{fanMode === 'auto' ? '자동' : '수동'}</span>}
    </span>
    <span className="vent-reading" aria-hidden={locked}>
      <span className={'vent-rotor' + (speed ? ' active' : '')}
        style={{ '--turn': (speed ? 72 / speed : 0) + 's' }}><Fan size={24} strokeWidth={1.7}/></span>
      <strong>{speed}<span>%</span></strong>
      <small>{speed ? '운전 중' : '정지'} · PWM {toPwm(speed)}</small>
    </span>
    <span className="vent-track"><span style={{ width: speed + '%' }}/></span>
    <span className="vent-line vent-foot" aria-hidden={locked}>
      <span className="vent-sensors"><Wind size={15} aria-label="CO₂"/> {co2} ppm <UsersRound size={14} aria-label="재실"/> {people}명</span>
      <span>{selected ? '선택됨' : '제어 설정'} <ArrowDownRight size={14}/></span>
    </span>
    {locked && <span className="vent-maintenance"><span><Wrench size={17} aria-hidden="true"/>(점검중)</span></span>}
  </button>;
}

// 정지 상태의 수동 설정값과 운전 중의 출력 예시를 구분해 표시한다.
function FanControls({ room, rooms, selectRoom, dispatch }) {
  const { id, fanMode, manualSpeed, speed } = room;
  const auto = fanMode === 'auto';
  const on = speed > 0;
  const change = patch => dispatch({ type: 'fan', id, ...patch });
  return <section className="control-panel vent-manual">
    <div className="vent-line">
      <h2><Fan/> 환풍기 제어</h2>
      <select aria-label="환풍기 제어 공간" value={id} onChange={e => selectRoom(e.target.value)}>
        {rooms.map(r => <option key={r.id} value={r.id} disabled={!canControlFan(r)}>
          {r.name}{!canControlFan(r) && ' (점검중)'}
        </option>)}
      </select>
    </div>
    <div className="vent-line vent-option">
      <b>운전 모드</b>
      <div className="seg" role="group" aria-label="운전 모드">
        <button type="button" aria-pressed={auto} onClick={() => change({ mode: 'auto' })}>자동</button>
        <button type="button" aria-pressed={!auto} onClick={() => change({ mode: 'manual' })}>수동</button>
      </div>
    </div>
    <div className="vent-line vent-option">
      <b>전원 상태</b>
      <span className="vent-power">
        {on ? '운전 중 · ' + speed + '%' : '정지'}
        <button type="button" role="switch" aria-label="환풍기 전원" aria-checked={on}
          disabled={auto} onClick={() => change({ power: !on })}/>
      </span>
    </div>
    <label className="vent-output">
      <span className="vent-line"><b>수동 출력</b><strong>{manualSpeed}%</strong></span>
      <input aria-label="수동 출력" type="range" min="10" max="100" step="5" disabled={auto}
        value={manualSpeed} onChange={e => change({ manualSpeed: e.target.valueAsNumber })}/>
    </label>
    <p className="subtext" role="status">
      {auto ? '자동 모드에서는 CO₂ 농도와 재실 인원에 따라 출력이 바뀝니다.'
        : on ? '슬라이더로 운전 중인 환풍기의 출력을 조절하세요.' : '전원을 켜면 설정한 수동 출력으로 시작합니다.'}
    </p>
    <div className="vent-preview">
      <div className="vent-line"><b>출력 미리보기</b><small>{room.name}</small></div>
      <div className="vent-reading">
        <span className={'vent-rotor' + (on ? ' active' : '')}
          style={{ '--turn': (on ? 72 / speed : 0) + 's' }}><Fan size={23}/></span>
        <strong>{speed}<span>%</span></strong><small>PWM {toPwm(speed)} / 255</small>
      </div>
      <div className="vent-track"><span style={{ width: speed + '%' }}/></div>
    </div>
  </section>;
}

// 센서값이 갱신되어도 편집 중인 숫자는 유지하고 적용할 때만 정책을 변경한다.
function FanPolicy({ room, dispatch }) {
  const [result, setResult] = useState('');
  function save(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const policy = Object.fromEntries(fanFields.map(([key]) => [key, Number(form.get(key))]));
    if (!validFanPolicy(policy)) {
      setResult('invalid');
      return;
    }
    dispatch({ type: 'fanPolicy', id: room.id, policy });
    setResult('saved');
  }
  return <form className="control-panel vent-policy" onSubmit={save} onChange={() => setResult('')}>
    <h2><SlidersHorizontal/> 자동 환기 정책 <span className="pill">{room.name}</span></h2>
    <div className="vent-fields" key={fanFields.map(([key]) => room[key]).join('-')}>
      {fanFields.map(([key, label, min, max]) => <label key={key}>{label}
        <input type="number" required name={key} defaultValue={room[key]} min={min} max={max} step="1"/>
      </label>)}
    </div>
    <div className="vent-stages">
      <span>작동 <b>40%</b></span><span>중속 <b>70%</b></span><span>고속 <b>100%</b></span>
    </div>
    <p className="subtext">운전 중에는 정지 기준 이하에서 팬이 멈춥니다. 단계별 출력에 설정한 인원마다 10%p를 더하며 최대 100%까지 올립니다.</p>
    <div className="vent-actions">
      {result === 'invalid' && <span role="alert" className="danger">정지 &lt; 작동 &lt; 중속 &lt; 고속 순으로 입력하세요.</span>}
      {result === 'saved' && <span role="status">{room.fanMode === 'manual' ? '자동 모드에서 미리 볼 수 있습니다.' : '미리보기에 반영했습니다.'}</span>}
      <button type="submit" className="solid"><Check size={15}/> 정책 적용</button>
    </div>
  </form>;
}

// 공간 카드와 드롭다운이 같은 선택값을 사용하며, 다른 공간을 고르면 해당 정책을 불러온다.
export default function Ventilation({ rooms, room, selectRoom, dispatch }) {
  const controls = useRef(null);
  function openSettings(id) {
    selectRoom(id);
    controls.current.focus({ preventScroll: true });
    controls.current.scrollIntoView({ block: 'start' });
  }
  return <div className="ventilation">
    <div className="section-head">
      <div>
        <h2>공간별 환풍기</h2>
        <small>공간을 선택해 운전 모드와 환기 기준을 조정하세요.</small>
      </div>
      <small>제어 가능 {rooms.filter(canControlFan).length}곳 · 운전 중 {rooms.filter(r => r.speed > 0).length}곳</small>
    </div>
    <div className="vent-cards">
      {rooms.map(r => <FanCard key={r.id} room={r} selected={room?.id === r.id} onSelect={() => openSettings(r.id)}/>)}
    </div>
    {room && <div className="vent-settings" id="vent-controls" tabIndex={-1} ref={controls}>
      <FanControls room={room} rooms={rooms} selectRoom={selectRoom} dispatch={dispatch}/>
      <FanPolicy key={room.id} room={room} dispatch={dispatch}/>
    </div>}
  </div>;
}
