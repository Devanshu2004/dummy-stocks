// Does the wrong thing everywhere, to check that the site copes. Usage: node scripts/browser-check-mistakes.mjs <url> <folder for screenshots>
import { chromium } from 'playwright-core'
const [url = 'http://127.0.0.1:5173', dir = '.'] = process.argv.slice(2)
const browser = await chromium.launch({ channel: 'chrome' })
const check = (name, ok, extra = '') => { console.log(ok ? 'ok  ' : 'FAIL', name, ok ? '' : extra); if (!ok) process.exitCode = 1 }
const problems = []
const watch = (page) => {
  page.on('pageerror', (e) => problems.push(`${new URL(page.url()).pathname}: ${e}`))
  page.on('console', (m) => { if (m.type() === 'error' && !/status of (4\d\d|500)|ERR_FAILED|Content Security Policy/.test(m.text())) problems.push(m.text().slice(0, 200)) })
  return page
}
/** Runs one group of checks. A crash inside it is reported and the next group still runs. */
const group = async (name, f) => { try { await f() } catch (e) { check(name, false, String(e).split('\n').slice(0, 14).join(' ').slice(0, 900)) } }
const fresh = async (opts = {}) => { const c = await browser.newContext({ viewport: { width: 1280, height: 900 }, ...opts }); c.setDefaultTimeout(4000); return c }

// ---------- demo market
const ctx = await fresh(), page = watch(await ctx.newPage())
const amount = page.getByLabel('Amount', { exact: true }), review = page.getByRole('button', { name: 'Review order' })
const ledger = () => page.evaluate(() => JSON.parse(localStorage.getItem('ds:book:demo')).ledger.length)
const ticket = page.locator('.ticket')
const stock = async () => { await page.goto(`${url}/stocks/NOVALT`); await ticket.getByText(/^\$\d/).first().waitFor(); await page.waitForTimeout(150) }

await group('search', async () => {
  await page.goto(url); const box = page.getByRole('combobox')
  for (const [t, name] of [['ABCD', 'letters that match nothing'], ['12345', 'numbers'], ['<script>alert(1)</script>', 'HTML'], ['((((*+?', 'symbols'], ['x'.repeat(500), '500 letters'], ['🚀', 'an emoji']]) {
    await box.fill(t); await page.keyboard.press('Enter'); await page.waitForTimeout(80)
    check(`search: ${name} goes nowhere and says why`, new URL(page.url()).pathname === '/' && await page.getByRole('listbox').getByText(/only has made-up|Nothing matches/).isVisible())
  }
  await box.fill('  novalt  '); await page.keyboard.press('Enter'); await page.waitForTimeout(150)
  check('search: spaces and small letters still work', page.url().endsWith('/stocks/NOVALT'))
})

await group('order amounts', async () => {
  const bad = [['ABCD', /numbers only/i], ['12abc', /numbers only/i], ['1e5', /numbers only/i], ['5+5', /numbers only/i], ['0x10', /numbers only/i], ['', /enter an amount/i], ['0', /above zero/i], ['-500', /above zero/i], ['1,5', /commas/i], ['5,0,0', /commas/i], ['1 2 3', /numbers only/i], ['10.555', /two decimals/i], ['1.2.3', /numbers only/i], ['0.50', /smallest buy is \$1/i], ['100001', /enough cash/i], ['9'.repeat(30), /too large|enough cash/i], ['٥٠٠', /numbers only/i]]
  for (const [t, why] of bad) {
    await stock(); await amount.fill(t); await review.click(); await page.waitForTimeout(60)
    const text = await ticket.innerText()
    check(`buy "${t.slice(0, 12)}" is stopped with the right reason`, why.test(text) && !(await page.getByRole('button', { name: 'Buy NOVALT' }).isVisible()), text.replace(/\s+/g, ' ').slice(60, 330))
  }
  await stock(); await amount.fill('ABCD'); await page.waitForTimeout(60)
  check('letters are pointed out while typing, before any button', /numbers only/i.test(await ticket.innerText()))
  check('nothing was bought', await ledger() === 1)
  for (const t of ['$1,000', '1000.50', ' 1000 ', '.5e', '1,000,']) { await amount.fill(t); await review.click(); const went = await page.getByRole('button', { name: 'Buy NOVALT' }).isVisible(); check(`"${t}" is ${/e|,$/.test(t) ? 'refused' : 'accepted'}`, went === !/e|,$/.test(t)); if (went) await page.getByRole('button', { name: 'Back' }).click() }
})

