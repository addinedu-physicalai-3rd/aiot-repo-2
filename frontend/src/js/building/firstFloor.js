import { Group, MathUtils, Vector3 } from 'three';

// 90도 회전에 걸리는 시간으로, 프레임 속도가 달라도 동일하게 적용한다.
const doorDurationMs = 700;

// 8×8 도트 매트릭스에 현재 엘리베이터 층을 표시한다.
const digits = {
  1: ['00010000', '00110000', '01010000', '00010000', '00010000', '00010000', '01111100', '00000000'],
  2: ['00111000', '01000100', '00000100', '00001000', '00010000', '00100000', '01111100', '00000000'],
};

// 1층 전체를 정면 출입문과 뒤쪽 비상문이 연결되는 하나의 출입 공간으로 구성한다.
export function firstFloor(model, block, cylinder, materialFor) {
  const wall = 0xd6dee4;
  const dark = 0x223c50;
  const labels = [];
  function label(text, x, y, z) {
    labels.push({ text, point: new Vector3(x, y, z) });
  }

  const tile = block(0, -0.08, 0, 11, 0.16, 7.4, 0xe6f2f4);
  for (const side of [-1, 1]) {
    block(side * 5.38, 1.32, 0, 0.24, 2.64, 7.4, wall);
  }

  // 앞뒤 벽은 각각 문이 열릴 폭만큼 비워 둔다.
  function wallWithDoor(z, hingeX, width) {
    const gapLeft = hingeX - width - 0.04;
    const gapRight = hingeX + 0.04;
    const edge = 5.26;
    block((gapLeft - edge) / 2, 1.32, z, gapLeft + edge, 2.64, 0.3, wall);
    block((gapRight + edge) / 2, 1.32, z, edge - gapRight, 2.64, 0.3, wall);
  }

  // 문짝과 손잡이를 함께 회전시켜 열린 통로를 보여 준다.
  function hingedDoor(x, z, width, color, openAngle) {
    wallWithDoor(z, x, width);
    const hinge = new Group();
    hinge.position.set(x, 0, z);
    model.add(hinge);
    const panel = block(-width / 2, 1.3, 0, width, 2.6, 0.3, color);
    const handle = block(0.22 - width, 1.18, 0.2, 0.19, 0.19, 0.14, dark);
    hinge.add(panel, handle);
    // 진행률을 유지해 도중에 반대로 조작해도 현재 각도에서 이어 간다.
    let progress = 0;
    let target = 0;
    function advance(elapsedMs) {
      const step = elapsedMs / doorDurationMs;
      progress += MathUtils.clamp(target - progress, -step, step);
      hinge.rotation.y = openAngle * MathUtils.smoothstep(progress, 0, 1);
      return progress !== target;
    }
    function setOpen(open, immediate) {
      target = open ? 1 : 0;
      if (immediate) advance(doorDurationMs);
    }
    return { setOpen, advance };
  }
  const entrance = hingedDoor(1.45, 3.55, 3, 0xac703b, -Math.PI / 2);
  // 뒤쪽 비상문은 건물 밖인 음의 Z 방향으로 90도 열린다.
  const exit = hingedDoor(4.45, -3.55, 2.65, 0xe3b77a, -Math.PI / 2);
  label('출입문', -0.05, 1.5, 3.74);
  label('비상문', 3.12, 1.5, -3.36);

  // 출입문 왼쪽에 인증 LED를, 오른쪽 내벽에 불꽃 센서를 배치한다.
  function indicator(y, color) {
    const lamp = block(-2.32, y, 3.9, 0.32, 0.43, 0.32, color, cylinder);
    lamp.rotation.x = Math.PI / 2;
    return lamp;
  }
  const greenLamp = indicator(1.81, 0x65c853);
  const redLamp = indicator(1.23, 0x903537);
  const fireSensor = block(4.99, 1.93, -0.21, 0.26, 0.56, 0.26, 0xfa5094, cylinder);
  fireSensor.rotation.z = Math.PI / 2;
  block(4.99, 1.93, 0.18, 0.26, 0.56, 0.26, 0x9295d4, cylinder).rotation.z = Math.PI / 2;
  label('불꽃 센서', 4.67, 1.04, 0);

  // 왼쪽 외벽에 층 표시기와 위아래 두 호출 스위치를 단다.
  block(-5.64, 1.35, -0.8, 0.28, 1.83, 1.83, dark);
  const dots = [];
  for (let row = 0; row < 8; row++) {
    for (let col = 0; col < 8; col++) {
      dots.push(block(-5.81, 2.07 - row * 0.205, -1.52 + col * 0.205, 0.05, 0.148, 0.148, 0x365468));
    }
  }
  for (const y of [0.8, 1.79]) {
    block(-5.86, y, 1.37, 0.62, 0.72, 0.62, 0xff8129, cylinder).rotation.z = Math.PI / 2;
  }

  // RFID 리더기는 출입문 오른쪽 외벽에 고정해 문이 열려도 보이게 한다.
  block(3.18, 1.33, 3.88, 2.12, 1.4, 0.36, 0x14506a);
  block(3.18, 1.86, 4.07, 1.68, 0.09, 0.04, 0x84ddcf);
  label('RFID', 3.18, 1.25, 4.13);

  // 센서값을 받으면 1층 두 문과 LED, 층 표시기를 함께 갱신한다.
  function update(values, immediate = false) {
    entrance.setOpen(values?.door, immediate);
    exit.setOpen(values?.emergencyDoor, immediate);
    greenLamp.material = materialFor(values?.access === '승인' ? 0x78eb46 : 0x347644);
    redLamp.material = materialFor(values?.access === '거부' ? 0xff351f : 0xb63c32);
    fireSensor.material = materialFor(values?.fire ? 0xff2f1e : 0xfa5094);
    tile.material = materialFor(values?.lights[0] ? 0xf3f7f1 : 0xc4d5d9);
    const digit = digits[values?.floor];
    dots.forEach((dot, i) => {
      const lit = digit?.[Math.floor(i / 8)][i % 8] === '1';
      dot.material = materialFor(lit ? 0xff965d : 0x365468);
    });
  }

  // 두 문이 동시에 움직여도 같은 프레임에서 각각의 각도를 갱신한다.
  function animate(elapsedMs) {
    const movingEntrance = entrance.advance(elapsedMs);
    const movingExit = exit.advance(elapsedMs);
    return movingEntrance || movingExit;
  }
  return { update, labels, animate };
}
