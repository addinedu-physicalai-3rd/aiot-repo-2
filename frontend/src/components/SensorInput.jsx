import React, { useEffect, useRef, useState } from 'react';
import { ChevronDown, SlidersHorizontal } from 'lucide-react';
import { alertFields, canControlFan, fanFields, sensorFields, validFanPolicy } from '../data/rooms';
import '../styles/sensor-input.css';

// 입력 중인 값은 팝업에만 두고, 선택 공간이 바뀌면 그 공간의 값으로 다시 채운다.
function NumberFields({ fields, room }) {
  return <div className="sensor-fields" key={room.id}>
    {fields.map(([name, label, min, max, step = 1]) => <label key={name}>
      {label}
      <input type="number" name={name} defaultValue={room[name]} min={min} max={max} step={step} required/>
    </label>)}
  </div>;
}

function SensorDialog({ rooms, room, onApply, onClose }) {
  const dialog = useRef(null);
  const limits = useRef(null);
  const [id, setId] = useState(room.id);
  const selected = rooms.find(r => r.id === id);
  const fanAvailable = canControlFan(selected);

  useEffect(() => {
    const modal = dialog.current;
    modal.showModal();
    return () => modal.close();
  }, []);

  // 경계값이 잘못된 경우 접힌 입력란도 펼쳐서 수정할 위치를 알려 준다.
  function submit(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = Object.fromEntries(Array.from(new FormData(form), ([key, value]) => [key, Number(value)]));
    const fields = form.elements;
    fields.tempMax.setCustomValidity(values.tempMin >= values.tempMax ? '온도 상한은 하한보다 높아야 합니다.' : '');
    fields.humMax.setCustomValidity(values.humMin >= values.humMax ? '습도 상한은 하한보다 높아야 합니다.' : '');
    if (fanAvailable) {
      fields.co2On.setCustomValidity(validFanPolicy(values) ? '' : '정지, 작동, 중속, 고속 순으로 값을 높여 주세요.');
    }
    if (limits.current.querySelector('input:invalid')) limits.current.open = true;
    if (!form.reportValidity()) return;
    onApply(selected, values);
    dialog.current.close();
  }

  return <dialog className="sensor-dialog" ref={dialog} aria-labelledby="sensor-title" onClose={onClose}>
    <form noValidate onSubmit={submit}>
      <div className="sensor-body">
        <h2 id="sensor-title">센서 값 시뮬레이션</h2>
        <p>{fanAvailable ? '가상 센서 값을 바꾸면 환경 알림과 자동 환기 상태가 갱신됩니다.'
          : '환풍기 점검 중에는 환경 센서 값과 알림 기준만 변경할 수 있습니다.'}</p>
        <label className="sensor-room">공간
          <select aria-label="공간 선택" value={id} onChange={event => setId(event.target.value)}>
            {rooms.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}
          </select>
        </label>
        <NumberFields fields={sensorFields} room={selected}/>
        <details ref={limits}>
          <summary><SlidersHorizontal size={16}/>경계값 설정<ChevronDown size={17}/></summary>
          <h3>환경 이상 알림</h3>
          <p>온습도가 범위를 벗어나거나 CO₂ 농도가 경보 기준 이상이면 주의로 표시합니다.</p>
          <NumberFields fields={alertFields} room={selected}/>
          {fanAvailable && <>
            <h3>자동 환기 기준</h3>
            <p>CO₂ 농도가 작동 기준 이상이면 환기를 시작하고 정지 기준 이하에서 멈춥니다.</p>
            <NumberFields fields={fanFields} room={selected}/>
          </>}
        </details>
      </div>
      <div className="sensor-actions">
        <button type="button" className="sensor-button secondary" onClick={() => dialog.current.close()}>취소</button>
        <button type="submit" className="sensor-button">값 적용</button>
      </div>
    </form>
  </dialog>;
}

// 두 탭에서 같은 팝업을 열며, 취소하거나 Esc로 닫으면 기존 값을 유지한다.
export default function SensorInput({ rooms, room, onApply }) {
  const [editing, setEditing] = useState(false);
  const [feedback, setFeedback] = useState('');
  useEffect(() => {
    if (!feedback) return;
    const timer = setTimeout(() => setFeedback(''), 2400);
    return () => clearTimeout(timer);
  }, [feedback]);

  return <>
    <button type="button" className="sensor-button"
      aria-haspopup="dialog" onClick={() => { setFeedback(''); setEditing(true); }}>센서 값 입력</button>
    {editing && <SensorDialog rooms={rooms} room={room} onClose={() => setEditing(false)}
      onApply={(target, values) => {
        onApply(target.id, values);
        setFeedback(target.name + '에 센서 값과 경계값을 적용했습니다.');
      }}/>}
    {feedback && <div className="sensor-feedback" role="status">{feedback}</div>}
  </>;
}
