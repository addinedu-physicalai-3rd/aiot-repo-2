const minute = at => Math.floor(at / 60000);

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

// 분마다 마지막 실측값만 남겨 기존 60분 그래프와 같은 간격을 사용한다.
export function recordInfrared(current, points) {
  const next = { ...current };
  for (const { at, value } of points) next[minute(at)] = value;
  const oldest = Math.max(...Object.keys(next).map(Number)) - 60;
  return Object.fromEntries(Object.entries(next).filter(([key]) => Number(key) >= oldest));
}

// 시연용 이력에서 적외선 값만 실측으로 바꾸고, 측정하지 않은 구간은 비워 둔다.
export function withInfrared(history, infrared) {
  return history.map(point => ({ ...point, values: { ...point.values, infrared: infrared[minute(point.at)] } }));
}
