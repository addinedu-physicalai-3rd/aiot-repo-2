import React, { useEffect, useState } from 'react';
import { BadgeCheck, CreditCard, Search } from 'lucide-react';

import { liveUrl } from '../data/telemetry';
import CardRegistration from '../components/CardRegistration';

const key = 'floorlink.rfid.demo.v1';
const initial = [
  {id:'sample-1', name:'예시 사용자 1', uid:'041AC037', status:'approved'},
  {id:'sample-2', name:'예시 사용자 2', uid:'1F02A09C', status:'pending'}
];
const labels = {pending:'승인 대기', approved:'승인 완료'};
// 이 브라우저에 저장한 카드 목록을 읽고 처음 열 때는 예시 목록을 사용한다.
function read() {
  const raw=localStorage.getItem(key);
  return raw===null ? initial : JSON.parse(raw);
}
// RFID 카드 등록 요청부터 승인, 사용자 정보 수정과 삭제까지 관리하는 화면이다.
export default function Registry({ reader, onSimulate }) {
  const [rows,setRows]=useState([]);
  const [edit,setEdit]=useState(null);
  const [query,setQuery]=useState('');
  const [filter,setFilter]=useState('all');
  const [message,setMessage]=useState('');
  const [deleting,setDeleting]=useState(null);
  useEffect(()=>{
    // 화면을 열거나 다른 탭에서 목록을 변경하면 저장된 카드 목록을 다시 읽는다.
    function sync(){try {setRows(read());} catch {setMessage('브라우저의 카드 목록을 읽을 수 없습니다.');}}
    sync(); window.addEventListener('storage',sync);
    return ()=>window.removeEventListener('storage',sync);
  },[]);
  // 저장된 최신 목록에 변경을 적용한 뒤 화면의 목록과 처리 메시지를 갱신한다.
  function change(apply,notice,eventName) {
    try {
      const next=apply(read());
      localStorage.setItem(key,JSON.stringify(next));
      setRows(next);
      setMessage(notice);
      onSimulate('registry', eventName);
      return;
    } catch (error) {
      const reason = error.message || '저장에 실패했습니다.';
      if (!edit) setMessage(reason);
      return reason;
    }
  }
  // 새 카드 등록과 기존 사용자 수정에 같은 입력 창을 사용한다.
  function openForm(user = {}) {
    setEdit(user);
    setMessage('');
    setDeleting(null);
  }

  // 저장 직전에 최신 목록에서 UID 중복을 확인하고 카드 교체 시 승인을 다시 받는다.
  function save({ name, uid }) {
    const failure = change(list => {
      if (list.some(row => row.id !== edit.id && row.uid === uid)) {
        throw Error('이미 등록된 카드입니다. 다른 카드를 태그해 주세요.');
      }
      if (!edit.id) return [{ id: cryptoId(), name, uid, status: 'pending' }, ...list];
      if (!list.some(row => row.id === edit.id)) throw Error('이미 삭제된 사용자입니다.');
      return list.map(row => row.id === edit.id
        ? { ...row, name, uid, status: row.uid === uid ? row.status : 'pending' }
        : row);
    }, edit.id ? '사용자 정보를 저장했습니다.' : '카드를 등록했습니다. 목록에서 승인해 주세요.', edit.id ? 'RFID 정보 수정' : 'RFID 카드 등록');
    if (failure) return failure;
    setEdit(null);
    setFilter('all');
    setQuery('');
  }
  // 승인 상태와 이름 또는 UID 검색어를 함께 적용해 표시할 사용자를 추린다.
  const matches=rows.filter(r=>(filter==='all'||filter===r.status) && (r.name.toLowerCase().includes(query.trim().toLowerCase())||r.uid.includes(query.trim().toUpperCase())));
  return <div className="registry">
    {edit && <CardRegistration reader={reader} user={edit} onSave={save} onCancel={() => setEdit(null)}/>}
    <section className="registry-list panel">
      <div className="registry-head">
        <h2><BadgeCheck size={20}/>RFID 사용자 <small>{rows.length}명</small></h2>
        <button className="primary" onClick={() => openForm()}><CreditCard size={16}/>등록</button>
      </div>
      <small>이 브라우저에 저장되는 시연용 목록입니다.</small>
      <p role="status" className="form-status">{message}</p>
      <div className="reg-tools"><div className="seg">{[['all','전체'],...Object.entries(labels)].map(([id,label])=><button key={id} aria-pressed={id===filter} onClick={()=>setFilter(id)}>{label}</button>)}</div>
      <label className="search"><Search size={15}/><input aria-label="사용자 검색" placeholder="이름 또는 UID 검색" value={query} onChange={e=>setQuery(e.target.value)}/></label></div>
      {matches.map(row=><article key={row.id} className="reg-row"><div><b>{row.name}</b><code>{row.uid}</code></div><span className={'pill '+(row.status==='pending'?'warn':'info')}>{labels[row.status]}</span>
        <div className="row-actions">{row.status==='pending'&&<button className="action" onClick={()=>change(list=>list.map(r=>r.id===row.id&&r.uid===row.uid?{...r,status:'approved'}:r),'등록을 승인했습니다.', 'RFID 카드 승인')}>승인</button>}
        {!liveUrl && row.status === 'approved' && <button className="action" onClick={() => {
          onSimulate('access');
          location.hash = 'door';
        }}>출입 시연</button>}
        <button className="action" onClick={()=>openForm(row)}>수정</button><button className="remove" onClick={()=>setDeleting(row.id)}>삭제</button></div>
        {deleting===row.id&&<div className="delete-check">{row.name}의 카드를 삭제할까요? <button className="remove" onClick={()=>{
          if (!change(list => list.filter(r => r.id !== row.id), '사용자를 삭제했습니다.', 'RFID 카드 삭제')) setDeleting(null);
        }}>삭제 확인</button><button className="action" onClick={()=>setDeleting(null)}>취소</button></div>}</article>)}
      {!matches.length&&<p className="empty">표시할 사용자가 없습니다.</p>}
    </section>
  </div>;
}
// 같은 네트워크의 HTTP 접속에서도 사용할 수 있는 사용자 레코드 ID를 만든다.
function cryptoId() {
  return Array.from(crypto.getRandomValues(new Uint32Array(4)),n=>n.toString(16).padStart(8,'0')).join('');
}
