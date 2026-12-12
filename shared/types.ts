/** All times are milliseconds since 1970 in UTC. Bars are labelled by the time they open. */
export type Timeframe = '1m' | '5m' | '1h' | '1d'
export const TIMEFRAMES: Timeframe[] = ['1m', '5m', '1h', '1d']

export interface Bar { t: number; o: number; h: number; l: number; c: number; v: number }

export interface Asset { symbol: string; name: string; kind: 'stock' | 'etf' }

export interface Quote {
  symbol: string
  price: number
  /** Time of the trade behind `price`. */
  at: number
  prevClose: number | null
  open: number | null
  high: number | null
  low: number | null
  volume: number | null
  /** A trade made before the open or after the close. `price` itself only covers regular hours. */
  extended?: { price: number; at: number; when: 'before' | 'after' }
}

export interface NewsItem { id: string; headline: string; source: string; url: string; at: number; symbols: string[] }
export interface Mover { symbol: string; price: number | null; changePct: number | null; volume: number | null }
export interface Movers { gainers: Mover[]; losers: Mover[]; active: Mover[] }

export type CorporateAction =
  | { id: string; type: 'split'; symbol: string; exDate: string; ratio: number }
  | { id: string; type: 'dividend'; symbol: string; exDate: string; perShare: number }

export interface Session { date: string; open: number; close: number }

export interface Calendar {
  /** The trading session on a New York date (YYYY-MM-DD), or null when closed all day. */
  session(date: string): Session | null
}

/** raw = prices as they traded. split = older prices rescaled so a split leaves no jump. */
export type Adjust = 'raw' | 'split'

export interface MarketData {
  mode: 'demo' | 'live'
  calendar: Calendar
  assets(): Promise<Asset[]>
  quotes(symbols: string[]): Promise<Record<string, Quote>>
  bars(symbols: string[], tf: Timeframe, start: number, end: number, adjust?: Adjust): Promise<Record<string, Bar[]>>
  isOpen(): Promise<boolean>
  news(symbols: string[], limit?: number): Promise<NewsItem[]>
  movers(): Promise<Movers>
  actions(symbols: string[], fromDate: string, toDate: string): Promise<CorporateAction[]>
}

/** Whether text has the shape of a stock symbol, such as NVDA or BRK.B. It may still not exist. */
export const isSymbol = (s: unknown): s is string => typeof s === 'string' && /^[A-Z][A-Z0-9]{0,9}([.\-/][A-Z0-9]{1,6})?$/.test(s)
