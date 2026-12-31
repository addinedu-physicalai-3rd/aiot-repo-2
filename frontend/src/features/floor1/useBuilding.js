import { useEffect, useRef, useState } from 'react';
import { useBuilding as useDemo } from '../../hooks/useBuilding';
import { doorCommands, doorFailure, doorRequest, doorValues } from './door/door';
import { fireRequest, fireValues, recordInfrared, withInfrared } from './fire/fire';
import { accessValue, pullCards, pushCards } from './rfid/cards';
import { createReader } from './rfid/reader';
import { request } from './server/api';
import { applyFrame, initialState, isOnline, mergeEvents, statusText } from './server/state';
import { openStream } from './server/stream';

const reasons = { manual: '관리자 수동 조작', rfid: 'RFID 인증 승인', fire: '화재 확정' };
const floor1Event = event => /출입문|비상문|화재|적외선/.test(event.source);

// 기존 useBuilding 대신 사용한다. 출입문, 비상문, 화재, RFID는 실제 장치에 연결하고 나머지는 기존 시연을 유지한다.
export function useBuilding() {
  const demo = useDemo();
  const [live, setLive] = useState(initialState);
  const [irTest, setIrTest] = useState(false);
  const [notice, setNotice] = useState('');
  const [reader] = useState(createReader);
  const noticeTimer = useRef(null);

  function notify(text) {
    clearTimeout(noticeTimer.current);
    setNotice(text);
    noticeTimer.current = setTimeout(() => setNotice(''), 6000);
  }

  // 연결할 때마다 끊긴 동안의 기록과 그래프, 카드 목록을 다시 받는다.
  async function reload() {
    try {
      const [events, infrared] = await Promise.all([request('events?limit=100'), request('fire/history'), pullCards()]);
      setLive(state => ({
        ...state, events: mergeEvents(state.events, events),
        infrared: infrared.length ? recordInfrared(state.infrared, infrared) : state.infrared,
      }));
    } catch (error) {
      notify('1층 기록을 불러오지 못했습니다. ' + error.message);
    }
  }

  useEffect(() => {
    const close = openStream(frame => {
      setLive(state => applyFrame(state, frame));
      if (frame.type === 'snapshot') reload();
      if (frame.type !== 'event') return;
      const failure = doorFailure(frame.data);
      if (failure) notify(failure);
      if (/^rfid\.(registered|removed)$/.test(frame.data.type)) pullCards().catch(() => {});
    });
    return () => { close(); clearTimeout(noticeTimer.current); };
  }, []);

  async function send([path, options]) {
    try {
      await request(path, options);
    } catch (error) {
      notify(error.name === 'Error' ? error.message : '명령 전달 여부를 확인할 수 없습니다.');
    }
  }

  function run(action, value) {
    if (Object.hasOwn(doorCommands, action)) return send(doorRequest(action));
    if (action === 'irTest') return setIrTest(!irTest);
    if (action === 'threshold' || action === 'fire') {
      if (action === 'fire') setIrTest(false);
      return send(fireRequest(action, value, live.snapshot?.fire));
    }
    // 서버에 저장된 변경은 서버가 기록하므로 승인 전 변경만 화면 기록에 남긴다.
    if (action === 'registry') {
      return pushCards().then(saved => { if (!saved) demo.run(action, value); },
        error => notify('카드 저장 실패 · ' + error.message));
    }
    demo.run(action, value);
  }

  const online = isOnline(live) ? live.snapshot : null;
  const data = demo.data && {
    ...demo.data,
    at: Math.max(demo.data.at, live.snapshot?.infrared.at ?? 0),
    values: { ...demo.data.values, ...doorValues(online, live.events), ...fireValues(online, irTest), access: accessValue(live.events) },
    history: withInfrared(demo.data.history, live.infrared),
    events: [
      ...live.events.map(event => ({ ...event, reason: reasons[event.reason] ?? event.reason })),
      ...demo.data.events.filter(event => !floor1Event(event)),
    ].sort((a, b) => b.at - a.at).slice(0, 100),
  };
  return { data, status: notice || statusText(live), reader, run };
}
