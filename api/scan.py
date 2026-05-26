"""
Nifty 200 Momentum 30 — FastAPI Backend
Vercel Python Serverless Function
Endpoint: GET /api/scan
"""

from http.server import BaseHTTPRequestHandler
import json
import numpy as np
import pandas as pd
import yfinance as yf
from datetime import datetime, timedelta
import time

# ── Universe ─────────────────────────────────────────────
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

# Simple in-memory cache (shared across warm lambda invocations)
_cache = {"ts": 0, "data": None}
CACHE_TTL = 15 * 60  # 15 minutes


def fetch_and_compute():
    """Core computation: fetch prices → compute scores → return dict."""
    end = datetime.today()
    start = end - timedelta(days=400)

    ns_tickers = [s.replace("&", "%26") + ".NS" for s in NIFTY200_SYMBOLS]
    all_tickers = ns_tickers + [NIFTY_INDEX]

    frames = []
    batch_size = 40
    for i in range(0, len(all_tickers), batch_size):
        batch = all_tickers[i:i + batch_size]
        try:
            raw = yf.download(
                batch,
                start=start.strftime("%Y-%m-%d"),
                end=end.strftime("%Y-%m-%d"),
                interval="1d",
                auto_adjust=True,
                progress=False,
                threads=True,
            )
            if "Close" in raw.columns:
                frames.append(raw["Close"])
            elif isinstance(raw.columns, pd.MultiIndex):
                frames.append(raw["Close"])
            else:
                frames.append(raw[["Close"]].rename(columns={"Close": batch[0]}))
        except Exception:
            pass

    if not frames:
        raise RuntimeError("No price data downloaded")

    prices = pd.concat(frames, axis=1)
    rename = {ns: sym for ns, sym in zip(ns_tickers, NIFTY200_SYMBOLS)}
    prices.rename(columns=rename, inplace=True)
    prices.dropna(how="all", inplace=True)

    # Momentum scores
    daily_log = np.log(prices / prices.shift(1))
    results = []

    for sym in NIFTY200_SYMBOLS:
        if sym not in prices.columns:
            continue
        col = prices[sym].dropna()
        if len(col) < 60:
            continue

        last_price = float(col.iloc[-1])
        w6, w12 = 126, 252

        ret6 = mom6 = ret12 = mom12 = np.nan
        if len(col) >= w6:
            ret6 = (col.iloc[-1] - col.iloc[-w6]) / col.iloc[-w6]
            std6 = daily_log[sym].dropna().iloc[-w6:].std()
            mom6 = ret6 / std6 if std6 > 0 else np.nan
        if len(col) >= w12:
            ret12 = (col.iloc[-1] - col.iloc[-w12]) / col.iloc[-w12]
            std12 = daily_log[sym].dropna().iloc[-w12:].std()
            mom12 = ret12 / std12 if std12 > 0 else np.nan

        results.append({
            "symbol": sym,
            "last_price": round(last_price, 2),
            "ret6": ret6,
            "ret12": ret12,
            "mom6_raw": mom6,
            "mom12_raw": mom12,
        })

    df = pd.DataFrame(results).dropna(subset=["mom6_raw", "mom12_raw"])

    def zscore(s):
        m, sd = s.mean(), s.std()
        return (s - m) / sd if sd > 0 else s * 0

    df["z6"] = zscore(df["mom6_raw"])
    df["z12"] = zscore(df["mom12_raw"])
    df["score"] = (df["z6"] + df["z12"]) / 2
    df.sort_values("score", ascending=False, inplace=True)
    df.reset_index(drop=True, inplace=True)
    df["rank"] = df.index + 1

    # Regime
    nifty_price = dma200 = None
    is_bull = False
    regime_chart = {}

    if NIFTY_INDEX in prices.columns:
        nifty = prices[NIFTY_INDEX].dropna()
        if len(nifty) >= 200:
            nifty_price = round(float(nifty.iloc[-1]), 0)
            dma200 = round(float(nifty.iloc[-200:].mean()), 0)
            is_bull = nifty_price > dma200
            nifty_1y = nifty.iloc[-252:]
            dma_series = nifty.rolling(200).mean().iloc[-252:]
            regime_chart = {
                "dates": [d.strftime("%d %b '%y") for d in nifty_1y.index],
                "prices": [round(float(p), 0) for p in nifty_1y.values],
                "dma": [round(float(p), 0) if not np.isnan(p) else None for p in dma_series.values],
            }

    # Serialize
    rows = []
    for _, r in df.iterrows():
        rows.append({
            "rank": int(r["rank"]),
            "symbol": r["symbol"],
            "last_price": r["last_price"],
            "score": round(float(r["score"]), 3),
            "z6": round(float(r["z6"]), 3),
            "z12": round(float(r["z12"]), 3),
            "ret6": round(float(r["ret6"]) * 100, 2) if not pd.isna(r["ret6"]) else None,
            "ret12": round(float(r["ret12"]) * 100, 2) if not pd.isna(r["ret12"]) else None,
        })

    return {
        "generated_at": datetime.now().strftime("%d %b %Y, %I:%M %p IST"),
        "scored_count": len(df),
        "nifty_price": nifty_price,
        "dma200": dma200,
        "is_bull": is_bull,
        "gap_pct": round((nifty_price - dma200) / dma200 * 100, 2) if (nifty_price and dma200) else None,
        "top10_avg_score": round(float(df[df["rank"] <= 10]["score"].mean()), 3),
        "rows": rows,
        "regime_chart": regime_chart,
    }


class handler(BaseHTTPRequestHandler):
    def do_GET(self):
        global _cache

        # CORS headers
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, OPTIONS")
        self.send_header("Cache-Control", "no-store")
        self.end_headers()

        now = time.time()
        force = "force" in self.path

        if not force and _cache["data"] and (now - _cache["ts"]) < CACHE_TTL:
            payload = _cache["data"]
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
