import type { Bar, Quote } from '../types'
import { MICRO, position, type Entry, type Position } from './ledger'

export function valueOf(p: Position, price: (symbol: string) => number | undefined): { totalCents: number; missing: string[] } {
  const missing: string[] = []
  let totalCents = p.cashCents
  for (const h of p.holdings.values()) {
    const px = price(h.symbol)
    if (px === undefined) { missing.push(h.symbol); totalCents += h.costCents } else totalCents += Math.round((h.micro / MICRO) * px * 100)
  }
  return { totalCents, missing }
}

export interface Point { t: number; cents: number }

/** Portfolio value over time, rebuilt from the ledger and raw price history. */
export function valueHistory(ledger: Entry[], bars: Record<string, Bar[]>, times: number[], closeOf: (t: number) => number): Point[] {
  const next: Record<string, number> = {}
  const last: Record<string, number> = {}
  return times.map((t) => {
    const at = closeOf(t)
    for (const [s, list] of Object.entries(bars)) {
      let i = next[s] ?? 0
      while (i < list.length && list[i]!.t <= t) last[s] = list[i++]!.c
      next[s] = i
    }
    return { t, cents: valueOf(position(ledger, at), (s) => last[s]).totalCents }
  })
}

export interface Risk { volatility: number; worstFall: number; beta: number | null; days: number; topSymbol: string | null; topShare: number; cashShare: number }

/**
 * How the portfolio you hold right now would have moved over the past year.
 * Splits are already removed from the bars passed in.
 */
export function riskOf(p: Position, quotes: Record<string, Quote>, daily: Record<string, Bar[]>, market: Bar[]): Risk | null {
  const held = [...p.holdings.values()]
  const { totalCents } = valueOf(p, (s) => quotes[s]?.price)
  if (totalCents <= 0) return null
  const weight = (micro: number, s: string) => ((micro / MICRO) * (quotes[s]?.price ?? 0) * 100) / totalCents
  const shares = held.map((h) => ({ s: h.symbol, w: weight(h.micro, h.symbol) })).sort((a, b) => b.w - a.w)
  const maps = new Map(held.map((h) => [h.symbol, new Map((daily[h.symbol] ?? []).map((b) => [b.t, b.c]))]))
  const days = market.map((b) => b.t).filter((t) => held.every((h) => maps.get(h.symbol)!.has(t)))
  const mkt = new Map(market.map((b) => [b.t, b.c]))
  const mine: number[] = [], theirs: number[] = []
  for (let i = 1; i < days.length; i++) {
    const a = days[i - 1]!, b = days[i]!
    mine.push(shares.reduce((sum, { s, w }) => sum + w * (maps.get(s)!.get(b)! / maps.get(s)!.get(a)! - 1), 0))
    theirs.push(mkt.get(b)! / mkt.get(a)! - 1)
  }
  const mean = (x: number[]) => x.reduce((a, b) => a + b, 0) / x.length
  let volatility = 0, beta: number | null = null, worstFall = 0
  if (mine.length >= 20) {
    const m = mean(mine), k = mean(theirs)
    volatility = Math.sqrt(mine.reduce((a, x) => a + (x - m) ** 2, 0) / (mine.length - 1))
    const varK = theirs.reduce((a, x) => a + (x - k) ** 2, 0)
    beta = varK > 0 ? mine.reduce((a, x, i) => a + (x - m) * (theirs[i]! - k), 0) / varK : null
    let level = 1, peak = 1
    for (const r of mine) { level *= 1 + r; peak = Math.max(peak, level); worstFall = Math.min(worstFall, level / peak - 1) }
  }
  return { volatility, worstFall, beta, days: mine.length, topSymbol: shares[0]?.s ?? null, topShare: shares[0]?.w ?? 0, cashShare: p.cashCents / totalCents }
}
