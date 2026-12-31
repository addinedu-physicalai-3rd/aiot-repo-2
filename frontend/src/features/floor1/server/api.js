// 기존 /api 프록시를 통해 1층 서버에 요청한다. 실패한 명령은 다시 보내지 않는다.
export async function request(path, { method = 'GET', body, signal } = {}) {
  const timeout = AbortSignal.timeout(8000);
  const response = await fetch('/api/floor1/' + path, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body && JSON.stringify(body),
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    cache: 'no-store',
  });
  const data = response.status === 204 ? null : await response.json().catch(() => null);
  if (!response.ok) throw new Error(typeof data?.detail === 'string' ? data.detail : '1층 서버 요청에 실패했습니다.');
  return data;
}
