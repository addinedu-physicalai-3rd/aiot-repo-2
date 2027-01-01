import path from 'node:path';
import { defineConfig, mergeConfig, normalizePath } from 'vite';
import base from './vite.config.js';

// 기존 파일은 수정하지 않고, 이 설정으로 실행할 때만 1층 기능을 실제 장치에 연결한다.
const file = name => normalizePath(path.resolve(import.meta.dirname, name));
const demoHook = file('src/hooks/useBuilding.js');
const floor1Hook = file('src/features/floor1/useBuilding.js');

// 시연용 안내 문구, 경보 중 비상문 닫기 제한, 적외선 그래프만 바꾼다.
const texts = {
  [file('src/pages/Fire.jsx')]: [
    ["import EmergencyExit from '../components/EmergencyExit';",
      "import EmergencyExit from '../components/EmergencyExit';\nimport Floor1Chart from '../features/floor1/fire/InfraredChart';"],
    ['<InfraredChart data={data}/>', '<Floor1Chart data={data}/>'],
    ['1층 · 최근 60분', '1층 · 실시간'],
    ['아두이노 명령 시연', '아두이노 명령'],
    ['실제 장치에는 전송되지 않습니다.', '화재를 확정하면 실제 비상문이 열립니다. 경보를 해제해도 자동으로 닫히지 않습니다.'],
  ],
  [file('src/pages/Door.jsx')]: [
    ['카드 태그 시연', '실제 출입문 열기'],
    ['카드로 열면 4초 뒤에 닫힙니다.', '버튼을 누르면 실제 서보가 움직입니다. 등록된 카드로 열면 3초 뒤에 자동으로 닫힙니다.'],
  ],
  [file('src/components/EmergencyExit.jsx')]: [
    ['disabled={!isOpen || values.fire}', 'disabled={!isOpen}'],
    ['화재 경보 중에는 비상문을 열어 둡니다.', '경보 중에 닫으면 이번 경보에서는 자동으로 다시 열리지 않습니다.'],
  ],
  [file('src/pages/Overview.jsx')]: [["'카드 태그 시연'", "'출입문 열기'"]],
  [file('src/pages/Registry.jsx')]: [
    ['이 브라우저에 저장되는 시연용 목록입니다.', '승인한 카드로 실제 출입문을 열 수 있습니다.'],
    ['출입 시연', '문 열기'],
  ],
};

function floor1Devices() {
  return {
    name: 'floor1-devices',
    enforce: 'pre',
    async resolveId(source, importer, options) {
      if (!source.endsWith('/useBuilding') || !importer || normalizePath(importer) === floor1Hook) return null;
      const target = await this.resolve(source, importer, { ...options, skipSelf: true });
      return target?.id === demoHook ? floor1Hook : target;
    },
    transform(code, id) {
      const changes = texts[id.split('?')[0]];
      if (!changes) return null;
      for (const [before, after] of changes) {
        if (code.includes(before)) code = code.replaceAll(before, after);
        else this.warn('바꿀 문구를 찾지 못했습니다: ' + before);
      }
      return { code, map: null };
    },
  };
}

export default defineConfig(mergeConfig(base, {
  plugins: [floor1Devices()],
  server: { host: '0.0.0.0', port: 5173, strictPort: true },
}));
