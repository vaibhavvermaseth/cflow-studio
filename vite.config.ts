import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    host: true,
    port: 5173,
    proxy: {
      '/api/gcc': {
        target: 'http://127.0.0.1:4321',
        changeOrigin: true,
      },
      '/api/fs': {
        target: 'http://127.0.0.1:4321',
        changeOrigin: true,
      },
      '/api/term': {
        target: 'ws://127.0.0.1:4321',
        ws: true,
        changeOrigin: true,
      },
    },
  },
  preview: {
    host: true,
    port: 4173,
    proxy: {
      '/api/gcc': {
        target: 'http://127.0.0.1:4321',
        changeOrigin: true,
      },
      '/api/fs': {
        target: 'http://127.0.0.1:4321',
        changeOrigin: true,
      },
      '/api/term': {
        target: 'ws://127.0.0.1:4321',
        ws: true,
        changeOrigin: true,
      },
    },
  },
});
