import { useEffect, useRef, useState } from 'react'
import {
  AreaSeries, CandlestickSeries, ColorType, CrosshairMode, LineSeries, LineStyle, createChart,
  type AutoscaleInfo, type IChartApi, type ISeriesApi, type Time, type UTCTimestamp,
} from 'lightweight-charts'
import { etDate, etTime } from '../../shared/calendar'
import { dateET, dateTimeET } from '../lib/format'
import { Target } from './Target'
import type { Bar } from '../../shared/types'

export interface ChartPoint { t: number; value: number }
export interface Overlay { id: string; label: string; color: string; dashed?: boolean; thin?: boolean; points: ChartPoint[] }

interface Props {
  points: ChartPoint[]
  candles?: Bar[]
  daily: boolean
  baseline?: { value: number; label: string }
  overlays?: Overlay[]
  height?: number
  format: (v: number) => string
  /** Plain-language description for screen readers. */
  label: string
  zoom?: boolean
  live?: boolean
  /** Colours the line by whether the period is up or down. Leave out for a plain line. */
  change?: number | null
}

/** Chart times are shown as New York clock time, whatever the visitor's own time zone. */
const offsets = new Map<string, number>()
function chartTime(t: number, daily: boolean): Time {
  const date = etDate(t)
  if (daily) return date as Time
  let off = offsets.get(date)
  if (off === undefined) offsets.set(date, (off = etTime(date, 12) - Date.parse(`${date}T12:00:00Z`)))
  return ((t - off) / 1000) as UTCTimestamp
}

/** Keeps a nearly flat line from being stretched until every axis label reads the same. */
const atLeast = (base: () => AutoscaleInfo | null): AutoscaleInfo | null => {
  const info = base(), r = info?.priceRange
  if (!info || !r) return info
  const mid = (r.minValue + r.maxValue) / 2, half = Math.max((r.maxValue - r.minValue) / 2, Math.abs(mid) * 0.0005)
  return { ...info, priceRange: { minValue: mid - half, maxValue: mid + half } }
}

const token = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim()

