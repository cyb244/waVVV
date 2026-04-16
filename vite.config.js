import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  server: {
    port: 3000,
    cors: true,
    headers: {
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Cross-Origin-Embedder-Policy': 'require-corp',
    },
  },
  optimizeDeps: {
    include: ['three', '@mkkellogg/gaussian-splats-3d'],
  },
  build: {
    outDir: 'dist',
    target: 'esnext',
  },
});
