import React from 'react';
import { DoorClosed, DoorOpen } from 'lucide-react';
import { liveUrl } from '../data/telemetry';

// 개요와 시설 화면에서 1층 비상문 상태를 보여 주고 시연 중에만 수동 조작을 제공한다.
export default function EmergencyExit({ values, onSimulate }) {
  const isOpen = values?.emergencyDoor;
  const Icon = isOpen ? DoorOpen : DoorClosed;
  const state = isOpen != null ? (isOpen ? '열림' : '닫힘') : '수신 대기';

  return (
    <section className="emergency-exit" aria-label="1층 비상문">
      <div className="exit-status">
        <Icon size={19} aria-hidden="true" />
        <b>1층 비상문</b>
        <span role="status" className={isOpen ? 'exit-open' : ''}>{state}</span>
      </div>
      {!liveUrl && values && (
        <div className="exit-buttons">
          <button type="button" disabled={isOpen} onClick={() => onSimulate('openExit')}>열기</button>
          <button type="button" disabled={!isOpen || values.fire} onClick={() => onSimulate('closeExit')}>닫기</button>
        </div>
      )}
      {!liveUrl && values?.fire && <small>화재 경보 중에는 비상문을 열어 둡니다.</small>}
    </section>
  );
}
