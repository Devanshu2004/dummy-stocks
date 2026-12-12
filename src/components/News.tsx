import { dateTimeET } from '../lib/format'
import { useLoad, useMarket } from '../state/market'

export function NewsList({ symbols, title }: { symbols: string[]; title: string }) {
  const { market } = useMarket()
  const { data, error } = useLoad(`news:${symbols.join()}`, () => market.news(symbols.slice(0, 20)), 600_000)
  if (market.mode === 'demo') return null
  return (
    <section>
      <h2>{title}</h2>
      {error && <p className="muted">News could not be loaded. {error}</p>}
      {data?.length === 0 && <p className="muted">No recent news.</p>}
      <ul className="news">
        {data?.map((n) => <li key={n.id}><a href={n.url} target="_blank" rel="noreferrer">{n.headline}</a><span className="muted">{n.source}, {dateTimeET(n.at)}</span></li>)}
      </ul>
    </section>
  )
}
