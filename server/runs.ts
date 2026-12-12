import { TIMEFRAMES, isSymbol, type Bar, type MarketData, type Timeframe } from '../shared/types'
import { DAY, barClose, etDate, isBarTime } from '../shared/calendar'
import { addPoint, emptyTally, scoreRun, toScore, type PredictionPoint, type Score, type Tally } from '../shared/scoring'

export interface Db { query<T = Record<string, unknown>>(text: string, params?: unknown[]): Promise<T[]> }

export class ApiError extends Error {
  status: number
  constructor(status: number, message: string) { super(message); this.status = status }
}

interface RunRow {
  id: string; model: string; symbol: string; timeframe: Timeframe; kind: 'live' | 'backtest'; received_at: Date | string
  anchor_price: number; first_t: string | number; last_t: string | number; points: PredictionPoint[]; input_run_ids: string[]; actuals: (number | null)[] | null
  n: number; abs_err: number; sq_err: number; base_abs_err: number; dir_n: number; dir_hits: number; band_n: number; band_hits: number; complete: boolean
}
const RUN = `r.id, m.name as model, r.symbol, r.timeframe, r.kind, r.received_at, r.anchor_price, r.first_t, r.last_t, r.points, r.input_run_ids, r.actuals,
  r.n, r.abs_err, r.sq_err, r.base_abs_err, r.dir_n, r.dir_hits, r.band_n, r.band_hits, r.complete`
const FROM = 'prediction_runs r join models m on m.id = r.model_id'

const tallyOf = (r: RunRow): Tally => ({ n: r.n, absErr: r.abs_err, sqErr: r.sq_err, baseAbsErr: r.base_abs_err, dirN: r.dir_n, dirHits: r.dir_hits, bandN: r.band_n, bandHits: r.band_hits })

const iso = (ms: number) => new Date(ms).toISOString()

export function showRun(r: RunRow) {
  return {
    id: r.id, model: r.model, symbol: r.symbol, timeframe: r.timeframe, kind: r.kind, received_at: new Date(r.received_at).toISOString(),
    price_when_received: r.anchor_price, inputs: r.input_run_ids, complete: r.complete,
    points: r.points.map((p, i) => ({ ...p, t: iso(p.t), actual: r.actuals?.[i] ?? null })),
    score: toScore(tallyOf(r)),
  }
}

export const isId = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(v)
/** Dates outside these years are mistakes, and some would not fit in the database. */
export const sensibleTime = (t: number) => t >= Date.UTC(1990, 0, 1) && t < Date.UTC(2100, 0, 1)

const fail = (m: string): never => { throw new ApiError(400, m) }

export interface NewRun { model: unknown; symbol: unknown; timeframe: unknown; kind?: unknown; points: unknown; inputs?: unknown }

function readPoints(raw: unknown): PredictionPoint[] {
  if (!Array.isArray(raw) || raw.length === 0) return fail('"points" must be a list with at least one entry.')
  if (raw.length > 500) fail('A run can have at most 500 points.')
  let last = 0
  return raw.map((p, i) => {
    const t = typeof p?.t === 'string' && /Z|[+-]\d\d:?\d\d$/.test(p.t) ? Date.parse(p.t) : typeof p?.t === 'number' ? p.t : NaN
    if (!Number.isSafeInteger(t) || !sensibleTime(t)) fail(`Point ${i + 1}: "t" must be a time with a zone, such as 2026-12-14T14:30:00Z.`)
    if (t <= last) fail(`Point ${i + 1}: times must go forward with no repeats.`)
    last = t
    const price = (k: 'close' | 'low' | 'high') => {
      const v = p[k]
      if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0) fail(`Point ${i + 1}: "${k}" must be a price above zero.`)
      return v as number
    }
    const out: PredictionPoint = { t, close: price('close') }
    if ((p.low === undefined) !== (p.high === undefined)) fail(`Point ${i + 1}: send both "low" and "high", or neither.`)
    if (p.low !== undefined) {
      out.low = price('low'); out.high = price('high')
      if (!(out.low <= out.close && out.close <= out.high)) fail(`Point ${i + 1}: "close" must sit between "low" and "high".`)
    }
    return out
  })
}

