import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  // test builds (dist*, shots) must not reload the page someone is playtesting
  server: { port: 5180, watch: { ignored: ['**/dist*/**', '**/shots/**'] } },
  preview: { port: 5181 },
  build: { target: 'es2022', sourcemap: true },
});
