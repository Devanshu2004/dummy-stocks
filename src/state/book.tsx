import { useEffect, useSyncExternalStore } from 'react'
import { etDate } from '../../shared/calendar'
import { applyActions, firstTradeDate, newBook, parseBook, settleOrder, symbolsEverHeld, type Book } from '../../shared/trading/ledger'
import { findFills } from '../../shared/trading/settle'
import { isSymbol } from '../../shared/types'
import { useMarket } from './market'

export const START_CENTS = 10_000_000
type Mode = 'demo' | 'live'

const keyOf = (mode: Mode) => `ds:book:${mode}`
const watchKey = (mode: Mode) => `ds:watch:${mode}`
const DEFAULT_WATCH: Record<Mode, string[]> = { demo: ['MARKET', 'NOVALT', 'LOAVES', 'VOLTIC'], live: ['SPY', 'NVDA', 'AAPL', 'MSFT'] }

const cache = new Map<string, { text: string | null; value: unknown }>()
const listeners = new Set<() => void>()
const notify = () => listeners.forEach((l) => l())
window.addEventListener('storage', notify)
const subscribe = (l: () => void) => { listeners.add(l); return () => void listeners.delete(l) }

/** Reads through to the browser's storage every time, so two open tabs never overwrite each other. */
function read<T>(key: string, parse: (text: string) => T, fallback: () => T): T {
  const text = localStorage.getItem(key)
  const c = cache.get(key)
  if (c && c.text === text) return c.value as T
  let value: T
  try { value = text === null ? fallback() : parse(text) } catch { value = fallback() }
  cache.set(key, { text: localStorage.getItem(key), value })
  return value
}

export function readBook(mode: Mode): Book {
  return read(keyOf(mode), parseBook, () => {
    const damaged = localStorage.getItem(keyOf(mode))
    try { if (damaged !== null) localStorage.setItem(`${keyOf(mode)}:damaged`, damaged) } catch { /* storage is full or blocked */ }
    const b = newBook(START_CENTS, Date.now())
    const text = JSON.stringify(b)
    try { localStorage.setItem(keyOf(mode), text) } catch { /* the first purchase will say that nothing can be saved */ }
    return b
  })
}

export function writeBook(mode: Mode, change: (b: Book) => Book): Book {
  const before = readBook(mode)
  const after = change(before)
  if (after !== before) {
    try { localStorage.setItem(keyOf(mode), JSON.stringify(after)) } catch { throw new Error('This browser did not let the site save your portfolio, so nothing was changed. Turn off private browsing, or free up space.') }
    notify()
  }
  return after
}

export function useBook(): Book {
  const { market } = useMarket()
  return useSyncExternalStore(subscribe, () => readBook(market.mode))
}

const readWatch = (mode: Mode) => read<string[]>(watchKey(mode), (t) => {
  const v = JSON.parse(t)
  if (!Array.isArray(v)) throw new Error('bad list')
  return [...new Set(v.filter(isSymbol))]
}, () => DEFAULT_WATCH[mode])

export function useWatchlist() {
  const { market } = useMarket()
  const list = useSyncExternalStore(subscribe, () => readWatch(market.mode))
  const toggle = (s: string) => {
    const now = readWatch(market.mode)
    try { localStorage.setItem(watchKey(market.mode), JSON.stringify(now.includes(s) ? now.filter((x) => x !== s) : [...now, s])) } catch { return }
    notify()
  }
  return { list, toggle }
}

/** Applies splits and dividends, then fills orders that were waiting for the market to open. */
export function BookSync() {
  const { market } = useMarket()
  const book = useBook()
  const waiting = book.orders.filter((o) => o.status === 'waiting').map((o) => o.id).join()
  const held = symbolsEverHeld(book).join()

  useEffect(() => {
    let live = true
    const run = async () => {
      try {
        const b = readBook(market.mode)
        const symbols = symbolsEverHeld(b)
        if (market.mode === 'live' && symbols.length) {
          const actions = await market.actions(symbols, firstTradeDate(b), etDate(Date.now()))
          if (!live) return
          writeBook(market.mode, (x) => applyActions(x, actions, Date.now()))
        }
      } catch (e) { console.warn('Splits and dividends could not be checked', e) }
    }
    void run()
    const timer = setInterval(() => { if (!document.hidden) void run() }, 30 * 60_000)
    return () => { live = false; clearInterval(timer) }
  }, [market, held])

  useEffect(() => {
    if (!waiting) return
    let live = true
    const run = async () => {
      try {
        const fills = await findFills(market, readBook(market.mode).orders, Date.now())
        if (live && fills.length) writeBook(market.mode, (b) => fills.reduce((x, f) => settleOrder(x, f.orderId, f.price, f.t), b))
      } catch (e) { console.warn('Waiting orders could not be checked', e) }
    }
    void run()
    const timer = setInterval(() => { if (!document.hidden) void run() }, 30_000)
    return () => { live = false; clearInterval(timer) }
  }, [market, waiting])
  return null
}
