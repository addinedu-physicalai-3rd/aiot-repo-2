import { request } from '../server/api.js';

const storageKey = 'floorlink.rfid.demo.v1';   // 기존 RFID 관리 화면이 쓰는 목록

// 서버에 있는 카드만 승인 완료로 표시하고, 승인 전 카드는 이 브라우저에 남겨 둔다.
export function mergeCards(rows, cards) {
  const names = new Map(cards.map(card => [card.uid, card.name]));
  const known = new Set(rows.map(row => row.uid));
  return [
    ...cards.filter(card => !known.has(card.uid)).map(card => ({ id: 'card-' + card.uid, ...card, status: 'approved' })),
    ...rows.filter(row => !row.id.startsWith('sample-') || names.has(row.uid)).map(row => names.has(row.uid)
      ? { ...row, name: names.get(row.uid), status: 'approved' } : { ...row, status: 'pending' }),
  ];
}

// 화면에서 바뀐 내용만 찾는다. 이 화면이 받은 적 없는 카드는 다른 PC에서 등록했을 수 있어 지우지 않는다.
export function cardChanges(rows, cards) {
  const approved = new Map(rows.filter(row => row.status === 'approved').map(row => [row.uid, row.name]));
  const saved = new Map(cards.map(card => [card.uid, card.name]));
  return {
    save: [...approved].filter(([uid, name]) => saved.get(uid) !== name).map(([uid, name]) => ({ uid, name })),
    remove: [...saved.keys()].filter(uid => !approved.has(uid)),
  };
}

const readRows = () => JSON.parse(localStorage.getItem(storageKey) ?? '[]');
let received = [];

// 서버 목록을 기존 화면의 저장소에 넣고 열려 있는 화면을 새로 고친다.
export async function pullCards() {
  received = await request('cards');
  localStorage.setItem(storageKey, JSON.stringify(mergeCards(readRows(), received)));
  window.dispatchEvent(new Event('storage'));
}

// 승인, 이름 수정, 삭제를 서버에 반영하고 바뀐 카드가 있었는지 반환한다. 실패하면 서버 목록으로 되돌린다.
export async function pushCards() {
  const { save, remove } = cardChanges(readRows(), received);
  try {
    for (const { uid, name } of save) await request('cards/' + uid, { method: 'PUT', body: { name } });
    for (const uid of remove) await request('cards/' + uid, { method: 'DELETE' });
  } finally {
    await pullCards();
  }
  return save.length + remove.length > 0;
}

// 가장 최근 카드의 인증 결과
export function accessValue(events) {
  const scan = events.find(event => event.type === 'rfid.scanned');
  return { approved: '승인', denied: '거부' }[scan?.result] ?? '대기';
}
