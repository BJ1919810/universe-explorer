import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  // ECO-01A：白名单 GLB 通过 ?url 注册为静态资源。只输出被显式引用的文件，
  // 不会把 experiments/coastal-models 下 425 份模型全部塞进构建产物。
  assetsInclude: ['**/*.glb'],
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
    watch: { ignored: ['**/artifacts/**', '**/test-results/**'] },
  },
  preview: {
    host: '127.0.0.1',
    port: 4173,
    strictPort: true,
  },
  worker: {
    format: 'es',
  },
  build: {
    target: 'es2022',
    sourcemap: true,
    chunkSizeWarningLimit: 2500,
    rollupOptions: {
      // 独立原型入口；主线仍以 index.html 为唯一游戏入口。
      input: {
        main: fileURLToPath(new URL('./index.html', import.meta.url)),
        ecology: fileURLToPath(new URL('./ecology.html', import.meta.url)),
      },
    },
  },
  optimizeDeps: {
    // three/webgpu 与 three/tsl 必须由同一次预构建解析，避免出现两份 three 核心。
    exclude: [],
  },
});
