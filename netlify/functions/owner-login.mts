import type { Config } from '@netlify/functions'
import { depsFromEnv } from '../../server/env'
import { handle } from '../../server/handler'

const deps = depsFromEnv((n) => process.env[n])
export default (req: Request) => handle(req, deps)

// Separate from the rest of the API so that guessing the passcode is slowed down on its own.
export const config: Config = {
  path: '/app/login',
  method: 'POST',
  rateLimit: { windowLimit: 5, windowSize: 60, aggregateBy: ['ip', 'domain'] },
}
