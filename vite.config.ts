/// <reference types="vitest/config" />
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

// `base: './'` keeps every asset path relative, so the build works from any
// static host or sub-folder (GitHub Pages, Netlify, S3, a USB stick...).
export default defineConfig({
  base: './',
  plugins: [react(), tailwindcss()],
  // @ffmpeg/ffmpeg spawns its own module worker; pre-bundling breaks its URL.
  // onnxruntime-web locates its .wasm via import.meta.url, which pre-bundling would break.
  optimizeDeps: { exclude: ['@ffmpeg/ffmpeg', '@ffmpeg/util', 'onnxruntime-web'] },
  worker: { format: 'es' },
  server: { port: 5210, strictPort: true },
  preview: { port: 4210, strictPort: true },
  test: { environment: 'node', include: ['src/**/*.test.ts'] },
});
