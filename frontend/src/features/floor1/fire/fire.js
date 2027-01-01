// 화재 그래프에서 고를 수 있는 시간. 마지막 항목만큼 실측값을 보관한다.
export const chartRanges = [
  { seconds: 10, label: '10초' },
  { seconds: 60, label: '1분' },
  { seconds: 600, label: '10분' },
];
const KEEP_MS = chartRanges.at(-1).seconds * 1000;
const GAP_MS = 2500;  // 서버가 센서 신호 없음으로 판단하는 간격과 같다.

// 경계값 저장과 화재 확정·해제를 서버 요청으로 바꾼다.
export function fireRequest(action, value, fire) {
  if (action === 'threshold') return ['fire/threshold', { method: 'PUT', body: { threshold: value } }];
  return [fire ? 'fire/reset' : 'fire/confirm', { method: 'POST' }];
}

// 적외선 상승 시연은 화면의 수치만 올린다. 화재 확정을 눌러야 실제 비상문이 열린다.
export function fireValues(snapshot, irTest) {
  const infrared = snapshot?.infrared;
  const threshold = infrared?.threshold ?? null;
  const testing = Boolean(irTest && snapshot && !snapshot.fire);
  return {
    fire: snapshot?.fire ?? false,
    irTest: testing,
    infrared: testing ? Math.max(870, threshold) : infrared?.fresh ? infrared.value : null,
    threshold,
  };
}

// 서버 이력과 실시간 값을 초마다 하나로 합치고 최근 10분만 시간순으로 남긴다.
export function recordInfrared(current, points) {
  const seconds = new Map();
  for (const { at, value } of [...current, ...points]) seconds.set(Math.floor(at / 1000), { at, value });
  const next = [...seconds.values()].sort((a, b) => a.at - b.at);
  return next.filter(point => point.at >= next.at(-1).at - KEEP_MS);
}

// 마지막 측정 시각을 오른쪽 끝으로 두고, 신호가 끊긴 구간에서는 선을 나눈다.
export function chartSegments(points, duration) {
  const start = (points.at(-1)?.at ?? 0) - duration;
  const segments = [];
  let previous = -Infinity;
  for (const point of points) {
    if (point.at < start) continue;
    if (point.at - previous > GAP_MS) segments.push([]);
    segments.at(-1).push(point);
    previous = point.at;
  }
  return { start, segments };
}