await group('shares and selling', async () => {
  await stock(); await ticket.getByRole('button', { name: 'Shares', exact: true }).click()
  await amount.fill('1.1234567'); await review.click(); check('more than six decimals of a share is refused', /six decimals/i.test(await ticket.innerText()))
  await amount.fill('99999999999999'); await review.click(); check('an absurd number of shares is refused', /too large|enough cash/i.test(await ticket.innerText()))
  await page.getByRole('button', { name: 'Sell', exact: true }).click(); await amount.fill('1'); await review.click()
  check('cannot sell what you do not own', /do not own/i.test(await ticket.innerText()))
  await stock(); await amount.fill('1000'); await review.click(); await page.getByRole('button', { name: 'Buy NOVALT' }).dblclick(); await page.waitForTimeout(800)
  check('and stays on the page', page.url().endsWith('/stocks/NOVALT'), page.url())
  check('double-clicking Buy buys once', await ledger() === 2, String(await ledger()))
  await page.getByRole('button', { name: 'Sell', exact: true }).click(); await ticket.getByRole('button', { name: 'Shares', exact: true }).click(); await amount.fill('0.000001'); await review.click()
  check('a sale worth less than a cent is refused', /too small/i.test(await ticket.innerText()) && !/buy any/i.test(await ticket.innerText()), (await ticket.innerText()).replace(/\s+/g, ' '))
  await page.getByRole('button', { name: /^All .* shares/ }).click(); await review.click(); await page.getByRole('button', { name: 'Sell NOVALT' }).click(); await page.getByText(/^Sold/).waitFor()
  check('selling everything leaves nothing behind', await page.getByText('You do not own any NOVALT yet').isVisible())
})

await group('price moves during review', async () => {
  await stock(); await ticket.getByRole('button', { name: 'Shares', exact: true }).click()
  await amount.fill('100'); await review.click(); await page.getByRole('button', { name: 'Buy NOVALT' }).waitFor()
  // Another tab spends the money while this one is being reviewed.
  await page.evaluate(() => { const b = JSON.parse(localStorage.getItem('ds:book:demo')); const c = b.ledger.reduce((s, e) => s + (e.type === 'buy' ? -e.cents : e.cents ?? 0), 0); b.ledger.push({ id: 'x', t: Date.now(), type: 'buy', symbol: 'LOAVES', micro: 1e6, cents: c - 100, price: 38, orderId: 'x' }); localStorage.setItem('ds:book:demo', JSON.stringify(b)); window.dispatchEvent(new Event('storage')) })
  await page.waitForTimeout(400)
  check('the form is never left without a button', await review.isVisible() || await page.getByRole('button', { name: 'Buy NOVALT' }).isVisible())
  check('and it says why the order no longer works', /enough cash/i.test(await ticket.innerText()))
})

