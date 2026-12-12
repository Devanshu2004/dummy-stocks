import { isSymbol } from '../types'
import type { Adjust, Asset, Bar, CorporateAction, MarketData, Movers, NewsItem, Quote, Timeframe } from '../types'
import { DAY, HOUR, TF_MS, etDate, isBarTime, nyse } from '../calendar'

const DATA = 'https://data.alpaca.markets'
const PAPER = 'https://paper-api.alpaca.markets'
const FEED = 'iex'

export class MarketError extends Error {
  status: number
  constructor(message: string, status: number) { super(message); this.status = status }
}

export interface AlpacaKey { id: string; secret: string }

const ALPACA_TF: Record<Timeframe, string> = { '1m': '1Min', '5m': '5Min', '1h': '30Min', '1d': '1Day' }

interface RawBar { t: string; o: number; h: number; l: number; c: number; v: number }

/** Turns Alpaca's bars into regular-hours bars labelled the way this site labels them. */
export function tidyBars(raw: RawBar[], tf: Timeframe): Bar[] {
  const out: Bar[] = []
  for (const r of raw) {
    let t = Date.parse(r.t)
    if (tf === '1d') {
      const s = nyse.session(etDate(t + 12 * HOUR))
      if (!s) continue
      t = s.open
    } else {
      const s = nyse.session(etDate(t))
      if (!s || t < s.open || t >= s.close) continue
      if (tf === '1h') t = s.open + Math.floor((t - s.open) / HOUR) * HOUR
      if (!isBarTime(nyse, t, tf)) continue
    }
    const last = out[out.length - 1]
    if (last && last.t === t) {
      last.h = Math.max(last.h, r.h); last.l = Math.min(last.l, r.l); last.c = r.c; last.v += r.v
    } else out.push({ t, o: r.o, h: r.h, l: r.l, c: r.c, v: r.v })
  }
  return out
}

export interface RawDay { t: string; o: number; h: number; l: number; c: number; v: number }
export interface RawSnapshot { latestTrade?: { t: string; p: number }; dailyBar?: RawDay; prevDailyBar?: RawDay }

/**
 * Keeps regular-hours prices apart from trades before the open and after the close,
 * so the price, the chart and the portfolio always agree.
 */
export function tidyQuote(symbol: string, s: RawSnapshot | null): Quote | null {
  if (!s?.latestTrade) return null
  const trade = { price: s.latestTrade.p, at: Date.parse(s.latestTrade.t) }
  const sessionOf = (d: RawDay | undefined) => (d ? nyse.session(etDate(Date.parse(d.t) + 12 * HOUR)) : null)
  const today = nyse.session(etDate(trade.at))
  // Early in the morning the newest daily bar can already be today's, before regular trading has begun.
  const begun = (d: RawDay | undefined) => { const x = sessionOf(d); return !!x && x.open <= trade.at }
  const day = begun(s.dailyBar) ? s.dailyBar : begun(s.prevDailyBar) ? s.prevDailyBar : undefined
  const facts = { symbol, prevClose: day === s.dailyBar ? s.prevDailyBar?.c ?? null : null, open: day?.o ?? null, high: day?.h ?? null, low: day?.l ?? null, volume: day?.v ?? null }
  const regular = !!today && trade.at >= today.open && trade.at < today.close
  if (regular || !day) return { ...facts, ...trade }
  return { ...facts, price: day.c, at: sessionOf(day)!.close, extended: { ...trade, when: today && trade.at < today.open ? 'before' : 'after' } }
}

const looksLikeEtf = (name: string) => /\b(ETF|ETN|Exchange[- ]Traded|SPDR|iShares|ProShares|Direxion|QQQ Trust)\b/i.test(name)

/** Reads prices from Alpaca. It never places orders: every call here is a GET. */
export class AlpacaMarket implements MarketData {
  mode = 'live' as const
  calendar = nyse
  private key: AlpacaKey
  private assetsCache: Promise<Asset[]> | null = null
  private clockCache: { at: number; open: boolean } | null = null

