const API_PORT = 8000;

// 실시간 상태는 API 서버의 WebSocket에서 받고, 끊기면 3초마다 다시 연결한다.
export function openStream(onFrame) {
  let socket, retry, stopped = false;
  function connect() {
    const url = new URL('/ws/floor1', window.location.href);
    url.port = API_PORT;
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
    socket = new WebSocket(url);
    socket.onmessage = message => { if (!stopped) onFrame(JSON.parse(message.data)); };
    socket.onclose = () => {
      if (stopped) return;
      onFrame({ type: 'closed' });
      retry = setTimeout(connect, 3000);
    };
  }
  connect();
  return () => {
    stopped = true;
    clearTimeout(retry);
    socket.close();
  };
}
