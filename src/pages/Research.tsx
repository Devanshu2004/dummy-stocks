import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import { Link, NavLink, Route, Routes, useNavigate, useParams, useSearchParams } from 'react-router'
import { DAY, nextBars, TF_MS } from '../../shared/calendar'
import { addPoint, emptyTally, toScore, type Score } from '../../shared/scoring'
import { TIMEFRAMES, type Timeframe } from '../../shared/types'
import { Notice, Tabs } from '../components/bits'
import { Chart, useDark, type Overlay } from '../components/Chart'
import { Term } from '../components/Term'
import { dateET, dateTimeET, pct, price, signedPct } from '../lib/format'
import { withLive } from '../lib/history'
import { useLoad, useMarket, useQuotes } from '../state/market'

interface Run {
  id: string; model: string; symbol: string; timeframe: Timeframe; received_at: string; price_when_received: number; complete: boolean; inputs: string[]
  points: { t: string; close: number; low?: number; high?: number; actual: number | null }[]; score: Score | null
}
interface Model { name: string; description: string; created_at: string; live: { runs: number; score: Score | null }; backtest: { runs: number; score: Score | null } }

async function api<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const res = await fetch(`/app/${path}`, { method, headers: body ? { 'content-type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined })
  if (res.status === 429) throw new Error('Too many tries. Wait a minute and try again.')
  const data = (res.headers.get('content-type') ?? '').includes('json') ? await res.json() : { error: 'Research is not available on this copy of the site.' }
  if (!res.ok || data.error) throw new Error(data.error ?? 'Something went wrong.')
  return data as T
}

const TF_WORDS: Record<Timeframe, string> = { '1m': '1 minute', '5m': '5 minutes', '1h': '1 hour', '1d': '1 day' }
const COLORS = ['--s1', '--s2', '--s3', '--s4']

export default function Research() {
  const [status, setStatus] = useState<{ ready: boolean; owner: boolean; market: 'demo' | 'live' } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const { market, hasKey, useDemo, useLive } = useMarket()
  const check = useCallback(() => { api<{ ready: boolean; owner: boolean; market: 'demo' | 'live' }>('status').then(setStatus, (e: Error) => setError(e.message)) }, [])
  useEffect(check, [check])

  if (error) return <Intro><Notice kind="error">{error}</Notice></Intro>
  if (!status) return <p className="muted">Loading…</p>
  if (!status.ready) return <Intro><Notice>Research is not set up on this copy of the site yet. The README explains how.</Notice></Intro>
  if (!status.owner) return <Intro><Login onDone={check} /></Intro>
  return (
    <>
      <div className="sub-nav">
        <nav aria-label="Research"><NavLink to="/research" end>Models</NavLink><NavLink to="/research/lab">Lab</NavLink><NavLink to="/research/api">API</NavLink></nav>
        <button type="button" className="quiet" onClick={() => api('logout', 'POST', {}).then(check)}>Lock research</button>
      </div>
      {status.market !== market.mode && (
        <Notice>
          {status.market === 'demo'
            ? <>Research is running on the demo market, but you are viewing real prices. <button type="button" className="quiet" onClick={useDemo}>Switch to the demo</button></>
            : <>Research is running on real prices, but you are viewing the demo. {hasKey ? <button type="button" className="quiet" onClick={useLive}>Switch to real prices</button> : <Link to="/welcome">Connect your key</Link>}</>}
        </Notice>
      )}
      <Routes>
        <Route index element={<Models />} />
        <Route path="lab" element={<LabIndex />} />
        <Route path="lab/:symbol" element={<LabRoute />} />
        <Route path="models/:name" element={<ModelPage />} />
        <Route path="api" element={<ApiPage />} />
        <Route path="*" element={<p>This page does not exist. <Link to="/research">See all models</Link></p>} />
      </Routes>
    </>
  )
}

function Intro({ children }: { children: React.ReactNode }) {
  return (
    <div className="narrow">
      <h1>Research</h1>
      <p className="lead">Models send predictions here before the market moves. The real price is then drawn over them, and every model is scored against guessing “no change”.</p>
      {children}
    </div>
  )
}

function Login({ onDone }: { onDone: () => void }) {
  const [text, setText] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true); setError(null)
    try { await api('login', 'POST', { passcode: text }); onDone() } catch (x) { setError((x as Error).message) } finally { setBusy(false) }
  }
  return (
    <form onSubmit={submit} className="key-form">
      <label>Owner passcode <input type="password" autoComplete="current-password" value={text} onChange={(e) => setText(e.target.value)} /></label>
      {error && <Notice kind="error">{error}</Notice>}
      <button className="primary" type="submit" disabled={busy || !text}>Open research</button>
      <p className="fine">Only the owner of this site can open this part. You can run your own copy with the code on GitHub.</p>
    </form>
  )
}

