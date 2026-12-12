import { Link } from 'react-router'
import type { ReactNode } from 'react'
import type { Quote } from '../../shared/types'
import { price, signedPct } from '../lib/format'

export function Change({ ratio, children }: { ratio: number | null | undefined; children?: ReactNode }) {
  if (ratio === null || ratio === undefined || !Number.isFinite(ratio)) return <span className="muted">–</span>
  const dir = ratio > 0.000005 ? 'up' : ratio < -0.000005 ? 'down' : 'flat'
  return (
    <span className={`change ${dir}`}>
      {dir !== 'flat' && <svg width="9" height="8" viewBox="0 0 9 8" aria-hidden="true"><path d={dir === 'up' ? 'M4.5 0 9 8H0z' : 'M4.5 8 0 0h9z'} fill="currentColor" /></svg>}
      {children ?? signedPct(ratio)}
    </span>
  )
}

export const dayChange = (q: Quote | undefined) => (q?.prevClose ? q.price / q.prevClose - 1 : null)

export function SymbolRow({ symbol, name, quote, spark, right }: { symbol: string; name?: string; quote?: Quote; spark?: ReactNode; right?: ReactNode }) {
  return (
    <Link className="symrow" to={`/stocks/${encodeURIComponent(symbol)}`}>
      <span className="symrow-id"><b>{symbol}</b>{name && <span className="muted clip">{name}</span>}</span>
      {spark}
      <span className="symrow-num">{right ?? <><b>{quote ? price(quote.price) : '–'}</b><Change ratio={dayChange(quote)} /></>}</span>
    </Link>
  )
}

export function Notice({ kind = 'info', children }: { kind?: 'info' | 'error'; children: ReactNode }) {
  return <div className={`notice ${kind}`} role={kind === 'error' ? 'alert' : 'status'}>{children}</div>
}

export function Tabs<T extends string>({ value, options, onChange, label }: { value: T; options: readonly (readonly [T, string])[]; onChange: (v: T) => void; label: string }) {
  return (
    <div className="tabs" role="group" aria-label={label}>
      {options.map(([v, text]) => <button key={v} type="button" aria-pressed={v === value} onClick={() => onChange(v)}>{text}</button>)}
    </div>
  )
}

/** Says which holdings could not be priced, since their value is then only what was paid. */
export function NoPrice({ symbols }: { symbols: string[] }) {
  if (!symbols.length) return null
  return <Notice>There is no price for {symbols.join(', ')} right now, so {symbols.length > 1 ? 'they are' : 'it is'} counted at what you paid.</Notice>
}
