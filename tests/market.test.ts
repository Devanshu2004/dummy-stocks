import { describe, expect, it } from 'vitest'
import { DemoMarket } from '../shared/market/demo'
import { tidyBars, tidyQuote } from '../shared/market/alpaca'
import { etTime, nyse } from '../shared/calendar'

describe('demo market', () => {
  const now = Date.parse('2026-12-11T20:00:30Z')
  const m = new DemoMarket(() => now)
  it('agrees with itself between quotes and bars', async () => {
    const q = (await m.quotes(['NOVALT', 'NOPE']))
    expect(Object.keys(q)).toEqual(['NOVALT'])
    const bars = (await m.bars(['NOVALT'], '1m', now - 3_600_000, now)).NOVALT!
    expect(bars).toHaveLength(60)
    expect(bars.at(-1)!.c).toBe(q.NOVALT!.price)
    for (const b of bars) { expect(b.l).toBeLessThanOrEqual(Math.min(b.o, b.c)); expect(b.h).toBeGreaterThanOrEqual(Math.max(b.o, b.c)) }
  })
  it('moves by believable amounts', async () => {
    for (const a of await m.assets()) {
      const d = (await m.bars([a.symbol], '1d', now - 365 * 86_400_000, now))[a.symbol]!
      const r = d.slice(1).map((b, i) => Math.log(b.c / d[i]!.c))
      const vol = Math.sqrt(r.reduce((s, x) => s + x * x, 0) / r.length) * Math.sqrt(252)
      console.log(a.symbol.padEnd(5), d.at(-1)!.c, 'yearly vol', vol.toFixed(2), 'min', Math.min(...d.map((b) => b.l)), 'max', Math.max(...d.map((b) => b.h)))
      expect(vol).toBeGreaterThan(0.01)
      expect(vol).toBeLessThan(1.5)
    }
  })
})

describe('Alpaca bars', () => {
  const raw = (t: number, c: number) => ({ t: new Date(t).toISOString(), o: c, h: c + 1, l: c - 1, c, v: 10 })
  const at = (h: number, m: number) => etTime('2026-12-11', h, m)
  it('drops trades outside regular hours', () => {
    expect(tidyBars([raw(at(9, 25), 1), raw(at(9, 30), 2), raw(at(15, 55), 3), raw(at(16, 0), 4)], '5m').map((b) => b.c)).toEqual([2, 3])
  })
  it('builds hourly bars that start at 9:30', () => {
    const bars = tidyBars([raw(at(9, 0), 1), raw(at(9, 30), 10), raw(at(10, 0), 20), raw(at(10, 30), 30)], '1h')
    expect(bars).toEqual([
      { t: at(9, 30), o: 10, h: 21, l: 9, c: 20, v: 20 },
      { t: at(10, 30), o: 30, h: 31, l: 29, c: 30, v: 10 },
    ])
  })
  it('labels a daily bar by its session open', () => {
    expect(tidyBars([raw(etTime('2026-12-11', 0), 5)], '1d')[0]!.t).toBe(nyse.session('2026-12-11')!.open)
  })
})

describe('Alpaca prices outside regular hours', () => {
  const day = (date: string, c: number) => ({ t: new Date(etTime(date, 0)).toISOString(), o: 1, h: 2, l: 1, c, v: 10 })
  const snap = (t: number, p: number) => ({ latestTrade: { t: new Date(t).toISOString(), p }, dailyBar: day('2026-12-11', 127.4), prevDailyBar: day('2026-12-10', 125.44) })
  it('uses the live trade while the market is open', () => {
    expect(tidyQuote('NVDA', snap(etTime('2026-12-11', 15, 59), 127.5))).toMatchObject({ price: 127.5, prevClose: 125.44 })
    expect(tidyQuote('NVDA', snap(etTime('2026-12-11', 15, 59), 127.5))!.extended).toBeUndefined()
  })
  it('keeps the closing price and shows later trades separately', () => {
    const at = etTime('2026-12-11', 16, 21)
    expect(tidyQuote('NVDA', snap(at, 127.97))).toMatchObject({ price: 127.4, at: nyse.session('2026-12-11')!.close, prevClose: 125.44, extended: { price: 127.97, at, when: 'after' } })
  })
  it('keeps the last close on the next morning before the open', () => {
    const monday = etTime('2026-12-14', 8, 30)
    expect(tidyQuote('NVDA', snap(monday, 129))).toMatchObject({ price: 127.4, prevClose: 125.44, extended: { when: 'before' } })
    const rolled = { latestTrade: { t: new Date(monday).toISOString(), p: 129 }, dailyBar: day('2026-12-14', 129), prevDailyBar: day('2026-12-11', 127.4) }
    expect(tidyQuote('NVDA', rolled)).toMatchObject({ price: 127.4, prevClose: null, extended: { price: 129 } })
  })
})
