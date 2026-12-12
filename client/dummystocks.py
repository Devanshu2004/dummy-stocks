"""Small client for the Dummy Stocks API. Needs only Python 3.9 or newer.

    from dummystocks import DummyStocks
    ds = DummyStocks(url="https://your-site.netlify.app", api_key="ds_live_...")
    bars = ds.bars("NVDA", "5m", days=30)
"""
import json
import os
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone

MAX_DAYS = {"1m": 10, "5m": 60, "1h": 750, "1d": 4000}


class DummyStocksError(Exception):
    """The site refused a request. The message says why."""


def _iso(t):
    if isinstance(t, datetime):
        if t.tzinfo is None:
            raise ValueError("Use a datetime with a time zone, such as datetime.now(timezone.utc).")
        return t.astimezone(timezone.utc).isoformat().replace("+00:00", "Z")
    return t


class DummyStocks:
    def __init__(self, url=None, api_key=None, timeout=60):
        self.url = (url or os.environ["DUMMY_STOCKS_URL"]).rstrip("/")
        self._key = api_key or os.environ["DUMMY_STOCKS_KEY"]
        self.timeout = timeout

    def _call(self, method, path, params=None, body=None):
        query = urllib.parse.urlencode({k: _iso(v) for k, v in (params or {}).items() if v is not None})
        request = urllib.request.Request(
            f"{self.url}/v1/{path}" + (f"?{query}" if query else ""),
            method=method,
            data=None if body is None else json.dumps(body, allow_nan=False).encode(),
            headers={"Authorization": f"Bearer {self._key}", "Content-Type": "application/json", "User-Agent": "dummystocks-python"},
        )
        try:
            with urllib.request.urlopen(request, timeout=self.timeout) as response:
                return json.load(response)
        except urllib.error.HTTPError as e:
            try:
                message = json.load(e)["error"]
            except Exception:
                message = f"The site answered with error {e.code}."
            raise DummyStocksError(message) from None

    def bars(self, symbol, timeframe, days=None, start=None, end=None, finished_only=True):
        """Price history, oldest first: a list of dicts with t, o, h, l, c, v.

        The newest bar may still be forming. It is left out unless finished_only=False.
        Long requests are split into several calls.
        """
        end = end or datetime.now(timezone.utc)
        if isinstance(end, str) or isinstance(start, str):
            raise ValueError("start and end must be datetimes with a time zone.")
        start = start or end - timedelta(days=days or MAX_DAYS[timeframe])
        out, step = [], timedelta(days=MAX_DAYS[timeframe])
        while start < end:
            stop = min(start + step, end)
            out += self._call("GET", "bars", {"symbol": symbol, "timeframe": timeframe, "start": start, "end": stop})["bars"]
            start = stop
        seen = {b["t"]: b for b in out}
        return [b for b in seen.values() if b["final"] or not finished_only]

    def quote(self, symbol):
        return self._call("GET", f"quotes/{urllib.parse.quote(symbol, safe='')}")

    def next_bars(self, timeframe, n=1):
        """Start times of the next n bars, skipping nights, weekends and holidays."""
        return self._call("GET", "next-bars", {"timeframe": timeframe, "n": n})["times"]

    def register(self, name, description=""):
        """Adds a model. Does nothing if the name already exists."""
        return self._call("POST", "models", body={"name": name, "description": description})

    def models(self):
        return self._call("GET", "models")["models"]

    def predict(self, model, symbol, timeframe, points, inputs=None, kind="live"):
        """Sends one prediction run. points: [{"t": ..., "close": ..., "low": ..., "high": ...}].

        low and high are optional. inputs is a list of run ids this model used.
        Use kind="backtest" for predictions about the past.
        """
        points = [{**p, "t": _iso(p["t"]), **{k: float(p[k]) for k in ("close", "low", "high") if k in p}} for p in points]
        return self._call("POST", "predictions", body={
            "model": model, "symbol": symbol, "timeframe": timeframe, "points": points, "inputs": inputs or [], "kind": kind})

    def predictions(self, symbol=None, timeframe=None, model=None, received_before=None, received_after=None, kind="live", limit=100):
        """Runs from any model, newest first.

        When building training data, pass received_before=<the moment you are predicting from>.
        It returns only what existed then, without real prices or scores.
        """
        return self._call("GET", "predictions", {
            "symbol": symbol, "timeframe": timeframe, "model": model, "received_before": received_before,
            "received_after": received_after, "kind": kind, "limit": limit})["predictions"]

    def score(self, run_id):
        return self._call("GET", f"predictions/{run_id}/score")
