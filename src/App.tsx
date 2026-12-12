import { Suspense, lazy, useEffect, useState, type ReactNode } from 'react'
import { Link, NavLink, Route, Routes, useLocation } from 'react-router'
import { ErrorBoundary } from './components/ErrorBoundary'
import { MoneyPanel } from './components/MoneyPanel'
import { Notice } from './components/bits'
import { Search } from './components/Search'
import { Target } from './components/Target'
import { Watchlist } from './components/Watchlist'
import { Home } from './pages/Home'
import { Markets } from './pages/Markets'
import { Portfolio } from './pages/Portfolio'
import { Stock } from './pages/Stock'
import { Welcome } from './pages/Welcome'
import { BookSync } from './state/book'
import { useMarket, useMarketStatus } from './state/market'
import { nextBars } from '../shared/calendar'
import { weekdayTimeET } from './lib/format'

const Research = lazy(() => import('./pages/Research'))

const icon = (d: ReactNode) => <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{d}</svg>
const NAV = [
  ['/', 'Home', icon(<path d="M3 9l7-6 7 6v8h-5v-5H8v5H3z" />)],
  ['/markets', 'Markets', icon(<path d="M5 3v14M5 6h0M3 6h4v6H3zM14 3v14M12 5h4v8h-4z" />)],
  ['/portfolio', 'Portfolio', icon(<path d="M10 2.5a7.5 7.5 0 1 0 7.5 7.5H10zM13 2.5A7.5 7.5 0 0 1 17.5 7H13z" />)],
  ['/research', 'Research', icon(<path d="M3 13l4-5 3 3 3-5M13 6h0M13 13l1.5-2M16 8.5l1-1.5M3 17h14" />)],
] as const

/** Gives each page its own name in browser tabs and history. */
function titleOf(path: string): string {
  const [, first = '', second = '', third = ''] = path.split('/')
  const page = first === 'stocks' && second ? second.toUpperCase() : first === 'research' && third ? `${third}, Research` : first && first[0]!.toUpperCase() + first.slice(1)
  return page ? `${page} | Dummy Stocks` : 'Dummy Stocks'
}

export function App() {
  const { market } = useMarket()
  const { open, error } = useMarketStatus()
  const [panel, setPanel] = useState(false)
  const { pathname } = useLocation()
  useEffect(() => { window.scrollTo(0, 0); document.title = titleOf(pathname) }, [pathname])
  const demo = market.mode === 'demo'

  return (
    <>
      <a className="skip" href="#main">Skip to content</a>
      {demo && <div className="demo-bar" aria-hidden="true" />}
      <div className="shell">
      <div className="rail">
        <Link className="brand" to="/"><Target size={28} /><span>Dummy Stocks</span></Link>
        <nav aria-label="Main">
          {NAV.map(([to, label, svg]) => <NavLink key={to} to={to} end={to === '/'}>{svg}<span>{label}</span></NavLink>)}
        </nav>
        <Watchlist key={`watch-${market.mode}`} className="rail-watch" />
      </div>
      <header className="top">
        <Search />
        {demo
          ? <p className="status">Demo<span className="wide-only">: made-up companies</span>, simulated prices. <Link to="/welcome">Use real prices</Link></p>
          : open !== null && <p className={`status ${open ? 'open' : ''}`}>{open ? 'Market open' : `Closed, opens ${weekdayTimeET(nextBars(market.calendar, '1d', Date.now(), 1)[0]!)}`}</p>}
        <button type="button" className="profile" onClick={() => setPanel(true)} aria-label="Imaginary money and settings">
          <svg width="20" height="20" viewBox="0 0 22 22" aria-hidden="true"><circle cx="11" cy="7.5" r="4" fill="none" stroke="currentColor" strokeWidth="2" /><path d="M3 20c.6-4.4 3.8-6.5 8-6.5s7.4 2.1 8 6.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /></svg>
        </button>
      </header>
      <BookSync key={`sync-${market.mode}`} />
      <main id="main" key={market.mode}>
        {error && <Notice kind="error">{error} Prices shown may be out of date.</Notice>}
        <ErrorBoundary key={pathname}>
        <Suspense fallback={<p className="muted">Loading…</p>}>
          <Routes>
            <Route path="/" element={<Home onMoney={() => setPanel(true)} />} />
            <Route path="/welcome" element={<Welcome />} />
            <Route path="/markets" element={<Markets />} />
            <Route path="/stocks/:symbol" element={<Stock />} />
            <Route path="/portfolio" element={<Portfolio />} />
            <Route path="/research/*" element={<Research />} />
            <Route path="*" element={<section><h1>This page does not exist</h1><p><Link to="/">Go to Home</Link></p></section>} />
          </Routes>
        </Suspense>
        </ErrorBoundary>
      </main>
      <footer>
        <p>Imaginary money for learning. Not investment advice, and no real trades are made.</p>
        <p>Charts by <a href="https://www.tradingview.com/" target="_blank" rel="noreferrer">TradingView</a>.{!demo && <> Prices from Alpaca, IEX exchange only.</>}</p>
      </footer>
      </div>
      {panel && <MoneyPanel onClose={() => setPanel(false)} />}
    </>
  )
}
