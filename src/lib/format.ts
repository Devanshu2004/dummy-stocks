import { MICRO } from '../../shared/trading/ledger'

const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' })
const whole = new Intl.NumberFormat('en-US')
const compact = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 })
const share = new Intl.NumberFormat('en-US', { maximumFractionDigits: 6 })

export const money = (cents: number) => usd.format(cents / 100)
export const price = (p: number) =>
  p < 1 ? `$${p.toFixed(4)}` : usd.format(p)
export const signedMoney = (cents: number) => (cents > 0 ? '+' : cents < 0 ? '−' : '') + usd.format(Math.abs(cents) / 100)
export const signedPct = (ratio: number, digits = 2) =>
  `${ratio > 0 ? '+' : ratio < 0 ? '−' : ''}${Math.abs(ratio * 100).toFixed(digits)}%`
export const pct = (ratio: number, digits = 1) => `${(ratio * 100).toFixed(digits)}%`
export const shares = (micro: number) => share.format(micro / MICRO)
export const count = (n: number) => (n >= 100_000 ? compact.format(n) : whole.format(Math.round(n)))

const et = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', ...o })
const fTime = et({ hour: 'numeric', minute: '2-digit', second: '2-digit' })
const fShort = et({ hour: 'numeric', minute: '2-digit' })
const fDate = et({ month: 'short', day: 'numeric', year: 'numeric' })
const fBoth = et({ month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
const fOpens = et({ weekday: 'short', hour: 'numeric', minute: '2-digit' })
/** Such as "Mon 9:30 AM ET". */
export const weekdayTimeET = (ms: number) => `${fOpens.format(ms).replace(',', '')} ET`
export const timeET = (ms: number) => `${fTime.format(ms)} ET`
export const shortTimeET = (ms: number) => `${fShort.format(ms)} ET`
export const dateET = (ms: number) => fDate.format(ms)
export const dateTimeET = (ms: number) => `${fBoth.format(ms)} ET`

/** Reads "5,000.50" or "$5000" as whole units of 1/scale. Returns null when it is not a plain positive number. */
export function parseAmount(text: string, scale: number): number | null {
  const clean = text.replace(/[$,\s]/g, '')
  if (!/^(\d+\.?\d*|\.\d+)$/.test(clean)) return null
  const n = Math.round(Number(clean) * scale)
  return Number.isSafeInteger(n) && n > 0 ? n : null
}