  /** Symbols Alpaca refused. One of them in a request makes the whole request fail, so they are left out. */
  private refused = new Set<string>()

  constructor(key: AlpacaKey) { this.key = key }

  private usable = (symbols: string[]) => symbols.filter((s) => isSymbol(s) && !this.refused.has(s))

  private async snapshots(symbols: string[]): Promise<Record<string, RawSnapshot | null>> {
    if (!symbols.length) return {}
    try { return await this.get(DATA, '/v2/stocks/snapshots', { symbols: symbols.join(','), feed: FEED }) } catch (e) {
      if (!(e instanceof MarketError) || e.status !== 400) throw e
      if (symbols.length === 1) { this.refused.add(symbols[0]!); return {} }
      const half = Math.ceil(symbols.length / 2)
      return { ...(await this.snapshots(symbols.slice(0, half))), ...(await this.snapshots(symbols.slice(half))) }
    }
  }

  private async get<T>(base: string, path: string, params: Record<string, string | number | undefined> = {}): Promise<T> {
    const url = new URL(base + path)
    for (const [k, v] of Object.entries(params)) if (v !== undefined) url.searchParams.set(k, String(v))
    let res: Response
    try {
      res = await fetch(url, { headers: { 'APCA-API-KEY-ID': this.key.id, 'APCA-API-SECRET-KEY': this.key.secret } })
    } catch {
      throw new MarketError('Could not reach Alpaca. Check your connection.', 0)
    }
    if (res.ok) return res.json() as Promise<T>
    if (res.status === 401) throw new MarketError('Alpaca did not accept this key.', 401)
    if (res.status === 403) throw new MarketError('This Alpaca account does not include that data.', 403)
    if (res.status === 429) throw new MarketError('Too many requests to Alpaca. Wait a minute and try again.', 429)
    throw new MarketError(`Alpaca returned an error (${res.status}).`, res.status)
  }

  assets(): Promise<Asset[]> {
    this.assetsCache ??= this.get<{ symbol: string; name: string; tradable: boolean; exchange: string }[]>(
      PAPER, '/v2/assets', { status: 'active', asset_class: 'us_equity' },
    ).then((rows) =>
      rows.filter((a) => a.tradable && a.exchange !== 'OTC')
        .map((a): Asset => ({ symbol: a.symbol, name: a.name.replace(/ (Common Stock|Ordinary Shares)$/i, ''), kind: looksLikeEtf(a.name) ? 'etf' : 'stock' })),
    ).catch((e) => { this.assetsCache = null; throw e })
    return this.assetsCache
  }

  async isOpen(): Promise<boolean> {
    if (this.clockCache && Date.now() - this.clockCache.at < 30_000) return this.clockCache.open
    const c = await this.get<{ is_open: boolean }>(PAPER, '/v2/clock')
    this.clockCache = { at: Date.now(), open: c.is_open }
    return c.is_open
  }

  async quotes(wanted: string[]): Promise<Record<string, Quote>> {
    const symbols = this.usable(wanted)
    const out: Record<string, Quote> = {}
    for (let i = 0; i < symbols.length; i += 100) {
      const raw = await this.snapshots(symbols.slice(i, i + 100))
      for (const [symbol, s] of Object.entries(raw)) {
        const q = tidyQuote(symbol, s)
        if (q) out[symbol] = q
      }
    }
    return out
  }

  async bars(wanted: string[], tf: Timeframe, start: number, end: number, adjust: Adjust = 'split'): Promise<Record<string, Bar[]>> {
    const symbols = this.usable(wanted)
    if (!symbols.length) return {}
    try { return await this.loadBars(symbols, tf, start, end, adjust) } catch (e) {
      if (!(e instanceof MarketError) || e.status !== 400) throw e
      // Asking for prices finds out which symbol was refused. If none was, the fault is something else.
      await this.quotes(symbols)
      const rest = this.usable(symbols)
      if (rest.length === symbols.length) throw e
      return rest.length ? this.loadBars(rest, tf, start, end, adjust) : {}
    }
  }

