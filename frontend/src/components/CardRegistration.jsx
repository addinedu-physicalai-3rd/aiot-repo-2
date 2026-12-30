import React, { useEffect, useRef, useState } from 'react';
import { CheckCircle2, ScanLine } from 'lucide-react';
import { liveUrl } from '../data/telemetry';

// 실제 리더기가 없는 시연에서는 4바이트 예시 UID를 한 번 생성한다.
function demoUid() {
  const bytes = crypto.getRandomValues(new Uint8Array(4));
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('').toUpperCase();
}

// 등록 창이 태그를 기다릴 때만 리더기에서 보낸 첫 번째 유효한 UID를 받아 둔다.
export default function CardRegistration({ reader, user, onSave, onCancel }) {
  const dialog = useRef(null);
  const nameInput = useRef(null);
  const [uid, setUid] = useState(user.uid || '');
  const [name, setName] = useState(user.name || '');
  const [error, setError] = useState('');
  const editing = Boolean(user.id);

  useEffect(() => {
    const modal = dialog.current;
    modal.showModal();
    return () => modal.close();
  }, []);

  useEffect(() => {
    if (uid) {
      nameInput.current.focus();
      return;
    }
    if (!reader) return;
    function receive(event) {
      try {
        const card = JSON.parse(event.data);
        const value = card.uid.replace(/[\s:-]/g, '').toUpperCase();
        if (!/^(?:[0-9A-F]{8}|[0-9A-F]{14}|[0-9A-F]{20})$/.test(value)) throw Error('UID');
        setUid(previous => previous || value);
        setError('');
      } catch {
        setError('카드 번호를 읽지 못했습니다. 다시 태그해 주세요.');
      }
    }
    reader.addEventListener('rfid', receive);
    return () => reader.removeEventListener('rfid', receive);
  }, [reader, uid]);

  // 이름은 유지한 채 현재 UID를 비우고 다음 카드 태그를 기다린다.
  function rescan() {
    setError('');
    setUid('');
  }

  function submit(event) {
    event.preventDefault();
    if (!uid || !name.trim()) return;
    const failure = onSave({ name: name.trim(), uid });
    if (failure) setError(failure);
  }

  return (
    <dialog className="card-dialog" ref={dialog} aria-labelledby="card-title" onCancel={onCancel}>
      <h2 id="card-title">{editing ? '등록 정보 수정' : 'RFID 카드 등록'}</h2>
      <form onSubmit={submit}>
        <div className="card-reader" role="status">
          {uid ? <CheckCircle2 size={22}/> : <ScanLine size={24}/>}
          {uid ? '카드 번호가 입력되었습니다.' : '리더기에 카드를 대 주세요.'}
          {!uid && !liveUrl && (
            <button type="button" className="action" onClick={() => setUid(demoUid())}>
              카드 태그 시연
            </button>
          )}
        </div>
        <div>
          <div className="uid-label">
            <label htmlFor="rfid-uid">카드 번호 (UID)</label>
            {uid && <button type="button" className="more" onClick={rescan}>다시 태그</button>}
          </div>
          <input id="rfid-uid" value={uid} placeholder="카드 인식 대기 중" readOnly/>
        </div>
        <label>사용자 이름
          <input ref={nameInput} id="rfid-name" placeholder="이름 입력" maxLength={40} value={name}
            disabled={!uid} required onChange={event => setName(event.target.value)}/>
        </label>
        {error && <p role="alert" className="danger">{error}</p>}
        <div className="row-actions">
          <button type="button" className="action" onClick={onCancel}>취소</button>
          <button className="primary" disabled={!uid || !name.trim()}>{editing ? '수정 저장' : '저장'}</button>
        </div>
      </form>
    </dialog>
  );
}
