import { useMemo, useState } from 'react'
import { Link } from 'react-router'
import { DAY, barClose, barTimes, sessionsBetween } from '../../shared/calendar'
import { MICRO, availableCents, position, symbolsEverHeld } from '../../shared/trading/ledger'
import { valueHistory, valueOf } from '../../shared/trading/performance'
import type { MarketData, Quote, Timeframe } from '../../shared/types'
import { Change, NoPrice, SymbolRow, Tabs, dayChange } from '../components/bits'
import { Chart, Sparkline } from '../components/Chart'
import { NewsList } from '../components/News'
import { Term } from '../components/Term'
import { money, pct, price, shares, signedMoney, signedPct } from '../lib/format'
import { RANGES, RANGE_WORDS, latestSession, rangeStart, type Range } from '../lib/history'
import { Watchlist } from '../components/Watchlist'
import { useBook, useWatchlist } from '../state/book'
import { useLoad, useMarket, useMarketStatus, useQuotes } from '../state/market'

/** Today's gain leaves out money added today, since that is not profit. */
export function todayGain(book: ReturnType<typeof useBook>, quotes: Record<string, Quote>, market: MarketData, now: number) {
  const open = latestSession(market.calendar, now).open
  const before = position(book.ledger, open - 1)
  const startCents = valueOf(before, (s) => // With no earlier close, such as before the open, the holding counts as unchanged today.
    quotes[s]?.prevClose ?? quotes[s]?.price).totalCents
  const added = book.ledger.filter((e) => e.type === 'deposit' && e.t >= open).reduce((s, e) => s + (e as { cents: number }).cents, 0)
  const cents = valueOf(position(book.ledger), (s) => quotes[s]?.price).totalCents - startCents - added
  return { cents, ratio: startCents + added > 0 ? cents / (startCents + added) : 0 }
}

export function useSparks(symbols: string[]) {
  const { market } = useMarket()
  return useLoad(`sparks:${symbols.join()}`, async () => {
    const now = Date.now()
    const { start } = rangeStart(market.calendar, '1D', now)
    const bars = symbols.length ? await market.bars(symbols, '5m', start, now) : {}
    return Object.fromEntries(Object.entries(bars).map(([s, b]) => [s, b.map((x) => x.c)]))
  }, 300_000).data ?? {}
}

function usePortfolioHistory(range: Range) {
  const { market } = useMarket()
  const book = useBook()
  return useLoad(`history:${range}:${book.ledger.length}:${book.startedAt}`, async () => {
    const now = Date.now(), cal = market.calendar
    const r = rangeStart(cal, range, now)
    // A portfolio younger than the range is drawn from its first day, with finer steps.
    const begin = Math.max(r.start, latestSession(cal, Math.min(book.startedAt, now)).open)
    const span = now - begin
    const tf: Timeframe = span <= 2 * DAY ? '5m' : span <= 35 * DAY ? '1h' : '1d'
    const symbols = symbolsEverHeld(book)
    const bars = symbols.length ? await market.bars(symbols, tf, begin - 7 * DAY, now, 'raw') : {}
    const all = sessionsBetween(cal, begin, now).flatMap((s) => barTimes(s, tf)).filter((t) => t <= now)
    // Start just before the first deposit, so the line never begins at zero.
    const firstUsed = all.findLastIndex((t) => barClose(cal, t, tf) <= book.startedAt) + 1
    const times = all.slice(firstUsed).filter((t) => t >= begin)
    // Money added later counts from the start, so only the market moves the line.
    const addedAfter = (t: number) => book.ledger.reduce((sum, e) => sum + (e.type === 'deposit' && e.t > t ? e.cents : 0), 0)
    const closeOf = (t: number) => barClose(cal, t, tf)
    return { tf, points: valueHistory(book.ledger, bars, times, closeOf).map((p) => ({ t: p.t, value: p.cents + addedAfter(closeOf(p.t)) })) }
  }, 300_000)
}