  private async loadBars(symbols: string[], tf: Timeframe, start: number, end: number, adjust: Adjust): Promise<Record<string, Bar[]>> {
    const raw: Record<string, RawBar[]> = {}
    let page: string | undefined
    // Daily bars are stamped at midnight, before the session opens, so start a day earlier and trim below.
    const from = tf === '1d' ? start - DAY : start - TF_MS[tf]
    do {
      const r = await this.get<{ bars: Record<string, RawBar[]> | null; next_page_token: string | null }>(DATA, '/v2/stocks/bars', {
        symbols: symbols.join(','), timeframe: ALPACA_TF[tf], start: new Date(from).toISOString(), end: new Date(end).toISOString(),
        limit: 10_000, adjustment: adjust, feed: FEED, sort: 'asc', page_token: page,
      })
      for (const [s, list] of Object.entries(r.bars ?? {})) (raw[s] ??= []).push(...list)
      page = r.next_page_token ?? undefined
    } while (page)
    const out: Record<string, Bar[]> = {}
    for (const s of symbols) out[s] = tidyBars(raw[s] ?? [], tf).filter((b) => b.t >= start && b.t <= end)
    return out
  }

  async news(wanted: string[], limit = 8): Promise<NewsItem[]> {
    const symbols = this.usable(wanted)
    if (wanted.length && !symbols.length) return []
    const r = await this.get<{ news: { id: number; headline: string; source: string; url: string; created_at: string; symbols: string[] }[] }>(
      DATA, '/v1beta1/news', { symbols: symbols.length ? symbols.join(',') : undefined, limit, sort: 'desc' })
    return r.news.filter((n) => /^https:\/\//.test(n.url)).map((n) => ({
      id: String(n.id), headline: n.headline, source: n.source, url: n.url, at: Date.parse(n.created_at), symbols: n.symbols,
    }))
  }

  async movers(): Promise<Movers> {
    type M = { symbol: string; price: number; percent_change: number }
    const [m, a] = await Promise.all([
      this.get<{ gainers: M[]; losers: M[] }>(DATA, '/v1beta1/screener/stocks/movers', { top: 10 }),
      this.get<{ most_actives: { symbol: string; volume: number }[] }>(DATA, '/v1beta1/screener/stocks/most-actives', { top: 10, by: 'volume' }),
    ])
    const row = (x: M) => ({ symbol: x.symbol, price: x.price, changePct: x.percent_change, volume: null })
    return {
      gainers: m.gainers.map(row), losers: m.losers.map(row),
      active: a.most_actives.map((x) => ({ symbol: x.symbol, price: null, changePct: null, volume: x.volume })),
    }
  }

  async actions(wanted: string[], fromDate: string, toDate: string): Promise<CorporateAction[]> {
    const symbols = this.usable(wanted)
    if (!symbols.length) return []
    type Split = { id?: string; symbol: string; new_rate: number; old_rate: number; ex_date: string }
    type Div = { id?: string; symbol: string; rate: number; ex_date: string }
    const out: CorporateAction[] = []
    let page: string | undefined
    do {
      const r = await this.get<{ corporate_actions: { forward_splits?: Split[]; reverse_splits?: Split[]; cash_dividends?: Div[] }; next_page_token: string | null }>(
        DATA, '/v1/corporate-actions', {
          symbols: symbols.join(','), types: 'forward_split,reverse_split,cash_dividend', start: fromDate, end: toDate, limit: 1000, page_token: page,
        })
      const c = r.corporate_actions
      for (const s of [...(c.forward_splits ?? []), ...(c.reverse_splits ?? [])])
        out.push({ id: `split:${s.symbol}:${s.ex_date}`, type: 'split', symbol: s.symbol, exDate: s.ex_date, ratio: s.new_rate / s.old_rate })
      for (const d of c.cash_dividends ?? [])
        out.push({ id: `div:${d.symbol}:${d.ex_date}:${d.rate}`, type: 'dividend', symbol: d.symbol, exDate: d.ex_date, perShare: d.rate })
      page = r.next_page_token ?? undefined
    } while (page)
    return out
  }
}
