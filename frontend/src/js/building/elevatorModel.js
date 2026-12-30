import {
  AdditiveBlending, BoxGeometry, CanvasTexture, CapsuleGeometry, CircleGeometry, Color, CylinderGeometry, Group, LatheGeometry, Mesh,
  MeshBasicMaterial, MeshPhysicalMaterial, MeshStandardMaterial, PlaneGeometry, PointLight, RectAreaLight, RepeatWrapping,
  SphereGeometry, SpotLight, Sprite, SpriteMaterial, SRGBColorSpace, TorusGeometry, Vector2
} from 'three';
import { RectAreaLightUniformsLib } from 'three/addons/lights/RectAreaLightUniformsLib.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { Reflector } from 'three/addons/objects/Reflector.js';
import { createMatrix, createSegment, matrixPicture, segmentText } from './elevatorDisplays';

// 아파트 승강장 한 층과 엘리베이터 칸. 층마다 찍을 때 표지와 불빛만 그 층 것으로 바꿔 쓴다.
const TRAVEL = 6700, DOOR_MOVE = .7, BLINK = 400;        // 실물과 같은 시간. 이동 시간은 실물이 알려 주면 그 값을 쓴다
const ROOM = { w: 3.3, h: 2.5, d: 3.7 }, DOOR = { w: .92, h: 2.1 }, CAR = { w: 1.5, h: 2.32, near: -.24, far: -1.68 };

const rand = (a, b) => a + Math.random() * (b - a);
function texture(w, h, paint, repeat, color = true) {
  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  paint(canvas.getContext('2d'), w, h);
  const map = new CanvasTexture(canvas);
  if (color) map.colorSpace = SRGBColorSpace;
  if (repeat) { map.wrapS = map.wrapT = RepeatWrapping; map.repeat.set(...repeat); }
  map.anisotropy = 16;
  return map;
}
function speckle(g, w, h, count, tones, size = 2) {
  for (let i = 0; i < count; i++) { g.fillStyle = tones[Math.random() * tones.length | 0]; const s = rand(.6, size); g.fillRect(rand(0, w), rand(0, h), s, s * rand(.6, 1.6)); }
}
const hairline = () => texture(512, 512, (g, w, h) => {
  g.fillStyle = '#909090'; g.fillRect(0, 0, w, h);
  for (let i = 0; i < 9000; i++) { const v = rand(95, 190) | 0; g.fillStyle = `rgba(${v},${v},${v},.12)`; g.fillRect(rand(0, w), rand(-300, h), rand(.5, 1.2), rand(120, 600)); }
}, [2, 1], false);
// 벽 타일: 장마다 밝기가 조금씩 다르고 줄눈이 있다.
const tile = (base, spots, cols, rows, repeat, grout) => texture(1024, 1024, (g, w, h) => {
  for (let c = 0; c < cols; c++) for (let r = 0; r < rows; r++) {
    const k = rand(-5, 5);
    g.fillStyle = `rgb(${base.map(v => v + k | 0)})`;
    g.fillRect(c * w / cols, r * h / rows, w / cols + 1, h / rows + 1);
  }
  for (let i = 0; i < 90; i++) {
    const x = rand(0, w), y = rand(0, h), s = rand(40, 170), c = g.createRadialGradient(x, y, 0, x, y, s), t = Math.random() < .5 ? '255,250,240' : '70,60,48';
    c.addColorStop(0, `rgba(${t},.05)`); c.addColorStop(1, `rgba(${t},0)`); g.fillStyle = c; g.fillRect(x - s, y - s, s * 2, s * 2);
  }
  speckle(g, w, h, 26000, spots);
  g.fillStyle = grout;
  for (let c = 0; c <= cols; c++) g.fillRect(c * w / cols - 1.5, 0, 3, h);
  for (let r = 0; r <= rows; r++) g.fillRect(0, r * h / rows - 1.5, w, 3);
}, repeat);
const soft = (inner, outer, y = .5) => texture(128, 128, (g, w) => {
  const c = g.createRadialGradient(64, w * y, 0, 64, 64, 64);
  c.addColorStop(0, inner); c.addColorStop(.35, outer); c.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = c; g.fillRect(0, 0, w, w);
});
const FONT = "'Noto Sans KR','Malgun Gothic','Apple SD Gothic Neo',system-ui,sans-serif";
const paper = (w, h, back, draw) => texture(w, h, g => { if (back) { g.fillStyle = back; g.fillRect(0, 0, w, h); } g.textAlign = 'center'; draw(g, w, h); });
const write = (g, text, x, y, size, color, weight = 700) => { g.font = `${weight} ${size}px ${FONT}`; g.fillStyle = color; g.fillText(text, x, y); };

