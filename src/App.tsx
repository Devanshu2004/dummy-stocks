import { Suspense, lazy, useEffect, useState } from 'react'
import { Link, NavLink, Route, Routes, useLocation } from 'react-router'
import { MoneyPanel } from './components/MoneyPanel'
import { Notice } from './components/bits'
import { Search } from './components/Search'
import { Target } from './components/Target'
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

export function App() {
  const { market } = useMarket()
  const { open, error } = useMarketStatus()
  const [panel, setPanel] = useState(false)
  const { pathname } = useLocation()
  useEffect(() => { window.scrollTo(0, 0) }, [pathname])
  const demo = market.mode === 'demo'

  return (
    <>
      <a className="skip" href="#main">Skip to content</a>
      {demo && (
        <div className="demo-bar">
          <p>Demo market: made-up companies, simulated prices, open all day. <Link to="/welcome">Use real prices</Link></p>
        </div>
      )}
      <header className="top">
        <Link className="brand" to="/"><Target size={30} /><span>Dummy Stocks</span></Link>
        <Search />
        <nav aria-label="Main">
          <NavLink to="/" end>Home</NavLink>
          <NavLink to="/markets">Markets</NavLink>
          <NavLink to="/portfolio">Portfolio</NavLink>
          <NavLink to="/research">Research</NavLink>
        </nav>
        {!demo && open !== null && <span className={`status ${open ? 'open' : ''}`}>{open ? 'Market open' : `Closed, opens ${weekdayTimeET(nextBars(market.calendar, '1d', Date.now(), 1)[0]!)}`}</span>}
        <button type="button" className="profile" onClick={() => setPanel(true)} aria-label="Imaginary money and settings">
          <svg width="22" height="22" viewBox="0 0 22 22" aria-hidden="true"><circle cx="11" cy="7.5" r="4" fill="none" stroke="currentColor" strokeWidth="2" /><path d="M3 20c.6-4.4 3.8-6.5 8-6.5s7.400 2.100 8 6.500" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /></svg>
        </button>
      </header>
      <BookSync key={`sync-${market.mode}`} />
      <main id="main" key={market.mode}>
        {error && <Notice kind="error">{error} Prices shown may be out of date.</Notice>}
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
      </main>
      <footer>
        <p>Imaginary money for learning. Not investment advice, and no real trades are made.</p>
        <p>Charts by <a href="https://www.tradingview.com/" target="_blank" rel="noreferrer">TradingView</a>.{!demo && <> Prices from Alpaca, IEX exchange only.</>}</p>
      </footer>
      {panel && <MoneyPanel onClose={() => setPanel(false)} />}
    </>
  )
}
