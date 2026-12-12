import { useMemo } from 'react'
import { Link } from 'react-router'
import type { Mover } from '../../shared/types'
import { Change, SymbolRow, dayChange } from '../components/bits'
import { Sparkline } from '../components/Chart'
import { Term } from '../components/Term'
import { count, price } from '../lib/format'
import { useAssets, useLoad, useMarket, useMarketStatus, useQuotes } from '../state/market'
import { useSparks } from './Home'

const INDEX = {
  live: [['SPY', 'S&P 500', '500 large US companies'], ['QQQ', 'Nasdaq-100', 'Mostly technology companies'], ['DIA', 'Dow Jones', '30 well-known US companies']],
  demo: [['MARKET', 'Whole demo market', 'Every made-up company'], ['TEKETF', 'Demo technology', 'Moves more than the market'], ['BONDLY', 'Demo bonds', 'Moves very little']],
} as const
const FUNDS = {
  live: ['VTI', 'VOO', 'IWM', 'VXUS', 'BND', 'GLD', 'XLK', 'XLF', 'XLE', 'SMH', 'SCHD', 'ARKK'],
  demo: ['MARKET', 'TEKETF', 'BONDLY', 'GREENE'],
}

export function Markets() {
  const { market } = useMarket()
  const { open } = useMarketStatus()
  const { data: assets } = useAssets()
  const names = useMemo(() => new Map(assets?.map((a) => [a.symbol, a.name])), [assets])
  const index = INDEX[market.mode], funds = FUNDS[market.mode]
  const quotes = useQuotes([...new Set([...index.map((i) => i[0]), ...funds])])
  const sparks = useSparks(index.map((i) => i[0]))
  const movers = useLoad('movers', () => market.movers(), 60_000)

  const table = (title: string, rows: Mover[], volume = false) => (
    <section>
      <h2>{title}</h2>
      {rows.length === 0 ? <p className="muted">None right now.</p> : (
        <div className="rows tight">{rows.map((m) => (
          <SymbolRow key={m.symbol} symbol={m.symbol} name={names.get(m.symbol)}
            right={volume ? <><b>{count(m.volume ?? 0)}</b><span className="muted">shares</span></> : <><b>{m.price === null ? '–' : price(m.price)}</b><Change ratio={m.changePct === null ? null : m.changePct / 100} /></>} />
        ))}</div>
      )}
    </section>
  )

  return (
    <>
      <h1>Markets {open === false ? 'at the last close' : 'today'}</h1>
      <div className="index-row">
        {index.map(([s, title, about]) => (
          <Link key={s} to={`/stocks/${s}`} className="index">
            <span><b>{title}</b><span className="muted">{about}</span></span>
            <span className="index-num">{quotes[s] ? price(quotes[s].price) : '–'} <Change ratio={dayChange(quotes[s])} /></span>
            <Sparkline values={sparks[s] ?? []} width={320} height={72} change={dayChange(quotes[s])} />
            <span className="fine">Shown through the {s} fund</span>
          </Link>
        ))}
      </div>
      {movers.error && <p className="muted">Movers could not be loaded. {movers.error}</p>}
      {movers.data && (
        <div className="three-col">
          {table('Biggest risers', movers.data.gainers)}
          {table('Biggest fallers', movers.data.losers)}
          {table('Most traded', movers.data.active, true)}
        </div>
      )}
      {market.mode === 'live' && <p className="fine">The biggest risers are often very small companies whose prices swing wildly.</p>}
      <section>
        <h2>Popular <Term k="etf">ETFs</Term></h2>
        <div className="rows grid">{funds.map((s) => <SymbolRow key={s} symbol={s} name={names.get(s)} quote={quotes[s]} />)}</div>
      </section>
      {market.mode === 'demo' && assets && (
        <section><h2>All demo companies</h2><div className="rows grid">{assets.filter((a) => a.kind === 'stock').map((a) => <SymbolRow key={a.symbol} symbol={a.symbol} name={a.name} right={<span className="muted">View</span>} />)}</div></section>
      )}
    </>
  )
}
