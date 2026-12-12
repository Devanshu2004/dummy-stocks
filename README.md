# Dummy Stocks

Practise buying stocks and ETFs with imaginary money, and test price predictions against the market. No real money, no real orders, no accounts.

- **Trading:** start with $100,000 of imaginary money. Your portfolio is saved only in your browser.
- **Research:** your Python code reads prices from the site's API and sends predictions. The live price is drawn over them, and each model is scored against guessing "no change".
- **Demo:** made-up companies with simulated prices, so anyone can try it with no key.

## Run it on your computer

You need Node 22.12 or newer (`nvm use` picks the right one).

```sh
npm install
npm run dev
```

Open http://127.0.0.1:5173. The demo works straight away. The Research passcode on your own computer is `dummy`.

## Use real prices

1. Create a free account at https://app.alpaca.markets/signup. You do not need to add money.
2. Select **Paper** in the dashboard and generate API keys. The key starts with `PK`.
3. On the site, choose **Use real prices** and paste both parts.

To let Research use real prices too, copy `.env.example` to `.env`, add the same key there, and run `npm run check:alpaca`. It shows what your free account can read.

## Put it online for free

**1. GitHub.** Create an empty repository on github.com, then run:

```sh
git add -A
git commit -m "Dummy Stocks"
git remote add origin https://github.com/YOUR-NAME/dummy-stocks.git
git push -u origin main
```

`.env` is ignored by git, so your keys stay on your computer.

**2. Netlify.** Choose **Add new project > Import an existing project**, pick the repository and deploy. The settings come from `netlify.toml`. The demo and "use your own key" now work for everyone.

**3. Research, for you only.**

1. Create a free project at https://neon.com and copy its connection string into `.env` as `DATABASE_URL`.
2. Run `npm run db:migrate` to create the tables.
3. Run `npm run owner:passcode` and choose a passcode.
4. In Netlify, open **Project configuration > Environment variables** and add `DATABASE_URL`, `OWNER_PASSCODE_HASH`, `SESSION_SECRET`, `ALPACA_KEY_ID` and `ALPACA_SECRET_KEY`. Mark them as secret.
5. Deploy again so the site picks them up.

**Staying free.** Netlify's free plan has 300 credits a month and each live deploy uses 15. Collect changes and deploy them together. If the credits run out, the site pauses until the next month.

**Before sharing the link,** read [docs/alpaca-email.md](docs/alpaca-email.md). Alpaca asks for 30 days' notice before you offer others an app built on its service.

## Send predictions from Python

Open **Research > API**, get a key, then:

```sh
cd client
DUMMY_STOCKS_URL=https://your-site.netlify.app DUMMY_STOCKS_KEY=ds_live_... python3 example.py NVDA 5m
```

`example.py` runs two simple models and a target model that reads the other two. `dummystocks.py` needs nothing beyond Python.

Rules the API enforces:

- A live prediction may only cover bars that have not opened yet.
- Predictions cannot be changed. Send a new run instead.
- Predictions about the past must use `kind="backtest"`, and are scored separately.
- With `received_before`, you get only what existed at that moment, without real prices or scores. Use it when building training data for a model that reads other models.

The site does not run your models. They need to run somewhere at prediction time, such as a cluster, Colab or your computer.

## Good to know about the prices

- Live prices come from one exchange, IEX, so they can differ slightly from other sites. IEX volume is a small part of all trading.
- Bars cover regular hours only, and are labelled by the time they open. Hourly bars start at 9:30.
- Market holidays are worked out by rule. An unplanned closure must be added to `SPECIAL_CLOSURES` in `shared/calendar.ts`.

## Tests

```sh
npm test                                  # money, calendar, API and scoring rules
node scripts/browser-check.mjs            # demo in Chrome, needs `npm run dev`
node scripts/browser-check-live.mjs       # real-price path with stand-in Alpaca replies
node scripts/browser-check-research.mjs   # Research with the Python client, about 3 minutes
```

Charts by [TradingView Lightweight Charts](https://www.tradingview.com/).
