import { describe, expect, it } from 'vitest'
import { readAmount } from '../src/lib/format'
import { MICRO, addMoney, applyActions, availableCents, cancelOrder, newBook, parseBackup, parseBook, placeOrder, position, settleOrder } from '../shared/trading/ledger'
import { riskOf, valueHistory, valueOf } from '../shared/trading/performance'
import { findFills } from '../shared/trading/settle'
import { etTime, nyse } from '../shared/calendar'
import type { Bar, MarketData, Quote } from '../shared/types'

const T0 = etTime('2026-12-07', 10)
const quote = (symbol: string, price: number): Quote => ({ symbol, price, at: T0, prevClose: price, open: price, high: price, low: price, volume: 1 })
const start = () => newBook(10_000_000, T0)
const buy = (b = start(), cents = 500_000, price = 125, open = true, t = T0) =>
  placeOrder(b, { symbol: 'NVDA', side: 'buy', by: 'dollars', amount: cents }, quote('NVDA', price), open, t)

describe('trading', () => {
  it('matches the $5,000 example in the plan', () => {
    const { book } = buy()
    const p = position(book.ledger)
    expect(p.holdings.get('NVDA')!.micro).toBe(40 * MICRO)
    expect(p.cashCents).toBe(9_500_000)
    expect(valueOf(p, () => 137.5).totalCents).toBe(10_050_000)
  })
  it('keeps fractions and never loses a cent on a round trip', () => {
    const { book } = buy(start(), 500_000, 180)
    const micro = position(book.ledger).holdings.get('NVDA')!.micro
    expect(micro).toBe(27_777_777)
    const sold = placeOrder(book, { symbol: 'NVDA', side: 'sell', by: 'shares', amount: micro }, quote('NVDA', 180), true, T0 + 1).book
    const p = position(sold.ledger)
    expect(p.holdings.size).toBe(0)
    expect(p.cashCents).toBe(10_000_000)
  })
  it('uses average cost for gains on a partial sale', () => {
    let b = buy(start(), 100_000, 100).book
    b = buy(b, 200_000, 200, true, T0 + 1).book
    b = placeOrder(b, { symbol: 'NVDA', side: 'sell', by: 'shares', amount: 10 * MICRO }, quote('NVDA', 200), true, T0 + 2).book
    const p = position(b.ledger)
    expect(p.realizedCents).toBe(50_000)
    expect(p.holdings.get('NVDA')).toMatchObject({ micro: 10 * MICRO, costCents: 150_000 })
  })
  it('refuses to overspend or oversell', () => {
    expect(() => buy(start(), 10_000_001)).toThrow('enough cash')
    expect(() => placeOrder(start(), { symbol: 'NVDA', side: 'sell', by: 'shares', amount: 1 }, quote('NVDA', 125), true, T0)).toThrow('do not own')
    expect(() => buy(start(), 50)).toThrow('smallest buy')
    expect(() => buy(start(), NaN)).toThrow('above zero')
  })
})

describe('money panel', () => {
  it('adding money changes cash only, and is not profit', () => {
    const before = buy().book
    const after = addMoney(before, 2_500_000, T0 + 5)
    const a = position(before.ledger), b = position(after.ledger)
    expect(b.cashCents - a.cashCents).toBe(2_500_000)
    expect(b.holdings).toEqual(a.holdings)
    const gain = (p: typeof a) => valueOf(p, () => 137.5).totalCents - p.depositedCents
    expect(gain(b)).toBe(gain(a))
    expect(after.orders).toEqual(before.orders)
  })
  it('starting over leaves one deposit and nothing else', () => {
    const b = newBook(25_000_000, T0)
    expect(b.orders).toEqual([])
    expect(position(b.ledger)).toMatchObject({ cashCents: 25_000_000, depositedCents: 25_000_000, realizedCents: 0 })
    expect(() => newBook(0, T0)).toThrow()
  })
  it('restores its own backup and refuses anything else', () => {
    const b = buy().book
    expect(parseBook(JSON.stringify(b))).toEqual(b)
    for (const bad of ['', '{}', 'null', '{"version":1,"startedAt":1,"ledger":[{"type":"deposit","cents":-5}],"orders":[]}']) expect(() => parseBook(bad), bad).toThrow('not a Dummy Stocks backup')
  })
})