const ScoreHead = () => (
  <><th scope="col"><Term k="mae">Average error</Term></th><th scope="col"><Term k="rmse">RMSE</Term></th><th scope="col"><Term k="direction">Right direction</Term></th><th scope="col"><Term k="coverage">Inside range</Term></th><th scope="col"><Term k="skill">Better than no change</Term></th></>
)
const ScoreCells = ({ s }: { s: Score | null }) => s ? (
  <><td>{pct(s.avgError, 3)}</td><td>{pct(s.rmse, 3)}</td><td>{s.rightDirection === null ? '–' : pct(s.rightDirection, 0)}</td><td>{s.insideRange === null ? '–' : pct(s.insideRange, 0)}</td>
    <td><b className={s.betterThanNoChange === null ? '' : s.betterThanNoChange > 0 ? 'good' : 'bad'}>{s.betterThanNoChange === null ? '–' : signedPct(s.betterThanNoChange, 1)}</b></td></>
) : <td colSpan={5} className="muted">Waiting for the predicted bars to finish</td>

function Models() {
  const { data, error } = useLoad('models', () => api<{ models: Model[] }>('models'), 120_000)
  const [kind, setKind] = useState<'live' | 'backtest'>('live')
  if (error) return <Notice kind="error">{error}</Notice>
  if (!data) return <p className="muted">Loading…</p>
  if (!data.models.length) return (
    <div className="empty"><h1>No models yet</h1><p>Get an API key, then send your first prediction from Python. It takes about five lines.</p><Link className="primary as-button" to="/research/api">Get an API key</Link></div>
  )
  const rank = (m: Model) => m[kind].score?.betterThanNoChange ?? -Infinity
  const rows = [...data.models].sort((a, b) => rank(b) - rank(a))
  return (
    <>
      <div className="title-row"><h1>Models</h1><Tabs label="Kind of prediction" value={kind} onChange={setKind} options={[['live', 'Live'], ['backtest', 'Backtest']]} /></div>
      <p className="muted">{kind === 'live' ? 'Made before the bars opened, so these are fair tests.' : 'Made about the past. A model may have seen these prices in training, so treat them with care.'}</p>
      <div className="table-wrap"><table>
        <thead><tr><th scope="col">Model</th><th scope="col">Runs</th><th scope="col">Points scored</th><ScoreHead /></tr></thead>
        <tbody>{rows.map((m) => (
          <tr key={m.name}><th scope="row"><Link to={`/research/models/${encodeURIComponent(m.name)}`}>{m.name}</Link></th><td>{m[kind].runs}</td><td>{m[kind].score?.points ?? 0}</td>
            {m[kind].runs ? <ScoreCells s={m[kind].score} /> : <td colSpan={5} className="muted">No {kind} runs</td>}</tr>
        ))}</tbody>
      </table></div>
      <p className="fine">Errors are a share of the price when the prediction arrived. With fewer than about 100 scored points, the ranking is mostly luck.</p>
    </>
  )
}