const panel = async () => { await page.goto(url); await page.getByRole('button', { name: 'Imaginary money and settings' }).click() }
const drawer = page.locator('.drawer')
await group('money panel', async () => {
  await page.evaluate(() => localStorage.removeItem('ds:book:demo')); await panel()
  for (const [t, why] of [['ABCD', /numbers only/i], ['', /enter an amount/i], ['0', /above zero/i], ['-5', /above zero/i], ['1,5', /commas/i], ['1000000001', /billion/i], ['9'.repeat(30), /too large|billion/i]]) {
    await drawer.getByLabel('Amount to add in dollars').fill(t); await drawer.getByRole('button', { name: 'Add money' }).click(); await page.waitForTimeout(40)
    check(`add money "${t.slice(0, 12)}" is stopped with the right reason`, why.test(await drawer.innerText()) && await ledger() === 1, (await drawer.innerText()).slice(0, 160).replace(/\s+/g, ' '))
    await drawer.getByLabel('Starting amount in dollars').fill(t); await drawer.getByRole('button', { name: 'Start over' }).click(); await page.waitForTimeout(40)
    check(`start over "${t.slice(0, 12)}" is stopped`, !(await page.getByRole('button', { name: 'Clear everything and start over' }).isVisible()) && why.test(await drawer.innerText()))
  }
  const now = Date.now(), dep = { id: 'a', t: now, type: 'deposit', cents: 10000000 }
  const files = {
    'a text file': 'hello', 'an empty file': '', 'the wrong JSON': '{"a":1}', 'null': 'null', 'a list': '[]',
    'a file with no money': JSON.stringify({ version: 1, startedAt: now, ledger: [{ ...dep, cents: 0 }], orders: [] }),
    'more sold than owned': JSON.stringify({ version: 1, startedAt: now, ledger: [dep, { id: 'b', t: now, type: 'sell', symbol: 'NOVALT', micro: 5e6, cents: 99999999, price: 1, orderId: 'q' }], orders: [] }),
    'dates in the future': JSON.stringify({ version: 1, startedAt: now + 9e11, ledger: [{ ...dep, t: now + 9e11 }], orders: [] }),
    'the year 1970': JSON.stringify({ version: 1, startedAt: 0, ledger: [{ ...dep, t: 0 }], orders: [] }),
    'real stocks in the demo': JSON.stringify({ version: 1, startedAt: now, ledger: [dep, { id: 'b', t: now, type: 'buy', symbol: 'NVDA', micro: 1e6, cents: 12500, price: 125, orderId: 'q' }], orders: [] }),
    'repeated ids': JSON.stringify({ version: 1, startedAt: now, ledger: [dep, dep], orders: [] }),
  }
  page.on('dialog', (d) => d.accept())
  for (const [name, text] of Object.entries(files)) {
    await panel(); const before = await page.evaluate(() => localStorage.getItem('ds:book:demo'))
    await drawer.locator('input[type=file]').setInputFiles({ name: 'x.json', mimeType: 'application/json', buffer: Buffer.from(text) }); await page.waitForTimeout(150)
    check(`restoring ${name} is refused and changes nothing`, before === await page.evaluate(() => localStorage.getItem('ds:book:demo')) && await drawer.locator('.notice.error').isVisible())
    await page.evaluate((b) => localStorage.setItem('ds:book:demo', b), before)
  }
  await panel(); const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Save backup file' }).click()])
  await drawer.locator('input[type=file]').setInputFiles(await file.path().then(async (p) => ({ name: 'b.json', mimeType: 'application/json', buffer: await import('node:fs').then((f) => f.readFileSync(p)) }))); await page.getByText('Restored your backup').waitFor()
  check('a real backup restores', true)
})

await group('addresses', async () => {
  for (const [p, t] of [['/nope', /does not exist/i], ['/stocks/ABCD', /not in the demo/i], ['/stocks/%3Cb%3Ehi', /not in the demo/i], ['/stocks/', /exist|not/i], ['/stocks/novalt', /Novalight/], ['/portfolio?tab=junk', /Total value/], ['/research/nope', /does not exist|passcode|not set up/i]]) {
    await page.goto(url + p); await page.waitForTimeout(500)
    const text = await page.locator('body').innerText(); check(`address ${p} shows something sensible`, t.test(text), text.slice(0, 120).replace(/\s+/g, ' '))
  }
  await page.goto(`${url}/markets`); const a = await page.title(); await page.goto(`${url}/stocks/NOVALT`); await page.waitForTimeout(300); check('each page has its own title', a !== await page.title(), a)
})