describe('waiting orders', () => {
  const market = (bars: Bar[]) => ({ calendar: nyse, bars: async (_s: string[], _tf: string, a: number, z: number) => ({ NVDA: bars.filter((b) => b.t >= a && b.t <= z) }) }) as unknown as MarketData
  const bar = (t: number, o: number): Bar => ({ t, o, h: o, l: o, c: o, v: 1 })

  it('sets cash aside, then fills at Monday’s opening price after a weekend', async () => {
    const sat = etTime('2026-12-12', 12)
    const { book, order } = buy(start(), 500_000, 125, false, sat)
    expect(order.status).toBe('waiting')
    expect(availableCents(book)).toBe(9_500_000)
    expect(position(book.ledger).cashCents).toBe(10_000_000)
    const monday = etTime('2026-12-14', 9, 30)
    const m = market([bar(etTime('2026-12-11', 15, 59), 999), bar(monday, 100), bar(monday + 60_000, 777)])
    expect(await findFills(m, book.orders, monday - 1)).toEqual([])
    const fills = await findFills(m, book.orders, etTime('2026-12-16', 12))
    expect(fills).toEqual([{ orderId: order.id, price: 100, t: monday }])
    const done = settleOrder(book, order.id, 100, monday)
    expect(position(done.ledger).holdings.get('NVDA')!.micro).toBe(50 * MICRO)
    expect(settleOrder(done, order.id, 100, monday)).toBe(done)
  })
  it('waits over Christmas and skips a day with no trades', async () => {
    const { book } = buy(start(), 500_000, 125, false, etTime('2026-12-24', 15))
    const tue = etTime('2026-12-29', 9, 42)
    const fills = await findFills(market([bar(tue, 90)]), book.orders, etTime('2026-12-30', 12))
    expect(fills[0]).toMatchObject({ price: 90, t: tue })
  })
  it('can be cancelled, which frees the cash', () => {
    const { book, order } = buy(start(), 500_000, 125, false)
    const c = cancelOrder(book, order.id, T0 + 1)
    expect(availableCents(c)).toBe(10_000_000)
    expect(settleOrder(c, order.id, 100, T0 + 2)).toBe(c)
  })
  it('is rejected if a share order opens too expensive', () => {
    const { book, order } = placeOrder(start(), { symbol: 'NVDA', side: 'buy', by: 'shares', amount: 800 * MICRO }, quote('NVDA', 125), false, T0)
    const r = settleOrder(book, order.id, 130, T0 + 1)
    expect(r.orders[0]).toMatchObject({ status: 'rejected' })
    expect(position(r.ledger).cashCents).toBe(10_000_000)
  })
  it('does not promise the same shares twice', () => {
    const b = buy().book
    const sell = { symbol: 'NVDA', side: 'sell' as const, by: 'shares' as const, amount: 30 * MICRO }
    const one = placeOrder(b, sell, quote('NVDA', 125), false, T0).book
    expect(() => placeOrder(one, sell, quote('NVDA', 125), false, T0)).toThrow('do not own')
  })
})

