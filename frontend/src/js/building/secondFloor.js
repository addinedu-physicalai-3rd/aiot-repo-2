import { Vector3 } from 'three';

// 뒤쪽 센서 벽을 따라 조도·온도·오염 센서가 놓인 세 구역을 만든다.
export function secondFloor(block, cylinder, materialFor) {
  const labels = [];
  const wall = 0xb4c0cf;
  const steel = 0x8394a8;
  const fanRed = 0xe54130;
  const floor = block(0, -0.1, 0.7, 9.8, 0.2, 5.2, 0xe0f0f3);
  block(0, 2.05, -1.8, 9.8, 4.1, 0.26, wall);
  block(-4.77, 1.87, 0.8, 0.26, 3.74, 5.0, wall);
  block(4.77, 2.31, 0.7, 0.26, 4.62, 5.2, wall);
  block(0, 0.85, 3.16, 9.44, 1.7, 0.28, wall);
  for (const x of [-1.58, 1.58]) {
    block(x, 1.5, -0.22, 0.34, 3, 2.94, wall);
  }

  // 이름표는 카메라가 회전해도 각 부품의 위치를 따라간다.
  function label(text, x, y, z) {
    labels.push({ text, point: new Vector3(x, y, z) });
  }

  const sensors = [
    ['조도 센서', -3.23, 2.33, 0xffecab],
    ['온습도 센서', 0, 2.35, 0x1868a3],
    ['오염 센서', 3.15, 2.52, 0x925122],
  ];
  for (const [name, x, y, color] of sensors) {
    block(x, y, -1.42, 0.91, 0.98, 0.5, color);
    label(name, x + 0.36, y + 0.59, -0.87);
  }

  // 경사진 상단 지지대 아래에 LED 두 개를 실내 방향으로 기울여 단다.
  const rail = block(0, 4.18, -1.38, 9.7, 0.3, 1.45, steel);
  rail.rotation.x = -Math.PI / 4;
  const lamps = [-1.66, 1.66].map((x, index) => {
    const lamp = block(x, 3.97, -0.85, 1.05, 0.36, 1.05, 0xe4be22, cylinder);
    lamp.rotation.x = -Math.PI / 4;
    label('LED ' + (index + 1), x, 4.97, -1.24);
    return lamp;
  });

  // 왼쪽 외벽의 가변저항과 오른쪽 안벽 및 전면 외벽의 환기팬을 배치한다.
  block(-5.36, 2.22, 0.57, 1.04, 0.94, 1.04, 0x242a32, cylinder).rotation.z = Math.PI / 2;
  label('가변저항', -5.52, 3.24, 0.57);
  const fans = [
    block(4.55, 3.04, 1.63, 0.2, 1.54, 1.72, fanRed),
    block(2.29, 0.89, 3.45, 1.87, 1.39, 0.3, fanRed),
  ];
  label('팬 1', 4.4, 3.01, 1.85);
  label('팬 2', 2.29, 0.89, 3.64);

  // 센서 벽 뒤쪽으로 브레드보드와 ESP32를 분리해 놓는다.
  block(-0.87, 0.31, -3.35, 7.92, 0.62, 2.84, 0xffbd85);
  label('브레드보드', -4.47, 0.72, -4.13);
  block(2.05, 1.94, -3.23, 0.88, 3.88, 0.59, 0xf191c5);
  label('ESP32', 2.05, 5.22, -3.23);

  // 공간별 관리에서 조작 가능한 조명과 환풍기의 출력을 배치도에도 반영한다.
  function update(summary) {
    const power = summary?.lightRoom?.brightness ?? 0;
    const lit = power > 0;
    const running = summary?.fanRoom?.speed > 0;
    const lampColor = power < 35 ? 0xe8c146 : power < 70 ? 0xffdc53 : 0xfff755;
    for (const lamp of lamps) lamp.material = materialFor(lit ? lampColor : 0xc8a537);
    floor.material = materialFor(lit ? 0xffefd0 : 0xe0f0f3);
    for (const fan of fans) fan.material = materialFor(running ? 0x36c590 : fanRed);
  }
  return { labels, update };
}
