"""
Nifty 200 Momentum 30 — FastAPI Backend
Vercel Python Serverless Function
Endpoint: GET /api/scan
"""

from http.server import BaseHTTPRequestHandler
import json
import math
import urllib.request
import urllib.error
from datetime import datetime, timedelta
import time

NIFTY200_SYMBOLS = [
    "RELIANCE","TCS","HDFCBANK","BHARTIARTL","ICICIBANK","INFOSYS","SBIN",
    "HINDUNILVR","ITC","LT","KOTAKBANK","HCLTECH","AXISBANK","BAJFINANCE",
    "ASIANPAINT","MARUTI","TITAN","SUNPHARMA","ULTRACEMCO","NTPC","WIPRO",
    "ONGC","JSWSTEEL","POWERGRID","TECHM","ADANIPORTS","BAJAJFINSV","TATAMOTORS",
    "HINDALCO","COALINDIA","M&M","NESTLEIND","DRREDDY","DIVISLAB","CIPLA",
    "GRASIM","BPCL","INDUSINDBK","BRITANNIA","ADANIENT","APOLLOHOSP","TATACONSUM",
    "PIDILITIND","EICHERMOT","SIEMENS","HAVELLS","DABUR","MARICO","GODREJCP",
    "BERGEPAINT","ICICIGI","SBILIFE","HDFCLIFE","MUTHOOTFIN","CHOLAFIN",
    "BAJAJ-AUTO","HEROMOTOCO","BOSCHLTD","TATAPOWER","ADANIGREEN","ABB",
    "AMBUJACEM","ACC","GAIL","IOC","RECLTD","PFC","IRCTC","ZOMATO","DMART",
    "NAUKRI","INDIAMART","BANDHANBNK","IDFCFIRSTB","FEDERALBNK","PNB",
    "BANKBARODA","CANBK","UNIONBANK","MPHASIS","LTIM","COFORGE","PERSISTENT",
    "KPITTECH","OFSS","TORNTPHARM","ALKEM","AUROPHARMA","BIOCON","LUPIN",
    "MOTHERSON","BALKRISIND","MRF","APOLLOTYRE","JUBLFOOD","TRENT","COLPAL",
    "EMAMILTD","VOLTAS","POLYCAB","TATACOMM","NHPC","SJVN","IRFC","HUDCO",
    "DLF","GODREJPROP","OBEROIRLTY","PHOENIXLTD","PRESTIGE","MAXHEALTH",
    "FORTIS","INTERGLOBE","CONCOR","SUNTV","CAMS","CDSL","BSE","ANGELONE",
    "VBL","MCDOWELL-N","UBL","RADICO","EXIDEIND","AMARARAJA","TIINDIA",
    "SCHAEFFLER","SUNDRMFAST","TORNTPOWER","CESC","TATAELXSI","LTTS",
    "DIXON","AMBER","KAYNES","APLAPOLLO","JINDALSTEL","SAIL","NMDC",
    "NATIONALUM","HINDCOPPER","GMRINFRA","ZYDUSLIFE","ABBOTINDIA","PFIZER",
    "SANOFI","GLAXO","ASTRAL","SUPREMEIND","FINOLEXIND","HSCL","DEEPAKNTR",
    "AAVAS","CANFINHOME","PNBHOUSING","LICHSGFIN","HOMEFIRST","GRINDWELL",
]

NIFTY_INDEX = "^NSEI"
_cache = {"ts": 0, "data": None}
CACHE_TTL = 15 * 60

HEADERS = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
    "Accept": "application/json,text/html,*/*",
    "Accept-Language": "en-US,en;q=0.9",
    "Referer": "https://finance.yahoo.com/",
}


def fetch_prices(ticker, start_ts, end_ts):
    """Fetch daily close prices via Yahoo Finance v8 chart JSON API."""
    url = (
        f"https://query1.finance.yahoo.com/v8/finance/chart/{ticker}"
        f"?period1={start_ts}&period2={end_ts}&interval=1d&events=history"
    )
    for attempt in range(2):
        try:
            req = urllib.request.Request(url, headers=HEADERS)
            with urllib.request.urlopen(req, timeout=15) as resp:
                data = json.loads(resp.read().decode("utf-8"))
            result = data["chart"]["result"]
            if not result:
                return []
            closes = result[0]["indicators"]["adjclose"][0]["adjclose"]
            closes = [c for c in closes if c is not None]
            return closes if len(closes) >= 10 else []
        except Exception:
            if attempt == 0:
                # retry with query2
                url = url.replace("query1", "query2")
            else:
                return []
    return []


def mean(vals):
    return sum(vals) / len(vals)


def stdev(vals):
    m = mean(vals)
    return math.sqrt(sum((x - m) ** 2 for x in vals) / len(vals))


def log_returns(closes):
    return [math.log(closes[i] / closes[i - 1]) for i in range(1, len(closes)) if closes[i - 1] > 0]


def zscore_list(vals):
    m = mean(vals)
    sd = stdev(vals)
    if sd == 0:
        return [0.0] * len(vals)
    return [(v - m) / sd for v in vals]


