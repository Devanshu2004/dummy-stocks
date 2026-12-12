// Tests the real-price path with stand-in Alpaca replies, on a Saturday, then on the Monday after.
import { chromium } from 'playwright-core'
const [url = 'http://127.0.0.1:5173', dir = '.'] = process.argv.slice(2)
const browser = await chromium.launch({ channel: 'chrome' })
const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } })
const page = await ctx.newPage()
const problems = [], hosts = new Set(), methods = new Set()
page.on('console', (m) => { if (m.type() === 'error' && !m.text().includes('401')) problems.push(m.text()) })
page.on('pageerror', (e) => problems.push(String(e)))
const check = (name, ok, extra = '') => { console.log(ok ? 'ok  ' : 'FAIL', name, extra); if (!ok) process.exitCode = 1 }

let now = Date.parse('2026-12-12T17:00:00Z') // Saturday
const isOpen = () => now > Date.parse('2026-12-14T14:30:00Z')
const iso = (t) => new Date(t).toISOString()
ctx.on('request', (r) => { if (r.headers()['apca-api-key-id']) { hosts.add(new URL(r.url()).host); methods.add(r.method()) } })
await ctx.route(/alpaca\.markets/, (route) => {
  const u = new URL(route.request().url()), headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' }
  if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers })
  if (route.request().headers()['apca-api-secret-key'] !== 'right') return route.fulfill({ status: 401, headers, body: '{}' })
  const symbols = (u.searchParams.get('symbols') ?? '').split(',').filter(Boolean)
  const px = isOpen() ? 137.5 : 130
  const reply = () => {
    if (u.pathname === '/v2/clock') return { is_open: isOpen() }
    if (u.pathname === '/v2/assets') return [['NVDA', 'NVIDIA Corporation Common Stock'], ['SPY', 'SPDR S&P 500 ETF Trust'], ['AAPL', 'Apple Inc. Common Stock']].map(([symbol, name]) => ({ symbol, name, tradable: true, exchange: 'NASDAQ' }))
    if (u.pathname === '/v2/stocks/snapshots') return Object.fromEntries(symbols.map((s) => [s, { latestTrade: { t: iso(isOpen() ? now : Date.parse('2026-12-11T21:21:16Z')), p: isOpen() ? px : 130.65 }, dailyBar: { t: isOpen() ? '2026-12-14T05:00:00Z' : '2026-12-11T05:00:00Z', o: 128, h: 131, l: 127, c: px, v: 120000 }, prevDailyBar: { t: isOpen() ? '2026-12-11T05:00:00Z' : '2026-12-10T05:00:00Z', o: 1, h: 1, l: 1, c: 127, v: 1 } }]))
    if (u.pathname === '/v2/stocks/bars') {
      const step = { '1Min': 6e4, '5Min': 3e5, '30Min': 18e5, '1Day': 864e5 }[u.searchParams.get('timeframe')], a = Math.ceil(Date.parse(u.searchParams.get('start')) / step) * step, z = Date.parse(u.searchParams.get('end'))
      const bars = []; for (let t = step === 864e5 ? a + 5 * 36e5 : a; t <= z && bars.length < 9000; t += step) { const c = t >= Date.parse('2026-12-14T14:30:00Z') ? 125 : 130 + Math.sin(t / 3e6); bars.push({ t: iso(t), o: c, h: c + 1, l: c - 1, c, v: 100 }) }
      return { bars: Object.fromEntries(symbols.map((s) => [s, bars])), next_page_token: null }
    }
    if (u.pathname === '/v1/corporate-actions') return { corporate_actions: {}, next_page_token: null }
    if (u.pathname === '/v1beta1/news') return { news: [{ id: 1, headline: 'A test headline', source: 'test', url: 'https://example.com/a', created_at: '2026-12-11T15:00:00Z', symbols: ['NVDA'] }, { id: 2, headline: 'Unsafe', source: 'test', url: 'javascript:alert(1)', created_at: '2026-12-11T15:00:00Z', symbols: [] }] }
    if (u.pathname.endsWith('/movers')) return { gainers: [{ symbol: 'AAPL', price: 10, percent_change: 12.5 }], losers: [] }
    if (u.pathname.endsWith('/most-actives')) return { most_actives: [{ symbol: 'NVDA', volume: 5e7 }] }
  }
  return route.fulfill({ status: 200, headers, json: reply() ?? {} })
})

await page.clock.install({ time: now })
await page.goto(`${url}/welcome`)
await page.getByLabel('Key').fill('AK123'); await page.getByLabel('Secret').fill('right'); await page.getByRole('button', { name: 'Connect' }).click()
check('refuses a real-money key', await page.getByText('does not look like a paper-account key').isVisible())
await page.getByLabel('Key').fill('PK123'); await page.getByLabel('Secret').fill('wrong'); await page.getByRole('button', { name: 'Connect' }).click()
check('explains a wrong key', await page.getByText('Alpaca did not accept this key').waitFor().then(() => true))
await page.getByLabel('Secret').fill('right'); await page.getByRole('button', { name: 'Connect' }).click()
await page.getByText('Closed, opens Mon 9:30 AM ET').waitFor(); check('connects and shows the market as closed', true)
check('no demo stripe on real prices', (await page.locator('.demo-bar').count()) === 0)
check('unsafe news link is dropped', (await page.getByText('A test headline').waitFor().then(() => true)) && (await page.getByText('Unsafe').count()) === 0)

await page.goto(`${url}/stocks/NVDA`); await page.getByText('$130.00').first().waitFor()
check('shows the after-hours price separately', await page.getByText('$130.65').isVisible())
await page.getByLabel('Amount', { exact: true }).fill('5000'); await page.getByRole('button', { name: 'Review order' }).click(); await page.getByText(/This order will wait/).waitFor(); await page.waitForTimeout(300)
check('names Monday as the opening', await page.getByText(/opening price, around Dec 14, 9:30 AM ET/).isVisible()); await page.screenshot({ path: `${dir}/live-stock.png` })
await page.getByRole('button', { name: 'Place waiting buy order' }).click(); await page.getByText('Your order is waiting').waitFor()
await page.goto(url); await page.locator('.cash .big-num').waitFor()
check('sets the cash aside', (await page.locator('.cash .big-num').innerText()) === '$95,000.00')

now = Date.parse('2026-12-14T16:00:00Z'); await page.close()
const later = await ctx.newPage(); later.on('pageerror', (e) => problems.push(String(e))); await later.clock.install({ time: now })
await later.goto(`${url}/portfolio`); await later.getByText('NVDA', { exact: true }).waitFor()
await later.locator('tr', { hasText: 'NVDA' }).getByText('$5,500.00', { exact: true }).waitFor({ timeout: 8000 }).catch(() => {})
const row = await later.locator('tr', { hasText: 'NVDA' }).innerText()
check('filled at Monday’s opening price: 40 shares at $125, now worth $5,500', /\b40\b/.test(row) && row.includes('$125.00') && row.includes('$5,500.00') && row.includes('+10.00%'), row.replace(/\s+/g, ' '))
await later.goto(`${url}/markets`); await later.waitForTimeout(800); await later.screenshot({ path: `${dir}/live-markets.png` })
check('the key went only to Alpaca, and only to read', [...hosts].every((h) => h.endsWith('.alpaca.markets')) && [...methods].join() === 'GET', [...hosts, ...methods].join(' '))
check('no browser errors', problems.length === 0, [...new Set(problems)].slice(0, 4).join(' | '))
await browser.close()
