import { readFileSync } from 'node:fs'
import { randomBytes, scryptSync } from 'node:crypto'
import { PGlite } from '@electric-sql/pglite'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { handle, type Deps } from '../server/handler'
import { scoreOpenRuns, type Db } from '../server/runs'
import { DemoMarket } from '../shared/market/demo'
import type { MarketData } from '../shared/types'

// Sends the API everything a careless or hostile program might. It must answer 4xx and never 500.
let clock = Date.parse('2026-12-11T15:02:00Z')
let deps: Deps, db: Db, cookie = '', key = ''
const call = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
  const res = await handle(new Request(`https://x.test${path}`, { method, headers, body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body) }), deps)
  return { status: res.status, body: await res.json(), cookie: res.headers.get('set-cookie') }
}
const v1 = (method: string, path: string, body?: unknown) => call(method, `/v1${path}`, body, { authorization: `Bearer ${key}` })
const own = (method: string, path: string, body?: unknown) => call(method, `/app${path}`, body, { cookie })

beforeAll(async () => {
  const pg = new PGlite()
  await pg.exec(readFileSync('db/schema.sql', 'utf8'))
  db = { query: async (t, p) => (await pg.query(t, p as unknown[])).rows as never }
  const salt = randomBytes(16)
  deps = { db: () => db, market: new DemoMarket(() => clock), now: () => clock, passcodeHash: `${salt.toString('hex')}:${scryptSync('ok', salt, 32).toString('hex')}`, sessionSecret: 's' }
  cookie = (await call('POST', '/app/login', { passcode: 'ok' })).cookie!.split(';')[0]!
  key = (await own('POST', '/keys', { name: 'test' })).body.key
  await v1('POST', '/models', { name: 'm' })
})

const t = '2026-12-11T15:05:00Z', run = { model: 'm', symbol: 'NOVALT', timeframe: '5m', points: [{ t, close: 227 }] }
const refused: [string, () => Promise<{ status: number; body: unknown }>][] = [
  ['a broken address', () => v1('GET', '/quotes/%E0%A4%A')],
  ['an unknown symbol', () => v1('GET', '/quotes/ABCD')],
  ['bars of an unknown symbol', () => v1('GET', '/bars?symbol=ABCD&timeframe=5m')],
  ['a symbol of punctuation', () => v1('GET', '/bars?symbol=@@@&timeframe=5m')],
  ['a made-up bar size', () => v1('GET', '/bars?symbol=NOVALT&timeframe=2m')],
  ['a date that does not exist', () => v1('GET', '/bars?symbol=NOVALT&timeframe=1d&start=2026-13-45')],
  ['a date in the year 275760', () => v1('GET', '/predictions?received_before=%2B275760-09-12T00:00:00Z')],
  ['a negative count', () => v1('GET', '/next-bars?timeframe=5m&n=-1')],
  ['a hidden zero character in a filter', () => v1('GET', '/predictions?model=%00')],
  ['a run id that is only dashes', () => v1('GET', `/predictions/${'-'.repeat(36)}`)],
  ['a key id that is only dashes', () => own('DELETE', `/keys/${'-'.repeat(36)}`)],
  ['a hidden zero character in a key name', () => own('POST', '/keys', { name: 'a\0b' })],
  ['a hidden zero character in a description', () => v1('POST', '/models', { name: 'zero', description: 'a\0b' })],
  ['text instead of JSON', () => v1('POST', '/predictions', 'ABCD')],
  ['a list instead of an object', () => v1('POST', '/predictions', [])],
  ['a prediction for an unknown symbol', () => v1('POST', '/predictions', { ...run, symbol: 'ABCD' })],
  ['a prediction for a symbol of punctuation', () => v1('POST', '/predictions', { ...run, symbol: '@@@' })],
  ['a price written as text', () => v1('POST', '/predictions', { ...run, points: [{ t, close: 'ABCD' }] })],
  ['a negative price', () => v1('POST', '/predictions', { ...run, points: [{ t, close: -1 }] })],
  ['an absurd price', () => v1('POST', '/predictions', { ...run, points: [{ t, close: 1e300 }] })],
  ['an absurd range', () => v1('POST', '/predictions', { ...run, points: [{ t, close: 227, low: 1, high: 1e300 }] })],
  ['a time that is too large', () => v1('POST', '/predictions', { ...run, points: [{ t: 9e15, close: 227 }] })],
  ['empty points', () => v1('POST', '/predictions', { ...run, points: [null] })],
  ['inputs that are only dashes', () => v1('POST', '/predictions', { ...run, inputs: ['-'.repeat(36)] })],
  ['a lab page for punctuation', () => own('GET', '/runs?symbol=@@@&timeframe=5m')],
  ['a broken login', () => call('POST', '/app/login', { passcode: { a: 1 } })],
]

describe('mistakes sent to the API', () => {
  it.each(refused)('refuses %s with a reason', async (_, send) => {
    const r = await send()
    expect(r.status, JSON.stringify(r.body)).toBeGreaterThanOrEqual(400)
    expect(r.status, JSON.stringify(r.body)).toBeLessThan(500)
    expect((r.body as { error: string }).error).toBeTruthy()
  })

  it('still scores other symbols when one has no prices any more', async () => {
    for (const symbol of ['GREENE', 'NOVALT']) expect((await v1('POST', '/predictions', { ...run, symbol })).status).toBe(201)
    clock += 3_600_000
    const broken = Object.assign(Object.create(deps.market) as MarketData, { bars: (s: string[], ...rest: [never, never, never]) => s[0] === 'GREENE' ? Promise.reject(new Error('gone')) : deps.market.bars(s, ...rest) })
    vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(await scoreOpenRuns(db, broken, clock)).toBe(1)
  })
})