describe('splits and dividends', () => {
  const later = etTime('2026-12-10', 12)
  it('a 10-for-1 split keeps the value the same', () => {
    const b = applyActions(buy().book, [{ id: 's', type: 'split', symbol: 'NVDA', exDate: '2026-12-09', ratio: 10 }], later)
    const p = position(b.ledger)
    expect(p.holdings.get('NVDA')!.micro).toBe(400 * MICRO)
    expect(valueOf(p, () => 12.5).totalCents).toBe(10_000_000)
  })
  it('pays a dividend once, only on shares held before the ex-date', () => {
    const div = { id: 'd', type: 'dividend' as const, symbol: 'NVDA', exDate: '2026-12-09', perShare: 0.25 }
    const b = applyActions(applyActions(buy().book, [div], later), [div], later)
    expect(position(b.ledger).dividendCents).toBe(1000)
    const late = buy(start(), 500_000, 125, true, etTime('2026-12-09', 11)).book
    expect(applyActions(late, [div], later)).toBe(late)
  })
  it('handles a split found after buying more at the new price', () => {
    let b = buy().book
    b = buy(b, 125_000, 12.5, true, etTime('2026-12-09', 11)).book
    b = applyActions(b, [{ id: 's', type: 'split', symbol: 'NVDA', exDate: '2026-12-09', ratio: 10 }], later)
    expect(position(b.ledger).holdings.get('NVDA')!.micro).toBe(500 * MICRO)
  })
})

describe('performance', () => {
  it('rebuilds portfolio value from price history', () => {
    const b = buy().book
    const bars = { NVDA: [{ t: T0 - 60_000, o: 1, h: 1, l: 1, c: 120, v: 1 }, { t: T0 + 60_000, o: 1, h: 1, l: 1, c: 150, v: 1 }] }
    const pts = valueHistory(b.ledger, bars, [T0, T0 + 60_000], (t) => t + 60_000)
    expect(pts.map((p) => p.cents)).toEqual([9_980_000, 10_100_000])
  })
  it('gives beta 1 for holding only the market, scaled down by cash', () => {
    const daily: Bar[] = Array.from({ length: 60 }, (_, i) => { const c = 100 + Math.sin(i) * 5; return { t: i, o: c, h: c, l: c, c, v: 1 } })
    let b = newBook(10_000_000, T0)
    b = placeOrder(b, { symbol: 'SPY', side: 'buy', by: 'dollars', amount: 5_000_000 }, quote('SPY', 100), true, T0).book
    const r = riskOf(position(b.ledger), { SPY: quote('SPY', 100) }, { SPY: daily }, daily)!
    expect(r.beta).toBeCloseTo(0.5, 6)
    expect(r.topShare).toBeCloseTo(0.5, 6)
    expect(r.worstFall).toBeLessThan(0)
  })
})

describe('amounts people type', () => {
  it.each([['5,000', 500_000], ['$5000', 500_000], [' 1,234.5 ', 123_450], ['.5', 50], ['1.50', 150]])('reads %s', (t, cents) => expect(readAmount(t, 'dollars')).toEqual({ value: cents }))
  it.each(['', 'ABCD', '12abc', '1e5', '1,5', '5,0,0', '1 2 3', '1,000,', '-5', '0', '1.234', '1.2.3', '$', '.', '9'.repeat(30)])('refuses "%s"', (t) => expect(readAmount(t, 'dollars')).toHaveProperty('error'))
})

describe('backups', () => {
  const now = Date.UTC(2026, 11, 14), demo = (s: string) => s === 'NOVALT'
  const withStock = (symbol: string, market?: string) => JSON.stringify({ version: 1, startedAt: now, orders: [], market, ledger: [{ id: 'a', t: now, type: 'deposit', cents: 1e7 }, { id: 'b', t: now, type: 'buy', symbol, micro: 1e6, cents: 1e4, price: 100, orderId: 'o' }] })
  it('keeps demo and real portfolios apart, also for files saved before this was recorded', () => {
    expect(parseBackup(withStock('NVDA'), 'live', demo, now).ledger).toHaveLength(2)
    expect(parseBackup(withStock('NOVALT', 'demo'), 'demo', demo, now)).not.toHaveProperty('market')
    expect(() => parseBackup(withStock('NOVALT'), 'live', demo, now)).toThrow('from the demo')
    expect(() => parseBackup(withStock('NVDA', 'live'), 'demo', demo, now)).toThrow('real stocks')
  })
  it('refuses a sale of shares that were never bought', () =>
    expect(() => parseBackup(withStock('NVDA').replace('"buy"', '"sell"'), 'live', demo, now)).toThrow('damaged'))
})