function LabIndex() {
  const { data, error } = useLoad('lab-symbols', () => api<{ symbols: { symbol: string; timeframe: Timeframe; runs: number }[] }>('symbols'))
  const { market } = useMarket()
  const go = useNavigate()
  const [text, setText] = useState('')
  return (
    <div className="narrow">
      <h1>Lab</h1>
      <p>Choose a symbol to see its live price drawn over the predictions.</p>
      <form className="inline-field" onSubmit={(e) => { e.preventDefault(); if (text.trim()) void go(`/research/lab/${text.trim().toUpperCase()}`) }}>
        <input className="text-input short" aria-label="Symbol" placeholder={market.mode === 'demo' ? 'NOVALT' : 'NVDA'} value={text} onChange={(e) => setText(e.target.value)} /><button className="primary" type="submit">Open</button>
      </form>
      {error && <Notice kind="error">{error}</Notice>}
      {!!data?.symbols.length && <section><h2>Symbols with predictions</h2><div className="rows tight">{data.symbols.map((s) => (
        <Link className="symrow" key={s.symbol + s.timeframe} to={`/research/lab/${s.symbol}?tf=${s.timeframe}`}><span className="symrow-id"><b>{s.symbol}</b></span><span className="muted">{TF_WORDS[s.timeframe]} bars, {s.runs} run{s.runs > 1 ? 's' : ''}</span></Link>
      ))}</div></section>}
    </div>
  )
}

function LabRoute() {
  const symbol = (useParams().symbol ?? '').toUpperCase()
  const [params, setParams] = useSearchParams()
  const tf = (TIMEFRAMES.find((t) => t === params.get('tf')) ?? '5m') as Timeframe
  return <Lab key={`${symbol}|${tf}`} symbol={symbol} tf={tf} onTf={(t) => setParams({ tf: t }, { replace: true })} />
}

/** How far back the Lab looks, in days, for each bar size. */
const LOOKBACK: Record<Timeframe, number> = { '1m': 4, '5m': 7, '1h': 40, '1d': 400 }