await group('damaged browser storage', async () => {
  for (const [k, v] of [['ds:book:demo', '{broken'], ['ds:book:demo', '{"version":1,"startedAt":1,"ledger":[null],"orders":[null]}'], ['ds:watch:demo', '{broken'], ['ds:watch:demo', '["@@@","NOVALT","NOVALT",""]'], ['ds:alpaca-key', 'x'], ['ds:mode', 'live']]) {
    await page.goto(url); await page.evaluate(([k, v]) => localStorage.setItem(k, v), [k, v]); await page.goto(url); await page.waitForTimeout(400)
    check(`survives damaged ${k} ${v.slice(0, 14)}`, /Your imaginary portfolio/.test(await page.locator('body').innerText()))
    await page.evaluate((k) => localStorage.removeItem(k), k)
  }
  const blocked = await fresh(); await blocked.addInitScript(() => { const no = () => { throw new DOMException('The quota has been exceeded.', 'QuotaExceededError') }; Storage.prototype.setItem = no })
  const p = await blocked.newPage(); await p.goto(url); await p.waitForTimeout(600)
  check('with storage blocked, the page explains instead of going blank', (await p.locator('body').innerText()).trim().length > 60, await p.locator('body').innerText()); await blocked.close()
})

await group('very large numbers', async () => {
  for (const [w, h] of [[390, 844], [320, 640], [1280, 900], [1000, 800]]) {
    await page.setViewportSize({ width: w, height: h }); await page.goto(url)
    await page.evaluate(() => { const now = Date.now(); localStorage.setItem('ds:book:demo', JSON.stringify({ version: 1, startedAt: now - 9e7, ledger: [...Array(9)].map((_, i) => ({ id: `d${i}`, t: now - 9e7 + i, type: 'deposit', cents: 1e11 })).concat({ id: 'b', t: now - 8e7, type: 'buy', symbol: 'NOVALT', micro: 3e12, cents: 7e10, price: 226, orderId: 'o' }), orders: [] })) })
    for (const p of ['/', '/portfolio', '/stocks/NOVALT', '/markets', '/welcome', '/portfolio?tab=risk', '/portfolio?tab=activity']) {
      await page.goto(url + p); await page.waitForTimeout(350)
      const wide = await page.evaluate(() => { const out = document.documentElement.scrollWidth > innerWidth; const bad = [...document.querySelectorAll('main *, .rail *')].filter((e) => { if (e.closest('.table-wrap, .chart, svg, .sr, nav, .brand')) return false; const r = e.getBoundingClientRect(), p = e.closest('section, aside, .rail, main')?.getBoundingClientRect(); return r.width && p && r.right > p.right + 9 }).map((e) => e.className || e.tagName); return (out ? ['page scrolls sideways'] : []).concat(bad).slice(0, 4) })
      check(`billions fit at ${w}px on ${p}`, !wide.length, wide.join(', '))
    }
    if (w < 700) await page.screenshot({ path: `${dir}/big-${w}.png` })
  }
  await page.setViewportSize({ width: 1280, height: 900 })
})
await ctx.close()

