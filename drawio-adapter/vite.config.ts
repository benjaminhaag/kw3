import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { healthUrl, kw3Health } from './vite.health.ts'

export default defineConfig(({ command }) => ({
  plugins: [react(), kw3Health('drawio-adapter', config => typeof config.DRAWIO_URL === 'string'
    ? [{ service: 'drawio', healthUrl: healthUrl(config.DRAWIO_URL) }]
    : [])],
  server: {
    host: '0.0.0.0',
    watch: {
      usePolling: true,
      interval: 300,
    },
  },
  base: command === 'build' ? './' : '/services/drawio-adapter/',
}))