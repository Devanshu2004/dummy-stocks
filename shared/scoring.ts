import type { Bar, Calendar, Timeframe } from './types'
import { barClose } from './calendar'

export interface PredictionPoint { t: number; close: number; low?: number; high?: number }

/** Totals that can be added together across runs. Errors are fractions of the price when the run arrived. */
export interface Tally { n: number; absErr: number; sqErr: number; baseAbsErr: number; dirN: number; dirHits: number; bandN: number; bandHits: number }
export const emptyTally = (): Tally => ({ n: 0, absErr: 0, sqErr: 0, baseAbsErr: 0, dirN: 0, dirHits: 0, bandN: 0, bandHits: 0 })

export function addPoint(s: Tally, p: PredictionPoint, actual: number, anchor: number): void {
  const err = (p.close - actual) / anchor
  s.n++
  s.absErr += Math.abs(err)
  s.sqErr += err * err
  s.baseAbsErr += Math.abs(anchor - actual) / anchor
  const guess = Math.sign(p.close - anchor), real = Math.sign(actual - anchor)
  // A prediction of "no change", or a price that did not move, says nothing about direction.
  if (guess !== 0 && real !== 0) { s.dirN++; if (guess === real) s.dirHits++ }
  if (p.low !== undefined && p.high !== undefined) { s.bandN++; if (actual >= p.low && actual <= p.high) s.bandHits++ }
}

export interface Score { points: number; avgError: number; rmse: number; noChangeError: number; betterThanNoChange: number | null; rightDirection: number | null; insideRange: number | null }

export function toScore(s: Tally): Score | null {
  if (s.n === 0) return null
  return {
    points: s.n,
    avgError: s.absErr / s.n,
    rmse: Math.sqrt(s.sqErr / s.n),
    noChangeError: s.baseAbsErr / s.n,
    betterThanNoChange: s.baseAbsErr > 0 ? 1 - s.absErr / s.baseAbsErr : null,
    rightDirection: s.dirN ? s.dirHits / s.dirN : null,
    insideRange: s.bandN ? s.bandHits / s.bandN : null,
  }
}

export interface RunToScore { timeframe: Timeframe; anchor: number; points: PredictionPoint[]; /** price per share now ÷ price per share when predicted, for splits: 0.1 after a 10-for-1 */ splitFactor?: (t: number) => number }

const GRACE = 60_000
const GIVE_UP = 24 * 3_600_000

/**
 * Compares a run with the bars that have finished. `actuals` has one entry per point:
 * the real close, or null when that bar is not finished or had no trades.
 */
export function scoreRun(run: RunToScore, bars: Bar[], cal: Calendar, now: number) {
  const byTime = new Map(bars.map((b) => [b.t, b.c]))
  const tally = emptyTally()
  let complete = true
  const actuals = run.points.map((p) => {
    const closed = barClose(cal, p.t, run.timeframe) + GRACE
    if (now < closed) { complete = false; return null }
    const c = byTime.get(p.t)
    if (c === undefined) { if (now < closed + GIVE_UP) complete = false; return null }
    // Prices after a split are put back on the scale the model was predicting in.
    const actual = c / (run.splitFactor?.(p.t) ?? 1)
    addPoint(tally, p, actual, run.anchor)
    return actual
  })
  return { tally, actuals, complete }
}
