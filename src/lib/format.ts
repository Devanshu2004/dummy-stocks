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

export type Amount = { value: number } | { error: string; /** True while the text could still become a good amount. */ unfinished?: boolean }

/** Reads "5,000.50" or "$5000" as whole cents, or "0.25" as millionths of a share. Says what is wrong otherwise. */
export function readAmount(text: string, unit: 'dollars' | 'shares'): Amount {
  const t = text.trim().replace(/^\$\s*/, '')
  const example = unit === 'dollars' ? '5,000' : '2.5'
  if (!t) return { error: `Enter an amount, such as ${example}.`, unfinished: true }
  if (/^[-−]\s*\$?[\d.,]+$/.test(t)) return { error: 'Enter an amount above zero.' }
  if (!/^[\d,]*\.?\d*$/.test(t) || !/\d/.test(t)) return { error: `Use numbers only, such as ${example}.`, unfinished: t === '.' }
  const [whole = '', decimals = ''] = t.split('.')
  if (whole.includes(',') && !/^\d{1,3}(,\d{3})+$/.test(whole)) return { error: 'Check the commas. Use them only for thousands, as in 5,000, and a dot for decimals, as in 1.5.', unfinished: /^\d{1,3}(,\d{3})*,\d{0,2}$/.test(t) }
  const places = unit === 'dollars' ? 2 : 6
  if (decimals.length > places) return { error: unit === 'dollars' ? 'Use at most two decimals for dollars.' : 'Use at most six decimals for shares.' }
  const value = Math.round(Number(t.replace(/,/g, '')) * 10 ** places)
  if (value === 0) return { error: 'Enter an amount above zero.', unfinished: true }
  return Number.isSafeInteger(value) ? { value } : { error: 'That amount is too large.' }
}