// 바닥 광택: 거울상을 흐리게 만들어 바닥 위에 더한다.
const GLOSS = {
  name: 'FloorGloss',
  uniforms: { color: { value: null }, tDiffuse: { value: null }, textureMatrix: { value: null } },
  vertexShader: `uniform mat4 textureMatrix; varying vec4 vUv; varying vec3 vWorld;
    void main(){ vUv = textureMatrix * vec4(position,1.); vWorld=(modelMatrix*vec4(position,1.)).xyz; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.); }`,
  fragmentShader: `uniform sampler2D tDiffuse; varying vec4 vUv; varying vec3 vWorld;
    void main(){ vec2 uv=vUv.xy/vUv.w; vec3 sum=vec3(0.); float n=0.;
      for(int x=-3;x<=3;x++) for(int y=-3;y<=3;y++){ float k=exp(-float(x*x+y*y)*.16); sum+=min(texture2D(tDiffuse,uv+vec2(x,y)*vec2(.0035,.0065)).rgb,vec3(4.))*k; n+=k; }
      vec3 v=normalize(cameraPosition-vWorld); float f=.07+.6*pow(1.-max(v.y,0.),3.);
      gl_FragColor=vec4(sum/n*f,1.); }`
};

export function createElevator() {
  RectAreaLightUniformsLib.init();
  const root = new Group(), lobby = new Group(), cabin = new Group();
  root.add(lobby, cabin);
  const line = hairline();
  const metal = (color, roughness, more) => new MeshPhysicalMaterial({ color, metalness: 1, roughness, roughnessMap: line, bumpMap: line, bumpScale: .12, ...more });
  const steel = metal(0x8b8c8a, .6, { anisotropy: .55 }), frame = metal(0xa6a7a6, .5), carSteel = metal(0x8d8a85, .6, { anisotropy: .55 });
  const wall = new MeshPhysicalMaterial({ map: tile([188, 176, 158], ['rgba(110,96,78,.16)', 'rgba(240,232,216,.2)', 'rgba(140,122,98,.16)'], 2, 2, [1.4, 1.05], 'rgba(120,110,96,.75)'), roughness: .42, clearcoat: .25, clearcoatRoughness: .3 });
  const ground = new MeshStandardMaterial({ map: tile([126, 122, 116], ['rgba(40,38,36,.4)', 'rgba(210,205,196,.32)', 'rgba(88,80,70,.4)'], 2, 2, [2.75, 3.1], 'rgba(60,58,54,.8)'), roughness: .38 });
  const plain = (color, roughness = .8, more) => new MeshStandardMaterial({ color, roughness, ...more });
  const white = plain(0xdeddd8, .9), dark = plain(0x26282a, .6), black = new MeshPhysicalMaterial({ color: 0x08090a, roughness: .18, clearcoat: 1 });
  const panel = new MeshBasicMaterial({ color: new Color(3.1, 3.05, 2.9) });

  const add = (parent, geometry, material, x, y, z, shadow = true) => {
    const mesh = new Mesh(geometry, material);
    mesh.position.set(x, y, z);
    mesh.castShadow = shadow; mesh.receiveShadow = true;
    parent.add(mesh);
    return mesh;
  };
  const box = (p, w, h, d, m, x, y, z, shadow) => add(p, new BoxGeometry(w, h, d), m, x, y, z, shadow);
  const round = (p, w, h, d, m, x, y, z, r = .01) => add(p, new RoundedBoxGeometry(w, h, d, 3, r), m, x, y, z);
  const plane = (p, w, h, m, x, y, z, turn = 0) => { const mesh = add(p, new PlaneGeometry(w, h), m, x, y, z, false); mesh.rotation.y = turn; return mesh; };
  const print = map => new MeshStandardMaterial({ map, transparent: true, roughness: .55, polygonOffset: true, polygonOffsetFactor: -2 });

  // ---------- 승강장 ----------
  const { w, h, d } = ROOM, side = (w - DOOR.w) / 2;
  box(lobby, side, h, .2, wall, -(DOOR.w + side) / 2, h / 2, -.1);
  box(lobby, side, h, .2, wall, (DOOR.w + side) / 2, h / 2, -.1);
  box(lobby, DOOR.w, h - DOOR.h, .2, wall, 0, (h + DOOR.h) / 2, -.1);
  for (const s of [-1, 1]) { const m = box(lobby, d, h, .1, wall, s * (w / 2 + .05), h / 2, d / 2); m.rotation.y = Math.PI / 2; }
  box(lobby, w, h, .1, wall, 0, h / 2, d + .05);
  box(lobby, w, .1, d, ground, 0, -.05, d / 2);
  box(lobby, w, .06, d, white, 0, h + .03, d / 2, false);
  const gloss = new Reflector(new PlaneGeometry(w, d), { textureWidth: 640, textureHeight: 480, clipBias: .002, shader: GLOSS });
  Object.assign(gloss.material, { transparent: true, blending: AdditiveBlending, depthWrite: false, toneMapped: false });
  gloss.rotation.x = -Math.PI / 2; gloss.position.set(0, .002, d / 2);
  lobby.add(gloss);
  // 걸레받이와 구석의 그늘
  for (const s of [-1, 1]) {
    box(lobby, side - .1, .09, .015, dark, s * (DOOR.w / 2 + .1 + side / 2 - .05), .045, .008);
    box(lobby, .015, .09, d, dark, s * (w / 2 - .008), .045, d / 2);
  }
  const shade = texture(8, 128, (g, a, b) => { const c = g.createLinearGradient(0, b, 0, 0); c.addColorStop(0, 'rgba(0,0,0,.5)'); c.addColorStop(.4, 'rgba(0,0,0,.14)'); c.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = c; g.fillRect(0, 0, a, b); });
  const dim = new MeshBasicMaterial({ map: shade, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1 });
  plane(lobby, w, .5, dim, 0, .25, .004);
  plane(lobby, w, .3, dim, 0, h - .15, .004).rotation.z = Math.PI;
  for (const s of [-1, 1]) { plane(lobby, d, .5, dim, s * (w / 2 - .004), .25, d / 2, -s * Math.PI / 2); const c = plane(lobby, h, .35, dim, s * (w / 2 - .175), h / 2, .005); c.rotation.z = s * Math.PI / 2; }
  // 문틀과 문
  const jamb = .1;
  for (const s of [-1, 1]) { round(lobby, jamb, DOOR.h + jamb, .06, frame, s * (DOOR.w / 2 + jamb / 2), (DOOR.h + jamb) / 2, .02, .008); box(lobby, .02, DOOR.h, .2, frame, s * (DOOR.w / 2 + .005), DOOR.h / 2, -.1); }
  round(lobby, DOOR.w + jamb * 2, jamb, .06, frame, 0, DOOR.h + jamb / 2, .02, .008);
  box(lobby, DOOR.w + .02, .02, .32, frame, 0, -.004, -.1);
  for (const z of [-.06, -.1, -.18]) box(lobby, DOOR.w, .004, .012, dark, 0, .008, z, false);
  const sticker = paper(256, 330, null, (g, a) => {
    g.fillStyle = '#f3c512'; g.beginPath(); g.moveTo(a / 2, 20); g.lineTo(236, 200); g.lineTo(20, 200); g.closePath(); g.fill();
    g.lineWidth = 12; g.strokeStyle = '#191919'; g.lineJoin = 'round'; g.stroke(); write(g, '!', a / 2, 182, 130, '#191919', 900);
    g.fillStyle = '#fff'; g.fillRect(20, 214, 216, 96); write(g, '기대면 위험', a / 2, 256, 36, '#c01818'); write(g, '손끼임 주의', a / 2, 298, 34, '#191919');
  });
  const leaf = (parent, material, z) => [-1, 1].map(s => {
    const g = new Group();
    round(g, DOOR.w / 2 + .012, DOOR.h + .01, .03, material, 0, DOOR.h / 2 + .012, 0, .006);
    box(g, .006, DOOR.h, .034, dark, -s * (DOOR.w / 4 + .004), DOOR.h / 2, 0, false);
    g.position.z = z; parent.add(g);
    return { g, s };
  });
  const doors = leaf(lobby, steel, -.06);
  doors.forEach(({ g }) => plane(g, .13, .168, print(sticker), 0, 1.36, .0165));
  // 문 위 표시기: 도트 매트릭스와 7세그먼트
  const matrix = createMatrix(), segment = createSegment();
  const screen = map => new MeshBasicMaterial({ map, color: new Color(1.7, 1.7, 1.7) });
  round(lobby, .52, .2, .03, black, 0, DOOR.h + .245, .012, .012);
  plane(lobby, .16, .16, screen(matrix.map), -.1, DOOR.h + .245, .0285);
  plane(lobby, .107, .16, screen(segment.map), .12, DOOR.h + .245, .0285);
  // 호출판: 녹색 고리는 호출, 빨강은 엘리베이터 위치
  const px = DOOR.w / 2 + .34;
  round(lobby, .15, .4, .022, frame, px, 1.2, .01, .012);
  const led = (parent, geometry, color, x, y, z) => {
    const material = new MeshStandardMaterial({ color, emissive: color, roughness: .3 });
    const mesh = add(parent, geometry, material, x, y, z, false);
    return { mesh, set: on => { material.emissiveIntensity = on ? 5 : 0; material.color.set(color).multiplyScalar(on ? .6 : .16); } };
  };
  const red = led(lobby, new SphereGeometry(.014, 20, 12), 0xff1a10, px, 1.34, .022);
  const green = led(lobby, new TorusGeometry(.033, .0055, 12, 40), 0x14e04c, px, 1.19, .024);
  const knob = add(lobby, new CylinderGeometry(.029, .029, .014, 40), frame, px, 1.19, .026); knob.rotation.x = Math.PI / 2;
  const arrow = add(lobby, new CircleGeometry(.013, 3), black, px, 1.19, .034, false);
  // 층 표지
  const signs = [1, 2].map(n => {
    const g = new Group(); lobby.add(g);
    plane(g, .34, .34, print(paper(256, 256, null, (c, a) => write(c, n + 'F', a / 2, 188, 170, '#4b3f33', 800))), -DOOR.w / 2 - .5, 1.95, .004);
    const plate = paper(256, 96, '#2d2a27', (c, a) => write(c, n + '01호', a / 2, 68, 56, '#f2ece0'));
    plane(g, .2, .075, print(plate), w / 2 - .04, 1.72, 1.75, -Math.PI / 2);
    return g;
  });
  // 안내문과 CCTV 표지
  plane(lobby, .21, .297, print(paper(420, 594, '#f4f3ee', (g, a) => {
    g.fillStyle = '#1d5f9c'; g.fillRect(0, 0, a, 96); write(g, '승강기 이용 안내', a / 2, 64, 42, '#fff');
    g.textAlign = 'left'; ['문에 기대지 마세요', '화재 시 계단을', '이용하세요', '어린이는 보호자와', '함께 타세요', '비상벨을 장난으로', '누르지 마세요'].forEach((t, i) => write(g, t, 40, 160 + i * 46, 32, '#2b2b2b', 500));
    g.fillStyle = '#c9c6bd'; g.fillRect(40, 500, 340, 3); g.textAlign = 'center'; write(g, '관리사무소', a / 2, 554, 34, '#333');
  })), -DOOR.w / 2 - .5, 1.42, .006);
  plane(lobby, .17, .115, print(paper(340, 230, '#f6d21a', (g, a) => { write(g, 'CCTV 녹화 중', a / 2, 100, 48, '#151515', 800); write(g, '24시간 촬영', a / 2, 168, 34, '#151515', 600); })), px + .02, 1.78, .006);
  // 왼쪽 소화전과 비상구 표지
  const hx = -w / 2;
  round(lobby, .05, 1.25, .75, plain(0xd4d2cb, .45, { metalness: .25 }), hx + .02, .78, 1.15, .012);
  round(lobby, .015, 1.13, .64, plain(0xc9c7c0, .5, { metalness: .25 }), hx + .048, .78, 1.15, .006);
  plane(lobby, .4, .13, print(paper(400, 130, null, (g, a) => write(g, '소화전', a / 2, 98, 100, '#c21616', 800))), hx + .058, 1.12, 1.15, Math.PI / 2);
  const bell = add(lobby, new SphereGeometry(.045, 24, 12), plain(0xff2a1c, .3, { emissive: 0xff1a10, emissiveIntensity: .9 }), hx + .05, 1.52, 1.15, false); bell.scale.x = .6;
  const exit = new MeshBasicMaterial({ map: paper(420, 180, '#0c8f4b', (g, a) => { write(g, '비상구 →', a / 2, 122, 84, '#f3fff6', 800); }), color: new Color(1.5, 1.5, 1.5) });
  box(lobby, .05, .16, .36, white, hx + .025, 2.16, 1.15); plane(lobby, .34, .145, exit, hx + .052, 2.16, 1.15, Math.PI / 2);
  // 오른쪽 현관문
  const rx = w / 2, home = plain(0x4c423b, .42, { metalness: .35 });
  box(lobby, .05, 2.12, 1.04, plain(0x2f2b28, .5), rx - .015, 1.06, 1.15); round(lobby, .03, 2.03, .92, home, rx - .035, 1.02, 1.15, .006);
  for (const y of [.5, 1.52]) round(lobby, .012, .62, .56, home, rx - .054, y, 1.15, .005);
  round(lobby, .035, .34, .075, black, rx - .065, 1.06, .82, .014); round(lobby, .06, .03, .15, frame, rx - .085, .98, .87, .012);

  // 1층 벽에 단 사람 감지 센서 (PIR)
  const pir = new Group(); lobby.add(pir); pir.position.set(px, .9, 0);
  round(pir, .085, .085, .028, white, 0, 0, .014, .012);
  const eye = add(pir, new SphereGeometry(.03, 16, 9, 0, Math.PI * 2, 0, Math.PI / 2), plain(0xf5f4ef, .4, { flatShading: true }), 0, 0, .028); eye.rotation.x = Math.PI / 2;
  const alive = led(pir, new SphereGeometry(.0055, 10, 8), 0xff2a10, .028, -.03, .029);

  // 천장 등
  const lights = [1.05, 2.65].map(z => {
    box(lobby, 1.22, .03, .32, white, 0, h - .012, z, false);
    const face = plane(lobby, 1.16, .26, panel, 0, h - .029, z); face.rotation.x = Math.PI / 2;
    const l = new RectAreaLight(0xfff4e4, 9, 1.16, .26); l.position.set(0, h - .035, z); l.lookAt(0, 0, z); lobby.add(l);
    return l;
  });
  const key = new SpotLight(0xfff1de, 17, 6, 1.25, .9, 1.6);
  key.position.set(.15, h - .06, 1.35); key.target.position.set(-.05, 0, .55); key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048); key.shadow.radius = 7; key.shadow.bias = -.0003; key.shadow.normalBias = .015;
  lobby.add(key, key.target);

  // ---------- 칸 ----------
  const long = CAR.near - CAR.far, mid = (CAR.near + CAR.far) / 2;
  const carFloor = new MeshStandardMaterial({ map: tile([92, 84, 76], ['rgba(30,26,24,.45)', 'rgba(190,176,156,.35)', 'rgba(70,58,46,.5)'], 2, 2, [1.6, 1.5], 'rgba(150,130,96,.7)'), roughness: .3 });
  box(cabin, CAR.w, .05, long, carFloor, 0, -.022, mid);
  box(cabin, CAR.w, .05, long, plain(0xd9d7d1, .6), 0, CAR.h + .025, mid, false);
  for (const s of [-1, 1]) {
    box(cabin, .03, CAR.h, long, carSteel, s * (CAR.w / 2 + .015), CAR.h / 2, mid);
    for (const k of [-.24, .24]) box(cabin, .004, CAR.h, .006, dark, s * (CAR.w / 2 - .001), CAR.h / 2, mid + k, false);
    box(cabin, (CAR.w - DOOR.w) / 2, CAR.h, .03, carSteel, s * (CAR.w + DOOR.w) / 4, CAR.h / 2, CAR.near);
    const rail = add(cabin, new CylinderGeometry(.016, .016, 1.1, 16), frame, s * (CAR.w / 2 - .05), .88, mid); rail.rotation.x = Math.PI / 2;
    for (const k of [-.45, .45]) box(cabin, .05, .02, .02, frame, s * (CAR.w / 2 - .025), .88, mid + k);
    box(cabin, .012, .12, long, dark, s * (CAR.w / 2 - .006), .06, mid);
  }
  box(cabin, DOOR.w, CAR.h - DOOR.h, .03, carSteel, 0, (CAR.h + DOOR.h) / 2, CAR.near);
  box(cabin, CAR.w, CAR.h, .03, carSteel, 0, CAR.h / 2, CAR.far);
  plane(cabin, CAR.w - .12, 1.2, new MeshPhysicalMaterial({ color: 0xcfd4d4, metalness: 1, roughness: .07 }), 0, 1.55, CAR.far + .017);
  const back = add(cabin, new CylinderGeometry(.016, .016, 1.2, 16), frame, 0, .88, CAR.far + .06); back.rotation.z = Math.PI / 2;
  const carDoors = leaf(cabin, carSteel, -.19);
  carDoors.forEach(({ g }) => { const m = plane(g, .12, .155, print(sticker), 0, 1.36, -.0165); m.rotation.y = Math.PI; });
  round(cabin, .95, .02, .9, white, 0, CAR.h - .012, mid, .008);
  const roof = add(cabin, new PlaneGeometry(.86, .8), panel, 0, CAR.h - .0235, mid, false); roof.rotation.x = Math.PI / 2;
  // 조작반
  const cop = new Group(); cop.position.set(-(CAR.w + DOOR.w) / 4, 0, CAR.near - .016); cop.rotation.y = Math.PI; cabin.add(cop);
  round(cop, .2, 1.15, .012, frame, 0, 1.25, .004, .005);
  round(cop, .16, .15, .008, black, 0, 1.7, .012, .004);
  plane(cop, .075, .1125, screen(segment.map), .036, 1.7, .018); plane(cop, .075, .075, screen(matrix.map), -.04, 1.7, .018);
  const keys = [[1, -.04, 1.38, '1'], [2, .04, 1.38, '2'], [0, -.04, 1.22, '◀▶'], [0, .04, 1.22, '▶◀']].map(([n, x, y, text]) => {
    const cap = add(cop, new CylinderGeometry(.024, .024, .01, 32), white, x, y, .014, false); cap.rotation.x = Math.PI / 2;
    plane(cop, .034, .034, print(paper(96, 96, null, g => write(g, text, 48, n ? 74 : 62, n ? 72 : 38, '#1b1b1b', 800))), x, y, .0205);
    return { n, ring: led(cop, new TorusGeometry(.028, .003, 10, 32), 0xff8a1c, x, y, .014) };
  });
  add(cop, new CylinderGeometry(.024, .024, .012, 32), plain(0xf0b400, .4), 0, 1.07, .014, false).rotation.x = Math.PI / 2;
  plane(cop, .12, .03, print(paper(240, 60, null, (g, a) => write(g, '비상호출', a / 2, 44, 44, '#222'))), 0, 1.025, .0125);
  plane(cabin, .3, .42, print(paper(420, 588, '#fbfaf6', (g, a) => {
    g.fillStyle = '#c5421f'; g.fillRect(0, 0, a, 110); write(g, '안전 수칙', a / 2, 76, 58, '#fff');
    ['정원을 지켜 주세요', '뛰지 마세요', '문에 기대지 마세요', '갇히면 비상호출을', '누르고 기다리세요'].forEach((t, i) => write(g, t, a / 2, 188 + i * 62, 38, '#2b2b2b', 500));
    write(g, '정원 13명 · 1000kg', a / 2, 540, 34, '#c5421f');
  })), CAR.w / 2 - .003, 1.45, mid + .02, -Math.PI / 2);
  const lamp = new PointLight(0xfff3e4, 4.2, 4, 1.5); lamp.position.set(0, CAR.h - .25, mid); lamp.castShadow = true;
  lamp.shadow.mapSize.set(1024, 1024); lamp.shadow.radius = 6; lamp.shadow.bias = -.002; lamp.shadow.normalBias = .02; lamp.shadow.camera.near = .05;
  cabin.add(lamp);

  // ---------- 사람: 센서가 켜져 있는 동안 칸 안을 걸어 다닌다 ----------
  const person = createPerson(add); cabin.add(person.root);

  // ---------- 화재 ----------
  const fire = new Group(); fire.position.set(-1.02, 0, .62); lobby.add(fire);
  const sprite = (map, blending, parent = fire) => { const s = new Sprite(new SpriteMaterial({ map, blending, depthWrite: false, transparent: true })); s.userData.k = Math.random(); parent.add(s); return s; };
  const flameMap = soft('rgba(255,225,140,1)', 'rgba(255,84,8,.7)', .58), smokeMap = soft('rgba(28,28,30,.6)', 'rgba(30,30,32,.26)');
  const smoke = Array.from({ length: 26 }, () => sprite(smokeMap)), flames = Array.from({ length: 46 }, () => sprite(flameMap, AdditiveBlending));
  const blaze = new PointLight(0xff6418, 0, 5, 1.4); blaze.position.set(-.85, .55, .85); lobby.add(blaze);

  let pos = null, gap = 0, state = {}, clock = 0;
  // 실물 상태를 따라 위치와 문을 옮긴다. 실물은 층과 방향만 알려 주므로 사이 위치는 같은 속도로 채운다.
  function step(next, seconds, now) {
    state = next; clock = now;
    const { floor, target, at_floor: still, motion, door } = state;
    if (floor === 1 || floor === 2) {
      const moving = motion === 'up' || motion === 'down';
      const goal = (motion === 'homing' ? 1 : moving ? target || (motion === 'up' ? 2 : 1) : floor) - 1;
      if (pos === null) pos = still || !state.nearest ? floor - 1 : .5;
      if ((motion !== 'held' && motion !== 'fault') || still) {
        const far = seconds / (still ? .3 : (state.travel_ms || TRAVEL) / 1000);
        pos += Math.max(-far, Math.min(far, goal - pos));
      }
      // 실물이 알려 준 가까운 층과 어긋나지 않게 한다
      if (state.nearest && !still && motion !== 'homing') pos = floor === 2 ? Math.max(pos, .5) : Math.min(pos, .5);
    }
    const wide = door === 'open' || door === 'opening' ? 1 : 0;
    gap += Math.max(-seconds / DOOR_MOVE, Math.min(seconds / DOOR_MOVE, wide - gap));
    const slide = gap * gap * (3 - 2 * gap) * (DOOR.w / 2 - .01);
    [...doors, ...carDoors].forEach(({ g, s }) => { g.position.x = s * (DOOR.w / 4 + slide); });
    const known = Boolean(floor);
    matrix.show(known ? matrixPicture(state, now, gap) : Array(8).fill(0));
    segment.show(segmentText(state, now));
    keys.forEach(k => k.ring.set(k.n > 0 && Boolean(state['call' + k.n])));
    person.step(Boolean(state.person), seconds);
  }
  // 카메라 한 대를 찍기 전에 그 층의 모습으로 바꾼다. inside 는 칸 안 카메라다.
  function show(n, inside) {
    const { floor, at_floor: still } = state, motion = state.drive || state.motion;
    const here = floor === n;
    const open = here ? gap : 0;
    doors.forEach(({ g, s }) => { g.position.x = s * (DOOR.w / 4 + (here ? open * open * (3 - 2 * open) * (DOOR.w / 2 - .01) : 0)); });
    cabin.visible = inside || (here && gap > 0);
    signs.forEach((g, i) => { g.visible = i + 1 === n; });
    arrow.rotation.z = n === 1 ? Math.PI / 2 : -Math.PI / 2;
    red.set(here && motion !== 'fault' && motion !== 'homing' && (still || Math.floor(clock / BLINK) % 2 === 0));
    green.set(Boolean(state['call' + n]));
    pir.visible = n === 1; alive.set(Boolean(state.person));
    // 닫힌 문 너머로 빛이 새지 않게 한다
    const seen = inside ? open * .38 : 1;
    lights.forEach(l => { l.intensity = 9 * seen; }); key.intensity = 17 * seen;
    lamp.intensity = inside ? 4.2 : 4.2 * open;
    const burning = (state.fires || []).includes(n), t0 = clock / 1000;
    fire.visible = burning;
    blaze.intensity = burning ? (3.6 + Math.sin(t0 * 17) * .8 + Math.sin(t0 * 29) * .9) * seen : 0;
    if (!burning) return;
    flames.forEach(({ position, scale, material, userData: { k } }) => {
      const t = (t0 * (.8 + k * .8) + k * 9) % 1, a = k * 50;
      position.set(Math.sin(a) * .3 * (1 - t * .7) + Math.sin(t0 * 5 + a) * .03, .06 + t * 1.15, Math.cos(a * 1.7) * .16);
      scale.set(.36 * (1 - t * .7), .62 * (1 - t * .55), 1); material.opacity = Math.min(1, t * 6) * (1 - t);
    });
    smoke.forEach(({ position, scale, material, userData: { k } }) => {
      const t = (t0 * .13 + k * 7) % 1, a = k * 40, up = Math.min(1, t * 2.4);
      position.set(Math.sin(a) * .2 + Math.max(0, t - .4) * 3 * k, .7 + up * 1.45, Math.cos(a) * .2 + Math.max(0, t - .4) * 2.6 * Math.abs(Math.sin(a)));
      scale.setScalar(.45 + t * 1.5); material.opacity = Math.sin(t * Math.PI) * .55;
    });
  }
  function reflect(lobbyMap, carMap) {
    lobby.traverse(o => { if (o.material?.isMeshStandardMaterial) o.material.envMap = lobbyMap; });
    cabin.traverse(o => { if (o.material?.isMeshStandardMaterial) o.material.envMap = carMap; });
  }
  function dispose() {
    gloss.dispose();
    root.traverse(o => {
      o.geometry?.dispose(); o.shadow?.dispose();
      if (!o.material) return;
      for (const v of Object.values(o.material)) if (v?.isTexture) v.dispose();
      o.material.dispose();
    });
  }
  return { root, step, show, reflect, dispose };
}

