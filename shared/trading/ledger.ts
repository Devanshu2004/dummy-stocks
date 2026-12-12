import type { CorporateAction, Quote } from '../types'
import { addDays, etDate, nyse } from '../calendar'

/**
 * Money is whole cents and shares are whole millionths ("micro"), so nothing drifts from rounding.
 * The ledger only grows. Cash and holdings are always added up from it.
 */
export const MICRO = 1_000_000

export type Entry =
  | { id: string; t: number; type: 'deposit'; cents: number }
  | { id: string; t: number; type: 'buy' | 'sell'; symbol: string; micro: number; cents: number; price: number; orderId: string }
  | { id: string; t: number; type: 'dividend'; symbol: string; cents: number }
  | { id: string; t: number; type: 'split'; symbol: string; ratio: number }

export interface Order {
  id: string
  symbol: string
  side: 'buy' | 'sell'
  /** cents when by = dollars, micro-shares when by = shares */
  by: 'dollars' | 'shares'
  amount: number
  placedAt: number
  /** Cash set aside while a buy waits for the market to open. */
  holdCents: number
  status: 'waiting' | 'filled' | 'cancelled' | 'rejected'
  closedAt?: number
  reason?: string
}

export interface Book { version: 1; startedAt: number; ledger: Entry[]; orders: Order[] }

export interface Holding { symbol: string; micro: number; costCents: number }
export interface Position { cashCents: number; depositedCents: number; realizedCents: number; dividendCents: number; holdings: Map<string, Holding> }

export const newId = () => crypto.randomUUID()
export const costCents = (micro: number, price: number) => Math.round((micro / MICRO) * price * 100)
export const microFor = (cents: number, price: number) => Math.floor((cents / 100 / price) * MICRO + 1e-6)

export function newBook(cents: number, now: number): Book {
  if (!Number.isSafeInteger(cents) || cents <= 0) throw new Error('Enter an amount above $0.')
  return { version: 1, startedAt: now, ledger: [{ id: newId(), t: now, type: 'deposit', cents }], orders: [] }
}

/** Adds up the ledger as it stood at `until`. */
export function position(ledger: Entry[], until = Infinity): Position {
  const p: Position = { cashCents: 0, depositedCents: 0, realizedCents: 0, dividendCents: 0, holdings: new Map() }
  const ordered = ledger.map((e, i) => ({ e, i })).filter(({ e }) => e.t <= until).sort((a, b) => a.e.t - b.e.t || a.i - b.i)
  for (const { e } of ordered) {
    if (e.type === 'deposit') { p.cashCents += e.cents; p.depositedCents += e.cents; continue }
    if (e.type === 'dividend') { p.cashCents += e.cents; p.dividendCents += e.cents; continue }
    const h = p.holdings.get(e.symbol) ?? { symbol: e.symbol, micro: 0, costCents: 0 }
    if (e.type === 'split') h.micro = Math.round(h.micro * e.ratio)
    else if (e.type === 'buy') { h.micro += e.micro; h.costCents += e.cents; p.cashCents -= e.cents }
    else {
      const cost = h.micro > 0 ? Math.round(h.costCents * Math.min(1, e.micro / h.micro)) : 0
      h.micro -= e.micro; h.costCents -= cost
      p.cashCents += e.cents; p.realizedCents += e.cents - cost
    }
    if (h.micro > 0) p.holdings.set(e.symbol, h)
    else p.holdings.delete(e.symbol)
  }
  return p
}

const waiting = (b: Book, except?: string) => b.orders.filter((o) => o.status === 'waiting' && o.id !== except)

export function availableCents(b: Book, except?: string): number {
  return position(b.ledger).cashCents - waiting(b, except).reduce((s, o) => s + o.holdCents, 0)
}

/** Shares that can still be sold, leaving out those already promised to waiting sell orders. */
export function availableMicro(b: Book, symbol: string, price: number, except?: string): number {
  const held = position(b.ledger).holdings.get(symbol)?.micro ?? 0
  return held - waiting(b, except).filter((o) => o.side === 'sell' && o.symbol === symbol)
    .reduce((s, o) => s + (o.by === 'shares' ? o.amount : microFor(o.amount, price)), 0)
}

export interface OrderRequest { symbol: string; side: 'buy' | 'sell'; by: 'dollars' | 'shares'; amount: number }

