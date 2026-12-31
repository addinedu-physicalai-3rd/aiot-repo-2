import { useEffect, useState } from 'react';
import { demoCommand, demoStep } from '../data/elevatorDemo';

const api = (import.meta.env.VITE_API_URL || '').trim().replace(/\/$/, '') + '/api/elevator/';

// 실물 상태를 0.25초마다 읽어 화면에 그대로 보여 주고, 관리자 명령은 서버로 보낸다.
// 서버가 한 번도 응답하지 않았으면 가상 엘리베이터로 시연한다. 응답한 뒤 끊기면 시연으로 돌아가지 않는다.
export function useElevator() {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [live, setLive] = useState(false);

  useEffect(() => {
    let timer, stopped = false, found = false;
    async function read() {
      let next = null;
      try {
        const reply = await fetch(api + 'status', { signal: AbortSignal.timeout(3000) });
        if (reply.ok) next = await reply.json();
      } catch { /* 연결이 끊기면 수신 대기로 보여 준다 */ }
      if (stopped) return;
      if (next) { found = true; setLive(true); }
      if (found) setData(next);
      timer = setTimeout(read, found ? 250 : 3000);
    }
    read();
    return () => { stopped = true; clearTimeout(timer); };
  }, []);

  useEffect(() => {
    if (live) return;
    let before = Date.now();
    const timer = setInterval(() => { const now = Date.now(); setData(demoStep(Math.min(500, now - before))); before = now; }, 100);
    return () => clearInterval(timer);
  }, [live]);

  async function post(path, body) {
    if (!live) {
      setError(path === 'mode' ? demoCommand('mode', body.mode) : demoCommand(body.cmd, body.floor));
      return;
    }
    setError('');
    try {
      const reply = await fetch(api + path, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
      });
      if (!reply.ok) setError((await reply.json()).detail || '명령을 보내지 못했습니다');
    } catch {
      setError('엘리베이터 서버에 연결되지 않았습니다');
    }
  }
  return { data, error, post, live };
}

// 지금 무엇을 하고 있는지 한 줄로 알려 준다.
export function caption(s, fires = []) {
  if (!s.floor) return '수신 대기';
  const { motion, door, target } = s;
  if (motion === 'fault') return '고장 · 1층을 다시 찾아 주세요';
  if (motion === 'homing') return '1층 찾는 중';
  if (motion === 'held') return '서버가 정지시킴';
  const place = fires.filter(Boolean).map(f => f + '층').join(', ');
  const why = place ? place + ' 화재 · ' : s.emergency ? '비상 · ' : '';
  if (motion !== 'stop') return why + target + '층으로 이동';
  if (door === 'open' || door === 'opening') return why + (s.emergency && s.person ? '사람이 있어 문 열림' : s.floor + '층 문 열림');
  if (door === 'closing') return why + '문 닫는 중';
  return why + (s.emergency ? s.floor + '층 정지, 문 닫힘' : s.floor + '층에서 대기');
}
