import { randomBytes, scryptSync } from 'node:crypto'
import { mkdirSync, readFileSync } from 'node:fs'
import type { Deps } from './handler'
import { depsFromEnv } from './env'

/** Local development only. Uses a Postgres that lives in the .data folder when DATABASE_URL is not set. */
export async function devDeps(env: Record<string, string>): Promise<Deps> {
  const deps = depsFromEnv((n) => env[n] || undefined)
  if (!env.DATABASE_URL) {
    const { PGlite } = await import('@electric-sql/pglite')
    mkdirSync('.data', { recursive: true })
    const pg = new PGlite('.data/pg')
    await pg.exec(readFileSync('db/schema.sql', 'utf8'))
    deps.db = () => ({ query: async (t, p) => (await pg.query(t, p as unknown[])).rows as never })
  }
  if (!deps.passcodeHash) {
    const salt = randomBytes(16)
    deps.passcodeHash = `${salt.toString('hex')}:${scryptSync('dummy', salt, 32).toString('hex')}`
    console.log('  Research passcode for local use: dummy')
  }
  deps.sessionSecret ??= randomBytes(32).toString('hex')
  return deps
}
