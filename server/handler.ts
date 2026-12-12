import { barClose, nextBars } from '../shared/calendar'
import { MarketError } from '../shared/market/alpaca'
import { TIMEFRAMES, isSymbol, type MarketData, type Timeframe } from '../shared/types'
import { clearCookie, hasSession, hashKey, makeKey, passcodeMatches, sessionCookie } from './auth'
import { ApiError, addRun, getRun, isId, listModels, listRuns, scoreOpenRuns, scoresByStep, sensibleTime, showRun, type Db, type NewRun } from './runs'

export interface Deps {
  db: () => Db
  market: MarketData
  now: () => number
  passcodeHash: string | undefined
  sessionSecret: string | undefined
}

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers } })

async function body(req: Request): Promise<Record<string, unknown>> {
  const text = await req.text()
  if (/\0|\\u0000/.test(text)) throw new ApiError(400, 'That request has a character that cannot be stored.')
  if (text.length > 200_000) throw new ApiError(413, 'That request is too large.')
  try {
    const v = JSON.parse(text)
    if (v && typeof v === 'object' && !Array.isArray(v)) return v
  } catch { /* answered below */ }
  throw new ApiError(400, 'Send a JSON object.')
}

function time(v: string | null, name: string): number | undefined {
  if (v === null) return undefined
  const t = /^\d{4}-\d\d-\d\d$/.test(v) ? Date.parse(`${v}T00:00:00Z`) : /T.*(Z|[+-]\d\d:?\d\d)$/.test(v) ? Date.parse(v) : NaN
  if (!Number.isFinite(t) || !sensibleTime(t)) throw new ApiError(400, `"${name}" must be a date such as 2026-12-14, or a time with a zone such as 2026-12-14T14:30:00Z.`)
  return t
}
function timeframe(v: string | null): Timeframe {
  if (!TIMEFRAMES.includes(v as Timeframe)) throw new ApiError(400, '"timeframe" must be 1m, 5m, 1h or 1d.')
  return v as Timeframe
}
function symbolOf(v: string | null): string {
  if (!v || !isSymbol(v.toUpperCase())) throw new ApiError(400, '"symbol" is missing or not valid.')
  return v.toUpperCase()
}
function whole(v: string | null, name: string, fallback: number, max: number): number {
  if (v === null) return fallback
  const n = Number(v)
  if (!Number.isInteger(n) || n < 1 || n > max) throw new ApiError(400, `"${name}" must be a whole number from 1 to ${max}.`)
  return n
}
const MAX_SPAN: Record<Timeframe, number> = { '1m': 10, '5m': 60, '1h': 750, '1d': 4000 }

export async function handle(req: Request, d: Deps): Promise<Response> {
  try { return await route(req, d) } catch (e) {
    if (e instanceof ApiError) return json({ error: e.message }, e.status)
    if (e instanceof MarketError) return json({ error: `Price data: ${e.message}` }, 502)
    console.error(e)
    return json({ error: 'Something went wrong on the server.' }, 500)
  }
}

const decode = (x: string) => { try { return decodeURIComponent(x) } catch { throw new ApiError(400, 'That address is not written correctly.') } }

