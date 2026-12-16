import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { kw3Health } from './vite.health.ts'

export default defineConfig(({ command }) => ({
  build: { license: { fileName: 'THIRD-PARTY-NOTICES.md' } },
  plugins: [react(), kw3Health('source-editor')],
  server: {
    host: '0.0.0.0',
    watch: {
      usePolling: true,
      interval: 300,
    },
  },
  base: command === 'build' ? './' : '/services/source-editor/',
}))
