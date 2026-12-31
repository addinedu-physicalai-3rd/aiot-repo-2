import { defineConfig } from 'vite';

export default defineConfig({
  server: { proxy: { "/api": "http://127.0.0.1:8000" } },
  // Three.js를 별도 파일로 빌드해 건물 배치가 바뀌어도 브라우저가 라이브러리를 재사용하게 한다.
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('/node_modules/three/')) return 'three';
        },
      },
    },
  },
});
