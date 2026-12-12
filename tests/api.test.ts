import { readFileSync } from 'node:fs'
import { randomBytes, scryptSync } from 'node:crypto'
import { PGlite } from '@electric-sql/pglite'
import { beforeAll, describe, expect, it } from 'vitest'
import { handle, type Deps } from '../server/handler'
import { scoreOpenRuns, type Db } from '../server/runs'
import { scoreRun, toScore } from '../shared/scoring'
import { DemoMarket } from '../shared/market/demo'
import { alwaysOpen, etTime, nyse } from '../shared/calendar'
import type { Bar, MarketData } from '../shared/types'

let clock = Date.parse('2026-12-11T15:02:00Z')
let deps: Deps, db: Db, cookie = '', key = ''
const M5 = 300_000

async function call(method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
  const res = await handle(new Request(`https://x.test${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }), deps)
  return { status: res.status, body: await res.json(), cookie: res.headers.get('set-cookie') }
}
const v1 = (method: string, path: string, body?: unknown) => call(method, `/v1${path}`, body, { authorization: `Bearer ${key}` })
const own = (method: string, path: string, body?: unknown) => call(method, `/app${path}`, body, { cookie })
const iso = (t: number) => new Date(t).toISOString()

beforeAll(async () => {
  const pg = new PGlite()
  await pg.exec(readFileSync('db/schema.sql', 'utf8'))
  db = { query: async (t, p) => (await pg.query(t, p as unknown[])).rows as never }
  const salt = randomBytes(16)
  deps = { db: () => db, market: new DemoMarket(() => clock), now: () => clock, passcodeHash: `${salt.toString('hex')}:${scryptSync('open sesame', salt, 32).toString('hex')}`, sessionSecret: 'test-secret' }
})

describe('access', () => {
  it('needs the passcode for owner pages and a key for the API', async () => {
    expect((await call('GET', '/app/keys')).status).toBe(401)
    expect((await call('POST', '/app/login', { passcode: 'wrong' })).status).toBe(401)
    expect((await call('GET', '/app/keys', undefined, { cookie: `ds_owner=${clock + 1e9}.forged` })).status).toBe(401)
    const r = await call('POST', '/app/login', { passcode: 'open sesame' })
    expect(r.cookie).toMatch(/HttpOnly; SameSite=Strict.*Secure/)
    cookie = r.cookie!.split(';')[0]!
    key = (await own('POST', '/keys', { name: 'test' })).body.key
    expect(key).toMatch(/^ds_live_/)
    expect(JSON.stringify((await own('GET', '/keys')).body)).not.toContain(key)
    expect((await call('GET', '/v1/models')).status).toBe(401)
    expect((await v1('GET', '/models')).status).toBe(200)
  })
  it('stops accepting a revoked key at once', async () => {
    const k = (await own('POST', '/keys', { name: 'temp' })).body.key
    const id = (await own('GET', '/keys')).body.keys.find((x: { name: string }) => x.name === 'temp').id
    const auth = { authorization: `Bearer ${k}` }
    expect((await call('GET', '/v1/models', undefined, auth)).status).toBe(200)
    await own('DELETE', `/keys/${id}`)
    expect((await call('GET', '/v1/models', undefined, auth)).status).toBe(401)
  })
})

describe('predictions', () => {
  const next = async (n: number) => (await v1('GET', `/next-bars?timeframe=5m&n=${n}`)).body.times as string[]
  const post = (points: unknown, extra = {}) => v1('POST', '/predictions', { model: 'lstm-v1', symbol: 'NOVALT', timeframe: '5m', points, ...extra })

  it('gives bars and marks the unfinished one', async () => {
    expect((await v1('POST', '/models', { name: 'lstm-v1', description: 'first' })).status).toBe(201)
    expect((await v1('POST', '/models', { name: 'no-change' })).status).toBe(400)
    const { bars } = (await v1('GET', `/bars?symbol=NOVALT&timeframe=5m&start=${iso(clock - 3600_000)}`)).body
    expect(bars.at(-1)).toMatchObject({ t: '2026-12-11T15:00:00.000Z', final: false })
    expect(bars.at(-2).final).toBe(true)
  })
  it('refuses predictions that are late, misplaced or malformed', async () => {
    const started = Math.floor(clock / M5) * M5
    expect((await post([{ t: iso(started), close: 100 }])).body.error).toContain('already started')
    expect((await post([{ t: iso(started + 60_000), close: 100 }])).body.error).toContain('not the start of a 5m bar')
    expect((await post([{ t: '2026-12-11T15:05:00', close: 1 }])).body.error).toContain('time with a zone')
    expect((await post([])).status).toBe(400)
    const [a, b] = await next(2)
    for (const bad of [[{ t: a, close: -1 }], [{ t: a, close: NaN }], [{ t: b, close: 1 }, { t: a, close: 1 }], [{ t: a, close: 5, low: 6, high: 7 }], [{ t: a, close: 5, low: 4 }]])
      expect((await post(bad)).status, JSON.stringify(bad)).toBe(400)
    expect((await post([{ t: a, close: 1 }], { kind: 'backtest' })).body.error).toContain('already finished')
    expect((await post([{ t: a, close: 1 }], { model: 'nobody' })).status).toBe(404)
  })
  it('refuses a prediction if the bar opens while the price is being looked up', async () => {
    const [a] = await next(1)
    const was = clock
    const slow = { ...deps, now: () => clock, market: Object.assign(Object.create(deps.market), { quotes: async (s: string[]) => { const q = await deps.market.quotes(s); clock = Date.parse(a!) + 1; return q } }) as MarketData }
    const res = await handle(new Request('https://x.test/v1/predictions', { method: 'POST', headers: { authorization: `Bearer ${key}` }, body: JSON.stringify({ model: 'lstm-v1', symbol: 'NOVALT', timeframe: '5m', points: [{ t: a, close: 1 }] }) }), slow)
    clock = was
    expect(res.status).toBe(400)
  })
  it('scores a run against real prices once bars finish', async () => {
    const times = await next(3)
    const { body: run } = await post(times.map((t) => ({ t, close: 150, low: 1, high: 9999 })))
    clock += 12 * 60_000
    const half = (await v1('GET', `/predictions/${run.id}/score`)).body
    expect(half).toMatchObject({ complete: false, score: { points: 1, insideRange: 1 } })
    clock += 10 * 60_000
    const full = (await v1('GET', `/predictions/${run.id}/score`)).body
    expect(full.complete).toBe(true)
    const real = (await deps.market.bars(['NOVALT'], '5m', Date.parse(times[0]!), Date.parse(times[2]!))).NOVALT!
    const want = real.reduce((s, b) => s + Math.abs(150 - b.c) / run.price_when_received, 0) / 3
    expect(full.score.avgError).toBeCloseTo(want, 10)
    expect(full.steps.map((s: { step: number }) => s.step)).toEqual([1, 2, 3])
  })
  it('never shows a model something from its future', async () => {
    const cutoff = clock
    clock += 1000
    const [a] = await next(1)
    const later = (await post([{ t: a, close: 1 }])).body.id
    const { predictions } = (await v1('GET', `/predictions?symbol=NOVALT&received_before=${iso(cutoff)}`)).body
    expect(predictions.length).toBeGreaterThan(0)
    expect(predictions.map((p: { id: string }) => p.id)).not.toContain(later)
    expect(JSON.stringify(predictions)).not.toMatch(/actual|score/)
  })
  it('records which runs a target model used, and keeps backtests apart', async () => {
    await v1('POST', '/models', { name: 'target' })
    const helper = (await v1('GET', '/predictions?model=lstm-v1&limit=1')).body.predictions[0].id
    const [a] = await next(1)
    expect((await post([{ t: a, close: 120 }], { model: 'target', inputs: [helper] })).status).toBe(201)
    expect((await post([{ t: a, close: 120 }], { model: 'target', inputs: ['00000000-0000-0000-0000-000000000000'] })).status).toBe(400)
    const old = Math.floor(clock / M5) * M5 - 100 * M5
    expect((await post([{ t: iso(old), close: 120 }], { model: 'target', kind: 'backtest' })).status).toBe(201)
    const target = (await own('GET', '/models')).body.models.find((m: { name: string }) => m.name === 'target')
    expect(target.backtest).toMatchObject({ runs: 1, score: { points: 1 } })
    expect(target.live).toMatchObject({ runs: 1, score: null })
  })
  it('hides errors from the inside of the server', async () => {
    const broken = { ...deps, db: () => ({ query: async () => { throw new Error('password=hunter2') } }) as Db }
    const spy = console.error; console.error = () => {}
    const res = await handle(new Request('https://x.test/v1/models', { headers: { authorization: `Bearer ${key}` } }), broken)
    console.error = spy
    expect(res.status).toBe(500)
    expect(await res.text()).not.toContain('hunter2')
  })
})

describe('scoring by hand', () => {
  const bar = (t: number, c: number): Bar => ({ t, o: c, h: c, l: c, c, v: 1 })
  const t = [0, 1, 2].map((i) => alwaysOpen.session('2026-12-10')!.open + i * M5)
  it('matches numbers worked out on paper', () => {
    // Price was 100. Predicted 102, 98, 100. Real 104, 101, 100.
    const r = scoreRun({ timeframe: '5m', anchor: 100, points: [{ t: t[0]!, close: 102 }, { t: t[1]!, close: 98 }, { t: t[2]!, close: 100 }] }, [bar(t[0]!, 104), bar(t[1]!, 101), bar(t[2]!, 100)], alwaysOpen, clock)
    const s = toScore(r.tally)!
    expect(s.avgError).toBeCloseTo((0.02 + 0.03 + 0) / 3, 12)
    expect(s.rmse).toBeCloseTo(Math.sqrt((0.0004 + 0.0009) / 3), 12)
    expect(s.noChangeError).toBeCloseTo((0.04 + 0.01) / 3, 12)
    expect(s.betterThanNoChange).toBeCloseTo(0, 12)
    expect(s.rightDirection).toBe(0.5)
    expect(r.complete).toBe(true)
  })
  it('gives a copy-the-last-price model no credit', () => {
    const r = scoreRun({ timeframe: '5m', anchor: 100, points: [{ t: t[0]!, close: 100 }] }, [bar(t[0]!, 104)], alwaysOpen, clock)
    expect(toScore(r.tally)).toMatchObject({ betterThanNoChange: 0, rightDirection: null })
  })
  it('handles a split between the prediction and the real price', async () => {
    const made = etTime('2026-12-08', 12), day = nyse.session('2026-12-10')!
    const market = { mode: 'live', calendar: nyse, bars: async () => ({ NVDA: [bar(day.open, 10.2)] }), actions: async () => [{ id: 's', type: 'split', symbol: 'NVDA', exDate: '2026-12-09', ratio: 10 }] } as unknown as MarketData
    await db.query(`insert into prediction_runs (model_id, market, symbol, timeframe, kind, received_at, anchor_price, first_t, last_t, points) values (1,'live','NVDA','1d','live',$1,100,$2,$2,$3::jsonb)`, [iso(made), day.open, JSON.stringify([{ t: day.open, close: 103 }])])
    expect(await scoreOpenRuns(db, market, etTime('2026-12-11', 10))).toBe(1)
    const row = (await db.query<{ abs_err: number; complete: boolean }>(`select abs_err, complete from prediction_runs where symbol = 'NVDA'`))[0]!
    expect(row.abs_err).toBeCloseTo(0.01, 10)
    expect(row.complete).toBe(true)
  })
})
