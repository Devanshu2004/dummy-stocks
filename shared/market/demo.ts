import type { Asset, Bar, MarketData, Mover, Quote, Timeframe } from '../types'
import { alwaysOpen, barClose, barTimes, etDate, sessionsBetween } from '../calendar'

/**
 * A made-up market. Prices come from a formula of the symbol and the time, so every
 * visitor and the server see the same price at the same moment without storing anything.
 * Symbols have six letters because real US tickers have at most five.
 */
interface DemoCompany extends Asset { base: number; vol: number; drift: number; beta: number }

const C = (symbol: string, name: string, base: number, vol: number, drift: number, beta: number, kind: Asset['kind'] = 'stock'): DemoCompany =>
  ({ symbol, name, base, vol, drift, beta, kind })

const COMPANIES: DemoCompany[] = [
  C('MARKET', 'Whole Demo Market ETF', 412, 0.02, 0.07, 1, 'etf'),
  C('TEKETF', 'Demo Technology ETF', 268, 0.09, 0.1, 1.25, 'etf'),
  C('BONDLY', 'Demo Steady Bond ETF', 84, 0.03, 0.03, 0.08, 'etf'),
  C('GREENE', 'Demo Clean Energy ETF', 47, 0.18, 0.02, 1.1, 'etf'),
  C('ORBITL', 'Orbital Parcel Co.', 182, 0.34, 0.12, 1.4),
  C('NOVALT', 'Novalight Chips', 126, 0.42, 0.2, 1.7),
  C('PINECO', 'Pinecone Devices', 231, 0.2, 0.1, 1.1),
  C('LOAVES', 'Daily Loaf Bakeries', 38, 0.16, 0.04, 0.6),
  C('VOLTIC', 'Voltaic Motors', 94, 0.52, 0.05, 1.8),
  C('HARBOR', 'Harbor & Main Bank', 61, 0.2, 0.05, 0.95),
  C('MEDLRK', 'Medlark Health', 147, 0.22, 0.06, 0.7),
  C('SKYEWY', 'Skye Regional Air', 29, 0.38, -0.02, 1.3),
  C('CLAYWK', 'Clayworks Homes', 73, 0.24, 0.03, 0.9),
  C('TIDEPW', 'Tidewater Power', 55, 0.12, 0.03, 0.4),
  C('GAMERS', 'Second Player Games', 18, 0.5, 0.0, 1.5),
  C('ROOTFD', 'Rootstock Foods', 102, 0.14, 0.05, 0.5),
]
const bySymbol = new Map(COMPANIES.map((c) => [c.symbol, c]))

export const isDemoSymbol = (s: string) => bySymbol.has(s)

const EPOCH = Date.UTC(2020, 0, 1)
const YEAR = 365.25 * 86_400_000

function hash(seed: number, n: number): number {
  let h = (seed ^ Math.imul(n | 0, 0x9e3779b1)) | 0
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b)
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}

const seedOf = (symbol: string) => [...symbol].reduce((a, ch) => Math.imul(a, 31) + ch.charCodeAt(0), 7) | 0

/** Smooth noise at many speeds, scaled so short moves are smaller than long ones, like real prices. */
function walk(seed: number, t: number): number {
  let sum = 0
  for (let k = 0, period = 2 * YEAR; k < 23; k++, period /= 2) {
    const x = (t - EPOCH) / period
    const i = Math.floor(x), f = x - i
    const s = f * f * (3 - 2 * f)
    const a = hash(seed + k * 7919, i), b = hash(seed + k * 7919, i + 1)
    sum += (a + (b - a) * s - 0.5) * 2 * Math.sqrt(period / YEAR)
  }
  return sum * 0.62
}

const MARKET_SEED = seedOf('demo-market')
const MARKET_VOL = 0.17

export function demoPrice(symbol: string, t: number): number {
  const c = bySymbol.get(symbol)
  if (!c) throw new Error(`Unknown demo symbol ${symbol}`)
  const q = Math.floor(t / 2000) * 2000
  const years = (q - EPOCH) / YEAR
  const log = c.drift * Math.max(0, years - 5) + c.beta * MARKET_VOL * walk(MARKET_SEED, q) + c.vol * walk(seedOf(symbol), q)
  return Math.max(0.01, Math.round(c.base * Math.exp(log) * 100) / 100)
}

function demoBar(symbol: string, t: number, end: number): Bar {
  const n = 8
  const o = demoPrice(symbol, t), c = demoPrice(symbol, end - 1)
  let h = Math.max(o, c), l = Math.min(o, c)
  for (let i = 1; i < n; i++) {
    const p = demoPrice(symbol, t + ((end - t) * i) / n)
    if (p > h) h = p
    if (p < l) l = p
  }
  const minutes = (end - t) / 60_000
  const v = Math.round((400 + 1600 * hash(seedOf(symbol) + 17, Math.floor(t / 60_000))) * minutes)
  return { t, o, h, l, c, v }
}

export class DemoMarket implements MarketData {
  mode = 'demo' as const
  calendar = alwaysOpen
  private now: () => number
  constructor(now: () => number = Date.now) { this.now = now }

  async assets(): Promise<Asset[]> {
    return COMPANIES.map(({ symbol, name, kind }) => ({ symbol, name, kind }))
  }

  async isOpen() { return true }
  async news() { return [] }
  async actions() { return [] }

  async quotes(symbols: string[]): Promise<Record<string, Quote>> {
    const now = this.now()
    const today = this.calendar.session(etDate(now))!
    const out: Record<string, Quote> = {}
    for (const symbol of symbols) {
      if (!bySymbol.has(symbol)) continue
      const day = demoBar(symbol, today.open, now + 1)
      const price = demoPrice(symbol, now)
      out[symbol] = {
        symbol, price, at: Math.floor(now / 2000) * 2000, prevClose: demoPrice(symbol, today.open - 1),
        open: day.o, high: Math.max(day.h, price), low: Math.min(day.l, price), volume: day.v,
      }
    }
    return out
  }

  async bars(symbols: string[], tf: Timeframe, start: number, end: number): Promise<Record<string, Bar[]>> {
    const now = this.now()
    const out: Record<string, Bar[]> = {}
    const times: [number, number][] = []
    for (const s of sessionsBetween(this.calendar, start, Math.min(end, now))) {
      for (const t of barTimes(s, tf)) {
        if (t >= start && t <= end && t <= now) times.push([t, Math.min(barClose(this.calendar, t, tf), now + 1)])
      }
    }
    for (const symbol of symbols) if (bySymbol.has(symbol)) out[symbol] = times.map(([t, e]) => demoBar(symbol, t, e))
    return out
  }

  async movers() {
    const quotes = await this.quotes(COMPANIES.map((c) => c.symbol))
    const rows: Mover[] = COMPANIES.filter((c) => c.kind === 'stock').map((c) => {
      const q = quotes[c.symbol]!
      return { symbol: c.symbol, price: q.price, changePct: (q.price / q.prevClose! - 1) * 100, volume: q.volume }
    })
    const sorted = [...rows].sort((a, b) => b.changePct! - a.changePct!)
    return {
      gainers: sorted.filter((m) => m.changePct! > 0).slice(0, 5),
      losers: sorted.filter((m) => m.changePct! < 0).reverse().slice(0, 5),
      active: [...rows].sort((a, b) => b.volume! - a.volume!).slice(0, 5),
    }
  }
}