async function route(req: Request, d: Deps): Promise<Response> {
  const url = new URL(req.url), q = url.searchParams
  const parts = url.pathname.replace(/\/+$/, '').split('/').slice(1).map(decode)
  if ([...parts, ...q.values()].some((x) => x.includes('\0'))) throw new ApiError(400, 'That address has a character that is not allowed.')
  const at = `${req.method} ${parts.map((p, i) => (i > 1 ? '*' : p)).join('/')}`
  const now = d.now()

  if (parts[0] === 'app') return owner(req, d, parts, at, q, now)
  if (parts[0] !== 'v1') throw new ApiError(404, 'There is nothing at this address.')

  const key = /^Bearer (ds_live_[\w-]{20,})$/.exec(req.headers.get('authorization') ?? '')?.[1]
  if (!key) throw new ApiError(401, 'Send your API key as "Authorization: Bearer ds_live_...".')
  const known = await d.db().query('select 1 from api_keys where hash = $1 and revoked_at is null', [hashKey(key)])
  if (!known.length) throw new ApiError(401, 'This API key is not valid, or it was revoked.')

  switch (at) {
    case 'GET v1/bars': {
      const symbol = symbolOf(q.get('symbol')), tf = timeframe(q.get('timeframe'))
      const end = Math.min(time(q.get('end'), 'end') ?? now, now)
      const start = time(q.get('start'), 'start') ?? end - { '1m': 2, '5m': 5, '1h': 30, '1d': 365 }[tf] * 86_400_000
      if (start >= end) throw new ApiError(400, '"start" must be before "end".')
      if (end - start > MAX_SPAN[tf] * 86_400_000 + 1000) throw new ApiError(400, `Ask for at most ${MAX_SPAN[tf]} days of ${tf} bars at a time.`)
      const bars = (await d.market.bars([symbol], tf, start, end))[symbol] ?? []
      if (!bars.length && !(await d.market.quotes([symbol]))[symbol]) throw new ApiError(404, `There are no prices for ${symbol}.`)
      const next = nextBars(d.market.calendar, tf, now, 1)[0]!
      const iso = (t: number) => new Date(t).toISOString()
      return json({
        symbol, timeframe: tf, market: d.market.mode, adjusted_for: 'splits',
        // The newest bar can still be forming, so its close is not final.
        bars: bars.map((b) => ({ ...b, t: iso(b.t), final: barClose(d.market.calendar, b.t, tf) <= now })),
        next_bar: iso(next),
      })
    }
    case 'GET v1/quotes/*': {
      const s = symbolOf(parts[2]!), quote = (await d.market.quotes([s]))[s]
      if (!quote) throw new ApiError(404, `There is no price for ${s}.`)
      return json({ symbol: s, price: quote.price, at: new Date(quote.at).toISOString(), previous_close: quote.prevClose, market: d.market.mode })
    }
    case 'GET v1/next-bars':
      return json({ times: nextBars(d.market.calendar, timeframe(q.get('timeframe')), now, whole(q.get('n'), 'n', 1, 500)).map((t) => new Date(t).toISOString()) })
    case 'GET v1/models': return json({ models: await listModels(d.db(), d.market.mode) })
    case 'POST v1/models': {
      const b = await body(req)
      if (typeof b.name !== 'string' || !/^[a-z0-9][a-z0-9._-]{0,39}$/.test(b.name)) throw new ApiError(400, '"name" must use lowercase letters, numbers, dots, dashes or underscores, up to 40 characters.')
      if (b.name === 'no-change') throw new ApiError(400, '"no-change" is the name of the built-in comparison. Choose another name.')
      const text = typeof b.description === 'string' ? b.description.slice(0, 500) : ''
      const made = await d.db().query('insert into models (name, description) values ($1, $2) on conflict (name) do nothing returning name', [b.name, text])
      return json({ name: b.name, created: made.length > 0 }, made.length ? 201 : 200)
    }
    case 'POST v1/predictions': return json(await addRun(d.db(), d.market, (await body(req)) as unknown as NewRun, d.now), 201)
    case 'GET v1/predictions': {
      const kind = q.get('kind') ?? 'live'
      if (!['live', 'backtest', 'all'].includes(kind)) throw new ApiError(400, '"kind" must be live, backtest or all.')
      const before = time(q.get('received_before'), 'received_before')
      const runs = await listRuns(d.db(), d.market.mode, {
        symbol: q.get('symbol') ? symbolOf(q.get('symbol')) : undefined, timeframe: q.get('timeframe') ? timeframe(q.get('timeframe')) : undefined,
        model: q.get('model') ?? undefined, kind: kind === 'all' ? undefined : kind, receivedBefore: before,
        receivedAfter: time(q.get('received_after'), 'received_after'), limit: whole(q.get('limit'), 'limit', 100, 1000),
      })
      // With received_before, real prices and scores are left out too: they were not known at that moment.
      return json({ predictions: runs.map(showRun).map((r) => before === undefined ? r : { ...r, complete: undefined, score: undefined, points: r.points.map(({ actual: _, ...p }) => p) }) })
    }
    case 'GET v1/predictions/*': return json(showRun(await getRun(d.db(), d.market.mode, parts[2]!)))
    case 'GET v1/predictions/*/*': {
      if (parts[3] !== 'score') break
      let run = await getRun(d.db(), d.market.mode, parts[2]!)
      if (!run.complete) { await scoreOpenRuns(d.db(), d.market, now, 300, run.symbol); run = await getRun(d.db(), d.market.mode, run.id) }
      return json({ id: run.id, complete: run.complete, score: showRun(run).score, steps: scoresByStep([run]) })
    }
  }
  throw new ApiError(404, 'There is nothing at this address.')
}