function Lab({ symbol, tf, onTf }: { symbol: string; tf: Timeframe; onTf: (t: Timeframe) => void }) {
  const { market } = useMarket()
  useDark()
  const quote = useQuotes([symbol])[symbol]
  const runs = useLoad(`runs:${symbol}:${tf}`, () => api<{ runs: Run[] }>(`runs?symbol=${encodeURIComponent(symbol)}&timeframe=${tf}&since=${new Date(Date.now() - LOOKBACK[tf] * DAY).toISOString()}`), 30_000)
  const models = useLoad('models-order', () => api<{ models: Model[] }>('models'))
  const history = useLoad(`lab:${symbol}:${tf}`, async () => (await market.bars([symbol], tf, Date.now() - LOOKBACK[tf] * DAY, Date.now(), 'split'))[symbol] ?? [], 60_000)
  const [hidden, setHidden] = useState<string[]>([])
  const [moment, setMoment] = useState<string | null>(null)

  const all = useMemo(() => runs.data?.runs ?? [], [runs.data])
  // Colour belongs to the model, in the order models were created, so it never changes when one is hidden.
  const style = (name: string) => {
    const i = Math.max(0, models.data?.models.findIndex((m) => m.name === name) ?? 0)
    return { color: getComputedStyle(document.documentElement).getPropertyValue(COLORS[i % 4]!).trim(), dashed: i >= 4 }
  }
  const names = [...new Set(all.map((r) => r.model))]
  // Runs that start at the same bar belong to one round, so models can be compared side by side.
  const moments = useMemo(() => [...new Set(all.map((r) => r.points[0]!.t))].sort(), [all])
  const at = moment && moments.includes(moment) ? moment : moments[moments.length - 1]
  const index = at ? moments.indexOf(at) : -1
  /** Each model's newest prediction as of the chosen round. Runs arrive newest first. */
  const shown = names.filter((n) => !hidden.includes(n)).flatMap((n) => all.find((r) => r.model === n && at && r.points[0]!.t <= at) ?? [])

  const first = shown.length ? Math.min(...shown.map((r) => Date.parse(r.points[0]!.t))) : Date.now()
  const end = shown.length ? Math.max(...shown.map((r) => Date.parse(r.points[r.points.length - 1]!.t))) : Date.now()
  const steps = shown.length ? Math.max(...shown.map((r) => r.points.length)) : 12
  const bars = useMemo(() => withLive(market.calendar, history.data ?? [], quote, tf), [history.data, quote, tf, market])
  const points = useMemo(() => {
    const from = bars.findLastIndex((b) => b.t < first)
    const until = moment === null ? Infinity : end + steps * TF_MS[tf]
    return bars.slice(Math.max(0, from - Math.max(30, steps * 3))).filter((b) => b.t <= until).map((b) => ({ t: b.t, value: b.c }))
  }, [bars, first, end, steps, tf, moment])

  const overlays: Overlay[] = shown.flatMap((r) => {
    const s = style(r.model), line = (k: 'close' | 'low' | 'high') => r.points.filter((p) => p[k] !== undefined).map((p) => ({ t: Date.parse(p.t), value: p[k]! }))
    const out: Overlay[] = [{ id: r.model, label: r.model, ...s, points: line('close') }]
    if (r.points.some((p) => p.low !== undefined)) out.push({ id: `${r.model}:low`, label: '', color: s.color, thin: true, dashed: true, points: line('low') }, { id: `${r.model}:high`, label: '', color: s.color, thin: true, dashed: true, points: line('high') })
    return out
  })
  if (shown[0]) overlays.push({ id: 'no-change', label: 'no-change', color: getComputedStyle(document.documentElement).getPropertyValue('--muted').trim(), dashed: true, points: shown[0].points.map((p) => ({ t: Date.parse(p.t), value: shown[0]!.price_when_received })) })
  const live = moment === null || index === moments.length - 1

  const scores = names.map((n) => {
    const t = emptyTally(), mine = all.filter((r) => r.model === n)
    for (const r of mine) for (const p of r.points) if (p.actual !== null) addPoint(t, { t: 0, close: p.close, low: p.low, high: p.high }, p.actual, r.price_when_received)
    return { n, runs: mine.length, score: toScore(t) }
  }).sort((a, b) => (b.score?.betterThanNoChange ?? -Infinity) - (a.score?.betterThanNoChange ?? -Infinity))
  const times = [...new Set(shown.flatMap((r) => r.points.map((p) => p.t)))].sort()

  return (
    <>
      <div className="title-row">
        <h1>{symbol} in the lab</h1>
        <Tabs label="Bar size" value={tf} onChange={onTf} options={TIMEFRAMES.map((t) => [t, TF_WORDS[t]] as const)} />
      </div>
      {(runs.error ?? history.error) && <Notice kind="error">{runs.error ?? history.error}</Notice>}
      {runs.data && !all.length && <div className="empty"><p>No predictions for {symbol} at this bar size yet. The next bar opens {dateTimeET(nextBars(market.calendar, tf, Date.now(), 1)[0]!)}.</p><Link to="/research/api">See how to send one</Link></div>}
      {names.length > 0 && (
        <div className="lab-controls">
          <fieldset><legend className="sr">Models shown</legend>
            {names.map((n) => <label key={n}><input type="checkbox" checked={!hidden.includes(n)} onChange={() => setHidden((h) => h.includes(n) ? h.filter((x) => x !== n) : [...h, n])} /><i className="swatch" style={{ background: style(n).color }} />{n}</label>)}
            <span><i className="swatch dash" />no-change</span>
          </fieldset>
          <div className="stepper">
            <button type="button" className="plain small" disabled={index <= 0} onClick={() => setMoment(moments[index - 1]!)}>Earlier</button>
            <span>{at && <>From {tf === '1d' ? dateET(Date.parse(at)) : dateTimeET(Date.parse(at))}</>}</span>
            <button type="button" className="plain small" disabled={live} onClick={() => setMoment(index + 1 >= moments.length - 1 ? null : moments[index + 1]!)}>Later</button>
          </div>
        </div>
      )}
      {points.length > 1 && <Chart points={points} daily={tf === '1d'} overlays={overlays} format={price} height={440} zoom live={live} label={`${symbol} price with predictions from ${shown.map((r) => r.model).join(', ') || 'no models'}`} />}
      {scores.length > 0 && (
        <section><h2>Scores for {symbol}, {TF_WORDS[tf]} bars</h2>
          <div className="table-wrap"><table><thead><tr><th scope="col">Model</th><th scope="col">Runs</th><th scope="col">Points scored</th><ScoreHead /></tr></thead>
            <tbody>{scores.map((s) => <tr key={s.n}><th scope="row"><Link to={`/research/models/${encodeURIComponent(s.n)}`}>{s.n}</Link></th><td>{s.runs}</td><td>{s.score?.points ?? 0}</td><ScoreCells s={s.score} /></tr>)}</tbody></table></div>
          {scores.some((s) => (s.score?.points ?? 0) < 100) && <p className="fine">With fewer than about 100 scored points, these numbers are mostly luck.</p>}
        </section>
      )}
      {times.length > 0 && (
        <details><summary>Show these predictions as a table</summary>
          <div className="table-wrap"><table><thead><tr><th scope="col">Bar</th>{shown.map((r) => <th scope="col" key={r.id}>{r.model}</th>)}<th scope="col">Real close</th></tr></thead>
            <tbody>{times.map((t) => {
              const row = shown.map((r) => r.points.find((p) => p.t === t)), actual = row.find((p) => p?.actual != null)?.actual
              return <tr key={t}><th scope="row">{tf === '1d' ? dateET(Date.parse(t)) : dateTimeET(Date.parse(t))}</th>{row.map((p, i) => <td key={i}>{p ? price(p.close) : '–'}</td>)}<td>{actual == null ? <span className="muted">not yet</span> : price(actual)}</td></tr>
            })}</tbody></table></div>
        </details>
      )}
    </>
  )
}

