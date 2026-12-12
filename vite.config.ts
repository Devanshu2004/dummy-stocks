import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv, type Plugin } from 'vite'
import type { Deps } from './server/handler'

/** Runs the API inside the development server, so `npm run dev` is all you need. */
function localApi(env: Record<string, string>): Plugin {
  let deps: Promise<Deps> | undefined
  return {
    name: 'local-api',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        if (!/^\/(v1|app)\//.test(req.url ?? '')) return next()
        try {
          const dev = (await server.ssrLoadModule('/server/dev.ts')) as typeof import('./server/dev')
          const { handle } = (await server.ssrLoadModule('/server/handler.ts')) as typeof import('./server/handler')
          const chunks: Buffer[] = []
          for await (const c of req) chunks.push(c as Buffer)
          const hasBody = req.method !== 'GET' && req.method !== 'HEAD' && chunks.length > 0
          const request = new Request(`http://${req.headers.host}${req.url}`, {
            method: req.method, body: hasBody ? Buffer.concat(chunks) : undefined,
            headers: Object.entries(req.headers).flatMap(([k, v]) => (typeof v === 'string' ? [[k, v] as [string, string]] : [])),
          })
          const out = await handle(request, await (deps ??= dev.devDeps(env)))
          res.statusCode = out.status
          out.headers.forEach((v, k) => res.setHeader(k, v))
          res.end(await out.text())
        } catch (e) { next(e) }
      })
    },
  }
}

export default defineConfig(({ mode }) => ({
  plugins: [react(), localApi(loadEnv(mode, process.cwd(), ''))],
  server: { host: '127.0.0.1', port: 5173 },
}))
