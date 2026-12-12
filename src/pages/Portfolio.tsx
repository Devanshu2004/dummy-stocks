import { Link, useSearchParams } from 'react-router'
import { DAY, currentOrNextSession } from '../../shared/calendar'
import { MICRO, cancelOrder, position, type Entry } from '../../shared/trading/ledger'
import { riskOf, valueOf } from '../../shared/trading/performance'
import { Change, NoPrice, Tabs, dayChange } from '../components/bits'
import { Term } from '../components/Term'
import { dateTimeET, money, pct, price, shares, signedMoney, signedPct } from '../lib/format'
import { useBook, writeBook } from '../state/book'
import { useLoad, useMarket, useMarketStatus, useQuotes } from '../state/market'

type Tab = 'holdings' | 'activity' | 'risk'
const TABS = [['holdings', 'Holdings'], ['activity', 'Activity'], ['risk', 'Risk']] as const

export function Portfolio() {
  const [params, setParams] = useSearchParams()
  const tab = (TABS.find(([t]) => t === params.get('tab'))?.[0] ?? 'holdings') as Tab
  return (
    <>
      <h1>Portfolio</h1>
      <Tabs label="Portfolio section" value={tab} onChange={(t) => setParams(t === 'holdings' ? {} : { tab: t }, { replace: true })} options={TABS} />
      {tab === 'holdings' ? <Holdings /> : tab === 'activity' ? <Activity /> : <RiskTab />}
    </>
  )
}

function Holdings() {
  const { answered } = useMarketStatus()
  const book = useBook()
  const p = position(book.ledger)
  const held = [...p.holdings.values()]
  const quotes = useQuotes(held.map((h) => h.symbol))
  const { totalCents } = valueOf(p, (s) => quotes[s]?.price)
  const ready = held.every((h) => quotes[h.symbol] || answered(h.symbol))
  const rows = held.map((h) => ({ h, q: quotes[h.symbol], value: quotes[h.symbol] ? Math.round((h.micro / MICRO) * quotes[h.symbol]!.price * 100) : h.costCents })).sort((a, b) => b.value - a.value)
  const gain = totalCents - p.depositedCents
  return (
    <>
      <dl className="stats">
        <div><dt>Total value</dt><dd>{ready ? money(totalCents) : '–'}</dd></div>
        <div><dt>Total gain</dt><dd>{ready ? <Change ratio={gain / p.depositedCents}>{signedMoney(gain)} ({signedPct(gain / p.depositedCents)})</Change> : '–'}</dd></div>
        <div><dt>Money put in</dt><dd>{money(p.depositedCents)}</dd></div>
        <div><dt><Term k="realised">Locked-in gains</Term></dt><dd>{signedMoney(p.realizedCents)}</dd></div>
        {p.dividendCents > 0 && <div><dt><Term k="dividend">Dividends</Term></dt><dd>{money(p.dividendCents)}</dd></div>}
      </dl>
      {ready && <NoPrice symbols={held.map((h) => h.symbol).filter((s) => !quotes[s])} />}
      <div className="table-wrap">
        <table>
          <thead><tr><th scope="col">Holding</th><th scope="col">Shares</th><th scope="col"><Term k="average">Average cost</Term></th><th scope="col">Price</th><th scope="col">Today</th><th scope="col">Value</th><th scope="col"><Term k="unrealised">Gain if sold</Term></th><th scope="col">Share of portfolio</th></tr></thead>
          <tbody>
            {rows.map(({ h, q, value }) => (
              <tr key={h.symbol}>
                <th scope="row"><Link to={`/stocks/${h.symbol}`}>{h.symbol}</Link></th>
                <td>{shares(h.micro)}</td><td>{price(h.costCents / 100 / (h.micro / MICRO))}</td><td>{q ? price(q.price) : '–'}</td><td><Change ratio={dayChange(q)} /></td><td>{q ? money(value) : '–'}</td>
                <td>{q ? <Change ratio={value / h.costCents - 1}>{signedMoney(value - h.costCents)} ({signedPct(value / h.costCents - 1)})</Change> : '–'}</td>
                <td><Weight share={value / totalCents} /></td>
              </tr>
            ))}
            <tr><th scope="row">Cash</th><td /><td /><td /><td /><td>{money(p.cashCents)}</td><td /><td><Weight share={totalCents ? p.cashCents / totalCents : 0} /></td></tr>
          </tbody>
        </table>
      </div>
      {held.length === 0 && <p>Nothing bought yet. <Link to="/markets">Browse the market</Link></p>}
    </>
  )
}

const Weight = ({ share }: { share: number }) => <span className="weight"><span className="weight-bar"><i style={{ width: `${Math.max(0, Math.min(1, share)) * 100}%` }} /></span>{pct(share)}</span>

