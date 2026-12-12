import type { Calendar, Session, Timeframe } from './types'

export const MINUTE = 60_000
export const HOUR = 60 * MINUTE
export const DAY = 24 * HOUR

const ET = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York', hourCycle: 'h23',
  year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
})

function etParts(ms: number) {
  const p: Record<string, number> = {}
  for (const part of ET.formatToParts(ms)) if (part.type !== 'literal') p[part.type] = Number(part.value)
  return p as { year: number; month: number; day: number; hour: number; minute: number; second: number }
}

const pad = (n: number) => String(n).padStart(2, '0')

/** New York calendar date of a moment, as YYYY-MM-DD. */
export function etDate(ms: number): string {
  const p = etParts(ms)
  return `${p.year}-${pad(p.month)}-${pad(p.day)}`
}

/** The moment when New York clocks show `hour:minute` on `date`. */
export function etTime(date: string, hour: number, minute = 0): number {
  const guess = Date.parse(`${date}T${pad(hour)}:${pad(minute)}:00Z`)
  const p = etParts(guess)
  const shown = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second)
  return guess + (guess - shown)
}

export function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10)
}

const weekday = (date: string) => new Date(`${date}T00:00:00Z`).getUTCDay()

function nthWeekday(year: number, month: number, day: number, n: number): string {
  const first = `${year}-${pad(month)}-01`
  return addDays(first, ((day - weekday(first) + 7) % 7) + (n - 1) * 7)
}

function lastMonday(year: number, month: number): string {
  let d = addDays(month === 12 ? `${year + 1}-01-01` : `${year}-${pad(month + 1)}-01`, -1)
  while (weekday(d) !== 1) d = addDays(d, -1)
  return d
}

function easter(year: number): string {
  const a = year % 19, b = Math.floor(year / 100), c = year % 100
  const d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3)
  const h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4
  const l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451)
  const month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1
  return `${year}-${pad(month)}-${pad(day)}`
}

/** One-off closures that no rule predicts. Add new ones here. */
const SPECIAL_CLOSURES = ['2018-12-05', '2025-01-09']

const holidayCache = new Map<number, Set<string>>()

function holidays(year: number): Set<string> {
  const cached = holidayCache.get(year)
  if (cached) return cached
  const observed = (date: string) =>
    weekday(date) === 6 ? addDays(date, -1) : weekday(date) === 0 ? addDays(date, 1) : date
  const set = new Set<string>([
    nthWeekday(year, 1, 1, 3), // Martin Luther King Jr. Day
    nthWeekday(year, 2, 1, 3), // Presidents' Day
    addDays(easter(year), -2), // Good Friday
    lastMonday(year, 5), // Memorial Day
    observed(`${year}-07-04`),
    nthWeekday(year, 9, 1, 1), // Labor Day
    nthWeekday(year, 11, 4, 4), // Thanksgiving
    observed(`${year}-12-25`),
    ...SPECIAL_CLOSURES,
  ])
  // When New Year's Day is a Saturday, the exchange does not close on the Friday before.
  if (weekday(`${year}-01-01`) !== 6) set.add(observed(`${year}-01-01`))
  if (year >= 2022) set.add(observed(`${year}-06-19`))
  holidayCache.set(year, set)
  return set
}

function closesEarly(date: string): boolean {
  const year = Number(date.slice(0, 4))
  return date === addDays(nthWeekday(year, 11, 4, 4), 1) || date.endsWith('-12-24') || date.endsWith('-07-03')
}

const sessionCache = new Map<string, Session | null>()

/** New York Stock Exchange regular hours: 9:30 to 16:00, or 13:00 on half days. */
export const nyse: Calendar = {
  session(date) {
    const cached = sessionCache.get(date)
    if (cached !== undefined) return cached
    const day = weekday(date)
    const shut = day === 0 || day === 6 || holidays(Number(date.slice(0, 4))).has(date)
    const result = shut ? null : { date, open: etTime(date, 9, 30), close: etTime(date, closesEarly(date) ? 13 : 16) }
    sessionCache.set(date, result)
    return result
  },
}

const alwaysOpenCache = new Map<string, Session>()

/** The demo market runs around the clock so it can be tried at any time. */
export const alwaysOpen: Calendar = {
  session(date) {
    let s = alwaysOpenCache.get(date)
    if (!s) alwaysOpenCache.set(date, (s = { date, open: etTime(date, 0), close: etTime(addDays(date, 1), 0) }))
    return s
  },
}

export const TF_MS: Record<Timeframe, number> = { '1m': MINUTE, '5m': 5 * MINUTE, '1h': HOUR, '1d': DAY }

export function isOpenAt(cal: Calendar, ms: number): boolean {
  const s = cal.session(etDate(ms))
  return !!s && ms >= s.open && ms < s.close
}

/** The first session that has not closed yet at `ms`. */
export function currentOrNextSession(cal: Calendar, ms: number): Session {
  let date = etDate(ms)
  for (let i = 0; i < 15; i++, date = addDays(date, 1)) {
    const s = cal.session(date)
    if (s && ms < s.close) return s
  }
  throw new Error('No trading session found in the next 15 days')
}

export function sessionsBetween(cal: Calendar, start: number, end: number): Session[] {
  const out: Session[] = []
  for (let d = etDate(start); ; d = addDays(d, 1)) {
    const s = cal.session(d)
    if (s && s.open > end) break
    if (s && s.close > start) out.push(s)
    if (Date.parse(d) > end + 2 * DAY) break
  }
  return out
}

/** Opening times of a session's bars. A daily bar opens when the session does. */
export function barTimes(s: Session, tf: Timeframe): number[] {
  if (tf === '1d') return [s.open]
  const out: number[] = []
  for (let t = s.open; t < s.close; t += TF_MS[tf]) out.push(t)
  return out
}

/** When the bar that opened at `t` is finished. */
export function barClose(cal: Calendar, t: number, tf: Timeframe): number {
  const s = cal.session(etDate(t))
  if (!s) return t + TF_MS[tf]
  return tf === '1d' ? s.close : Math.min(t + TF_MS[tf], s.close)
}

export function isBarTime(cal: Calendar, t: number, tf: Timeframe): boolean {
  const s = cal.session(etDate(t))
  if (!s) return false
  if (tf === '1d') return t === s.open
  return t >= s.open && t < s.close && (t - s.open) % TF_MS[tf] === 0
}

/** The next `n` bars that have not opened yet at `after`. */
export function nextBars(cal: Calendar, tf: Timeframe, after: number, n: number): number[] {
  const out: number[] = []
  for (let d = etDate(after), guard = 0; out.length < n && guard < 4000; d = addDays(d, 1), guard++) {
    const s = cal.session(d)
    if (!s) continue
    for (const t of barTimes(s, tf)) if (t > after && out.length < n) out.push(t)
  }
  return out
}