/** What an order would do at `price`, or the reason it cannot be placed. */
export function quoteOrder(b: Book, r: OrderRequest, price: number, except?: string): { micro: number; cents: number } | { error: string } {
  if (!Number.isSafeInteger(r.amount) || r.amount <= 0) return { error: 'Enter an amount above zero.' }
  const micro = r.by === 'shares' ? r.amount : microFor(r.amount, price)
  const cents = r.by === 'dollars' ? r.amount : costCents(micro, price)
  const tooSmall = { error: 'That amount is too small. It is worth less than one cent.' }
  if (r.side === 'sell') {
    const owned = availableMicro(b, r.symbol, price, except)
    if (micro > owned) return { error: 'You do not own that many shares.' }
    // A tiny leftover can always be sold off completely.
    if (micro <= 0 || (cents <= 0 && micro !== owned)) return tooSmall
    return { micro, cents }
  }
  if (micro <= 0) return tooSmall
  if (cents < 100) return { error: 'The smallest buy is $1.' }
  if (cents > availableCents(b, except)) return { error: 'You do not have enough cash for this.' }
  return { micro, cents }
}

function fill(b: Book, o: Order, price: number, t: number): Book {
  const q = quoteOrder(b, o, price, o.id)
  if ('error' in q) return replaceOrder(b, { ...o, status: 'rejected', closedAt: t, reason: q.error })
  const entry: Entry = { id: newId(), t, type: o.side, symbol: o.symbol, micro: q.micro, cents: q.cents, price, orderId: o.id }
  return { ...replaceOrder(b, { ...o, status: 'filled', closedAt: t }), ledger: [...b.ledger, entry] }
}

function replaceOrder(b: Book, o: Order): Book {
  return { ...b, orders: b.orders.some((x) => x.id === o.id) ? b.orders.map((x) => (x.id === o.id ? o : x)) : [...b.orders, o] }
}

/** Places an order. It fills at once when the market is open, and waits otherwise. */
export function placeOrder(b: Book, r: OrderRequest, quote: Quote, marketOpen: boolean, now: number): { book: Book; order: Order } {
  const q = quoteOrder(b, r, quote.price)
  if ('error' in q) throw new Error(q.error)
  // The opening price can differ from the last price, so share orders set aside 5% extra when there is cash for it.
  const hold = r.side === 'buy' ? (r.by === 'dollars' ? r.amount : Math.min(Math.round(q.cents * 1.05), availableCents(b))) : 0
  const order: Order = { ...r, id: newId(), placedAt: now, holdCents: hold, status: 'waiting' }
  const book = marketOpen ? fill(b, order, quote.price, now) : replaceOrder(b, order)
  return { book, order: book.orders.find((o) => o.id === order.id)! }
}

/** Fills a waiting order at a known price. Does nothing if the order was already settled or cancelled. */
export function settleOrder(b: Book, orderId: string, price: number, t: number): Book {
  const o = b.orders.find((x) => x.id === orderId)
  return o?.status === 'waiting' ? fill(b, o, price, t) : b
}

export function cancelOrder(b: Book, orderId: string, now: number): Book {
  const o = b.orders.find((x) => x.id === orderId)
  return o?.status === 'waiting' ? replaceOrder(b, { ...o, status: 'cancelled', closedAt: now }) : b
}

export function addMoney(b: Book, cents: number, now: number): Book {
  if (!Number.isSafeInteger(cents) || cents <= 0) throw new Error('Enter an amount above $0.')
  return { ...b, ledger: [...b.ledger, { id: newId(), t: now, type: 'deposit', cents }] }
}

/** Applies splits and dividends that took effect while shares were held. Safe to run repeatedly. */
export function applyActions(b: Book, actions: CorporateAction[], now: number): Book {
  const have = new Set(b.ledger.map((e) => e.id))
  let ledger = b.ledger
  const inOrder = [...actions].sort((x, y) => x.exDate.localeCompare(y.exDate) || (x.type === 'split' ? -1 : 1))
  for (const a of inOrder) {
    if (have.has(a.id)) continue
    const t = exTime(a.exDate)
    if (t > now) continue
    const held = position(ledger, t - 1).holdings.get(a.symbol)?.micro ?? 0
    if (held <= 0) continue
    have.add(a.id)
    ledger = [...ledger, a.type === 'split'
      ? { id: a.id, t, type: 'split', symbol: a.symbol, ratio: a.ratio }
      : { id: a.id, t, type: 'dividend', symbol: a.symbol, cents: Math.round((held / MICRO) * a.perShare * 100) }]
  }
  return ledger === b.ledger ? b : { ...b, ledger }
}

