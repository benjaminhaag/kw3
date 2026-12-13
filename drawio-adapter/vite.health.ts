// Development counterpart of docker/45-health-details.sh: serves the kw3 health
// endpoints from the Vite dev server (README "Service health"). Copy of the same
// file in every static kw3 app; keep the copies identical.
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import type { Plugin } from 'vite'

export interface RelatedService {
  service: string
  healthUrl: string
}

/** Same derivation as the production script: ws(s) becomes http(s), the last path segment is replaced. */
export function healthUrl(url: string): string {
  return url.replace(/^ws/, 'http').replace(/[?#].*$/, '').replace(/[^/]*$/, '') + 'health/details'
}

function runtimeConfig(root: string): Record<string, unknown> {
  try {
    const window: { KW3_CONFIG?: Record<string, unknown> } = {}
    runInNewContext(readFileSync(`${root}/public/config.js`, 'utf8'), { window }, { timeout: 100 })
    return window.KW3_CONFIG ?? {}
  } catch {
    return {}
  }
}

export function kw3Health(
  service: string,
  related: (config: Record<string, unknown>) => RelatedService[] = () => [],
): Plugin {
  return {
    name: 'kw3-health',
    apply: 'serve',
    configureServer(server) {
      const base = server.config.base
      server.middlewares.use((request, response, next) => {
        const path = request.url?.split('?')[0]
        if (request.method !== 'GET' || (path !== `${base}health` && path !== `${base}health/details`)) {
          next()
          return
        }
        const body = path.endsWith('/details')
          ? {
              service, version: 'dev', revision: null, builtAt: null, checkedAt: null,
              status: 'healthy', dependencies: {}, relatedServices: related(runtimeConfig(server.config.root)),
            }
          : { status: 'healthy' }
        response.setHeader('Content-Type', 'application/json')
        response.setHeader('Cache-Control', 'no-store')
        response.end(JSON.stringify(body))
      })
    },
  }
}
