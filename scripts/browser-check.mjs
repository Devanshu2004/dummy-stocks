// Goes through the demo in a real browser. Usage: node scripts/browser-check.mjs <url> <folder for screenshots>
import { chromium } from 'playwright-core'
const [url = 'http://127.0.0.1:5173', dir = '.'] = process.argv.slice(2)
const browser = await chromium.launch({ channel: 'chrome' })
const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } })
const page = await ctx.newPage()
const problems = []
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') problems.push(m.text()) })
page.on('pageerror', (e) => problems.push(String(e)))
const shot = (n) => page.screenshot({ path: `${dir}/${n}.png` })
const check = (name, ok, extra = '') => { console.log(ok ? 'ok  ' : 'FAIL', name, extra); if (!ok) process.exitCode = 1 }
const num = (s) => Number(s.replace(/[^0-9.]/g, ''))
const cash = async () => num(await page.locator('.cash .big-num').innerText())

await page.goto(url); await page.waitForTimeout(800)
check('starts with $100,000', (await cash()) === 100000)
await shot('home-empty')

await page.getByRole('combobox').fill('nova'); await page.waitForTimeout(100); await shot('search')
await page.keyboard.press('Enter'); await page.waitForURL('**/stocks/NOVALT'); await page.waitForTimeout(900)
await shot('stock')
await page.getByLabel('Amount', { exact: true }).fill('999999'); await page.getByRole('button', { name: 'Review order' }).click()
check('refuses to overspend', await page.getByText('You do not have enough cash').isVisible())
await page.getByLabel('Amount', { exact: true }).fill('5,000'); await page.getByRole('button', { name: 'Review order' }).click(); await page.waitForTimeout(100); await shot('review')
await page.getByRole('button', { name: 'Buy NOVALT' }).click(); await page.getByText(/^Bought/).waitFor(); await shot('bought')
await page.getByRole('button', { name: 'Candles' }).click(); await page.getByRole('button', { name: '1Y', exact: true }).click(); await page.waitForTimeout(900); await shot('candles')

await page.getByRole('link', { name: 'Home', exact: true }).click(); await page.waitForTimeout(900)
check('cash fell by $5,000', (await cash()) === 95000, String(await cash()))
await page.getByRole('button', { name: '1M', exact: true }).click(); await page.waitForTimeout(600); await shot('home-holding')

await page.getByRole('button', { name: 'Imaginary money and settings' }).click()
await page.getByLabel('Amount to add in dollars').fill('25,000'); await page.locator('form').filter({ hasText: 'Tops up' }).getByRole('button', { name: 'Add money' }).click()
await page.getByText('Added $25,000.00').waitFor(); await page.waitForTimeout(250); await shot('money')
await page.getByRole('button', { name: 'Close' }).click()
check('add money raises cash only', (await cash()) === 120000)
check('stocks are unchanged', await page.getByRole('link', { name: /NOVALT.*shares/ }).isVisible())

for (const [p, n] of [['/markets', 'markets'], ['/portfolio', 'portfolio'], ['/portfolio?tab=activity', 'activity'], ['/portfolio?tab=risk', 'risk'], ['/welcome', 'welcome']]) { await page.goto(url + p); await page.waitForTimeout(1000); await shot(n) }
await page.reload(); await page.goto(url); await page.waitForTimeout(600)
check('portfolio survives a reload', (await cash()) === 120000)

await page.getByRole('button', { name: 'Imaginary money and settings' }).click()
await page.getByLabel('Starting amount in dollars').fill('50000'); await page.locator('form').getByRole('button', { name: 'Start over' }).click(); await page.waitForTimeout(100); await shot('start-over')
await page.getByRole('button', { name: 'Clear everything and start over' }).click(); await page.getByRole('button', { name: 'Close' }).click()
check('start over sets cash', (await cash()) === 50000)
check('start over clears stocks', await page.getByText('You own nothing yet').isVisible())

await page.setViewportSize({ width: 390, height: 844 })
for (const [p, n] of [['/', 'm-home'], ['/stocks/LOAVES', 'm-stock'], ['/markets', 'm-markets']]) {
  await page.goto(url + p); await page.waitForTimeout(900); await shot(n)
  check(`${n} fits a phone`, await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
}
await page.setViewportSize({ width: 1280, height: 900 }); await page.emulateMedia({ colorScheme: 'dark' }); await page.goto(url + '/stocks/VOLTIC'); await page.waitForTimeout(900); await shot('dark')
check('no browser errors', problems.length === 0, [...new Set(problems)].slice(0, 5).join(' | '))
await browser.close()
