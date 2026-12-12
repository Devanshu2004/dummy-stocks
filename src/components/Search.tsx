import { useId, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { Link, useNavigate } from 'react-router'
import { useAssets, useMarket } from '../state/market'

export function Search() {
  const { data: assets, error } = useAssets()
  const { market, hasKey, useLive } = useMarket()
  const [text, setText] = useState('')
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const go = useNavigate()
  const id = useId()
  const input = useRef<HTMLInputElement>(null)

  const found = useMemo(() => {
    const q = text.trim().toUpperCase()
    if (!q || !assets) return []
    const score = (s: string, n: string) =>
      s === q ? 0 : s.startsWith(q) ? 1 + s.length / 100 : n.startsWith(q) ? 2 : n.includes(` ${q}`) ? 3 : n.includes(q) ? 4 : 9
    return assets.map((a) => ({ a, r: score(a.symbol, a.name.toUpperCase()) })).filter((x) => x.r < 9)
      .sort((x, y) => x.r - y.r || x.a.name.length - y.a.name.length).slice(0, 8).map((x) => x.a)
  }, [text, assets])

  const pick = (symbol: string) => { setText(''); setOpen(false); input.current?.blur(); void go(`/stocks/${encodeURIComponent(symbol)}`) }
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') { setOpen(false); return }
    if (!found.length) return
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive((i) => (i + 1) % found.length) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((i) => (i - 1 + found.length) % found.length) }
    else if (e.key === 'Enter') { e.preventDefault(); pick((found[active] ?? found[0]!).symbol) }
  }
  const show = open && text.trim() !== ''
  return (
    <div className="search" onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false) }}>
      <input ref={input} type="search" role="combobox" aria-label="Search stocks and ETFs" placeholder="Search stocks and ETFs" autoComplete="off" spellCheck={false}
        aria-expanded={show} aria-controls={id} aria-activedescendant={show && found[active] ? `${id}-${active}` : undefined}
        value={text} onChange={(e) => { setText(e.target.value); setOpen(true); setActive(0) }} onFocus={() => setOpen(true)} onKeyDown={onKey} />
      {show && (
        <ul id={id} role="listbox" className="search-list">
          {found.map((a, i) => (
            <li key={a.symbol} id={`${id}-${i}`} role="option" aria-selected={i === active} tabIndex={-1} onPointerEnter={() => setActive(i)} onClick={() => pick(a.symbol)}>
              <b>{a.symbol}</b><span className="clip">{a.name}</span>{a.kind === 'etf' && <span className="tag">ETF</span>}
            </li>
          ))}
          {!found.length && (market.mode === 'demo' && assets ? (
            <li className="none demo-none">
              <span>The demo only has made-up companies. Real ones, such as NVDA, need real prices.</span>
              {hasKey ? <button type="button" className="quiet" onClick={() => { setOpen(false); useLive() }}>Switch to real prices</button>
                : <Link to="/welcome" onClick={() => { setText(''); setOpen(false) }}>Connect a free key</Link>}
            </li>
          ) : <li className="muted none">{error ?? (assets ? 'Nothing matches. Try a company name or its symbol.' : 'Loading the list…')}</li>)}
        </ul>
      )}
    </div>
  )
}
