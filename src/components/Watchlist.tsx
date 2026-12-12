import { useMemo } from 'react'
import { useSparks } from '../pages/Home'
import { useWatchlist } from '../state/book'
import { useAssets, useQuotes } from '../state/market'
import { SymbolRow, dayChange } from './bits'
import { Sparkline } from './Chart'

export function Watchlist({ className }: { className?: string }) {
  const { list } = useWatchlist()
  const { data: assets } = useAssets()
  const quotes = useQuotes(list)
  const sparks = useSparks(list)
  const names = useMemo(() => new Map(assets?.map((a) => [a.symbol, a.name])), [assets])
  return (
    <section className={className} aria-label="Watchlist">
      <h2>Watchlist</h2>
      {list.length === 0 ? <p className="muted">Open any stock and choose “Watch” to keep an eye on it here.</p> : (
        <div className="rows tight">{list.map((s) => <SymbolRow key={s} symbol={s} name={names.get(s)} quote={quotes[s]} spark={<Sparkline values={sparks[s] ?? []} width={52} change={dayChange(quotes[s])} />} />)}</div>
      )}
    </section>
  )
}