function exTime(date: string): number {
  for (let d = date, i = 0; i < 7; i++, d = addDays(d, 1)) {
    const s = nyse.session(d)
    if (s) return s.open
  }
  return Date.parse(date)
}

export const symbolsEverHeld = (b: Book) => [...new Set(b.ledger.flatMap((e) => ('symbol' in e ? [e.symbol] : [])))]
export const firstTradeDate = (b: Book) => etDate(Math.min(...b.ledger.map((e) => e.t)))

/** Checks the shape of a saved portfolio, so a damaged one can never crash the site. */
export function parseBook(text: string): Book {
  const bad = new Error('This file is not a Dummy Stocks backup.')
  let b: Book
  try { b = JSON.parse(text) } catch { throw bad }
  const int = (n: unknown) => Number.isSafeInteger(n) && (n as number) >= 0
  const sym = (s: unknown) => typeof s === 'string' && /^[A-Z][A-Z0-9.\-/]{0,11}$/.test(s)
  const okEntry = (e: Entry) =>
    !!e && typeof e.id === 'string' && int(e.t) &&
    (e.type === 'deposit' ? int(e.cents)
      : e.type === 'dividend' ? sym(e.symbol) && int(e.cents)
      : e.type === 'split' ? sym(e.symbol) && e.ratio > 0
      : (e.type === 'buy' || e.type === 'sell') && sym(e.symbol) && int(e.cents) && int(e.micro) && e.price > 0)
  const okOrder = (o: Order) =>
    !!o && typeof o.id === 'string' && sym(o.symbol) && ['buy', 'sell'].includes(o.side) && ['dollars', 'shares'].includes(o.by) &&
    int(o.amount) && int(o.placedAt) && int(o.holdCents) && ['waiting', 'filled', 'cancelled', 'rejected'].includes(o.status)
  if (b?.version !== 1 || !int(b.startedAt) || !Array.isArray(b.ledger) || !Array.isArray(b.orders)) throw bad
  if (!b.ledger.length || !b.ledger.every(okEntry) || !b.orders.every(okOrder)) throw bad
  const p = position(b.ledger)
  if (p.cashCents < 0) throw bad
  return { version: 1, startedAt: b.startedAt, ledger: b.ledger, orders: b.orders }
}

/** Checks a backup file before it replaces anything. Stricter than `parseBook`, because a file can come from anywhere. */
export function parseBackup(text: string, mode: 'demo' | 'live', isDemoSymbol: (s: string) => boolean, now: number): Book {
  const b = parseBook(text)
  const damaged = new Error('This backup is damaged, so it was not restored.')
  const times = [b.startedAt, ...b.ledger.map((e) => e.t), ...b.orders.map((o) => o.placedAt)]
  if (times.some((t) => t < Date.UTC(2020, 0, 1) || t > now + 86_400_000)) throw damaged
  if (new Set(b.ledger.map((e) => e.id)).size !== b.ledger.length || new Set(b.orders.map((o) => o.id)).size !== b.orders.length) throw damaged
  if (position(b.ledger).depositedCents <= 0) throw damaged
  const held = new Map<string, number>()
  for (const e of [...b.ledger].sort((x, y) => x.t - y.t)) {
    if (e.type === 'deposit' || e.type === 'dividend') continue
    const n = held.get(e.symbol) ?? 0
    const after = e.type === 'split' ? Math.round(n * e.ratio) : e.type === 'buy' ? n + e.micro : n - e.micro
    if (after < 0) throw damaged
    held.set(e.symbol, after)
  }
  const symbols = [...symbolsEverHeld(b), ...b.orders.map((o) => o.symbol)]
  const said = (JSON.parse(text) as { market?: unknown }).market
  const from = said === 'demo' || said === 'live' ? said : !symbols.length ? mode : isDemoSymbol(symbols[0]!) ? 'demo' : 'live'
  if (from !== mode || symbols.some((s) => isDemoSymbol(s) !== (mode === 'demo')))
    throw new Error(from === 'demo' ? 'This backup is from the demo. Switch to the demo first, then restore it.' : 'This backup holds real stocks. Switch to real prices first, then restore it.')
  return b
}