// 모자를 쓰고 외투를 입은 사람. 팔다리를 흔들며 걷고, 사라질 때는 흐려진다.
function createPerson(add) {
  const root = new Group(), body = new Group(); root.add(body);
  const cloth = (color, roughness = .92) => new MeshStandardMaterial({ color, roughness, transparent: true });
  const knit = texture(256, 256, (g, w) => { g.fillStyle = '#fff'; g.fillRect(0, 0, w, w); speckle(g, w, w, 16000, ['rgba(0,0,0,.16)', 'rgba(0,0,0,.08)', 'rgba(255,255,255,.4)']); }, [3, 3]);
  const coat = cloth(0x3a4354), jeans = cloth(0x2a3140), skin = cloth(0xc39272, .6), hair = cloth(0x17130f, .7), shoe = cloth(0xc9c6bf, .7), bag = cloth(0x1b1c1e, .75), mask = cloth(0xe6e8ea, .85);
  coat.map = jeans.map = bag.map = knit;
  const materials = [coat, jeans, skin, hair, shoe, bag, mask];
  const turn = (points, m, y, sx, sz, parent = body) => { const o = add(parent, new LatheGeometry(points.map(p => new Vector2(...p)), 40), m, 0, y, 0); o.scale.set(sx, 1, sz); return o; };
  turn([[.001, 0], [.19, 0], [.2, .03], [.185, .16], [.18, .28], [.2, .44], [.205, .52], [.185, .59], [.11, .645], [.065, .665], [.001, .67]], coat, .8, 1.02, .66);
  turn([[.075, 0], [.098, .02], [.1, .06], [.07, .1]], coat, 1.425, 1, .95);                     // 깃
  const head = new Group(); head.position.y = 1.5; body.add(head);
  const ball = (r, m, x, y, z, sx, sy, sz) => { const o = add(head, new SphereGeometry(r, 32, 24), m, x, y, z); o.scale.set(sx, sy, sz); return o; };
  add(head, new CylinderGeometry(.048, .055, .1, 24), skin, 0, .02, -.005);
  ball(.1, skin, 0, .125, .005, .8, 1.14, .95);
  ball(.066, mask, 0, .088, .045, 1.02, .85, .9);
  for (const s of [-1, 1]) { ball(.02, skin, s * .082, .125, 0, .5, 1.2, .9); ball(.007, hair, s * .03, .142, .094, 1.5, .8, .6); }
  ball(.106, hair, 0, .155, -.014, .84, 1.02, .96);
  add(head, new SphereGeometry(.112, 32, 16, 0, Math.PI * 2, 0, 1.45), bag, 0, .163, -.004).scale.set(.86, .82, .98);
  const brim = add(head, new CylinderGeometry(.078, .078, .008, 32, 1, false, -Math.PI / 2, Math.PI), bag, 0, .168, .072); brim.scale.z = 1.05; brim.rotation.x = .16;
  const pack = add(body, new RoundedBoxGeometry(.27, .38, .13, 4, .05), bag, 0, 1.17, -.18); pack.rotation.x = .05;
  const limb = (x, y, r1, l1, m1, r2, l2, m2, end) => {
    const upper = new Group(), lower = new Group(); upper.position.set(x, y, 0); body.add(upper); upper.add(lower); lower.position.y = -l1;
    add(upper, new CapsuleGeometry(r1, l1 - .02, 8, 20), m1, 0, -l1 / 2, 0); add(lower, new CapsuleGeometry(r2, l2 - .03, 8, 20), m2, 0, -l2 / 2, 0);
    end(lower, l2);
    return { upper, lower };
  };
  const legs = [-1, 1].map(s => limb(s * .092, .85, .078, .4, jeans, .058, .4, jeans, (p, l) => { const f = add(p, new RoundedBoxGeometry(.092, .075, .25, 4, .034), shoe, 0, -l - .012, .05); f.castShadow = true; }));
  const arms = [-1, 1].map(s => { const a = limb(s * .222, 1.375, .053, .28, coat, .044, .25, coat, (p, l) => add(p, new CapsuleGeometry(.032, .06, 6, 16), skin, 0, -l - .03, 0)); a.upper.rotation.z = s * .1; return a; });

  let seen = 0, walk = 0, heading = 0;
  const place = new Vector2(0, -.75), goals = [[.33, -.62], [-.32, -1.3], [.3, -1.22], [-.34, -.66], [.02, -.98]];
  let goal = 0, rest = 0;
  function step(on, seconds) {
    seen = Math.max(0, Math.min(1, seen + (on ? seconds : -seconds) / .6));
    root.visible = seen > 0;
    materials.forEach(m => { m.opacity = seen; m.depthWrite = seen > .5; });
    const dx = goals[goal][0] - place.x, dz = goals[goal][1] - place.y, far = Math.hypot(dx, dz);
    let speed = 0;
    if (rest > 0) rest -= seconds;
    else if (far < .05) { goal = (goal + 1) % goals.length; rest = goal % 2 ? 1.1 : .25; }
    else {
      const want = Math.atan2(dx, dz), diff = Math.atan2(Math.sin(want - heading), Math.cos(want - heading));
      heading += Math.max(-3.4 * seconds, Math.min(3.4 * seconds, diff));
      speed = Math.abs(diff) > 1 ? .12 : .5;
      const go = Math.min(far, speed * seconds);
      place.x += dx / far * go; place.y += dz / far * go;
    }
    walk += seconds * (speed ? 5.4 : 0);
    const power = speed ? .42 : .03;
    legs.forEach((l, i) => { const p = walk + i * Math.PI; l.upper.rotation.x = -Math.sin(p) * power; l.lower.rotation.x = Math.max(0, Math.cos(p)) * power * 1.5; });
    arms.forEach((a, i) => { a.upper.rotation.x = Math.sin(walk + i * Math.PI) * power * .8; a.lower.rotation.x = -.22 - power * .35; });
    body.position.y = Math.abs(Math.cos(walk)) * .018 * (speed ? 1 : 0); body.rotation.z = Math.sin(walk) * .018;
    head.rotation.y = Math.sin(walk * .31) * .28;
    root.position.set(place.x, .005, place.y); root.rotation.y = heading;
  }
  return { root, step };
}
