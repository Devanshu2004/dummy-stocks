"""Two simple models and a target model that uses them. Replace the maths with your own.

Run it from this folder:
    DUMMY_STOCKS_URL=http://127.0.0.1:5173 DUMMY_STOCKS_KEY=ds_live_... python3 example.py NOVALT 5m
"""
import statistics
import sys

from dummystocks import DummyStocks

symbol = sys.argv[1] if len(sys.argv) > 1 else "NOVALT"
timeframe = sys.argv[2] if len(sys.argv) > 2 else "5m"
STEPS = 12

ds = DummyStocks()
ds.register("trend", "Continues the recent average change")
ds.register("average", "Drifts back to the recent average price")
ds.register("target", "Averages the latest predictions of the other two")

bars = ds.bars(symbol, timeframe, days={"1m": 2, "5m": 5, "1h": 30, "1d": 200}[timeframe])
closes = [b["c"] for b in bars][-48:]
now = ds.quote(symbol)["price"]
times = ds.next_bars(timeframe, STEPS)
change = [b - a for a, b in zip(closes, closes[1:])]
step, spread, middle = statistics.mean(change), statistics.stdev(change), statistics.mean(closes)


def send(model, values, inputs=None):
    points = [{"t": t, "close": v, "low": min(v, v - 1.6 * spread * (i + 1) ** 0.5), "high": v + 1.6 * spread * (i + 1) ** 0.5}
              for i, (t, v) in enumerate(zip(times, values))]
    run = ds.predict(model, symbol, timeframe, points, inputs)
    print(f"{model:8} sent {len(points)} points, run {run['id']}")
    return run


a = send("trend", [now + step * (i + 1) for i in range(STEPS)])
b = send("average", [now + (middle - now) * (1 - 0.9 ** (i + 1)) for i in range(STEPS)])

# The target reads the others' predictions through the API, like any other model would.
latest = {}
for run in ds.predictions(symbol, timeframe):
    if run["model"] in ("trend", "average"):
        latest.setdefault(run["model"], run)
values = [statistics.mean(p["close"] for p in pair) for pair in zip(*(r["points"] for r in latest.values()))]
send("target", values, inputs=[r["id"] for r in latest.values()])
