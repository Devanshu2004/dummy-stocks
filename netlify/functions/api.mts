import type { Config } from '@netlify/functions'
import { depsFromEnv } from '../../server/env'
import { handle } from '../../server/handler'

const deps = depsFromEnv((n) => process.env[n])
export default (req: Request) => handle(req, deps)

export const config: Config = {
  path: ['/v1/*', '/app/*'],
  excludedPath: ['/app/login'],
  rateLimit: { windowLimit: 300, windowSize: 60, aggregateBy: ['ip', 'domain'] },
}
