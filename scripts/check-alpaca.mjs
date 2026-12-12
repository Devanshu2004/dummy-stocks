// Shows what your free Alpaca key can and cannot read. Only reads; never places orders.
const { ALPACA_KEY_ID: id, ALPACA_SECRET_KEY: secret } = process.env
if (!id || !secret) { console.error('Add ALPACA_KEY_ID and ALPACA_SECRET_KEY to .env first.'); process.exit(1) }
if (!id.startsWith('PK')) console.warn('Warning: this does not look like a paper-account key (those start with PK).\n')

const DATA = 'https://data.alpaca.markets', PAPER = 'https://paper-api.alpaca.markets'
const get = async (url) => {
  const r = await fetch(url, { headers: { 'APCA-API-KEY-ID': id, 'APCA-API-SECRET-KEY': secret } })
  if (!r.ok) throw new Error(`${r.status} ${(await r.text()).slice(0, 140)}`)
  return r.json()
}
const check = async (name, needed, f) => {
  try { console.log('works ', name.padEnd(34), await f()) } catch (e) {
    console.log(needed ? 'FAILED' : 'no    ', name.padEnd(34), e.message)
    if (needed) process.exitCode = 1
  }
}
const day = (n) => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10)

await check('Market clock', true, async () => { const c = await get(`${PAPER}/v2/clock`); return c.is_open ? 'open now' : `closed, opens ${c.next_open}` })
await check('List of stocks and ETFs', true, async () => `${(await get(`${PAPER}/v2/assets?status=active&asset_class=us_equity`)).length} symbols`)
await check('Latest prices (IEX)', true, async () => {
  const s = await get(`${DATA}/v2/stocks/snapshots?symbols=NVDA,SPY,AAPL&feed=iex`)
  return Object.entries(s).map(([k, v]) => `${k} ${v.latestTrade?.p} at ${v.latestTrade?.t?.slice(0, 19)}`).join(', ')
})
for (const tf of ['1Min', '5Min', '30Min', '1Day']) await check(`Oldest IEX history, ${tf}`, true, async () => {
  const b = (await get(`${DATA}/v2/stocks/bars?symbols=NVDA&timeframe=${tf}&feed=iex&start=2016-01-01&limit=1`)).bars?.NVDA
  return b?.[0] ? `starts ${b[0].t.slice(0, 10)}` : 'nothing returned'
})
await check('Newest 1-minute IEX bar', true, async () => { const b = (await get(`${DATA}/v2/stocks/bars?symbols=SPY&timeframe=1Min&feed=iex&start=${day(5)}&sort=desc&limit=1`)).bars?.SPY; return b?.[0]?.t ?? 'nothing returned' })
await check('Splits and dividends', true, async () => {
  const c = (await get(`${DATA}/v1/corporate-actions?symbols=NVDA&types=forward_split,cash_dividend&start=2024-06-01&end=2024-12-31`)).corporate_actions
  return `NVDA 2024: ${c.forward_splits?.length ?? 0} split (expected 1), ${c.cash_dividends?.length ?? 0} dividends`
})
await check('News', false, async () => `${(await get(`${DATA}/v1beta1/news?symbols=NVDA&limit=3`)).news.length} headlines`)
await check('Biggest movers', false, async () => `top riser ${(await get(`${DATA}/v1beta1/screener/stocks/movers?top=1`)).gainers[0]?.symbol}`)
await check('Most traded', false, async () => `top ${(await get(`${DATA}/v1beta1/screener/stocks/most-actives?top=1&by=volume`)).most_actives[0]?.symbol}`)
await check('Full-market (SIP) history', false, async () => `${(await get(`${DATA}/v2/stocks/bars?symbols=NVDA&timeframe=1Day&feed=sip&start=${day(20)}&end=${day(10)}`)).bars?.NVDA?.length ?? 0} bars (not used by the site)`)
