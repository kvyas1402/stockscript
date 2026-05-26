'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import styles from './page.module.css';

const API_URL = '/api/scan';

// ── Mini sparkline SVG ────────────────────────────────────
function ScoreBar({ value, max }) {
  const pct = Math.max(0, Math.min(100, (value / (max || 1)) * 100));
  return (
    <div className={styles.barBg}>
      <div className={styles.barFill} style={{ width: `${pct}%` }} />
    </div>
  );
}

// ── Regime mini chart using SVG ──────────────────────────
function RegimeChart({ data }) {
  const svgRef = useRef(null);

  useEffect(() => {
    if (!data?.prices?.length) return;
    const svg = svgRef.current;
    if (!svg) return;

    const W = svg.clientWidth || 900;
    const H = 260;
    const pad = { t: 20, r: 20, b: 40, l: 70 };
    const iW = W - pad.l - pad.r;
    const iH = H - pad.t - pad.b;

    const prices = data.prices;
    const dma = data.dma;
    const dates = data.dates;
    const n = prices.length;

    const allVals = [...prices, ...dma.filter(Boolean)];
    const minV = Math.min(...allVals) * 0.998;
    const maxV = Math.max(...allVals) * 1.002;

    const xScale = i => (i / (n - 1)) * iW;
    const yScale = v => iH - ((v - minV) / (maxV - minV)) * iH;

    const buildPath = (arr) => {
      let d = '';
      arr.forEach((v, i) => {
        if (v == null) return;
        const x = xScale(i);
        const y = yScale(v);
        d += (d === '' || arr[i - 1] == null) ? `M${x},${y}` : `L${x},${y}`;
      });
      return d;
    };

    // Build fill path (price area)
    let fillPath = '';
    prices.forEach((v, i) => {
      const x = xScale(i);
      const y = yScale(v);
      fillPath += i === 0 ? `M${x},${y}` : `L${x},${y}`;
    });
    fillPath += `L${xScale(n - 1)},${iH} L0,${iH} Z`;

    // Tick labels for X axis (every ~30 days)
    const xTicks = [];
    for (let i = 0; i < n; i += 30) xTicks.push(i);
    if (xTicks[xTicks.length - 1] !== n - 1) xTicks.push(n - 1);

    // Y ticks
    const yTickCount = 5;
    const yTicks = Array.from({ length: yTickCount }, (_, i) =>
      minV + (i / (yTickCount - 1)) * (maxV - minV)
    );

    svg.innerHTML = `
      <defs>
        <linearGradient id="areaGrad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#1e6fff" stop-opacity="0.18"/>
          <stop offset="100%" stop-color="#1e6fff" stop-opacity="0"/>
        </linearGradient>
        <clipPath id="chartClip">
          <rect x="0" y="0" width="${iW}" height="${iH}"/>
        </clipPath>
      </defs>
      <g transform="translate(${pad.l},${pad.t})">
        ${yTicks.map(v => `
          <line x1="0" y1="${yScale(v)}" x2="${iW}" y2="${yScale(v)}" stroke="#1e2d47" stroke-width="1"/>
          <text x="-8" y="${yScale(v) + 4}" text-anchor="end" fill="#4d6a96" font-size="11" font-family="Space Mono,monospace">
            ₹${Math.round(v).toLocaleString('en-IN')}
          </text>
        `).join('')}
        ${xTicks.map(i => `
          <text x="${xScale(i)}" y="${iH + 20}" text-anchor="middle" fill="#4d6a96" font-size="10" font-family="Space Mono,monospace">
            ${dates[i] || ''}
          </text>
        `).join('')}
        <g clip-path="url(#chartClip)">
          <path d="${fillPath}" fill="url(#areaGrad)"/>
          <path d="${buildPath(prices)}" fill="none" stroke="#1e6fff" stroke-width="2"/>
          <path d="${buildPath(dma)}" fill="none" stroke="#ff4757" stroke-width="1.5" stroke-dasharray="6,3"/>
        </g>
        <line x1="0" y1="${iH}" x2="${iW}" y2="${iH}" stroke="#1e2d47" stroke-width="1"/>
        <line x1="0" y1="0" x2="0" y2="${iH}" stroke="#1e2d47" stroke-width="1"/>
      </g>
    `;
  }, [data]);

  return (
    <svg
      ref={svgRef}
      width="100%"
      height={260}
      style={{ display: 'block' }}
    />
  );
}

