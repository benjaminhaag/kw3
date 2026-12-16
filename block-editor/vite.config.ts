import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'vite'
import { healthUrl, kw3Health } from './vite.health.ts'

export default defineConfig(({ command }) => ({
  build: { license: { fileName: 'THIRD-PARTY-NOTICES.md' } },
  plugins: [react(), tailwindcss(), kw3Health('block-editor', config => typeof config.COLLABORATION_URL === 'string'
    ? [{ service: 'block-editor-backend', healthUrl: healthUrl(config.COLLABORATION_URL) }]
    : [])],
  server: {
    host: '0.0.0.0',
    watch: {
      usePolling: true,
      interval: 300,
    },
  },
  base: command === 'serve'
    ? '/services/block-editor/'
    : './',
}))