export async function addRun(db: Db, market: MarketData, body: NewRun, now: () => number) {
  const name = typeof body.model === 'string' ? body.model : fail('"model" is required.')
  const symbol = typeof body.symbol === 'string' ? body.symbol.toUpperCase() : fail('"symbol" is required.')
  if (!isSymbol(symbol)) fail('"symbol" is not valid.')
  const tf = body.timeframe as Timeframe
  if (!TIMEFRAMES.includes(tf)) fail('"timeframe" must be 1m, 5m, 1h or 1d.')
  const kind = (body.kind ?? 'live') as 'live' | 'backtest'
  if (kind !== 'live' && kind !== 'backtest') fail('"kind" must be live or backtest.')
  const points = readPoints(body.points)
  const first = points[0]!, last = points[points.length - 1]!
  const cal = market.calendar
  for (const p of points) if (!isBarTime(cal, p.t, tf)) fail(`${iso(p.t)} is not the start of a ${tf} bar. Use /v1/next-bars to get valid times.`)

  const inputs = body.inputs ?? []
  if (!Array.isArray(inputs) || inputs.length > 100 || !inputs.every(isId)) fail('"inputs" must be a list of run ids.')

  const model = (await db.query<{ id: number }>('select id from models where name = $1', [name]))[0]
  if (!model) throw new ApiError(404, `There is no model called "${name}". Register it first with POST /v1/models.`)
  if ((inputs as string[]).length) {
    const found = await db.query('select id from prediction_runs where id = any($1::uuid[])', [inputs])
    if (found.length !== new Set(inputs as string[]).size) fail('One of the "inputs" does not exist.')
  }

  let anchor: number | undefined
  if (kind === 'live') anchor = (await market.quotes([symbol]))[symbol]?.price
  else {
    const before = (await market.bars([symbol], tf, first.t - (tf === '1d' ? 12 : 7) * DAY, first.t - 1))[symbol] ?? []
    anchor = before[before.length - 1]?.c
  }
  if (anchor === undefined) throw new ApiError(404, `There is no price for ${symbol}.`)

  // The clock is read last, so a slow price lookup cannot let a late prediction through.
  const received = now()
  if (kind === 'live' && first.t <= received) fail(`${iso(first.t)} has already started. A live prediction can only cover bars that have not opened yet.`)
  if (kind === 'backtest' && barClose(cal, last.t, tf) > received) fail('A backtest can only cover bars that have already finished.')
  // One absurd number would swamp every average it is part of.
  const near = (v: number | undefined) => v === undefined || (v > anchor / 1000 && v < anchor * 1000)
  const odd = points.findIndex((p) => !near(p.close) || !near(p.low) || !near(p.high))
  if (odd >= 0) fail(`Point ${odd + 1}: that price is more than 1,000 times away from the current price of ${anchor}.`)
  const row = (await db.query<{ id: string }>(
    `insert into prediction_runs (model_id, market, symbol, timeframe, kind, received_at, anchor_price, first_t, last_t, points, input_run_ids)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11::jsonb) returning id`,
    [model.id, market.mode, symbol, tf, kind, iso(received), anchor, first.t, last.t, JSON.stringify(points), JSON.stringify(inputs)]))[0]!
  return { id: row.id, received_at: iso(received), price_when_received: anchor }
}

export interface RunFilter { symbol?: string; timeframe?: string; model?: string; kind?: string; receivedBefore?: number; receivedAfter?: number; limit?: number }

export async function listRuns(db: Db, mode: string, f: RunFilter): Promise<RunRow[]> {
  const where = ['r.market = $1'], args: unknown[] = [mode]
  const add = (sql: string, v: unknown) => { args.push(v); where.push(sql.replace('?', `$${args.length}`)) }
  if (f.symbol) add('r.symbol = ?', f.symbol)
  if (f.timeframe) add('r.timeframe = ?', f.timeframe)
  if (f.model) add('m.name = ?', f.model)
  if (f.kind) add('r.kind = ?', f.kind)
  if (f.receivedBefore !== undefined) add('r.received_at < ?', iso(f.receivedBefore))
  if (f.receivedAfter !== undefined) add('r.received_at >= ?', iso(f.receivedAfter))
  args.push(Math.min(f.limit ?? 100, 1000))
  return db.query<RunRow>(`select ${RUN} from ${FROM} where ${where.join(' and ')} order by r.received_at desc limit $${args.length}`, args)
}

export async function getRun(db: Db, mode: string, id: string): Promise<RunRow> {
  if (!isId(id)) throw new ApiError(404, 'There is no run with that id.')
  const r = (await db.query<RunRow>(`select ${RUN} from ${FROM} where r.id = $1 and r.market = $2`, [id, mode]))[0]
  if (!r) throw new ApiError(404, 'There is no run with that id.')
  return r
}