function ModelPage() {
  const name = useParams().name ?? ''
  const [kind, setKind] = useState<'live' | 'backtest'>('live')
  const { data, error } = useLoad(`model:${name}:${kind}`, () => api<{ model: Model; steps: { step: number; score: Score }[]; runs: Run[] }>(`models/${encodeURIComponent(name)}?kind=${kind}`))
  if (error) return <Notice kind="error">{error}</Notice>
  if (!data) return <p className="muted">Loading…</p>
  const total = data.model[kind]
  return (
    <>
      <div className="title-row"><h1>{data.model.name}</h1><Tabs label="Kind of prediction" value={kind} onChange={setKind} options={[['live', 'Live'], ['backtest', 'Backtest']]} /></div>
      {data.model.description && <p className="lead">{data.model.description}</p>}
      {total.runs === 0 ? <p>No {kind} runs yet.</p> : <>
        <div className="table-wrap"><table><thead><tr><th scope="col">Overall</th><th scope="col">Points</th><ScoreHead /></tr></thead><tbody><tr><th scope="row">{total.runs} run{total.runs > 1 ? 's' : ''}</th><td>{total.score?.points ?? 0}</td><ScoreCells s={total.score} /></tr></tbody></table></div>
        {data.steps.length > 1 && <section><h2>By how far ahead it looked</h2>
          <div className="table-wrap"><table><thead><tr><th scope="col">Bars ahead</th><th scope="col">Points</th><ScoreHead /></tr></thead><tbody>{data.steps.map((s) => <tr key={s.step}><th scope="row">{s.step}</th><td>{s.score.points}</td><ScoreCells s={s.score} /></tr>)}</tbody></table></div>
          <p className="fine">Based on the newest 300 runs, all symbols and bar sizes together.</p></section>}
        <section><h2>Runs</h2>
          <div className="table-wrap"><table><thead><tr><th scope="col">Received</th><th scope="col">Symbol</th><th scope="col">Bars</th><th scope="col">Used other runs</th><ScoreHead /></tr></thead>
            <tbody>{data.runs.map((r) => <tr key={r.id}><th scope="row">{dateTimeET(Date.parse(r.received_at))}</th><td><Link to={`/research/lab/${r.symbol}?tf=${r.timeframe}`}>{r.symbol}</Link></td><td>{r.points.length} × {r.timeframe}</td><td>{r.inputs.length || '–'}</td><ScoreCells s={r.score} /></tr>)}</tbody></table></div></section>
      </>}
    </>
  )
}

