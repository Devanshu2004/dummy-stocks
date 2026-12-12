import type { MarketData } from '../types'
import { MINUTE, currentOrNextSession } from '../calendar'
import type { Order } from './ledger'

export interface Fill { orderId: string; price: number; t: number }

/**
 * Finds the opening price for orders that were waiting for the market.
 * It reads price history, so it works even if the site was closed at the time.
 */
export async function findFills(market: MarketData, orders: Order[], now: number): Promise<Fill[]> {
  const out: Fill[] = []
  for (const o of orders) {
    if (o.status !== 'waiting') continue
    // A thinly traded symbol may not trade on the first day, so look through later sessions too.
    for (let from = o.placedAt, i = 0; i < 10; i++) {
      const s = currentOrNextSession(market.calendar, from)
      if (s.open > now) break
      const start = Math.max(s.open, o.placedAt)
      const bars = (await market.bars([o.symbol], '1m', start, Math.min(now, s.close - 1), 'raw'))[o.symbol] ?? []
      const first = bars[0]
      if (first) { out.push({ orderId: o.id, price: first.o, t: Math.max(first.t, o.placedAt) }); break }
      from = s.close + MINUTE
      if (from > now) break
    }
  }
  return out
}
