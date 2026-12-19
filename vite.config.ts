import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const SERVER = process.env.VITE_DEV_SERVER ?? 'http://localhost:3000';

export default defineConfig({
  // GitHub Pages serves from /<repo>/ — set VITE_BASE=/<repo>/ for that build.
  base: process.env.VITE_BASE ?? '/',
  plugins: [react()],
  build: {
    outDir: 'dist/client',
    emptyOutDir: true,
    assetsInlineLimit: 0,
  },
  server: {
    port: 5173,
    host: true,
    proxy: {
      '/socket.io': { target: SERVER, ws: true },
      '/api': { target: SERVER },
    },
  },
  test: {
    include: ['tests/**/*.test.ts'],
  },
} as any);