export function Chart({ points, candles, daily, baseline, overlays = [], height = 320, format, label, zoom = false, live = false, change }: Props) {
  const box = useRef<HTMLDivElement>(null)
  const marker = useRef<HTMLDivElement>(null)
  const chart = useRef<IChartApi | null>(null)
  const main = useRef<ISeriesApi<'Area'> | ISeriesApi<'Candlestick'> | null>(null)
  const extra = useRef(new Map<string, ISeriesApi<'Line'>>())
  const last = useRef<{ time: Time; value: number } | null>(null)
  const turns = useRef(0)
  const times = useRef(new Map<string, number>())
  const [hover, setHover] = useState<{ t: number; rows: { label: string; color: string; value: number }[] } | null>(null)
  const tone = !change ? '--ink' : change < 0 ? '--down' : '--up'
  const kind = candles ? 'candles' : 'line'
  const fmt = useRef(format); fmt.current = format
  const overlayInfo = useRef(overlays); overlayInfo.current = overlays

  const place = () => {
    const el = marker.current, c = chart.current, s = main.current, p = last.current
    if (!el || !c || !s || !p) return
    const x = c.timeScale().timeToCoordinate(p.time), y = s.priceToCoordinate(p.value)
    const shown = x !== null && y !== null
    el.style.visibility = shown ? 'visible' : 'hidden'
    if (shown) el.style.transform = `translate(${x - 9}px, ${y - 9}px)`
  }

  useEffect(() => {
    const el = box.current!
    const c = createChart(el, {
      autoSize: true,
      layout: { background: { type: ColorType.Solid, color: 'transparent' }, textColor: token('--muted'), fontFamily: 'Barlow, sans-serif', fontSize: 13, attributionLogo: true },
      grid: { vertLines: { visible: false }, horzLines: { color: token('--line-soft') } },
      rightPriceScale: { borderVisible: false, scaleMargins: { top: 0.12, bottom: 0.1 } },
      timeScale: { borderColor: token('--line'), timeVisible: !daily, secondsVisible: false, rightOffset: 2, fixLeftEdge: true },
      crosshair: { mode: CrosshairMode.Magnet, horzLine: { visible: false, labelVisible: false }, vertLine: { color: token('--muted'), style: LineStyle.Solid, width: 1, labelVisible: false } },
      handleScroll: zoom, handleScale: zoom,
      localization: { priceFormatter: (v: number) => fmt.current(v) },
    })
    chart.current = c
    main.current = kind === 'candles'
      ? c.addSeries(CandlestickSeries, { upColor: token('--up'), downColor: token('--down'), wickUpColor: token('--up'), wickDownColor: token('--down'), borderVisible: false, priceLineVisible: false, lastValueVisible: false })
      : c.addSeries(AreaSeries, { autoscaleInfoProvider: atLeast, lineWidth: 2, priceLineVisible: false, lastValueVisible: false, crosshairMarkerRadius: 4 })
    const extras = extra.current
    c.subscribeCrosshairMove((e) => {
      const t = e.time === undefined ? undefined : times.current.get(String(e.time))
      if (t === undefined) return setHover(null)
      const rows: { label: string; color: string; value: number }[] = []
      const d = main.current && (e.seriesData.get(main.current) as { value?: number; close?: number } | undefined)
      const v = d?.value ?? d?.close
      if (v !== undefined) rows.push({ label: overlayInfo.current.length ? 'Price' : '', color: 'var(--ink)', value: v })
      for (const o of overlayInfo.current) {
        const s = extras.get(o.id), x = s && (e.seriesData.get(s) as { value?: number } | undefined)
        if (x?.value !== undefined && o.label) rows.push({ label: o.label, color: o.color, value: x.value })
      }
      setHover(rows.length ? { t, rows } : null)
    })
    c.timeScale().subscribeVisibleLogicalRangeChange(place)
    c.timeScale().subscribeSizeChange(() => { if (!zoom) c.timeScale().fitContent(); requestAnimationFrame(place) })
    return () => { c.remove(); chart.current = null; main.current = null; extras.clear(); setHover(null) }
  }, [kind, daily, zoom])

  const span = `${kind}|${daily}|${points[0]?.t}|${overlays.map((o) => o.id).join()}`
  const shownSpan = useRef('')
  useEffect(() => {
    const c = chart.current, s = main.current
    if (!c || !s) return
    times.current = new Map()
    const at = (t: number) => { const x = chartTime(t, daily); times.current.set(String(x), t); return x }
    if (candles) (s as ISeriesApi<'Candlestick'>).setData(candles.map((b) => ({ time: at(b.t), open: b.o, high: b.h, low: b.l, close: b.c })))
    else {
      const color = token(tone), filled = tone !== '--ink'
      ;(s as ISeriesApi<'Area'>).applyOptions({ lineColor: color, topColor: filled ? `${color}38` : 'transparent', bottomColor: filled ? `${color}00` : 'transparent' })
      ;(s as ISeriesApi<'Area'>).setData(points.map((p) => ({ time: at(p.t), value: p.value })))
    }
    const all: Overlay[] = [...overlays]
    if (baseline && points.length > 1)
      all.push({ id: '_base', label: '', color: token('--muted'), dashed: true, thin: true, points: [points[0]!, points[points.length - 1]!].map((p) => ({ t: p.t, value: baseline.value })) })
    const keep = new Set(all.map((o) => o.id))
    for (const [id, series] of extra.current) if (!keep.has(id)) { c.removeSeries(series); extra.current.delete(id) }
    for (const o of all) {
      let series = extra.current.get(o.id)
      const options = { color: o.color, lineWidth: (o.thin ? 1 : 2) as 1 | 2, lineStyle: o.dashed ? LineStyle.Dashed : LineStyle.Solid, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: !!o.label, pointMarkersVisible: o.points.length === 1 }
      if (!series) extra.current.set(o.id, (series = c.addSeries(LineSeries, options)))
      else series.applyOptions(options)
      series.setData(o.points.map((p) => ({ time: at(p.t), value: p.value })))
    }
    const p = points[points.length - 1]
    // The marker makes a quarter turn each time a new price arrives.
    if (live && p && last.current && last.current.value !== p.value && marker.current?.firstElementChild)
      (marker.current.firstElementChild as SVGElement).style.transform = `rotate(${++turns.current * 90}deg)`
    last.current = p ? { time: chartTime(p.t, daily), value: p.value } : null
    if (shownSpan.current !== span || !zoom) { c.timeScale().fitContent(); shownSpan.current = span }
    requestAnimationFrame(place)
  }, [points, candles, baseline?.value, overlays, daily, tone, span, zoom, live])

  return (
    <figure className="chart" aria-label={label}>
      <figcaption className="chart-readout" aria-hidden={!hover}>
        {hover ? (
          <>
            <span>{daily ? dateET(hover.t) : dateTimeET(hover.t)}</span>
            {hover.rows.map((r, i) => (
              <span key={i}>{r.label && <i className="swatch" style={{ background: r.color }} />}{r.label} <b>{format(r.value)}</b></span>
            ))}
          </>
        ) : baseline ? <span className="dash-key">{baseline.label} {format(baseline.value)}</span> : ' '}
      </figcaption>
      <div className="chart-box" style={{ height: `min(${height}px, 60vh)` }}>
        <div ref={box} className="chart-canvas" />
        <div ref={marker} className="chart-marker" style={{ visibility: 'hidden' }}><Target size={18} /></div>
      </div>
    </figure>
  )
}

export function Sparkline({ values, width = 96, height = 28, change }: { values: number[]; width?: number; height?: number; change?: number | null }) {
  if (values.length < 2) return <svg width={width} height={height} aria-hidden="true" className="spark" />
  const lo = Math.min(...values), hi = Math.max(...values), span = hi - lo || 1
  const line = values.map((v, i) => `${((i / (values.length - 1)) * width).toFixed(1)},${(height - 2 - ((v - lo) / span) * (height - 4)).toFixed(1)}`).join(' ')
  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" aria-hidden="true" className={`spark ${change == null ? '' : change < 0 ? 'down' : 'up'}`}>
      <polygon points={`0,${height} ${line} ${width},${height}`} fill="currentColor" opacity=".12" />
      <polyline points={line} fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
    </svg>
  )
}
