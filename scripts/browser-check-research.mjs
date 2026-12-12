// Goes through Research on a development server with the demo market. Takes about three minutes.
import { execFileSync } from 'node:child_process'
import { chromium } from 'playwright-core'
const [url = 'http://127.0.0.1:5173', dir = '.', passcode = 'dummy'] = process.argv.slice(2)
const browser = await chromium.launch({ channel: 'chrome' })
const page = await (await browser.newContext({ viewport: { width: 1280, height: 1000 } })).newPage()
const problems = []
page.on('console', (m) => { if (['error', 'warning'].includes(m.type()) && !m.text().includes('401')) problems.push(m.text()) })
page.on('pageerror', (e) => problems.push(String(e)))
const shot = (n) => page.screenshot({ path: `${dir}/${n}.png`, fullPage: true })
const check = (name, ok, extra = '') => { console.log(ok ? 'ok  ' : 'FAIL', name, extra); if (!ok) process.exitCode = 1 }

await page.goto(`${url}/research`); await page.getByLabel('Owner passcode').fill('wrong'); await page.getByRole('button', { name: 'Open research' }).click()
check('wrong passcode is refused', await page.getByText('That passcode is not right').waitFor().then(() => true)); await shot('r-login')
await page.getByLabel('Owner passcode').fill(passcode); await page.getByRole('button', { name: 'Open research' }).click()
await page.getByRole('link', { name: 'API', exact: true }).click(); await page.getByLabel('Key name').fill('browser check'); await page.getByRole('button', { name: 'Get API key' }).click()
const key = await page.locator('.key-row code').innerText(); check('key is created', key.startsWith('ds_live_')); await shot('r-api')

const py = () => execFileSync('python3', ['example.py', 'NOVALT', '1m'], { cwd: 'client', env: { ...process.env, DUMMY_STOCKS_URL: url, DUMMY_STOCKS_KEY: key }, encoding: 'utf8' })
console.log(py().trim())
await page.waitForTimeout(70_000); py()
await page.goto(`${url}/research/lab/NOVALT?tf=1m`); await page.waitForTimeout(1500); await shot('r-lab-start')
await page.waitForTimeout(100_000); await shot('r-lab')
check('real prices were scored', (await page.locator('.table-wrap table').first().innerText()).includes('%'))
await page.getByRole('button', { name: 'Earlier' }).click(); await page.getByText('Show these predictions as a table').click(); await page.waitForTimeout(400); await shot('r-lab-earlier')
await page.goto(`${url}/research`); await page.waitForTimeout(1200); await shot('r-models')
await page.getByRole('link', { name: 'target' }).click(); await page.waitForTimeout(800); await shot('r-model')
page.on('dialog', (d) => d.accept())
await page.goto(`${url}/research/api`); await page.locator('li', { hasText: key.slice(0, 14) }).getByRole('button', { name: 'Revoke' }).click(); await page.waitForTimeout(500)
const res = await fetch(`${url}/v1/models`, { headers: { authorization: `Bearer ${key}` } }); check('revoked key stops working', res.status === 401)
check('no browser errors', problems.length === 0, [...new Set(problems)].slice(0, 4).join(' | '))
await browser.close()