function Activity() {
  const { market } = useMarket()
  const book = useBook()
  const waiting = book.orders.filter((o) => o.status === 'waiting')
  const failed = book.orders.filter((o) => o.status === 'cancelled' || o.status === 'rejected')
  const rows = [
    ...book.ledger.map((e) => ({ t: e.t, key: e.id, ...describe(e) })),
    ...failed.map((o) => ({ t: o.closedAt ?? o.placedAt, key: o.id, what: `${o.side === 'buy' ? 'Buy' : 'Sell'} ${o.symbol} ${o.status === 'cancelled' ? 'cancelled' : 'did not go through'}`, detail: o.reason ?? '', cents: null })),
  ].sort((a, b) => b.t - a.t)
  return (
    <>
      {waiting.length > 0 && (
        <section>
          <h2>Waiting for the market to open</h2>
          <ul className="waiting">
            {waiting.map((o) => (
              <li key={o.id}>
                <span><b>{o.side === 'buy' ? 'Buy' : 'Sell'} {o.symbol}</b>, {o.by === 'dollars' ? money(o.amount) : `${shares(o.amount)} shares`}<br /><span className="muted">Fills around {dateTimeET(currentOrNextSession(market.calendar, Math.max(o.placedAt, Date.now())).open)}</span></span>
                <button type="button" className="plain" onClick={() => writeBook(market.mode, (b) => cancelOrder(b, o.id, Date.now()))}>Cancel order</button>
              </li>
            ))}
          </ul>
        </section>
      )}
      <section>
        <h2>History</h2>
        <div className="table-wrap"><table>
          <thead><tr><th scope="col">What happened</th><th scope="col">Details</th><th scope="col">When</th><th scope="col">Cash</th></tr></thead>
          <tbody>{rows.map((r) => <tr key={r.key}><th scope="row">{r.what}</th><td>{r.detail}</td><td>{dateTimeET(r.t)}</td><td>{r.cents === null ? '' : signedMoney(r.cents)}</td></tr>)}</tbody>
        </table></div>
      </section>
    </>
  )
}

function describe(e: Entry): { what: string; detail: string; cents: number | null } {
  switch (e.type) {
    case 'deposit': return { what: 'Money added', detail: '', cents: e.cents }
    case 'buy': return { what: `Bought ${e.symbol}`, detail: `${shares(e.micro)} shares at ${price(e.price)}`, cents: -e.cents }
    case 'sell': return { what: `Sold ${e.symbol}`, detail: `${shares(e.micro)} shares at ${price(e.price)}`, cents: e.cents }
    case 'dividend': return { what: `Dividend from ${e.symbol}`, detail: '', cents: e.cents }
    case 'split': return { what: `${e.symbol} split`, detail: `Each share became ${e.ratio >= 1 ? Number(e.ratio.toFixed(4)) : `1/${Number((1 / e.ratio).toFixed(4))}`}`, cents: null }
  }
}

function RiskTab() {
  const { answered } = useMarketStatus()
  const { market } = useMarket()
  const book = useBook()
  const p = position(book.ledger)
  const symbols = [...p.holdings.keys()]
  const bench = market.mode === 'demo' ? 'MARKET' : 'SPY'
  const quotes = useQuotes(symbols)
  const daily = useLoad(`risk:${symbols.join()}`, () => market.bars([...new Set([...symbols, bench])], '1d', Date.now() - 366 * DAY, Date.now() - DAY))
  if (!symbols.length) return <p>You only hold cash, so there is no market risk to show. Buy something and come back.</p>
  if (daily.error) return <p>{daily.error}</p>
  const gone = symbols.filter((s) => !quotes[s] && answered(s))
  if (gone.length) return <p>There is no price for {gone.join(', ')} right now, so the risk of your portfolio cannot be worked out.</p>
  if (!daily.data || !symbols.every((s) => quotes[s])) return <p className="muted">Working it out…</p>
  const r = riskOf(p, quotes, daily.data, daily.data[bench] ?? [])
  if (!r) return null
  const enough = r.days >= 20
  return (
    <>
      <p className="lead">This shows how the portfolio you hold right now would have moved over the past year. The future may be different.</p>
      <div className="risk">
        <div><h2><Term k="diversification">Largest holding</Term></h2><p className="big-num">{pct(r.topShare)}</p><p>{r.topSymbol} is {pct(r.topShare, 0)} of your portfolio. {r.topShare > 0.25 ? 'A bad day for it would hurt the whole portfolio.' : 'No single holding dominates.'}</p></div>
        {enough ? <>
          <div><h2><Term k="volatility">Usual daily move</Term></h2><p className="big-num">{pct(r.volatility, 2)}</p><p>On a typical day your portfolio would have moved by about {money(r.volatility * valueOf(p, (s) => quotes[s]?.price).totalCents)} either way.</p></div>
          <div><h2><Term k="drawdown">Worst fall</Term></h2><p className="big-num">{pct(-r.worstFall)}</p><p>The biggest drop from a high point to a later low point.</p></div>
          <div><h2><Term k="beta">Compared with the market</Term></h2><p className="big-num">{r.beta === null ? '–' : `${r.beta.toFixed(2)}×`}</p><p>{r.beta === null ? '' : `When ${bench} moved 1%, yours moved about ${Math.abs(r.beta).toFixed(2)}%${r.beta < 0 ? ' the other way' : ''}.`}</p></div>
        </> : <div><p>There is not enough shared price history yet to measure daily moves.</p></div>}
      </div>
      <p className="fine">Cash is {pct(r.cashShare, 0)} of your portfolio, which softens every number here. Based on {r.days} trading days.</p>
    </>
  )
}
