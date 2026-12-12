import { createContext, useContext, useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from 'react'
import { AlpacaMarket, MarketError, type AlpacaKey } from '../../shared/market/alpaca'
import { DemoMarket } from '../../shared/market/demo'
import type { Asset, MarketData, Quote } from '../../shared/types'

const KEY = 'ds:alpaca-key'
const MODE = 'ds:mode'

export function readKey(): AlpacaKey | null {
  try {
    const k = JSON.parse(localStorage.getItem(KEY) ?? 'null')
    return typeof k?.id === 'string' && typeof k?.secret === 'string' ? k : null
  } catch { return null }
}

/** Polls prices for every symbol on screen in one request. Stops while the tab is hidden. */
class QuoteHub {
  quotes: Record<string, Quote> = {}
  /** Symbols the market has replied about, even when it had no price for them. */
  answered = new Set<string>()
  open: boolean | null = null
  error: string | null = null
  private version = 0
  private wanted = new Map<string, number>()
  private listeners = new Set<() => void>()
  private timer: ReturnType<typeof setTimeout> | undefined
  private soon: ReturnType<typeof setTimeout> | undefined
  private running = false
  private loading = false
  private again = false
  private market: MarketData

  constructor(market: MarketData) { this.market = market }

  start() {
    this.running = true
    document.addEventListener('visibilitychange', this.onVisible)
    void this.tick()
    return () => {
      this.running = false
      clearTimeout(this.timer); clearTimeout(this.soon)
      document.removeEventListener('visibilitychange', this.onVisible)
    }
  }

  private onVisible = () => { if (!document.hidden) void this.tick() }

  private tick = async () => {
    clearTimeout(this.timer)
    if (this.loading) { this.again = true; return }
    if (!this.running || document.hidden) return
    this.loading = true
    this.again = false
    let wait = this.market.mode === 'demo' ? 2000 : 5000
    try {
      this.open = await this.market.isOpen()
      if (!this.open) wait = 30_000
      const symbols = [...this.wanted.keys()]
      if (symbols.length) this.quotes = { ...this.quotes, ...(await this.market.quotes(symbols)) }
      symbols.forEach((s) => this.answered.add(s))
      this.error = null
    } catch (e) {
      this.error = e instanceof MarketError ? e.message : 'Prices could not be loaded.'
      wait = 30_000
    } finally { this.loading = false }
    this.version++
    this.listeners.forEach((l) => l())
    if (this.running) this.timer = setTimeout(this.tick, this.again && !this.error ? 0 : wait)
  }

  want(symbols: string[]) {
    let fresh = false
    for (const s of symbols) { this.wanted.set(s, (this.wanted.get(s) ?? 0) + 1); fresh ||= !this.quotes[s] }
    if (fresh) { clearTimeout(this.soon); this.soon = setTimeout(this.tick, 30) }
    return () => {
      for (const s of symbols) {
        const n = this.wanted.get(s)! - 1
        if (n) this.wanted.set(s, n); else this.wanted.delete(s)
      }
    }
  }

  subscribe = (l: () => void) => { this.listeners.add(l); return () => void this.listeners.delete(l) }
  getVersion = () => this.version
}

interface Ctx {
  market: MarketData
  hub: QuoteHub
  connect(key: AlpacaKey): Promise<void>
  useDemo(): void
  useLive(): void
  forgetKey(): void
  hasKey: boolean
}
const MarketContext = createContext<Ctx | null>(null)

export function MarketProvider({ children }: { children: ReactNode }) {
  const [key, setKey] = useState(readKey)
  const [mode, setMode] = useState<'demo' | 'live'>(() => (localStorage.getItem(MODE) === 'live' && readKey() ? 'live' : 'demo'))
  const market = useMemo<MarketData>(() => (mode === 'live' && key ? new AlpacaMarket(key) : new DemoMarket()), [mode, key])
  const hub = useMemo(() => new QuoteHub(market), [market])
  useEffect(() => hub.start(), [hub])

  const choose = (m: 'demo' | 'live') => { try { localStorage.setItem(MODE, m) } catch { /* it still applies until the page closes */ } setMode(m) }
  const value: Ctx = {
    market, hub, hasKey: !!key,
    async connect(k) {
      await new AlpacaMarket(k).quotes(['SPY'])
      try { localStorage.setItem(KEY, JSON.stringify(k)) } catch { throw new Error('The key works, but this browser did not let the site save it. Turn off private browsing, or free up space.') }
      setKey(k); choose('live')
    },
    useDemo: () => choose('demo'),
    useLive: () => choose('live'),
    forgetKey() { localStorage.removeItem(KEY); choose('demo'); setKey(null) },
  }
  return <MarketContext.Provider value={value}>{children}</MarketContext.Provider>
}

export function useMarket() {
  const c = useContext(MarketContext)
  if (!c) throw new Error('MarketProvider is missing')
  return c
}

export function useQuotes(symbols: string[]): Record<string, Quote> {
  const { hub } = useMarket()
  const id = symbols.join(',')
  useEffect(() => (id ? hub.want(id.split(',')) : undefined), [hub, id])
  useSyncExternalStore(hub.subscribe, hub.getVersion)
  return hub.quotes
}

export function useMarketStatus() {
  const { hub } = useMarket()
  useSyncExternalStore(hub.subscribe, hub.getVersion)
  return { open: hub.open, error: hub.error, answered: (s: string) => hub.answered.has(s) }
}

/** Loads something, keeping track of waiting and failure. Tries again a few times after a failure. Reloads when `key` changes. */
export function useLoad<T>(key: string, load: () => Promise<T>, everyMs?: number) {
  const { market } = useMarket()
  const [state, setState] = useState<{ key: string; data?: T; error?: string }>({ key })
  const full = `${market.mode}|${key}`
  useEffect(() => {
    let live = true, failures = 0
    let retry: ReturnType<typeof setTimeout> | undefined
    const run = (): Promise<void> => load().then(
      (data) => { if (live) { failures = 0; setState({ key: full, data }) } },
      (e: unknown) => {
        if (!live) return
        const refused = e instanceof MarketError && e.status >= 400 && e.status < 500 && e.status !== 429
        if (!refused && failures++ < 5) { clearTimeout(retry); retry = setTimeout(run, 30_000) }
        setState((s) => ({ key: full, data: s.key === full ? s.data : undefined, error: e instanceof Error ? e.message : 'Something went wrong.' }))
      },
    )
    void run()
    const timer = everyMs ? setInterval(() => { if (!document.hidden) void run() }, everyMs) : undefined
    return () => { live = false; clearInterval(timer); clearTimeout(retry) }
    // `load` is a fresh function on every render; `full` says when its result would differ.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [full, market, everyMs])
  return state.key === full ? { data: state.data, error: state.error, loading: state.data === undefined && !state.error } : { data: undefined, error: undefined, loading: true }
}

const ASSET_CACHE = 'ds:assets'

/** The list of tradable symbols. Kept for a day so search works at once. */
export async function loadAssets(market: MarketData): Promise<Asset[]> {
  if (market.mode === 'demo') return market.assets()
  try {
    const c = JSON.parse(localStorage.getItem(ASSET_CACHE) ?? 'null')
    if (c && Date.now() - c.at < 86_400_000) return c.rows.map(([symbol, name, etf]: [string, string, number]) => ({ symbol, name, kind: etf ? 'etf' : 'stock' }))
  } catch { /* a damaged cache is simply replaced */ }
  const rows = await market.assets()
  try {
    localStorage.setItem(ASSET_CACHE, JSON.stringify({ at: Date.now(), rows: rows.map((a) => [a.symbol, a.name, a.kind === 'etf' ? 1 : 0]) }))
  } catch { /* storage is full; search still works from memory */ }
  return rows
}

export const useAssets = () => {
  const { market } = useMarket()
  return useLoad('assets', () => loadAssets(market))
}
