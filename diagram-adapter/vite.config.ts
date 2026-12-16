import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { healthUrl, kw3Health } from './vite.health.ts'

export default defineConfig(({ command }) => ({
  build: { license: { fileName: 'THIRD-PARTY-NOTICES.md' } },
  plugins: [react(), kw3Health('diagram-adapter', config => typeof config.DIAGRAM_EDITOR_URL === 'string'
    ? [{ service: 'diagram-editor', healthUrl: healthUrl(config.DIAGRAM_EDITOR_URL) }]
    : [])],
  server: {
    host: '0.0.0.0',
    watch: {
      usePolling: true,
      interval: 300,
    },
  },
  base: command === 'build' ? './' : '/services/diagram-adapter/',
}))
