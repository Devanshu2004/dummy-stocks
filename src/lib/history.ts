import { DAY, TF_MS, addDays, barClose, etDate } from '../../shared/calendar'
import type { Bar, Calendar, Quote, Session, Timeframe } from '../../shared/types'

export const RANGES = [['1D', '1D'], ['1W', '1W'], ['1M', '1M'], ['3M', '3M'], ['1Y', '1Y'], ['5Y', '5Y']] as const
export type Range = (typeof RANGES)[number][0]
const DAYS: Record<Exclude<Range, '1D'>, number> = { '1W': 7, '1M': 31, '3M': 92, '1Y': 366, '5Y': 1827 }
export const RANGE_WORDS: Record<Range, string> = { '1D': 'today', '1W': 'past week', '1M': 'past month', '3M': 'past 3 months', '1Y': 'past year', '5Y': 'past 5 years' }

/** Today's session, or the most recent one when the market has not opened yet. */
export function latestSession(cal: Calendar, now: number): Session {
  for (let d = etDate(now), i = 0; i < 15; i++, d = addDays(d, -1)) {
    const s = cal.session(d)
    if (s && s.open <= now) return s
  }
  throw new Error('No recent trading session')
}

export function rangeStart(cal: Calendar, range: Range, now: number): { start: number; tf: Timeframe } {
  if (range === '1D') return { start: latestSession(cal, now).open, tf: '5m' }
  return { start: now - DAYS[range] * DAY, tf: range === '1W' || range === '1M' ? '1h' : '1d' }
}

/** Adds the latest price to the end of a price history, so the chart moves between refreshes. */
export function withLive(cal: Calendar, bars: Bar[], q: Quote | undefined, tf: Timeframe): Bar[] {
  if (!q) return bars
  const s = cal.session(etDate(q.at))
  if (!s || q.at < s.open || q.at > s.close) return bars
  const last = bars[bars.length - 1]
  const t = tf === '1d' ? s.open : s.open + Math.floor((Math.min(q.at, s.close - 1) - s.open) / TF_MS[tf]) * TF_MS[tf]
  if (last && t < last.t) return bars
  if (last && t === last.t) {
    if (q.at >= barClose(cal, t, tf)) return bars
    return [...bars.slice(0, -1), { ...last, c: q.price, h: Math.max(last.h, q.price), l: Math.min(last.l, q.price) }]
  }
  return [...bars, { t, o: q.price, h: q.price, l: q.price, c: q.price, v: 0 }]
}