/** Scores finished bars of runs that are still open. Returns how many runs changed. */
export async function scoreOpenRuns(db: Db, market: MarketData, now: number, limit = 300, symbol?: string): Promise<number> {
  const rows = await db.query<RunRow>(
    `select ${RUN} from ${FROM} where not r.complete and r.market = $1 and r.first_t < $2 ${symbol ? 'and r.symbol = $4' : ''} order by r.first_t limit $3`,
    symbol ? [market.mode, now, limit, symbol] : [market.mode, now, limit])
  const groups = new Map<string, RunRow[]>()
  for (const r of rows) {
    const k = `${r.symbol}|${r.timeframe}`
    groups.set(k, [...(groups.get(k) ?? []), r])
  }
  let changed = 0
  const scoreGroup = async (group: RunRow[]) => {
    const { symbol: s, timeframe: tf } = group[0]!
    // One request per stretch of time, so a backtest from years ago does not pull in everything since.
    for (const run of batches(group)) {
      const from = Math.min(...run.map((r) => Number(r.first_t))), to = Math.max(...run.map((r) => Number(r.last_t)))
      if (barClose(market.calendar, from, tf) > now) continue
      const end = Math.min(to, now)
      // Live runs were made at the prices of that day. Backtests were made from split-adjusted history.
      const load = async (kind: string, adjust: 'raw' | 'split'): Promise<Bar[]> =>
        run.some((r) => r.kind === kind) ? (await market.bars([s], tf, from, end, adjust))[s] ?? [] : []
      const raw = await load('live', 'raw'), adjusted = await load('backtest', 'split')
      const splits = raw.length ? (await market.actions([s], etDate(from - 7 * DAY), etDate(end))).filter((a) => a.type === 'split') : []
      for (const r of run) {
        const madeOn = etDate(new Date(r.received_at).getTime())
        const splitFactor = (t: number) => r.kind === 'backtest' ? 1
          : splits.reduce((f, a) => (a.type === 'split' && a.exDate > madeOn && a.exDate <= etDate(t) ? f / a.ratio : f), 1)
        const useBars = r.kind === 'live' ? raw : adjusted
        const { tally: x, actuals, complete } = scoreRun({ timeframe: tf, anchor: r.anchor_price, points: r.points, splitFactor }, useBars, market.calendar, now)
        if (x.n === r.n && complete === r.complete) continue
        await db.query(
          `update prediction_runs set actuals = $2::jsonb, n = $3, abs_err = $4, sq_err = $5, base_abs_err = $6, dir_n = $7, dir_hits = $8, band_n = $9, band_hits = $10, complete = $11 where id = $1`,
          [r.id, JSON.stringify(actuals), x.n, x.absErr, x.sqErr, x.baseAbsErr, x.dirN, x.dirHits, x.bandN, x.bandHits, complete])
        changed++
      }
    }
  }
  for (const [name, group] of groups) {
    // One symbol without prices must not stop the others from being scored.
    try { await scoreGroup(group) } catch (e) { console.error(`Could not score ${name}`, e) }
  }
  return changed
}

function batches(rows: RunRow[]): RunRow[][] {
  const out: RunRow[][] = []
  let end = -Infinity
  for (const r of [...rows].sort((a, b) => Number(a.first_t) - Number(b.first_t))) {
    if (Number(r.first_t) > end + 5 * DAY) out.push([])
    out[out.length - 1]!.push(r)
    end = Math.max(end, Number(r.last_t))
  }
  return out
}

export interface ModelRow { name: string; description: string; created_at: string; live: { runs: number; score: Score | null }; backtest: { runs: number; score: Score | null } }

export async function listModels(db: Db, mode: string): Promise<ModelRow[]> {
  const rows = await db.query<{ name: string; description: string; created_at: string; kind: string | null; runs: number } & Record<string, number>>(
    `select m.name, m.description, m.created_at, r.kind, count(r.id)::int as runs,
       coalesce(sum(r.n),0)::int n, coalesce(sum(r.abs_err),0)::float8 abs_err, coalesce(sum(r.sq_err),0)::float8 sq_err, coalesce(sum(r.base_abs_err),0)::float8 base_abs_err,
       coalesce(sum(r.dir_n),0)::int dir_n, coalesce(sum(r.dir_hits),0)::int dir_hits, coalesce(sum(r.band_n),0)::int band_n, coalesce(sum(r.band_hits),0)::int band_hits
     from models m left join prediction_runs r on r.model_id = m.id and r.market = $1 group by m.id, r.kind order by m.id`, [mode])
  const out = new Map<string, ModelRow>()
  for (const r of rows) {
    const m = out.get(r.name) ?? { name: r.name, description: r.description, created_at: new Date(r.created_at).toISOString(), live: { runs: 0, score: null }, backtest: { runs: 0, score: null } }
    if (r.kind === 'live' || r.kind === 'backtest') m[r.kind] = { runs: r.runs, score: toScore(tallyOf(r as unknown as RunRow)) }
    out.set(r.name, m)
  }
  return [...out.values()]
}

/** Scores split by how far ahead each point was: step 1 is the first bar predicted. */
export function scoresByStep(runs: RunRow[]): { step: number; score: Score }[] {
  const steps: Tally[] = []
  for (const r of runs) r.points.forEach((p, i) => {
    const a = r.actuals?.[i]
    if (a !== null && a !== undefined) addPoint((steps[i] ??= emptyTally()), p, a, r.anchor_price)
  })
  return steps.flatMap((s, i) => { const score = s && toScore(s); return score ? [{ step: i + 1, score }] : [] })
}
