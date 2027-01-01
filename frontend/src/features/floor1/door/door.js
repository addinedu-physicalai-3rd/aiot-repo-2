export const doorNames = { entrance: '출입문', emergency: '비상문' };

// 기존 화면의 버튼 이름을 실제 서보 명령으로 바꾼다.
export const doorCommands = {
  openDoor: ['entrance', 'open'],
  closeDoor: ['entrance', 'close'],
  access: ['entrance', 'open'],
  openExit: ['emergency', 'open'],
  closeExit: ['emergency', 'close'],
};

export function doorRequest(action) {
  const [door, command] = doorCommands[action];
  return ['doors/' + door, { method: 'POST', body: { action: command } }];
}

// 응답이 없어 위치를 모르면 마지막으로 확인된 위치를 유지해 같은 버튼을 다시 누를 수 있게 한다.
export function doorValues(snapshot, events = []) {
  const position = key => {
    if (!snapshot) return null;
    const current = snapshot.doors[key].position;
    const confirmed = events.find(event => event.type === 'door.confirmed' && event.door === key);
    return { open: true, closed: false }[current === 'unknown' ? confirmed?.position : current] ?? null;
  };
  const emergency = position('emergency');
  return {
    door: position('entrance') === true,
    autoClose: snapshot?.auto_close ?? false,
    emergencyDoor: emergency,
    exitTarget: snapshot?.fire && !snapshot.exit_held ? true : emergency,
    exitLed: snapshot ? snapshot.doors.emergency.led_command === 'green' : null,
  };
}

export function doorFailure(event) {
  return event.type === 'door.failed' ? doorNames[event.door] + ' 동작 실패 · ' + event.reason : '';
}
