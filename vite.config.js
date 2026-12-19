import { defineConfig } from 'vite'
export default defineConfig({
  base: './',
  server: { host: '0.0.0.0', port: 5173 },
  build: { outDir: 'web', assetsInlineLimit: 0, chunkSizeWarningLimit: 2000 },
})
