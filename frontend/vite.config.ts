import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'vite'
import { kw3Health } from './vite.health.ts'
import { fileURLToPath, URL } from 'node:url'

export default defineConfig({
  build: { license: { fileName: 'THIRD-PARTY-NOTICES.md' } },
  plugins: [react(), tailwindcss(), kw3Health('frontend')],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  server: {
    host: '0.0.0.0',
    watch: {
      usePolling: true,
      interval: 300,
    },
  },
  base: '/',
})
