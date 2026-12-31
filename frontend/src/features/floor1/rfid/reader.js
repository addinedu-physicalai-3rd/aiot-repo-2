import { request } from '../server/api.js';

const pause = (ms, signal) => new Promise(resolve => {
  const timer = setTimeout(resolve, ms);
  signal.addEventListener('abort', () => { clearTimeout(timer); resolve(); }, { once: true });
});

// 등록 창이 열려 있는 동안만 실제 리더기의 첫 카드를 받아 온다.
async function waitForCard(receive, signal) {
  let id;
  while (!signal.aborted) {
    try {
      if (!id) id = (await request('rfid/registrations', { method: 'POST' })).id;
      const { uid } = await request('rfid/registrations/' + id, { signal });
      if (uid && !signal.aborted) {
        receive({ data: JSON.stringify({ uid }) });
        break;
      }
    } catch {
      // 60초가 지나 만료되었거나 다른 창에서 등록 중이면 새로 요청한다.
      id = undefined;
    }
    await pause(id ? 500 : 2000, signal);
  }
  if (id) await request('rfid/registrations/' + id, { method: 'DELETE' }).catch(() => {});
}

// 기존 등록 창이 사용하는 이벤트 등록 방식에 맞춘다.
export function createReader() {
  const waiting = new Map();
  return {
    addEventListener(type, receive) {
      if (type !== 'rfid' || waiting.has(receive)) return;
      const controller = new AbortController();
      waiting.set(receive, controller);
      waitForCard(receive, controller.signal);
    },
    removeEventListener(type, receive) {
      waiting.get(receive)?.abort();
      waiting.delete(receive);
    },
  };
}