// ── Score bar chart SVG ──────────────────────────────────
function ScoreBarChart({ rows }) {
  const top30 = rows.filter(r => r.rank <= 30);
  const maxScore = top30[0]?.score || 1;

  return (
    <div className={styles.scoreChartWrap}>
      {top30.map(r => {
        const barW = Math.max(2, (r.score / maxScore) * 100);
        const isSwing = r.rank <= 10;
        return (
          <div key={r.symbol} className={styles.scoreRow}>
            <span className={`${styles.scoreLabel} mono`}>{r.symbol}</span>
            <div className={styles.scoreBarOuter}>
              <div
                className={styles.scoreBarInner}
                style={{
                  width: `${barW}%`,
                  background: isSwing
                    ? 'linear-gradient(90deg, #cc9e2a, #ffc840)'
                    : 'linear-gradient(90deg, #0d4ecc, #1e6fff)',
                }}
              />
            </div>
            <span className={`${styles.scoreNum} mono`}>{r.score.toFixed(2)}</span>
          </div>
        );
      })}
    </div>
  );
}

// ── Main Dashboard ────────────────────────────────────────
export default function Dashboard() {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [tab, setTab] = useState('table');
  const [showN, setShowN] = useState(30);
  const [search, setSearch] = useState('');
  const [sortCol, setSortCol] = useState('rank');
  const [sortAsc, setSortAsc] = useState(true);
  const [lastFetchMs, setLastFetchMs] = useState(null);
  const [elapsed, setElapsed] = useState(0);
  const timerRef = useRef(null);

  const fetchData = useCallback(async (force = false) => {
    setLoading(true);
    setError(null);
    const t0 = Date.now();

    timerRef.current = setInterval(() => {
      setElapsed(Math.floor((Date.now() - t0) / 1000));
    }, 1000);

    try {
      const url = force ? `${API_URL}?force=1&t=${Date.now()}` : `${API_URL}?t=${Date.now()}`;
      const res = await fetch(url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      if (json.error) throw new Error(json.error);
      setData(json);
      setLastFetchMs(Date.now() - t0);
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
      clearInterval(timerRef.current);
      setElapsed(0);
    }
  }, []);

  useEffect(() => {
    fetchData();
    return () => clearInterval(timerRef.current);
  }, [fetchData]);

  const handleSort = (col) => {
    if (sortCol === col) setSortAsc(a => !a);
    else { setSortCol(col); setSortAsc(col === 'rank'); }
  };

  const visibleRows = (() => {
    if (!data?.rows) return [];
    let rows = [...data.rows];
    if (search) rows = rows.filter(r => r.symbol.includes(search.toUpperCase()));
    rows.sort((a, b) => {
      const va = a[sortCol], vb = b[sortCol];
      if (typeof va === 'string') return sortAsc ? va.localeCompare(vb) : vb.localeCompare(va);
      return sortAsc ? (va ?? -999) - (vb ?? -999) : (vb ?? -999) - (va ?? -999);
    });
    if (showN !== 9999) rows = rows.slice(0, showN);
    return rows;
  })();

  const isBull = data?.is_bull;
  const maxScore = data?.rows?.[0]?.score || 1;

  return (
    <div className={styles.page}>
      {/* ── HEADER ── */}
      <header className={styles.header}>
        <div className={styles.headerLeft}>
          <div className={styles.logoRow}>
            <span className={styles.logoIcon}>◈</span>
            <h1 className={styles.title}>Nifty 200 Momentum 30</h1>
            <span className={styles.betaBadge}>LIVE</span>
          </div>
          <p className={styles.subtitle}>
            Volatility-adjusted 6M &amp; 12M momentum · NSE Indices methodology · Yahoo Finance data
          </p>
        </div>
        <div className={styles.headerRight}>
          {data && (
            <span className={`${styles.genTime} mono`}>
              {data.cached ? `⚡ Cached` : `⟳ Fresh`} · {data.generated_at}
            </span>
          )}
          <button
            className={styles.refreshBtn}
            onClick={() => fetchData(true)}
            disabled={loading}
          >
            {loading
              ? <><span className={styles.spinner} /> Scanning… {elapsed > 0 && `${elapsed}s`}</>
              : '⟳ Refresh Scan'
            }
          </button>
        </div>
      </header>

      {/* ── ERROR STATE ── */}
      {error && (
        <div className={styles.errorBanner}>
          <strong>⚠ Scan failed:</strong> {error}
          <br />
          <small>The scan typically takes 60–120 seconds on first load (downloading 13 months of data for 150+ stocks). Please wait and retry.</small>
        </div>
      )}

      {/* ── LOADING STATE ── */}
      {loading && !data && (
        <div className={styles.loadingState}>
          <div className={styles.loadRing} />
          <div>
            <p className={styles.loadTitle}>Running momentum scan…</p>
            <p className={styles.loadSub}>
              Downloading 13 months of price data for 150+ NSE stocks via Yahoo Finance.
              <br />This takes <strong>60–120 seconds</strong> on first load.
              {elapsed > 0 && <span className="mono"> [{elapsed}s elapsed]</span>}
            </p>
          </div>
        </div>
      )}

      {data && (
        <>
          {/* ── REGIME BANNER ── */}
          <div className={`${styles.regime} ${isBull ? styles.regimeBull : styles.regimeBear}`}>
            <div className={styles.regimeLeft}>
              <span className={styles.regimeDot} style={{ background: isBull ? 'var(--green)' : 'var(--red)' }} />
              <div>
                <div className={styles.regimeLabel}>
                  {isBull ? '▲ BULL MARKET — Nifty above 200-DMA' : '▼ BEAR CAUTION — Nifty below 200-DMA'}
                </div>
                <div className={styles.regimeAdvice}>
                  {isBull
                    ? 'Momentum strategy ACTIVE — market in uptrend. Hold positions.'
                    : 'Consider moving to CASH. Momentum crashes are common below 200-DMA.'}
                </div>
              </div>
            </div>
            <div className={styles.regimeStats}>
              {[
                ['Nifty 50', data.nifty_price ? `₹${data.nifty_price.toLocaleString('en-IN')}` : '—'],
                ['200-DMA', data.dma200 ? `₹${data.dma200.toLocaleString('en-IN')}` : '—'],
                ['Gap', data.gap_pct != null ? `${data.gap_pct > 0 ? '+' : ''}${data.gap_pct}%` : '—'],
              ].map(([label, val]) => (
                <div key={label} className={styles.regimeStat}>
                  <div className={styles.regimeStatLabel}>{label}</div>
                  <div
                    className={`${styles.regimeStatVal} mono`}
                    style={label === 'Gap' ? { color: isBull ? 'var(--green)' : 'var(--red)' } : {}}
                  >{val}</div>
                </div>
              ))}
            </div>
          </div>

          {/* ── METRIC CARDS ── */}
          <div className={styles.cards}>
            {[
              { label: 'Stocks Ranked', val: data.scored_count, sub: 'Nifty 200 universe' },
              { label: 'Top 10 Avg Score', val: data.top10_avg_score?.toFixed(2), sub: 'Composite z-score' },
              {
                label: 'Nifty 50',
                val: data.nifty_price ? `₹${data.nifty_price.toLocaleString('en-IN')}` : '—',
                sub: `${isBull ? 'Above' : 'Below'} 200-DMA (${data.gap_pct != null ? (data.gap_pct > 0 ? '+' : '') + data.gap_pct + '%' : '—'})`,
                subColor: isBull ? 'var(--green)' : 'var(--red)',
              },
              { label: 'Rebalance', val: 'Monthly', sub: 'Swing: bi-weekly (top 10)' },
              {
                label: 'Strategy',
                val: isBull ? 'Active ✓' : 'Caution ⚠',
                valColor: isBull ? 'var(--green)' : 'var(--red)',
                sub: 'Based on 200-DMA regime',
              },
              {
                label: 'Last Scan',
                val: lastFetchMs ? `${(lastFetchMs / 1000).toFixed(0)}s` : '—',
                sub: data.cached ? 'from cache (15min TTL)' : 'fresh fetch',
              },
            ].map((c) => (
              <div key={c.label} className={styles.card}>
                <div className={styles.cardLabel}>{c.label}</div>
                <div
                  className={`${styles.cardVal} mono`}
                  style={c.valColor ? { color: c.valColor } : {}}
                >{c.val}</div>
                <div
                  className={styles.cardSub}
                  style={c.subColor ? { color: c.subColor } : {}}
                >{c.sub}</div>
              </div>
            ))}
          </div>

          {/* ── TABS ── */}
          <div className={styles.tabBar}>
            {[
              { id: 'table', label: '📊 Ranked Table' },
              { id: 'chart', label: '📈 Score Chart' },
              { id: 'regime', label: '🔭 Regime Chart' },
              { id: 'guide', label: '📖 Methodology' },
            ].map(t => (
              <button
                key={t.id}
                className={`${styles.tabBtn} ${tab === t.id ? styles.tabActive : ''}`}
                onClick={() => setTab(t.id)}
              >{t.label}</button>
            ))}
          </div>

          {/* ── TABLE TAB ── */}
          {tab === 'table' && (
            <div className={styles.tableSection}>
              <div className={styles.controls}>
                <select
                  className={styles.select}
                  value={showN}
                  onChange={e => setShowN(Number(e.target.value))}
                >
                  <option value={10}>Top 10 — Swing picks</option>
                  <option value={30}>Top 30 — Momentum 30</option>
                  <option value={9999}>All ranked stocks</option>
                </select>
                <input
                  className={styles.searchInput}
                  type="text"
                  placeholder="Search symbol…"
                  value={search}
                  onChange={e => setSearch(e.target.value)}
                />
                <div className={styles.legend}>
                  <span><span className={styles.dot} style={{ background: 'var(--gold)' }} />Rank 1–10 swing</span>
                  <span><span className={styles.dot} style={{ background: 'var(--green)' }} />Rank 11–30 momentum</span>
                </div>
              </div>

              <div className={styles.tblWrap}>
                <table className={styles.tbl}>
                  <thead>
                    <tr>
                      {[
                        ['rank', 'Rank'],
                        ['symbol', 'Symbol'],
                        ['last_price', 'Price'],
                        ['score', 'Score'],
                        ['z6', '6M Z'],
                        ['z12', '12M Z'],
                        ['ret6', '6M Return'],
                        ['ret12', '12M Return'],
                        [null, 'Signal'],
                        [null, 'Momentum'],
                      ].map(([col, label]) => (
                        <th
                          key={label}
                          className={col ? styles.sortable : ''}
                          onClick={col ? () => handleSort(col) : undefined}
                        >
                          {label}
                          {col && sortCol === col && (sortAsc ? ' ↑' : ' ↓')}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {visibleRows.map(r => {
                      const isSwing = r.rank <= 10;
                      const isMom = r.rank > 10 && r.rank <= 30;
                      return (
                        <tr key={r.symbol} className={isSwing ? styles.rowSwing : isMom ? styles.rowMom : styles.rowRest}>
                          <td>
                            <span className={`${styles.rankNum} mono ${isSwing ? styles.rankGold : isMom ? styles.rankGreen : styles.rankGray}`}>
                              {r.rank}
                            </span>
                          </td>
                          <td className={`${styles.sym} mono`}>{r.symbol}</td>
                          <td className={`${styles.price} mono`}>₹{r.last_price.toLocaleString('en-IN')}</td>
                          <td className={`${styles.scoreVal} mono`}>{r.score.toFixed(2)}</td>
                          <td className={`mono ${r.z6 >= 0 ? styles.pos : styles.neg}`}>{r.z6.toFixed(2)}</td>
                          <td className={`mono ${r.z12 >= 0 ? styles.pos : styles.neg}`}>{r.z12.toFixed(2)}</td>
                          <td className={`mono ${r.ret6 == null ? '' : r.ret6 >= 0 ? styles.pos : styles.neg}`}>
                            {r.ret6 == null ? '—' : `${r.ret6 >= 0 ? '+' : ''}${r.ret6.toFixed(1)}%`}
                          </td>
                          <td className={`mono ${r.ret12 == null ? '' : r.ret12 >= 0 ? styles.pos : styles.neg}`}>
                            {r.ret12 == null ? '—' : `${r.ret12 >= 0 ? '+' : ''}${r.ret12.toFixed(1)}%`}
                          </td>
                          <td>
                            {isSwing
                              ? <span className={`${styles.badge} ${styles.badgeSwing}`}>SWING</span>
                              : isMom
                              ? <span className={`${styles.badge} ${styles.badgeMom}`}>MOM30</span>
                              : null}
                          </td>
                          <td><ScoreBar value={r.score} max={maxScore} /></td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* ── SCORE CHART TAB ── */}
          {tab === 'chart' && (
            <div className={styles.chartSection}>
              <div className={styles.chartCard}>
                <div className={styles.chartTitle}>Composite Momentum Score — Top 30</div>
                <div className={styles.chartSub}>Gold = swing picks (top 10) · Blue = momentum 30</div>
                <ScoreBarChart rows={data.rows} />
              </div>
            </div>
          )}

          {/* ── REGIME CHART TAB ── */}
          {tab === 'regime' && (
            <div className={styles.chartSection}>
              <div className={styles.chartCard}>
                <div className={styles.chartTitle}>Nifty 50 vs 200-Day Moving Average</div>
                <div className={styles.chartSub}>
                  Blue = Nifty 50 · Red dashed = 200-DMA · Strategy is ACTIVE when blue is above red
                </div>
                <RegimeChart data={data.regime_chart} />
                <div className={styles.chartLegend}>
                  <span><span style={{ display: 'inline-block', width: 24, height: 2, background: '#1e6fff', verticalAlign: 'middle', marginRight: 6 }} />Nifty 50</span>
                  <span><span style={{ display: 'inline-block', width: 24, height: 2, background: '#ff4757', borderTop: '2px dashed #ff4757', verticalAlign: 'middle', marginRight: 6 }} />200-DMA</span>
                </div>
              </div>
            </div>
          )}

          {/* ── GUIDE TAB ── */}
          {tab === 'guide' && (
            <div className={styles.guideSection}>
              <div className={styles.guideCard}>
                <h2 className={styles.guideTitle}>How Nifty 200 Momentum 30 Works</h2>
                <table className={styles.guideTbl}>
                  <tbody>
                    {[
                      ['Universe', 'NSE Nifty 200 — liquid large and mid-cap stocks'],
                      ['6M Score', '6-month price return ÷ 6-month daily return standard deviation'],
                      ['12M Score', '12-month price return ÷ 12-month daily return standard deviation'],
                      ['Z-Score', 'Both scores are normalised across the universe (mean=0, stdev=1)'],
                      ['Composite', 'Average of both z-scores → final ranking'],
                      ['Momentum 30', 'Hold top 30 stocks, equal-weighted. Rebalance monthly.'],
                      ['Swing variant', 'Hold top 10 stocks only. Rebalance every 2 weeks.'],
                      ['Regime stop', 'Exit to cash if Nifty 50 closes below its 200-DMA on weekly basis'],
                      ['Backtested CAGR', '~19.3% (Apr 2005–Sep 2025) vs 14.3% for Nifty 200 TRI (Source: HDFC AMC, Oct 2025)'],
                      ['Exit rule', 'Stock drops from top 30 at rebalance. No intra-period stop-loss.'],
                    ].map(([k, v]) => (
                      <tr key={k}>
                        <td className={styles.guideKey}>{k}</td>
                        <td className={styles.guideVal}>{v}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <div className={styles.disclaimer}>
                  <strong>⚠ Risk Disclosure:</strong> Past performance does not guarantee future returns.
                  Momentum strategies can suffer sharp drawdowns during corrections (momentum crashes).
                  Pre-2015 track record is backtested. This tool is for educational and research purposes only — not financial advice.
                </div>
              </div>
            </div>
          )}

          {/* ── FOOTER ── */}
          <footer className={styles.footer}>
            <span><strong>Data:</strong> Yahoo Finance (yfinance)</span>
            <span><strong>Methodology:</strong> NSE Indices Nifty200 Momentum 30 whitepaper</span>
            <span><strong>Cache:</strong> 15 min server-side TTL</span>
            <span style={{ color: 'var(--red-dim)' }}>Not financial advice</span>
          </footer>
        </>
      )}
    </div>
  );
}
