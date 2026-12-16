import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'vite'
import { kw3Health } from './vite.health.ts'
import { fileURLToPath, URL } from 'node:url'

export default defineConfig(({ command }) => ({
  build: { license: { fileName: 'THIRD-PARTY-NOTICES.md' } },
  plugins: [react(), tailwindcss(), kw3Health('explorer')],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  server: {
    host: '0.0.0.0',
    port: 5176,
    strictPort: true,
    watch: {
      usePolling: true,
      interval: 300,
    },
  },
  base: command === 'build' ? './' : '/services/explorer/',
}))
