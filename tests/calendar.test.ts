import { describe, expect, it } from 'vitest'
import { barTimes, currentOrNextSession, etDate, etTime, isOpenAt, nextBars, nyse, barClose } from '../shared/calendar'

const iso = (ms: number) => new Date(ms).toISOString()

describe('market calendar', () => {
  it('knows New York time in winter and summer', () => {
    expect(iso(etTime('2026-12-11', 9, 30))).toBe('2026-12-11T14:30:00.000Z')
    expect(iso(etTime('2026-07-10', 9, 30))).toBe('2026-07-10T13:30:00.000Z')
    expect(etDate(Date.parse('2026-12-12T03:00:00Z'))).toBe('2026-12-11')
  })
  it('closes on the 2026 exchange holidays and weekends', () => {
    for (const d of ['2026-01-01', '2026-01-19', '2026-02-16', '2026-04-03', '2026-05-25', '2026-06-19', '2026-07-03', '2026-09-07', '2026-11-26', '2026-12-25', '2026-12-12'])
      expect(nyse.session(d), d).toBeNull()
    expect(nyse.session('2021-12-31')).not.toBeNull()
    expect(nyse.session('2026-11-11')).not.toBeNull()
  })
  it('closes at 13:00 on half days', () => {
    for (const d of ['2026-11-27', '2026-12-24', '2025-07-03']) expect(nyse.session(d)!.close, d).toBe(etTime(d, 13))
  })
  it('finds the next bars across a weekend', () => {
    const friday = etTime('2026-12-11', 15, 52)
    expect(nextBars(nyse, '5m', friday, 3).map(iso)).toEqual(
      [etTime('2026-12-11', 15, 55), etTime('2026-12-14', 9, 30), etTime('2026-12-14', 9, 35)].map(iso))
    expect(nextBars(nyse, '1d', friday, 2).map(etDate)).toEqual(['2026-12-14', '2026-12-15'])
  })
  it('cuts the last hourly bar at the close', () => {
    const s = nyse.session('2026-12-11')!
    const hours = barTimes(s, '1h')
    expect(hours).toHaveLength(7)
    expect(barClose(nyse, hours[6]!, '1h')).toBe(s.close)
  })
  it('knows when the market is open', () => {
    expect(isOpenAt(nyse, etTime('2026-12-11', 9, 29))).toBe(false)
    expect(isOpenAt(nyse, etTime('2026-12-11', 9, 30))).toBe(true)
    expect(isOpenAt(nyse, etTime('2026-12-11', 16))).toBe(false)
    expect(currentOrNextSession(nyse, etTime('2026-12-24', 14)).date).toBe('2026-12-28')
  })
})
