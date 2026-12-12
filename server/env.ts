import { neon } from '@neondatabase/serverless'
import { AlpacaMarket } from '../shared/market/alpaca'
import { DemoMarket } from '../shared/market/demo'
import type { Deps } from './handler'
import { ApiError, type Db } from './runs'

/** Reads the settings kept in Netlify. With no Alpaca key, Research runs on the demo market. */
export function depsFromEnv(get: (name: string) => string | undefined): Deps {
  const id = get('ALPACA_KEY_ID'), secret = get('ALPACA_SECRET_KEY'), url = get('DATABASE_URL')
  return {
    market: id && secret ? new AlpacaMarket({ id, secret }) : new DemoMarket(),
    now: Date.now,
    passcodeHash: get('OWNER_PASSCODE_HASH'),
    sessionSecret: get('SESSION_SECRET'),
    db: () => {
      if (!url) throw new ApiError(503, 'The database is not connected yet. See the README.')
      const sql = neon(url)
      return { query: async (text: string, params: unknown[] = []) => sql.query(text, params) } as Db
    },
  }
}