const ENDPOINTS = [
  ['GET /v1/bars', 'Price history. Needs symbol and timeframe (1m, 5m, 1h, 1d). Optional start and end.'],
  ['GET /v1/quotes/{symbol}', 'Latest price and when it traded.'],
  ['GET /v1/next-bars', 'Start times of the next n bars, skipping nights, weekends and holidays.'],
  ['GET and POST /v1/models', 'List models with their scores, or register one.'],
  ['POST /v1/predictions', 'Send one prediction run. It cannot be changed afterwards.'],
  ['GET /v1/predictions', 'Read runs from any model. Add received_before to avoid leaking the future into training.'],
  ['GET /v1/predictions/{id}/score', 'Score for one run, overall and for each step ahead.'],
] as const

function ApiPage() {
  const [tick, setTick] = useState(0)
  const { data, error } = useLoad(`keys:${tick}`, () => api<{ keys: { id: string; name: string; prefix: string; created_at: string }[] }>('keys'))
  const { market } = useMarket()
  const [name, setName] = useState('')
  const [made, setMade] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const create = async (e: FormEvent) => {
    e.preventDefault(); setProblem(null); setCopied(false)
    try { setMade((await api<{ key: string }>('keys', 'POST', { name })).key); setName(''); setTick((t) => t + 1) } catch (x) { setProblem((x as Error).message) }
  }
  const revoke = async (id: string, label: string) => {
    if (!confirm(`Revoke the key "${label}"? Code using it will stop working at once.`)) return
    try { await api(`keys/${id}`, 'DELETE'); setTick((t) => t + 1) } catch (x) { setProblem((x as Error).message) }
  }
  const sym = market.mode === 'demo' ? 'NOVALT' : 'NVDA'
  const code = `from dummystocks import DummyStocks   # client/dummystocks.py

ds = DummyStocks(url="${location.origin}", api_key="ds_live_...")
ds.register("lstm-v1", "My first model")

bars  = ds.bars("${sym}", "5m", days=30)      # finished bars, oldest first
times = ds.next_bars("5m", n=12)            # the next hour
guess = my_model(bars)                      # your code: 12 prices

ds.predict("lstm-v1", "${sym}", "5m",
           [{"t": t, "close": p} for t, p in zip(times, guess)])`
  return (
    <div className="narrow wide-ish">
      <h1>API</h1>
      <p className="lead">Your code reads prices and sends predictions with a key.</p>
      <form onSubmit={create} className="inline-field end">
        <label className="stack-label">Key name <input className="text-input" placeholder="cluster" value={name} onChange={(e) => setName(e.target.value)} /></label>
        <button type="submit" className="primary" disabled={!name.trim()}>Get API key</button>
      </form>
      {(problem ?? error) && <Notice kind="error">{problem ?? error}</Notice>}
      {made && <Notice><p><b>Copy this key now. It is shown only once.</b></p><p className="key-row"><code>{made}</code><button type="button" className="plain small" onClick={() => navigator.clipboard.writeText(made).then(() => setCopied(true), () => setProblem('Could not copy. Select the key and copy it by hand.'))}>{copied ? 'Copied' : 'Copy key'}</button></p></Notice>}
      <section><h2>Your keys</h2>
        {data?.keys.length === 0 && <p className="muted">No keys yet.</p>}
        <ul className="waiting">{data?.keys.map((k) => <li key={k.id}><span><b>{k.name}</b><br /><span className="muted">{k.prefix}…, made {dateET(Date.parse(k.created_at))}</span></span><button type="button" className="plain" onClick={() => revoke(k.id, k.name)}>Revoke</button></li>)}</ul>
      </section>
      <section><h2>First prediction</h2><pre tabIndex={0}><code>{code}</code></pre><p className="fine">A fuller example with a target model that reads two others is in client/example.py.</p></section>
      <section><h2>What you can call</h2><dl className="endpoints">{ENDPOINTS.map(([a, b]) => <div key={a}><dt><code>{a}</code></dt><dd>{b}</dd></div>)}</dl></section>
    </div>
  )
}