async function owner(req: Request, d: Deps, parts: string[], at: string, q: URLSearchParams, now: number): Promise<Response> {
  const secret = d.sessionSecret, ready = !!secret && !!d.passcodeHash
  if (at === 'GET app/status') return json({ ready, owner: ready && hasSession(req, secret, now), market: d.market.mode })
  if (!ready) throw new ApiError(503, 'Research is not set up on this copy of the site yet. See the README.')
  const https = new URL(req.url).protocol === 'https:'
  if (at === 'POST app/login') {
    const b = await body(req)
    if (typeof b.passcode !== 'string' || b.passcode.length > 200 || !passcodeMatches(b.passcode, d.passcodeHash!)) throw new ApiError(401, 'That passcode is not right.')
    return json({ owner: true }, 200, { 'set-cookie': sessionCookie(secret, now, https) })
  }
  if (at === 'POST app/logout') return json({ owner: false }, 200, { 'set-cookie': clearCookie })
  if (!hasSession(req, secret, now)) throw new ApiError(401, 'Enter the owner passcode first.')
  const db = d.db()

  switch (at) {
    case 'GET app/keys': return json({ keys: await db.query('select id, name, prefix, created_at from api_keys where revoked_at is null order by created_at desc') })
    case 'POST app/keys': {
      const b = await body(req)
      const name = typeof b.name === 'string' ? b.name.trim().slice(0, 60) : ''
      if (!name) throw new ApiError(400, 'Give the key a name, such as "cluster".')
      const key = makeKey()
      await db.query('insert into api_keys (name, prefix, hash) values ($1, $2, $3)', [name, key.slice(0, 14), hashKey(key)])
      return json({ key }, 201)
    }
    case 'DELETE app/keys/*': {
      if (!isId(parts[2])) throw new ApiError(404, 'There is no such key.')
      await db.query('update api_keys set revoked_at = now() where id = $1', [parts[2]])
      return json({ ok: true })
    }
    case 'GET app/models': await scoreOpenRuns(db, d.market, now); return json({ models: await listModels(db, d.market.mode) })
    case 'GET app/models/*': {
      const m = (await listModels(db, d.market.mode)).find((x) => x.name === parts[2])
      if (!m) throw new ApiError(404, 'There is no model with that name.')
      const kind = q.get('kind') === 'backtest' ? 'backtest' : 'live'
      const runs = await listRuns(db, d.market.mode, { model: m.name, kind, limit: 300 })
      return json({ model: m, steps: scoresByStep(runs), runs: runs.map(showRun) })
    }
    case 'GET app/runs': {
      const symbol = symbolOf(q.get('symbol')), tf = timeframe(q.get('timeframe'))
      await scoreOpenRuns(db, d.market, now, 100, symbol)
      const runs = await listRuns(db, d.market.mode, { symbol, timeframe: tf, kind: 'live', receivedAfter: time(q.get('since'), 'since'), limit: 500 })
      return json({ runs: runs.map(showRun) })
    }
    case 'GET app/symbols': return json({ symbols: await db.query(
      `select symbol, timeframe, count(*)::int as runs from prediction_runs where market = $1 and kind = 'live' group by 1, 2 order by max(received_at) desc limit 50`, [d.market.mode]) })
  }
  throw new ApiError(404, 'There is nothing at this address.')
}
