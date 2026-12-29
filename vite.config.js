import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  build: { outDir: 'dist', assetsInlineLimit: 0, target: ['es2020', 'safari14'] },
  server: {
    port: 5173,
    // Loopback only: the proxy makes every request look local to the server,
    // which would hand host controls to anyone who could reach this port.
    host: 'localhost',
    proxy: {
      '/ws': { target: 'ws://127.0.0.1:3001', ws: true },
      '/api': 'http://127.0.0.1:3001',
    },
  },
});
