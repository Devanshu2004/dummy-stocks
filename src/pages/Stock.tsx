import { useMemo, useState } from 'react'
import { Link, useParams } from 'react-router'
import { DAY, nextBars } from '../../shared/calendar'
import { MICRO, position } from '../../shared/trading/ledger'
import { Change, Notice, Tabs } from '../components/bits'
import { Chart } from '../components/Chart'
import { NewsList } from '../components/News'
import { OrderTicket } from '../components/OrderTicket'
import { Term } from '../components/Term'
import { count, dateTimeET, money, price, shares, signedMoney, signedPct, timeET } from '../lib/format'
import { RANGES, RANGE_WORDS, rangeStart, withLive, type Range } from '../lib/history'
import { useBook, useWatchlist } from '../state/book'
import { useAssets, useLoad, useMarket, useMarketStatus, useQuotes } from '../state/market'

export function Stock() {
  const symbol = (useParams().symbol ?? '').toUpperCase()
  return <StockView key={symbol} symbol={symbol} />
}

function StockView({ symbol }: { symbol: string }) {
  const { market } = useMarket()
  const { open, answered } = useMarketStatus()
  const { data: assets } = useAssets()
  const asset = assets?.find((a) => a.symbol === symbol)
  const q = useQuotes([symbol])[symbol]
  const { list, toggle } = useWatchlist()
  const book = useBook()
  const [range, setRange] = useState<Range>('1D')
  const [style, setStyle] = useState<'line' | 'candles'>('line')
  const history = useLoad(`bars:${symbol}:${range}`, async () => {
    const now = Date.now(), { start, tf } = rangeStart(market.calendar, range, now)
    return { tf, bars: (await market.bars([symbol], tf, start, now))[symbol] ?? [] }
  }, 120_000)
  const year = useLoad(`year:${symbol}`, async () => {
    const b = (await market.bars([symbol], '1d', Date.now() - 366 * DAY, Date.now()))[symbol] ?? []
    return b.length ? { low: Math.min(...b.map((x) => x.l)), high: Math.max(...b.map((x) => x.h)), avgVolume: b.slice(-21).reduce((s, x) => s + x.v, 0) / Math.min(21, b.length) } : null
  })
  const tf = history.data?.tf ?? '5m'
  const bars = useMemo(() => withLive(market.calendar, history.data?.bars ?? [], q, tf), [history.data, q, tf, market])
  const points = useMemo(() => bars.map((b) => ({ t: b.t, value: b.c })), [bars])

  if (assets && !asset && !q) return <section><h1>{symbol} is not {market.mode === 'demo' ? 'in the demo' : 'available'}</h1>{market.mode === 'demo' ? <p>The demo only has made-up companies. To see real ones, <Link to="/welcome">connect a free key</Link>.</p> : <p>Check the spelling, or use the search box above.</p>}<p><Link to="/markets">Browse the market</Link></p></section>

  // "Today" is measured from yesterday's close. Longer ranges are measured from their first bar.
  const base = range === '1D' ? q?.prevClose ?? bars[0]?.o : bars[0]?.o
  const diff = q && base ? q.price - base : null
  const h = position(book.ledger).holdings.get(symbol)
  const value = h && q ? Math.round((h.micro / MICRO) * q.price * 100) : null
  const stale = q && open && Date.now() - q.at > 15 * 60_000

  return (
    <div className="panes">
      <div className="pane-main">
        <section className="hero">
          <div className="stock-title">
            <h1>{asset?.name ?? symbol} <span className="sym">{symbol}</span></h1>
            {asset?.kind === 'etf' && <Term k="etf"><span className="tag">ETF</span></Term>}
            <button type="button" className="plain small" aria-pressed={list.includes(symbol)} onClick={() => toggle(symbol)}>{list.includes(symbol) ? 'Watching' : 'Watch'}</button>
          </div>
          <p className="huge">{q ? price(q.price) : '–'}</p>
          <p className="hero-sub">
            {diff !== null && base && <><Change ratio={diff / base}>{signedMoney(diff * 100)} ({signedPct(diff / base)})</Change> <span className="muted">{range === '1D' && open === false ? 'last session' : RANGE_WORDS[range]}</span></>}
            <span className="gap" />
            {q && <span className="muted">{market.mode === 'demo' ? 'Simulated' : 'IEX'}, {q.extended ? `close, ${dateTimeET(q.at)}` : `last trade ${Date.now() - q.at > DAY / 2 ? dateTimeET(q.at) : timeET(q.at)}`}</span>}
          </p>
          {open === false && (
            <Notice>
              The market is closed, so this price stays still until it opens on {dateTimeET(nextBars(market.calendar, '1d', Date.now(), 1)[0]!)}.
              {q?.extended && <> <Term k="extended">{q.extended.when === 'after' ? 'After hours' : 'Before the open'}</Term>: <b>{price(q.extended.price)}</b> <Change ratio={q.extended.price / q.price - 1} /> at {dateTimeET(q.extended.at)}.</>}
            </Notice>
          )}
          {!q && answered(symbol) && <Notice>There is no price for {symbol} right now. It may not trade on IEX, or it may have stopped trading.</Notice>}
          {stale && <Notice>This stock has not traded on IEX for a while, so the price may be out of date.</Notice>}
          <div className="chart-controls"><Tabs label="Period" value={range} onChange={setRange} options={RANGES} /><Tabs label="Chart style" value={style} onChange={setStyle} options={[['line', 'Line'], ['candles', 'Candles']]} /></div>
          {points.length > 1
            ? <Chart points={points} candles={style === 'candles' ? bars : undefined} daily={tf === '1d'} format={price} height={420} change={diff} baseline={base ? { value: base, label: range === '1D' ? 'Previous close' : 'Start of period' } : undefined} label={`${symbol} price, ${RANGE_WORDS[range]}`} live={open === true} />
            : <div className="chart-empty">{history.loading ? 'Loading prices…' : history.error ?? 'No trades in this period.'}</div>}
        </section>
      </div>
      <div className="pane-rest">
        <section>
          <h2>Key numbers</h2>
          <dl className="stats">
            <div><dt>Open</dt><dd>{q?.open ? price(q.open) : '–'}</dd></div>
            <div><dt>High</dt><dd>{q?.high ? price(q.high) : '–'}</dd></div>
            <div><dt>Low</dt><dd>{q?.low ? price(q.low) : '–'}</dd></div>
            <div><dt><Term k="previous">Previous close</Term></dt><dd>{q?.prevClose ? price(q.prevClose) : '–'}</dd></div>
            <div><dt><Term k="volume">Volume{market.mode === 'live' && ' on IEX'}</Term></dt><dd>{q?.volume != null ? count(q.volume) : '–'}</dd></div>
            <div><dt>Average volume</dt><dd>{year.data ? count(year.data.avgVolume) : '–'}</dd></div>
            <div className="wide"><dt><Term k="range52">52-week range</Term></dt><dd>{year.data && q ? <RangeBar low={Math.min(year.data.low, q.price)} high={Math.max(year.data.high, q.price)} now={q.price} /> : '–'}</dd></div>
          </dl>
        </section>
        <NewsList symbols={[symbol]} title={`News about ${symbol}`} />
      </div>
      <aside>
        <OrderTicket symbol={symbol} />
        <section>
          <h2>Your position</h2>
          {h ? (
            <dl className="facts">
              <div><dt><Term k="share">Shares</Term></dt><dd>{shares(h.micro)}</dd></div>
              <div><dt>Worth now</dt><dd>{value === null ? '–' : money(value)}</dd></div>
              <div><dt>You paid</dt><dd>{money(h.costCents)}</dd></div>
              <div><dt><Term k="average">Average cost</Term></dt><dd>{price(h.costCents / 100 / (h.micro / MICRO))}</dd></div>
              <div><dt><Term k="unrealised">Gain if sold now</Term></dt><dd>{value === null ? '–' : <Change ratio={value / h.costCents - 1}>{signedMoney(value - h.costCents)} ({signedPct(value / h.costCents - 1)})</Change>}</dd></div>
            </dl>
          ) : <p className="muted">You do not own any {symbol} yet.</p>}
        </section>
      </aside>
    </div>
  )
}

function RangeBar({ low, high, now }: { low: number; high: number; now: number }) {
  return (
    <span className="range-bar">
      <span>{price(low)}</span>
      <span className="range-track" aria-hidden="true"><i style={{ left: `${high > low ? ((now - low) / (high - low)) * 100 : 50}%` }} /></span>
      <span><span className="sr">to </span>{price(high)}</span>
    </span>
  )
}
