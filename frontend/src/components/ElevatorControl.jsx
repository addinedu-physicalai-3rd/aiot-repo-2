import React from 'react';

// 서버가 엘리베이터를 지휘하는 버튼과 최근 기록. 실물이 없으면 버튼과 센서 신호도 흉내 낸다.
export default function ElevatorControl({ data, error, post }) {
  const { online, mode, fires = [], status = {}, log = [] } = data || {};
  const button = (label, cmd, floor = 0, style = 'solid') => <button type="button" className={style}
    disabled={!online} onClick={() => post('command', { cmd, floor })}>{label}</button>;
  const notice = !data ? '엘리베이터 서버에 연결되지 않았습니다.'
    : !online ? '엘리베이터(ESP32)가 연결되지 않았습니다.'
    : fires.length ? '화재 · ' + fires.map(f => f ? f + '층' : '위치 확인 중').join(', ')
    : status.emergency ? '비상 상태입니다.' : '';
  return <>
    {notice && <p className="notice" role="status">{notice}</p>}
    <dl className="readings">
      <div><dt>내부 인원</dt><dd>{!online || status.person == null ? '수신 대기' : status.person ? '있음' : '없음'}</dd></div>
      <div><dt>운전 모드</dt><dd className="seg" role="group" aria-label="운전 모드">
        {[['auto', '자동'], ['manual', '수동']].map(([id, label]) => <button key={id} type="button"
          aria-pressed={mode === id} disabled={!data} onClick={() => post('mode', { mode: id })}>{label}</button>)}
      </dd></div>
    </dl>
    <div className="button-row">{button('1층으로', 'move', 1)}{button('2층으로', 'move', 2)}</div>
    <div className="button-row">{button('문 열기', 'door_open')}{button('문 닫기', 'door_close')}</div>
    <div className="button-row">{button('정지', 'stop')}{button('재개', 'resume')}{button('1층 다시 찾기', 'home')}</div>
    <div className="button-row">{button('비상', 'emergency', 0, 'solid alarm-button')}{button('비상 해제', 'clear')}</div>
    {error && <p className="danger" role="alert">{error}</p>}
    {data?.demo && <>
      <h2>실물 신호 흉내</h2>
      <p className="subtext">서버에 연결되지 않아 가상 엘리베이터를 보여 주고 있습니다.</p>
      <div className="button-row">{button('1층 버튼', 'call', 1)}{button('2층 버튼', 'call', 2)}</div>
      <div className="button-row">{button('1층 화재', 'fire', 1, 'solid alarm-button')}{button('2층 화재', 'fire', 2, 'solid alarm-button')}{button('화재 끝', 'fireEnd')}</div>
      <div className="button-row">{button(data.hand ? '센서에서 손 떼기' : '센서에 손 움직이기', 'hand', !data.hand)}</div>
    </>}
    <p className="subtext">수동 모드에서는 층 버튼을 무시합니다. 화재로 생긴 비상은 화재 서버가 해제합니다.</p>
    {log.length > 0 && <p className="command">{log.slice(0, 5).map((l, i) => <React.Fragment key={i}>
      <small>{l.time}</small> {l.text}<br/></React.Fragment>)}</p>}
  </>;
}