export function Home({ onMoney }: { onMoney: () => void }) {
  const { market } = useMarket()
  const { open, answered } = useMarketStatus()
  const book = useBook()
  const { list } = useWatchlist()
  const [range, setRange] = useState<Range>('1D')
  const p = position(book.ledger)
  const held = [...p.holdings.values()]
  const heldSymbols = held.map((h) => h.symbol)
  const quotes = useQuotes(symbolsEverHeld(book))
  const sparks = useSparks(heldSymbols)
  const history = usePortfolioHistory(range)
  const movers = useLoad('movers', () => market.movers(), 60_000)
  const { totalCents } = valueOf(p, (s) => quotes[s]?.price)
  const ready = heldSymbols.every((s) => quotes[s] || answered(s))
  const today = todayGain(book, quotes, market, Date.now())
  const gain = totalCents - p.depositedCents
  const waiting = book.orders.filter((o) => o.status === 'waiting')

  const points = useMemo(() => {
    const pts = history.data?.points ?? []
    if (!ready || history.loading) return pts
    // A new portfolio has no finished bars yet, so draw it from its start to now.
    if (pts.length < 2) return [{ t: book.startedAt, value: p.depositedCents }, { t: Math.max(Date.now(), book.startedAt + 1000), value: totalCents }]
    return [...pts.slice(0, -1), { ...pts[pts.length - 1]!, value: totalCents }]
  }, [history.data, history.loading, totalCents, ready, book.startedAt, p.depositedCents])
  const periodChange = points.length > 1 ? points[points.length - 1]!.value - points[0]!.value : 0
  const cash = availableCents(book)
  const invested = totalCents > 0 ? Math.max(0, Math.min(1, 1 - p.cashCents / totalCents)) : 0

  return (
    <div className="panes">
      <div className="pane-main">
        <section className="hero" aria-label="Portfolio value">
          <h1>Your imaginary portfolio</h1>
          <p className="huge">{ready ? money(totalCents) : '–'}</p>
          <p className="hero-sub">
            {ready && <Change ratio={today.ratio}>{signedMoney(today.cents)} ({signedPct(today.ratio)})</Change>} <span className="muted">{open === false ? 'in the last session' : 'today'}</span>
            <span className="gap" />
            {ready && <Change ratio={gain / p.depositedCents}>{signedMoney(gain)} ({signedPct(gain / p.depositedCents)})</Change>} <span className="muted">since you started</span>
          </p>
          {ready && <NoPrice symbols={heldSymbols.filter((s) => !quotes[s])} />}
          <div className="chart-controls"><Tabs label="Period" value={range} onChange={setRange} options={RANGES} /></div>
          {points.length > 1
            ? <Chart points={points} daily={history.data?.tf === '1d'} format={money} baseline={{ value: points[0]!.value, label: 'Start of period' }} label={`Portfolio value, ${RANGE_WORDS[range]}`} live={open === true} height={380} change={periodChange} />
            : <div className="chart-empty">{history.loading ? 'Loading your history…' : history.error ?? 'Your chart starts here. Check back in a few minutes to see it move.'}</div>}
          {book.ledger.filter((e) => e.type === 'deposit').length > 1 && <p className="fine">Money you add counts from the start of the line, so the chart only moves with the market.</p>}
        </section>
      </div>

      <div className="pane-rest">
        <section>
          <h2>What you own</h2>
          {held.length === 0 ? (
            <div className="empty">
              <p>You own nothing yet, so all your money is in cash.</p>
              <p>A common first step is a fund that holds many companies at once, called an <Term k="etf">ETF</Term>.</p>
              <Link className="primary as-button" to={`/stocks/${market.mode === 'demo' ? 'MARKET' : 'SPY'}`}>Look at {market.mode === 'demo' ? 'MARKET' : 'SPY'}</Link>
            </div>
          ) : (
            <div className="rows">
              {held.map((h) => {
                const q = quotes[h.symbol]
                return <SymbolRow key={h.symbol} symbol={h.symbol} name={`${shares(h.micro)} shares`} quote={q} spark={<Sparkline values={sparks[h.symbol] ?? []} change={dayChange(q)} />}
                  right={<><b>{q ? money((h.micro / MICRO) * q.price * 100) : '–'}</b><Change ratio={dayChange(q)} /></>} />
              })}
            </div>
          )}
        </section>
        <NewsList symbols={heldSymbols.length ? heldSymbols : list} title={heldSymbols.length ? 'News about what you own' : 'News from your watchlist'} />
      </div>

      <aside>
        <section className="cash">
          <h2><Term k="cash">Cash</Term></h2>
          <p className="big-num">{money(cash)}</p>
          <div className="split-bar" aria-hidden="true"><i style={{ width: `${invested * 100}%` }} /></div>
          <p className="muted">{pct(invested, 0)} of your portfolio is invested</p>
          <button type="button" className="plain wide" onClick={onMoney}>Add money or start over</button>
        </section>
        {waiting.length > 0 && (
          <section>
            <h2>Waiting orders</h2>
            <p>{waiting.length} order{waiting.length > 1 ? 's' : ''} will fill when the market opens. <Link to="/portfolio?tab=activity">See them</Link></p>
          </section>
        )}
        <Watchlist className="narrow-only" />
        {movers.data && movers.data.gainers.length + movers.data.losers.length > 0 && (
          <section>
            <h2>Moving today</h2>
            <div className="rows tight">
              {[...movers.data.gainers.slice(0, 3), ...movers.data.losers.slice(0, 3)].map((m) => (
                <SymbolRow key={m.symbol} symbol={m.symbol} right={<><b>{m.price === null ? '–' : price(m.price)}</b><Change ratio={m.changePct === null ? null : m.changePct / 100} /></>} />
              ))}
            </div>
            <p className="more"><Link to="/markets">See all markets</Link></p>
          </section>
        )}
      </aside>
    </div>
  )
}