def fetch_and_compute():
    end = datetime.today()
    start = end - timedelta(days=400)
    start_ts = int(start.timestamp())
    end_ts   = int(end.timestamp())

    results = []

    for sym in NIFTY200_SYMBOLS:
        ticker = sym.replace("&", "%26") + ".NS"
        closes = fetch_prices(ticker, start_ts, end_ts)
        if len(closes) < 60:
            continue

        last_price = closes[-1]
        w6, w12 = 126, 252

        ret6 = mom6 = ret12 = mom12 = None

        if len(closes) >= w6:
            ret6 = (closes[-1] - closes[-w6]) / closes[-w6]
            lr = log_returns(closes[-w6:])
            sd6 = stdev(lr) if len(lr) > 1 else 0
            mom6 = ret6 / sd6 if sd6 > 0 else None

        if len(closes) >= w12:
            ret12 = (closes[-1] - closes[-w12]) / closes[-w12]
            lr = log_returns(closes[-w12:])
            sd12 = stdev(lr) if len(lr) > 1 else 0
            mom12 = ret12 / sd12 if sd12 > 0 else None

        if mom6 is None or mom12 is None:
            continue

        results.append({
            "symbol": sym,
            "last_price": round(last_price, 2),
            "ret6": ret6,
            "ret12": ret12,
            "mom6_raw": mom6,
            "mom12_raw": mom12,
        })

    if not results:
        raise RuntimeError("No price data fetched — Yahoo Finance may be blocking requests")

    z6_raw  = zscore_list([r["mom6_raw"]  for r in results])
    z12_raw = zscore_list([r["mom12_raw"] for r in results])

    for i, r in enumerate(results):
        r["z6"]    = z6_raw[i]
        r["z12"]   = z12_raw[i]
        r["score"] = (z6_raw[i] + z12_raw[i]) / 2

    results.sort(key=lambda r: r["score"], reverse=True)
    for i, r in enumerate(results):
        r["rank"] = i + 1

    # Nifty regime
    nifty_price = dma200 = None
    is_bull = False
    regime_chart = {}

    nifty_closes = fetch_prices(NIFTY_INDEX, start_ts, end_ts)
    if len(nifty_closes) >= 200:
        nifty_price = round(nifty_closes[-1], 0)
        dma200      = round(mean(nifty_closes[-200:]), 0)
        is_bull     = nifty_price > dma200

        nifty_1y = nifty_closes[-252:]
        dma_series = []
        for i in range(len(nifty_1y)):
            window_start = len(nifty_closes) - len(nifty_1y) + i - 199
            if window_start >= 0:
                dma_series.append(round(mean(nifty_closes[window_start: window_start + 200]), 0))
            else:
                dma_series.append(None)

        today = datetime.today()
        dates = []
        for i in range(len(nifty_1y)):
            d = today - timedelta(days=len(nifty_1y) - 1 - i)
            dates.append(d.strftime("%d %b '%y"))

        regime_chart = {
            "dates":  dates,
            "prices": [round(p, 0) for p in nifty_1y],
            "dma":    dma_series,
        }

    top10_scores = [r["score"] for r in results if r["rank"] <= 10]
    top10_avg = round(mean(top10_scores), 3) if top10_scores else 0

    rows = []
    for r in results:
        rows.append({
            "rank":       r["rank"],
            "symbol":     r["symbol"],
            "last_price": r["last_price"],
            "score":      round(r["score"], 3),
            "z6":         round(r["z6"], 3),
            "z12":        round(r["z12"], 3),
            "ret6":       round(r["ret6"] * 100, 2) if r["ret6"] is not None else None,
            "ret12":      round(r["ret12"] * 100, 2) if r["ret12"] is not None else None,
        })

    gap_pct = None
    if nifty_price and dma200 and dma200 != 0:
        gap_pct = round((nifty_price - dma200) / dma200 * 100, 2)

    return {
        "generated_at":    datetime.now().strftime("%d %b %Y, %I:%M %p IST"),
        "scored_count":    len(results),
        "nifty_price":     nifty_price,
        "dma200":          dma200,
        "is_bull":         is_bull,
        "gap_pct":         gap_pct,
        "top10_avg_score": top10_avg,
        "rows":            rows,
        "regime_chart":    regime_chart,
    }


class handler(BaseHTTPRequestHandler):
    def do_GET(self):
        global _cache

        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, OPTIONS")
        self.send_header("Cache-Control", "no-store")
        self.end_headers()

        now = time.time()
        force = "force" in self.path

        if not force and _cache["data"] and (now - _cache["ts"]) < CACHE_TTL:
            payload = _cache["data"].copy()
            payload["cached"] = True
            payload["cache_age_seconds"] = int(now - _cache["ts"])
        else:
            try:
                payload = fetch_and_compute()
                payload["cached"] = False
                payload["cache_age_seconds"] = 0
                _cache = {"ts": now, "data": payload}
            except Exception as e:
                payload = {"error": str(e)}

        self.wfile.write(json.dumps(payload).encode())

    def do_OPTIONS(self):
        self.send_response(200)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, OPTIONS")
        self.end_headers()