// ---------- real prices, with stand-in replies that behave like Alpaca's
await group('real prices', async () => {
  const live = await fresh(); let noAssets = true; const clock = Date.parse('2026-12-14T17:00:00Z')
  const p = watch(await live.newPage())
  await live.route(/alpaca\.markets/, (route) => {
    const u = new URL(route.request().url()), headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' }
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers })
    const symbols = (u.searchParams.get('symbols') ?? '').split(',').filter(Boolean), now = clock, iso = (t) => new Date(t).toISOString()
    if (symbols.some((s) => !/^[A-Z]{1,5}(\.[A-Z])?$/.test(s))) return route.fulfill({ status: 400, headers, json: { message: 'invalid symbol' } })
    if (u.pathname === '/v2/assets') { if (noAssets) { noAssets = false; return route.abort() } return route.fulfill({ headers, json: [['NVDA', 'NVIDIA Corporation Common Stock'], ['SPY', 'SPDR S&P 500 ETF Trust'], ['QUIET', 'Never Trades Inc']].map(([symbol, name]) => ({ symbol, name, tradable: true, exchange: 'NASDAQ' })) }) }
    const known = symbols.filter((s) => !['QUIET', 'GONE'].includes(s))
    const j = u.pathname === '/v2/clock' ? { is_open: true }
      : u.pathname === '/v2/stocks/snapshots' ? Object.fromEntries(known.map((s) => [s, { latestTrade: { t: iso(now - 60000), p: 130 }, dailyBar: { t: iso(now - 4 * 36e5), o: 129, h: 131, l: 128, c: 130, v: 5 }, prevDailyBar: { t: iso(now - 864e5), o: 1, h: 1, l: 1, c: 127, v: 5 } }]))
      : u.pathname === '/v2/stocks/bars' ? { bars: Object.fromEntries(known.map((s) => [s, []])), next_page_token: null }
      : u.pathname === '/v1/corporate-actions' ? { corporate_actions: {}, next_page_token: null }
      : u.pathname.includes('news') ? { news: [] } : u.pathname.includes('movers') ? { gainers: [], losers: [] } : { most_actives: [] }
    return route.fulfill({ headers, json: j })
  })
  await p.clock.install({ time: Date.parse('2026-12-14T17:00:00Z') })
  await p.goto(`${url}/welcome`)
  for (const [id, secret, why] of [['ABCD', 'x', /paper-account key/], ['', '', /both/], ['PK🚀', 'x', /copy both parts/i], ['PKABC', 'pässword–x', /copy both parts/i]]) {
    await p.getByLabel('Key').fill(id); await p.getByLabel('Secret').fill(secret); await p.getByRole('button', { name: 'Connect' }).click(); await p.waitForTimeout(200)
    const t = await p.locator('main').innerText(); check(`key "${id}" / "${secret}" is refused with the right reason`, why.test(t) && !/connection/.test(t), t.slice(-420).replace(/\s+/g, ' ').slice(0, 200))
  }
  await p.evaluate(() => { localStorage.setItem('ds:alpaca-key', '{"id":"PKX","secret":"y"}'); localStorage.setItem('ds:mode', 'live') })
  await p.goto(url); await p.locator('.rail-watch').getByText('$130.00').first().waitFor(); await p.clock.runFor(61_000); await p.waitForTimeout(300)
  await p.getByRole('combobox').fill('NVD'); await p.waitForTimeout(150)
  check('search recovers by itself after a connection failure', await p.getByRole('option', { name: /NVDA/ }).isVisible())
  for (const s of ['@@@', 'ABCD1234', 'NVDA%2FXX']) {
    await p.goto(`${url}/stocks/${s}`); await p.waitForTimeout(800); const t = await p.locator('body').innerText()
    check(`a bad address (${s}) does not break the other prices`, /not available/.test(t) && !/returned an error/.test(t) && t.includes('$130.00'), t.slice(0, 300).replace(/\s+/g, ' '))
  }
  await p.goto(`${url}/stocks/QUIET`); await p.waitForTimeout(800); check('a stock with no trades says so', /no price/i.test(await p.locator('main').innerText()))
  await p.evaluate(() => { const now = Date.now(); localStorage.setItem('ds:book:live', JSON.stringify({ version: 1, startedAt: now - 864e5, ledger: [{ id: 'a', t: now - 864e5, type: 'deposit', cents: 1e7 }, { id: 'b', t: now - 8e7, type: 'buy', symbol: 'GONE', micro: 1e7, cents: 1e6, price: 1000, orderId: 'o' }], orders: [] })); localStorage.setItem('ds:watch:live', '["SPY","<b>bad"]') })
  await p.goto(url); await p.waitForTimeout(900)
  check('a stock that stopped trading does not blank the portfolio', (await p.locator('.huge').innerText()).startsWith('$'), await p.locator('.huge').innerText())
  check('a damaged watchlist entry does not stop prices', (await p.locator('.rail-watch').innerText()).includes('$130.00'))
  await live.close()
})

check('no crashes or browser errors', !problems.length, [...new Set(problems)].slice(0, 6).join(' | '))
await browser.close()
