import { CanvasTexture, SRGBColorSpace } from 'three';

// 도트 매트릭스와 7세그먼트. 그림과 규칙은 firmware/elevator/main.ino 와 같다.
const PIC = {
  '1F': [0x4F, 0xC8, 0x48, 0x4E, 0x48, 0x48, 0xE8, 0], '2F': [0xCF, 0x28, 0x28, 0x4E, 0x88, 0x88, 0xE8, 0],
  UP: [0x18, 0x3C, 0x7E, 0xFF, 0x18, 0x18, 0x18, 0], WARN: [0x18, 0x18, 0x18, 0x18, 0x18, 0, 0x18, 0x18]
};
const DIGIT = { 1: 0x06, 2: 0x5B, E: 0x79, '': 0 };

export function matrixPicture(s, now, gap) {
  const flow = Math.floor(now / 150) % 8, motion = s.drive || s.motion;
  if (s.emergency && Math.floor(now / 500) % 2 === 0) return PIC.WARN;
  if (motion === 'up') return PIC.UP.map((_, r) => PIC.UP[(r + flow) % 8]);
  if (motion === 'down' || motion === 'homing') return PIC.UP.map((_, r) => PIC.UP[(7 - r + flow) % 8]);
  if (gap > 0.02) { const g = Math.min(3, Math.ceil(gap * 3)); return PIC.UP.map(() => ((0xF0 << g) & 0xFF) | (0x0F >> g)); }
  return PIC[s.floor + 'F'] || PIC.UP.map(() => 0);
}
export function segmentText(s, now) {
  const motion = s.drive || s.motion;
  if (motion === 'homing' || !s.floor) return '';
  return motion === 'fault' || (s.emergency && Math.floor(now / 500) % 2 === 0) ? 'E' : s.floor;
}

function display(width, height, paint) {
  const canvas = document.createElement('canvas');
  Object.assign(canvas, { width, height });
  const g = canvas.getContext('2d');
  const map = new CanvasTexture(canvas);
  map.colorSpace = SRGBColorSpace;
  map.anisotropy = 8;
  let shown;
  return { map, show(value) {
    const key = String(value);
    if (key === shown) return;
    shown = key;
    g.fillStyle = '#080607'; g.fillRect(0, 0, width, height);
    paint(g, value);
    map.needsUpdate = true;
  } };
}
export const createMatrix = () => display(512, 512, (g, rows) => {
  for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) {
    const x = 32 + c * 64, y = 32 + r * 64, on = (rows[r] >> (7 - c)) & 1;
    if (on) {
      const glow = g.createRadialGradient(x, y, 8, x, y, 40);
      glow.addColorStop(0, 'rgba(255,50,20,.65)'); glow.addColorStop(1, 'rgba(255,30,10,0)');
      g.fillStyle = glow; g.fillRect(x - 40, y - 40, 80, 80);
    }
    g.beginPath(); g.arc(x, y, 23, 0, 7); g.fillStyle = on ? '#ff4a2c' : '#2a1b1b'; g.fill();
    if (on) { g.beginPath(); g.arc(x, y, 10, 0, 7); g.fillStyle = '#ffc0a0'; g.fill(); }
  }
});
export const createSegment = () => display(320, 480, (g, text) => {
  // a b c d e f g 순서의 막대 (x1, y1, x2, y2)
  const bars = [[85, 60, 245, 60], [255, 72, 247, 228], [245, 252, 237, 408], [70, 420, 228, 420], [60, 252, 52, 408], [70, 72, 62, 228], [75, 240, 235, 240]];
  g.lineCap = 'round';
  bars.forEach((b, i) => {
    const on = (DIGIT[text] >> i) & 1;
    g.shadowBlur = on ? 34 : 0; g.shadowColor = '#ff3010';
    g.strokeStyle = on ? '#ff5232' : '#241718'; g.lineWidth = 30;
    g.beginPath(); g.moveTo(b[0], b[1]); g.lineTo(b[2], b[3]); g.stroke();
    if (on) { g.shadowBlur = 0; g.strokeStyle = '#ffb49a'; g.lineWidth = 9; g.stroke(); }
  });
  g.shadowBlur = 0;
});
