// kpi-card.jsx — the KPI card component family for Tableau viz-extension.
// Exports KPICard (the main composable card) plus helpers (TrendArea, ComparisonTag).
// All sizing is fluid so the same component renders well at tile / card / hero scales.

const KPI_TOKENS = {
  // Teal / slate — chosen to be visibly distinct from any vendor reference.
  primary: '#0D9488',
  primarySoft: '#5EEAD4',
  primaryWash: '#CCFBF1',
  // Positive / negative semantic. Slightly softer green so the accent reads
  // as the primary KPI color and the delta is a secondary signal.
  good: '#15803D',
  goodSoft: '#DCFCE7',
  bad: '#B91C1C',
  badSoft: '#FEE2E2',
  neutral: '#64748B',
  // Text — slate, not pure black, for a calmer enterprise feel.
  ink: '#0F172A',
  inkMuted: '#475569',
  inkFaint: '#94A3B8',
  // Surface.
  surface: '#FFFFFF',
  surfaceAlt: '#F8FAFC',
  border: '#E2E8F0',
};

// ─── color utilities ────────────────────────────────────────────────────
function rgba(hex, alpha) {
  const m = (hex || '').match(/^#?([0-9A-Fa-f]{2})([0-9A-Fa-f]{2})([0-9A-Fa-f]{2})$/);
  if (!m) return hex;
  return `rgba(${parseInt(m[1], 16)}, ${parseInt(m[2], 16)}, ${parseInt(m[3], 16)}, ${alpha})`;
}

// Computes an attention-grabbing outline + bg tint for the card.
// Driven by the percentile rank of the current period among its peers when
// available (the most meaningful signal); falls back to |% change| when no
// peer distribution exists. The further from the median (or from 0% change),
// the louder the treatment. Direction-colored: green when the move is "good"
// for this metric, red when "bad".
function notabilityStyle({ percentile, pct, goodDirection }) {
  let intensity = 0;
  let isGood = null;
  if (percentile != null) {
    // Distance from the median, doubled so the tier scale stays 0-100.
    intensity = Math.abs(percentile - 50) * 2;
    isGood = goodDirection === 'up' ? percentile >= 50 : percentile <= 50;
  } else if (pct != null) {
    intensity = Math.min(100, Math.abs(pct) * 2);
    isGood = goodDirection === 'up' ? pct >= 0 : pct <= 0;
  } else {
    return null;
  }
  if (intensity < 30) return null;

  const color = isGood ? KPI_TOKENS.good : KPI_TOKENS.bad;
  let tier;
  if (intensity >= 80)      tier = { w: 2,   oA: 0.80, bgA: 0.10  };
  else if (intensity >= 55) tier = { w: 1.5, oA: 0.55, bgA: 0.05  };
  else                      tier = { w: 1,   oA: 0.30, bgA: 0.025 };
  return {
    outline: `${tier.w}px solid ${rgba(color, tier.oA)}`,
    outlineOffset: `-${tier.w}px`,
    background: `linear-gradient(${rgba(color, tier.bgA)}, ${rgba(color, tier.bgA)}), ${KPI_TOKENS.surface}`,
  };
}

// ─── number formatting ───────────────────────────────────────────────────
// Format raw seconds as HH:MM:SS. Hours overflow past 24 instead of rolling
// into a day component so the field width stays predictable (`72:30:00`
// rather than `3 00:30:00`). Fractional seconds are rounded.
function formatDuration(seconds) {
  if (seconds == null || isNaN(seconds)) return '—';
  const s = Math.round(Math.abs(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const pad = (n) => String(n).padStart(2, '0');
  return `${pad(h)}:${pad(m)}:${pad(sec)}`;
}

function formatNumber(n, opts) {
  const { format = 'number', decimals = 0, currency = '$', compact = false } = opts || {};
  if (n == null || isNaN(n)) return '—';
  if (format === 'duration') {
    const sign = n < 0 ? '−' : '';
    return sign + formatDuration(n);
  }
  const abs = Math.abs(n);
  const sign = n < 0 ? '-' : '';
  let body;
  if (compact && abs >= 1000) {
    const tiers = [
      { v: 1e12, s: 'T' }, { v: 1e9, s: 'B' }, { v: 1e6, s: 'M' }, { v: 1e3, s: 'K' },
    ];
    const tier = tiers.find((t) => abs >= t.v);
    const scaled = abs / tier.v;
    // Keep 1 decimal while the scaled value is < 10 (4.1K, 1.2M) so a 4,050
    // doesn't collapse to a flat "4K"; drop to whole numbers above that (12K).
    const dec = decimals > 0 ? decimals : (scaled < 10 ? 1 : 0);
    body = scaled.toFixed(dec).replace(/\.0+$/, '') + tier.s;
  } else {
    body = abs.toLocaleString('en-US', {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    });
  }
  if (format === 'currency') return sign + currency + body;
  if (format === 'percent') return sign + body + '%';
  return sign + body;
}

function formatDelta(delta, opts) {
  if (delta == null) return null;
  const sign = delta > 0 ? '+' : delta < 0 ? '−' : '';
  const abs = Math.abs(delta);
  const formatted = formatNumber(abs, opts);
  // Drop any leading currency / minus / unicode-minus from formatted, we
  // manage sign ourselves.
  const stripped = formatted.replace(/^[-+−]/, '');
  return sign + ' ' + stripped;
}

// ─── auto-insight ────────────────────────────────────────────────────────
function ordinal(n) {
  const s = ['th', 'st', 'nd', 'rd'];
  const v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}

// Build a short narrative line from the series + comparison. Pure derivation,
// no external service. Leads with direction only when there's no comparison
// chip already showing it, then adds whatever's genuinely new — a run streak
// and a record / "highest since" callout. Returns null when there's nothing
// worth saying. e.g.:
//   "3rd straight increase · highest since May 2018"
//   "Down 12% vs prior month · record low"
function buildInsight({ series, seriesLabels, pct, delta, comparisonLabel }) {
  if (!series || series.length < 3) return null;
  const hasChip = delta != null && pct != null && isFinite(pct);
  const clauses = [];

  // 1. Direction — skipped when the delta chip already states it.
  if (!hasChip && pct != null && isFinite(pct)) {
    if (Math.abs(pct) <= 0.5) {
      clauses.push(`Flat ${comparisonLabel || ''}`.trim());
    } else {
      const mag = Math.abs(pct) >= 10 ? Math.round(Math.abs(pct)) : Math.abs(pct).toFixed(1);
      clauses.push(`${pct > 0 ? 'Up' : 'Down'} ${mag}% ${comparisonLabel || ''}`.trim());
    }
  }

  // 2. Run streak — consecutive same-direction steps at the tail.
  let streak = 0, dir = 0;
  for (let i = series.length - 1; i > 0; i--) {
    const step = series[i] - series[i - 1];
    const s = step > 0 ? 1 : step < 0 ? -1 : 0;
    if (s === 0) break;
    if (dir === 0) dir = s;
    if (s === dir) streak++; else break;
  }
  if (streak >= 2) {
    clauses.push(`${ordinal(streak)} straight ${dir > 0 ? 'increase' : 'decrease'}`);
  }

  // 3. Record / "highest since".
  const last = series[series.length - 1];
  if (series.length >= 4) {
    const earlier = series.slice(0, -1);
    const maxEarlier = Math.max(...earlier);
    const minEarlier = Math.min(...earlier);
    if (last > maxEarlier) {
      clauses.push('record high');
    } else if (last < minEarlier) {
      clauses.push('record low');
    } else if (seriesLabels) {
      // Most recent earlier bucket that matched or exceeded the latest value.
      let sinceIdx = -1;
      for (let i = earlier.length - 1; i >= 0; i--) {
        if (earlier[i] >= last) { sinceIdx = i; break; }
      }
      if (sinceIdx >= 0 && sinceIdx <= earlier.length - 3 && seriesLabels[sinceIdx]) {
        clauses.push(`highest since ${seriesLabels[sinceIdx]}`);
      }
    }
  }

  if (clauses.length === 0) return null;
  const text = clauses.join(' · ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

// ─── trend chart ─────────────────────────────────────────────────────────
// Generates a smoothed SVG area path through the given series using a
// monotonic cubic-ish smoothing (simple Catmull-Rom approximation).
function smoothPath(points) {
  if (points.length < 2) return '';
  const d = [`M ${points[0].x} ${points[0].y}`];
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[i - 1] || points[i];
    const p1 = points[i];
    const p2 = points[i + 1];
    const p3 = points[i + 2] || p2;
    // Tension 0.5 (Catmull-Rom).
    const c1x = p1.x + (p2.x - p0.x) / 6;
    const c1y = p1.y + (p2.y - p0.y) / 6;
    const c2x = p2.x - (p3.x - p1.x) / 6;
    const c2y = p2.y - (p3.y - p1.y) / 6;
    d.push(`C ${c1x} ${c1y}, ${c2x} ${c2y}, ${p2.x} ${p2.y}`);
  }
  return d.join(' ');
}

// Measure the chart's real rendered pixel box so the SVG can draw 1:1 instead
// of stretching a fixed viewBox with preserveAspectRatio="none". The stretch
// is what distorts text and turns circular markers into teardrops on tall
// tiles; drawing at true size keeps everything crisp and proportional.
function useMeasuredSize(fallbackW, fallbackH) {
  const ref = React.useRef(null);
  const [size, setSize] = React.useState(null);
  React.useEffect(() => {
    if (!ref.current) return;
    const ro = new ResizeObserver((entries) => {
      for (const e of entries) {
        const cr = e.contentRect;
        if (cr.width > 0 && cr.height > 0) {
          setSize({ w: Math.round(cr.width), h: Math.round(cr.height) });
        }
      }
    });
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, []);
  return [ref, size || { w: fallbackW, h: fallbackH }];
}

function TrendArea({
  series,
  width: propW = 280,
  height: propH = 100,
  color = KPI_TOKENS.primary,
  fillFrom,
  fillTo,
  showAxis = false,
  interactive = true,
  hoverIndex = null,
  onHover = () => {},
  scaleMode = 'fromZero',   // 'fromZero' | 'tight'
  boundaryIndex = null,     // bucket index where the comparison split occurs
  onBucketClick = null,     // (index) => void — when set, the line/area surface is clickable
  showValueLabels = false,  // not used in area chart (would clutter); kept for API parity
  valueLabelFor = null,     // (value) => string — formatter; required when showValueLabels is on
  showRangeBand = false,    // faint ±1σ band + min/max markers
  ghostSeries = null,       // prior-year values parallel to `series` (null entries = gap)
}) {
  const [wrapRef, sz] = useMeasuredSize(propW, propH);
  const width = sz.w;
  const height = sz.h;
  const padX = 4;
  const padY = 6;
  const w = width - padX * 2;
  const h = height - padY * 2;
  // `fromZero` anchors the y-axis at 0 (or below 0 if values dip negative)
  // so cards with different value magnitudes are visually comparable.
  // `tight` reproduces the legacy auto-fit behavior for fine-grained
  // fluctuation reading. The ghost (prior-year) values are folded into the
  // extent so the overlay line never clips.
  const ghostVals = ghostSeries ? ghostSeries.filter((v) => v != null && isFinite(v)) : [];
  const rawLo = Math.min(...series, ...ghostVals);
  const rawHi = Math.max(...series, ...ghostVals);
  const lo = scaleMode === 'fromZero' ? Math.min(0, rawLo) : rawLo;
  const hi = rawHi;
  const range = hi - lo || 1;
  const yFor = (v) => padY + h - ((v - lo) / range) * h;
  const pts = series.map((v, i) => ({
    x: padX + (i * w) / Math.max(1, series.length - 1),
    y: yFor(v),
  }));

  // ±1σ "normal range" band around the mean, clamped to the visible extent.
  let band = null;
  if (showRangeBand && series.length >= 3) {
    const mean = series.reduce((s, v) => s + v, 0) / series.length;
    const sd = Math.sqrt(series.reduce((s, v) => s + (v - mean) ** 2, 0) / series.length);
    if (sd > 0) {
      const top = yFor(Math.min(hi, mean + sd));
      const bot = yFor(Math.max(lo, mean - sd));
      band = { y: top, height: Math.max(1, bot - top) };
    }
  }
  // Min / max markers — skipped on dense charts where they'd just clutter.
  let minI = -1, maxI = -1;
  if (showRangeBand && series.length >= 4 && series.length <= 80) {
    let mn = Infinity, mx = -Infinity;
    series.forEach((v, i) => { if (v < mn) { mn = v; minI = i; } if (v > mx) { mx = v; maxI = i; } });
  }
  // Prior-year ghost polyline — broken across null gaps.
  let ghostPath = '';
  if (ghostSeries) {
    let pen = 'M';
    ghostSeries.forEach((v, i) => {
      if (v == null || !isFinite(v)) { pen = 'M'; return; }
      ghostPath += `${pen} ${pts[i].x} ${yFor(v)} `;
      pen = 'L';
    });
  }
  const linePath = smoothPath(pts);
  const areaPath = linePath + ` L ${pts[pts.length - 1].x} ${height} L ${pts[0].x} ${height} Z`;
  const gid = React.useId();

  function nearestIndex(clientX, currentTarget) {
    const rect = currentTarget.getBoundingClientRect();
    // Map the mouse position from CSS pixels into SVG-viewBox coordinates so
    // we can compare against pts[i].x (which is in viewBox units, not pixels).
    const svgX = ((clientX - rect.left) / rect.width) * width;
    let bestI = 0;
    let bestD = Infinity;
    for (let i = 0; i < pts.length; i++) {
      const d = Math.abs(pts[i].x - svgX);
      if (d < bestD) { bestD = d; bestI = i; }
    }
    return bestI;
  }

  function handleMove(e) {
    if (!interactive) return;
    onHover(nearestIndex(e.clientX, e.currentTarget));
  }
  function handleClick(e) {
    if (!onBucketClick) return;
    onBucketClick(nearestIndex(e.clientX, e.currentTarget));
  }

  // Boundary marker between the comparison period and the current period.
  // Drawn at the midpoint between the buckets on either side of the split
  // so it never sits directly on a data point.
  let boundaryX = null;
  if (boundaryIndex != null && boundaryIndex > 0 && boundaryIndex < pts.length) {
    boundaryX = (pts[boundaryIndex - 1].x + pts[boundaryIndex].x) / 2;
  }

  return (
    <div ref={wrapRef} style={{ width: '100%', height: '100%', lineHeight: 0 }}>
    <svg
      viewBox={`0 0 ${width} ${height}`}
      width={width}
      height={height}
      onMouseMove={handleMove}
      onMouseLeave={() => onHover(null)}
      onClick={handleClick}
      style={{ display: 'block', cursor: onBucketClick ? 'pointer' : 'default' }}
    >
      <defs>
        <linearGradient id={`fill-${gid}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={fillFrom || color} stopOpacity="0.35" />
          <stop offset="100%" stopColor={fillTo || color} stopOpacity="0.06" />
        </linearGradient>
      </defs>
      {band && (
        <rect x={padX} y={band.y} width={w} height={band.height}
          fill={KPI_TOKENS.inkFaint} fillOpacity="0.10" rx="1" />
      )}
      <path d={areaPath} fill={`url(#fill-${gid})`} />
      {ghostPath && (
        <path d={ghostPath} fill="none" stroke={KPI_TOKENS.inkMuted}
          strokeOpacity="0.45" strokeWidth="1.25" strokeDasharray="3 3"
          strokeLinecap="round" strokeLinejoin="round" />
      )}
      <path d={linePath} fill="none" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      {minI >= 0 && (
        <circle cx={pts[minI].x} cy={pts[minI].y} r="2.5"
          fill="#fff" stroke={KPI_TOKENS.inkFaint} strokeWidth="1.25" />
      )}
      {maxI >= 0 && (
        <circle cx={pts[maxI].x} cy={pts[maxI].y} r="2.5"
          fill={KPI_TOKENS.inkMuted} stroke="#fff" strokeWidth="1" />
      )}
      {boundaryX != null && (
        <line
          x1={boundaryX} x2={boundaryX} y1={padY} y2={height - padY}
          stroke={KPI_TOKENS.inkFaint} strokeOpacity="0.5" strokeWidth="1" strokeDasharray="2 3"
        />
      )}
      {/* Permanent marker on the latest bucket so the eye lands there even
          without hover. Larger, filled with the line color; the hover circle
          (white-fill, color-stroke) draws on top when present. */}
      {pts.length > 0 && hoverIndex !== pts.length - 1 && (
        <circle
          cx={pts[pts.length - 1].x} cy={pts[pts.length - 1].y} r="4"
          fill={color} stroke="#fff" strokeWidth="1.5"
        />
      )}
      {hoverIndex != null && pts[hoverIndex] && (
        <>
          <line
            x1={pts[hoverIndex].x} x2={pts[hoverIndex].x}
            y1={padY} y2={height - padY}
            stroke={color} strokeOpacity="0.25" strokeWidth="1" strokeDasharray="3 3"
          />
          <circle
            cx={pts[hoverIndex].x} cy={pts[hoverIndex].y} r="5"
            fill="#fff" stroke={color} strokeWidth="2"
          />
        </>
      )}
    </svg>
    </div>
  );
}

// ─── trend bars (column micro-chart) ────────────────────────────────────
// Vertical column chart for the trend. Used as the default chart style so
// the card visually diverges from a smooth-area-fill reference.
function TrendBars({
  series,
  width: propW = 280,
  height: propH = 100,
  color = KPI_TOKENS.primary,
  interactive = true,
  hoverIndex = null,
  onHover = () => {},
  scaleMode = 'fromZero',   // 'fromZero' | 'tight'
  boundaryIndex = null,
  onBucketClick = null,
  showValueLabels = false,  // draw the bucket value as a small label above each bar
  valueLabelFor = null,     // (value) => string — formatter for the labels
  goodDirection = 'up',     // 'up' | 'down' — keys the bar-opacity encoding (good side = bold, bad side = faded)
  showRangeBand = false,    // faint ±1σ band + min/max markers
  ghostSeries = null,       // prior-year values parallel to `series` (null entries = gap)
}) {
  const [wrapRef, sz] = useMeasuredSize(propW, propH);
  const width = sz.w;
  const height = sz.h;
  const padX = 6;
  const padY = 6;
  const w = width - padX * 2;
  const h = height - padY * 2;
  // `tight` fits to the series min/max — useful for stable metrics where
  // small fluctuations are the signal. Default `fromZero` always anchors at
  // zero (or below if values go negative) so cards with different
  // magnitudes are visually comparable. Ghost (prior-year) values are folded
  // into the extent so the overlay line never clips.
  const ghostVals = ghostSeries ? ghostSeries.filter((v) => v != null && isFinite(v)) : [];
  const rawLo = Math.min(...series, ...ghostVals);
  const rawHi = Math.max(...series, ...ghostVals);
  const lo = scaleMode === 'tight' ? rawLo : Math.min(0, rawLo);
  const hi = rawHi;
  const range = hi - lo || 1;
  const yFor = (v) => padY + h - ((v - lo) / range) * h;
  const n = series.length;
  // Lay bars on equal-width slots so they always fit the chart no matter how
  // many buckets there are. The gap is a fraction of the slot (capped), and
  // barW is clamped positive — otherwise a long series (e.g. ~150 monthly
  // buckets) drives the bar width negative and SVG drops every bar, leaving
  // an empty chart.
  const slot = w / n;
  const gap = Math.min(slot * 0.18, 6);
  const barW = Math.max(0.75, slot - gap);
  const barCenter = (i) => padX + i * slot + barW / 2;

  // ±1σ "normal range" band around the mean, clamped to the visible extent.
  let band = null;
  if (showRangeBand && n >= 3) {
    const mean = series.reduce((s, v) => s + v, 0) / n;
    const sd = Math.sqrt(series.reduce((s, v) => s + (v - mean) ** 2, 0) / n);
    if (sd > 0) {
      const top = yFor(Math.min(hi, mean + sd));
      const bot = yFor(Math.max(lo, mean - sd));
      band = { y: top, height: Math.max(1, bot - top) };
    }
  }
  // Min / max markers — only on sparse charts where they read clearly.
  let minI = -1, maxI = -1;
  if (showRangeBand && n >= 4 && n <= 80) {
    let mn = Infinity, mx = -Infinity;
    series.forEach((v, i) => { if (v < mn) { mn = v; minI = i; } if (v > mx) { mx = v; maxI = i; } });
  }
  // Prior-year ghost polyline through bar centers, broken across null gaps.
  let ghostPath = '';
  if (ghostSeries) {
    let pen = 'M';
    ghostSeries.forEach((v, i) => {
      if (v == null || !isFinite(v)) { pen = 'M'; return; }
      ghostPath += `${pen} ${barCenter(i)} ${yFor(v)} `;
      pen = 'L';
    });
  }

  function indexAt(clientX, currentTarget) {
    const rect = currentTarget.getBoundingClientRect();
    const x = ((clientX - rect.left) / rect.width) * width - padX;
    return Math.max(0, Math.min(n - 1, Math.floor(x / slot)));
  }
  function handleMove(e) {
    if (!interactive) return;
    onHover(indexAt(e.clientX, e.currentTarget));
  }
  function handleClick(e) {
    if (!onBucketClick) return;
    onBucketClick(indexAt(e.clientX, e.currentTarget));
  }

  // Position the boundary marker at the gap between the bar before the
  // split and the bar at the split, so it visually separates the two
  // periods instead of cutting through a bar.
  let boundaryX = null;
  if (boundaryIndex != null && boundaryIndex > 0 && boundaryIndex < n) {
    const prevRight = padX + (boundaryIndex - 1) * slot + barW;
    const curLeft = padX + boundaryIndex * slot;
    boundaryX = (prevRight + curLeft) / 2;
  }

  // Value labels above each bar. Only drawn when the user opted in AND each
  // bar is wide enough for ~3 characters of text. The label font size scales
  // with bar width so we don't overflow into adjacent bars.
  const labelFontSize = showValueLabels ? Math.max(7, Math.min(11, Math.round(barW * 0.45))) : 0;
  // Only label when each bar is wide enough for legible (≥8px) text — past
  // ~20 bars the labels would collide, so they auto-hide and the chart stays
  // tight rather than printing a cramped, overlapping row of numbers.
  const drawLabels = showValueLabels && valueLabelFor && labelFontSize >= 8;

  // Median-relative opacity: bars on the "good" side of the median come in
  // bold, bars on the "bad" side fade out, and strength scales with how far
  // each bar sits from the median. Reuses goodDirection (set once per card)
  // so 'higher is bad' metrics like wait time render with the same logic —
  // no separate config. A bar exactly at the median sits near the baseline
  // opacity on either side, so the median line itself is the transition.
  const sortedSeries = [...series].sort((a, b) => a - b);
  const _midIdx = Math.floor(sortedSeries.length / 2);
  const median = sortedSeries.length % 2
    ? sortedSeries[_midIdx]
    : (sortedSeries[_midIdx - 1] + sortedSeries[_midIdx]) / 2;
  const maxDev = Math.max(
    1e-9,
    ...sortedSeries.map((v) => Math.abs(v - median)),
  );
  function opacityFor(v, isHover) {
    if (isHover) return 1;
    const dev = (v - median) / maxDev;   // [-1, 1]
    const isGoodSide = goodDirection === 'up' ? dev >= 0 : dev <= 0;
    const mag = Math.abs(dev);
    // Good side: 0.65 at median → 1.0 at the largest "good" deviation.
    // Bad side:  0.55 at median → 0.25 at the largest "bad" deviation.
    return isGoodSide ? 0.65 + mag * 0.35 : 0.55 - mag * 0.30;
  }

  return (
    <div ref={wrapRef} style={{ width: '100%', height: '100%', lineHeight: 0 }}>
    <svg
      viewBox={`0 0 ${width} ${height}`}
      width={width}
      height={height}
      onMouseMove={handleMove}
      onMouseLeave={() => onHover(null)}
      onClick={handleClick}
      style={{ display: 'block', cursor: onBucketClick ? 'pointer' : 'default' }}
    >
      {/* faint baseline */}
      <line
        x1={padX} x2={width - padX}
        y1={height - padY} y2={height - padY}
        stroke={color} strokeOpacity="0.12" strokeWidth="1"
      />
      {band && (
        <rect x={padX} y={band.y} width={w} height={band.height}
          fill={KPI_TOKENS.inkFaint} fillOpacity="0.10" rx="1" />
      )}
      {series.map((v, i) => {
        const bh = ((v - lo) / range) * h;
        const x = padX + i * slot;
        const y = padY + h - bh;
        const isHover = hoverIndex === i;
        return (
          <rect
            key={i}
            x={x} y={y} width={barW} height={Math.max(2, bh)}
            rx={Math.min(2.5, barW / 2.5)}
            fill={color}
            fillOpacity={opacityFor(v, isHover)}
          />
        );
      })}
      {ghostPath && (
        <path d={ghostPath} fill="none" stroke={KPI_TOKENS.inkMuted}
          strokeOpacity="0.5" strokeWidth="1.25" strokeDasharray="3 3"
          strokeLinecap="round" strokeLinejoin="round" />
      )}
      {minI >= 0 && (
        <circle cx={barCenter(minI)} cy={yFor(series[minI]) - 3} r="2"
          fill="#fff" stroke={KPI_TOKENS.inkFaint} strokeWidth="1" />
      )}
      {maxI >= 0 && (
        <circle cx={barCenter(maxI)} cy={yFor(series[maxI]) - 3} r="2"
          fill={KPI_TOKENS.inkMuted} stroke="#fff" strokeWidth="0.75" />
      )}
      {drawLabels && series.map((v, i) => {
        const bh = ((v - lo) / range) * h;
        const x = padX + i * slot + barW / 2;
        // Anchor above the top of the bar; if the bar is tall enough that the
        // label would clip the top of the chart, drop it inside on top instead.
        const top = padY + h - bh;
        const above = top - 2;
        const insideTop = top + labelFontSize + 1;
        const yLabel = above >= labelFontSize ? above : insideTop;
        const insideBar = yLabel === insideTop;
        return (
          <text
            key={`l-${i}`}
            x={x} y={yLabel}
            textAnchor="middle"
            fontSize={labelFontSize}
            fontFamily='"Raleway", -apple-system, BlinkMacSystemFont, system-ui, sans-serif'
            fontWeight="600"
            fill={insideBar ? '#FFFFFF' : KPI_TOKENS.inkMuted}
            style={{ fontVariantNumeric: 'tabular-nums', pointerEvents: 'none' }}
          >{valueLabelFor(v)}</text>
        );
      })}
      {boundaryX != null && (
        <line
          x1={boundaryX} x2={boundaryX} y1={padY} y2={height - padY}
          stroke={KPI_TOKENS.inkFaint} strokeOpacity="0.5" strokeWidth="1" strokeDasharray="2 3"
        />
      )}
      {hoverIndex != null && series[hoverIndex] != null && (
        <rect
          x={padX + hoverIndex * slot - 1}
          y={padY}
          width={barW + 2} height={h}
          fill={color} fillOpacity="0.06" rx="2"
        />
      )}
    </svg>
    </div>
  );
}

// ─── trend jitter (strip plot + boxplot) ───────────────────────────────
// Distribution view: each period is a dot, jittered horizontally around the
// chart midline, with a translucent boxplot (IQR + median + whiskers) drawn
// behind the dots. Trades the time axis for distributional insight — the eye
// reads spread, skew, and outliers instead of period-over-period direction.
// Outliers (Tukey fence: outside Q1±1.5·IQR / Q3+1.5·IQR) are red-ringed and
// labelled in place, so they "call out" without a hover.
function TrendJitter({
  series,
  width: propW = 280,
  height: propH = 100,
  color = KPI_TOKENS.primary,
  interactive = true,
  hoverIndex = null,
  onHover = () => {},
  boundaryIndex = null,
  onBucketClick = null,
  valueLabelFor = null,
  seriesLabels = null,
}) {
  const [wrapRef, sz] = useMeasuredSize(propW, propH);
  const width = sz.w;
  const height = sz.h;
  const padX = 10;
  const padY = 10;
  const w = width - padX * 2;
  const h = height - padY * 2;
  const n = series.length;

  // Quantile helpers (linear interpolation on the sorted copy).
  const sorted = [...series].sort((a, b) => a - b);
  const quantile = (p) => {
    if (sorted.length === 1) return sorted[0];
    const idx = p * (sorted.length - 1);
    const lo = Math.floor(idx), hi = Math.ceil(idx);
    return sorted[lo] * (1 - (idx - lo)) + sorted[hi] * (idx - lo);
  };
  const q1 = quantile(0.25);
  const median = quantile(0.5);
  const q3 = quantile(0.75);
  const iqr = q3 - q1;
  const lowerFence = q1 - 1.5 * iqr;
  const upperFence = q3 + 1.5 * iqr;

  // Whiskers stop at the most extreme non-outlier values.
  let whiskerLo = sorted[0], whiskerHi = sorted[sorted.length - 1];
  for (const v of sorted) { if (v >= lowerFence) { whiskerLo = v; break; } }
  for (let i = sorted.length - 1; i >= 0; i--) { if (sorted[i] <= upperFence) { whiskerHi = sorted[i]; break; } }

  const isOutlier = series.map((v) => v < lowerFence || v > upperFence);

  // Always tight-fit Y — anchoring at zero would flatten the distribution.
  const rawLo = sorted[0], rawHi = sorted[sorted.length - 1];
  const breathing = Math.max((rawHi - rawLo) * 0.08, Math.abs(rawHi) * 0.02, 1);
  const lo = rawLo - breathing;
  const hi = rawHi + breathing;
  const range = hi - lo || 1;
  const yFor = (v) => padY + h - ((v - lo) / range) * h;

  // Deterministic horizontal jitter so dot positions are stable across renders
  // (xorshift-ish int hash → [-1, 1) → scaled to half the jitter band).
  const cx = padX + w / 2;
  const jitterSpread = Math.min(w * 0.42, 90);
  const xFor = (i) => {
    let x = ((i + 1) * 2654435761) >>> 0;
    x ^= x >>> 16; x = (x * 0x85ebca6b) >>> 0;
    x ^= x >>> 13; x = (x * 0xc2b2ae35) >>> 0;
    x ^= x >>> 16;
    return cx + ((x / 0xffffffff) * 2 - 1) * jitterSpread;
  };

  // Boxplot geometry — centered column, ~36% of chart width.
  const boxHalfW = Math.min(w * 0.18, 36);
  const yQ1 = yFor(q1), yQ3 = yFor(q3), yMed = yFor(median);
  const yWLo = yFor(whiskerLo), yWHi = yFor(whiskerHi);
  const boxTop = Math.min(yQ1, yQ3);
  const boxBot = Math.max(yQ1, yQ3);
  const drawBox = n >= 5;

  function nearestIndex(clientX, clientY, target) {
    const rect = target.getBoundingClientRect();
    const mx = ((clientX - rect.left) / rect.width) * width;
    const my = ((clientY - rect.top) / rect.height) * height;
    let best = -1, bestD = 14 * 14;
    for (let i = 0; i < n; i++) {
      const dx = xFor(i) - mx, dy = yFor(series[i]) - my;
      const d = dx * dx + dy * dy;
      if (d < bestD) { bestD = d; best = i; }
    }
    return best;
  }
  function handleMove(e) {
    if (!interactive) return;
    const i = nearestIndex(e.clientX, e.clientY, e.currentTarget);
    onHover(i >= 0 ? i : null);
  }
  function handleClick(e) {
    if (!onBucketClick) return;
    const i = nearestIndex(e.clientX, e.clientY, e.currentTarget);
    if (i >= 0) onBucketClick(i);
  }

  return (
    <div ref={wrapRef} style={{ width: '100%', height: '100%', lineHeight: 0 }}>
    <svg
      viewBox={`0 0 ${width} ${height}`}
      width={width} height={height}
      onMouseMove={handleMove}
      onMouseLeave={() => onHover(null)}
      onClick={handleClick}
      style={{ display: 'block', cursor: onBucketClick ? 'pointer' : 'default' }}
    >
      {drawBox && (
        <>
          {/* whiskers + caps */}
          <line x1={cx} x2={cx} y1={yWHi} y2={boxTop}
            stroke={KPI_TOKENS.inkFaint} strokeWidth="1" strokeOpacity="0.6" />
          <line x1={cx} x2={cx} y1={boxBot} y2={yWLo}
            stroke={KPI_TOKENS.inkFaint} strokeWidth="1" strokeOpacity="0.6" />
          <line x1={cx - boxHalfW * 0.5} x2={cx + boxHalfW * 0.5} y1={yWHi} y2={yWHi}
            stroke={KPI_TOKENS.inkFaint} strokeWidth="1" strokeOpacity="0.6" />
          <line x1={cx - boxHalfW * 0.5} x2={cx + boxHalfW * 0.5} y1={yWLo} y2={yWLo}
            stroke={KPI_TOKENS.inkFaint} strokeWidth="1" strokeOpacity="0.6" />
          {/* IQR box */}
          <rect
            x={cx - boxHalfW} y={boxTop}
            width={boxHalfW * 2} height={Math.max(2, boxBot - boxTop)}
            fill={color} fillOpacity="0.08"
            stroke={KPI_TOKENS.inkMuted} strokeOpacity="0.45" strokeWidth="1"
          />
          {/* median */}
          <line x1={cx - boxHalfW} x2={cx + boxHalfW} y1={yMed} y2={yMed}
            stroke={KPI_TOKENS.inkMuted} strokeOpacity="0.9" strokeWidth="1.5" />
        </>
      )}

      {/* dots */}
      {series.map((v, i) => {
        const x = xFor(i);
        const y = yFor(v);
        const isLast = i === n - 1;
        const isHov = hoverIndex === i;
        const isPriorPeriod = boundaryIndex != null && i < boundaryIndex;
        const outlier = isOutlier[i];
        const baseR = isLast ? 3.6 : 2.7;
        const r = isHov ? baseR + 1.4 : baseR;
        const opacity = isPriorPeriod && !isHov ? 0.35 : (isHov ? 1 : isLast ? 0.95 : 0.72);
        return (
          <circle
            key={i}
            cx={x} cy={y} r={r}
            fill={outlier ? KPI_TOKENS.bad : color}
            fillOpacity={opacity}
            stroke={outlier ? KPI_TOKENS.bad : (isLast ? color : 'none')}
            strokeOpacity={outlier ? 0.95 : (isLast ? 0.9 : 0)}
            strokeWidth={outlier ? 1.2 : (isLast ? 1 : 0)}
            pointerEvents="none"
          />
        );
      })}

      {/* persistent outlier labels — render when nothing else is hovered so
         the eye finds anomalies without interaction */}
      {hoverIndex == null && valueLabelFor && series.map((v, i) => {
        if (!isOutlier[i]) return null;
        const x = xFor(i);
        const y = yFor(v);
        const onRight = x < width / 2;
        return (
          <text
            key={`o-${i}`}
            x={onRight ? x + 6 : x - 6}
            y={y + 3}
            fontSize="9" fontWeight="700"
            textAnchor={onRight ? 'start' : 'end'}
            fill={KPI_TOKENS.bad}
            fontFamily='"Raleway", -apple-system, BlinkMacSystemFont, system-ui, sans-serif'
            style={{ fontVariantNumeric: 'tabular-nums', pointerEvents: 'none' }}
          >{valueLabelFor(v)}</text>
        );
      })}

      {/* hover label — drawn in-SVG next to the actual dot so it tracks the
         (random) jitter position instead of an index-derived x */}
      {hoverIndex != null && series[hoverIndex] != null && (() => {
        const v = series[hoverIndex];
        const x = xFor(hoverIndex);
        const y = yFor(v);
        const valText = valueLabelFor ? valueLabelFor(v) : String(v);
        const dateText = seriesLabels && seriesLabels[hoverIndex];
        const onRight = x < width / 2;
        return (
          <text
            x={onRight ? x + 8 : x - 8}
            y={y - 5}
            fontSize="10" fontWeight="700"
            textAnchor={onRight ? 'start' : 'end'}
            fill={KPI_TOKENS.ink}
            fontFamily='"Raleway", -apple-system, BlinkMacSystemFont, system-ui, sans-serif'
            style={{ fontVariantNumeric: 'tabular-nums', pointerEvents: 'none' }}
          >{dateText ? `${valText} · ${dateText}` : valText}</text>
        );
      })()}
    </svg>
    </div>
  );
}

// ─── comparison tag ──────────────────────────────────────────────────────
// Renders the "+ 250 (+ 16%) vs Previous Month" badge in one of several styles.
function ComparisonTag({
  delta, pct, label, isGood = true, treatment = 'inline', formatOpts, size = 'md',
}) {
  if (delta == null) return null;
  const color = isGood ? KPI_TOKENS.good : KPI_TOKENS.bad;
  const softBg = isGood ? KPI_TOKENS.goodSoft : KPI_TOKENS.badSoft;
  const arrow = delta > 0 ? '↑' : delta < 0 ? '↓' : '→';
  const deltaText = formatDelta(delta, formatOpts);
  const pctText = pct != null ? formatDelta(pct, { format: 'percent', decimals: 0 }) : null;

  const sizeMap = {
    sm: { num: 12, lbl: 11 },
    md: { num: 14, lbl: 13 },
    lg: { num: 17, lbl: 16 },
  };
  const fs = sizeMap[size] || sizeMap.md;

  if (treatment === 'badge') {
    return (
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <span style={{
          display: 'inline-flex', alignItems: 'center', gap: 4,
          background: softBg, color, fontWeight: 600,
          padding: '3px 8px', borderRadius: 999, fontSize: fs.num,
          fontVariantNumeric: 'tabular-nums',
        }}>
          <span style={{ fontSize: fs.num - 1 }}>{arrow}</span>
          {pctText != null ? pctText.replace(/^[+−]\s/, '') : deltaText}
        </span>
        {label && (
          <span style={{ color: KPI_TOKENS.inkMuted, fontSize: fs.lbl }}>{label}</span>
        )}
      </div>
    );
  }

  if (treatment === 'arrow') {
    return (
      <div style={{
        display: 'flex', alignItems: 'baseline', gap: 6, fontSize: fs.num,
        fontVariantNumeric: 'tabular-nums',
      }}>
        <span style={{ color, fontWeight: 700, fontSize: fs.num + 2, lineHeight: 1 }}>{arrow}</span>
        <span style={{ color, fontWeight: 600 }}>{deltaText.replace(/^[+−]\s/, '')}</span>
        {pctText && <span style={{ color, fontWeight: 500 }}>({pctText.replace(/\s/, '')})</span>}
        {label && <span style={{ color: KPI_TOKENS.inkMuted }}>{label}</span>}
      </div>
    );
  }

  if (treatment === 'chip') {
    return (
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <span style={{
          display: 'inline-flex', alignItems: 'center', gap: 4,
          background: softBg, color, fontWeight: 700,
          padding: '3px 8px 3px 6px', borderRadius: 6, fontSize: fs.num,
          fontVariantNumeric: 'tabular-nums', letterSpacing: '-0.01em',
        }}>
          <span style={{ fontSize: fs.num + 2, lineHeight: 1 }}>{arrow}</span>
          {pctText != null ? pctText.replace(/^[+−]\s/, '') : deltaText}
        </span>
        {label && (
          <span style={{ color: KPI_TOKENS.inkMuted, fontSize: fs.lbl }}>{label}</span>
        )}
      </div>
    );
  }

  // 'inline' (default) — arrow-led, semantic-color delta + faint label.
  return (
    <div style={{
      display: 'flex', alignItems: 'baseline', flexWrap: 'wrap',
      gap: 6, fontSize: fs.num, fontVariantNumeric: 'tabular-nums', lineHeight: 1.3,
    }}>
      <span style={{ color, fontWeight: 700, letterSpacing: '-0.01em' }}>
        <span style={{ display: 'inline-block', transform: 'translateY(1px)', marginRight: 2 }}>{arrow}</span>
        {deltaText.replace(/^[+−]\s/, '')}
      </span>
      {pctText && <span style={{ color, fontWeight: 500 }}>({pctText.replace(/\s/, '')})</span>}
      {label && <span style={{ color: KPI_TOKENS.inkMuted, fontWeight: 500 }}>{label}</span>}
    </div>
  );
}

// Smoothly animate a numeric value over `duration` ms whenever it changes.
// Returns the current animated value. The very first render returns the
// target as-is — no count-up on mount, so reopening a workbook doesn't
// feel like a slot machine. Pass `duration <= 0` to disable animation
// (the dialog preview does this so every keystroke doesn't trigger a count).
function useAnimatedNumber(target, duration = 450) {
  const [display, setDisplay] = React.useState(target);
  const fromRef = React.useRef(target);
  const startRef = React.useRef(null);
  const rafRef = React.useRef(null);
  const mountedRef = React.useRef(false);

  React.useEffect(() => {
    if (!mountedRef.current) {
      mountedRef.current = true;
      setDisplay(target);
      return;
    }
    if (target == null || isNaN(target) || duration <= 0) {
      setDisplay(target);
      return;
    }
    fromRef.current = display == null || isNaN(display) ? target : display;
    startRef.current = null;
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
    const step = (ts) => {
      if (startRef.current == null) startRef.current = ts;
      const t = Math.min(1, (ts - startRef.current) / duration);
      const eased = 1 - Math.pow(1 - t, 3); // easeOutCubic
      setDisplay(fromRef.current + (target - fromRef.current) * eased);
      if (t < 1) rafRef.current = requestAnimationFrame(step);
    };
    rafRef.current = requestAnimationFrame(step);
    return () => { if (rafRef.current) cancelAnimationFrame(rafRef.current); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target, duration]);

  return display;
}

// ─── the main KPI card ───────────────────────────────────────────────────
function KPICard({
  // data
  label = 'Sales',
  date = '2023-12-01',
  value = 1800,
  delta = 250,
  pct = 16,
  comparisonLabel = 'vs Previous Month',
  series = [600, 720, 580, 900, 820, 1050, 980, 1240, 1180, 1320, 1500, 1800],
  seriesLabels = null,
  // formatting
  format = 'number',
  decimals = 0,
  currency = '$',
  compact = false,
  // direction semantics
  goodDirection = 'up', // 'up' | 'down'
  // visibility
  showComparison = true,
  showChart = true,
  showDate = true,
  // layout & style
  layout = 'auto', // 'auto' | 'stacked' | 'centered' | 'with-icon' | 'compact-row'
  comparisonTreatment = 'inline', // 'inline' | 'badge' | 'arrow' | 'chip'
  chartStyle = 'bars', // 'bars' | 'area' | 'jitter'
  density = 'comfortable', // 'minimal' | 'comfortable' | 'rich'
  size = 'md', // 'sm' | 'md' | 'lg'
  color = KPI_TOKENS.primary,
  icon = null,
  footer = null,
  // attention signal
  notabilityScore = null,   // 0-100 percentile rank of current period among peers
  highlightNotable = true,  // master switch — turn off for a neutral white card regardless of score
  // chart
  scaleMode = 'fromZero',   // 'fromZero' | 'tight' — sparkline y-axis behavior
  boundaryIndex = null,     // bucket index where comparison period switches to current
  showValueLabels = false,  // draw the bucket value above each bar
  showRangeBand = false,    // ±1σ "normal range" band + min/max markers on the sparkline
  ghostSeries = null,       // prior-year overlay values parallel to `series` (null = gap)
  showInsight = true,       // auto-generated narrative line under the value
  onBucketClick = null,     // (bucketIndex) => void — click-to-drill on chart
  bucketDimValues = null,   // passed through for completeness; the click handler uses it
  animateValue = true,      // smooth count-up when value changes
  interactive = true,
}) {
  const [hoverIndex, setHoverIndex] = React.useState(null);
  const containerRef = React.useRef(null);
  const [dims, setDims] = React.useState({ w: 320, h: 240 });

  // Observe the container so the md preset scales with the worksheet tile
  // (the iframe sizes with the tile; this ref is the card root inside it).
  React.useEffect(() => {
    if (!containerRef.current) return;
    const ro = new ResizeObserver((entries) => {
      for (const e of entries) setDims({ w: e.contentRect.width, h: e.contentRect.height });
    });
    ro.observe(containerRef.current);
    return () => ro.disconnect();
  }, []);

  const formatOpts = { format, decimals, currency, compact };
  const isGood = delta == null ? null : goodDirection === 'up' ? delta >= 0 : delta <= 0;

  // `auto` layout: pick a layout from container shape. A wide-but-short tile
  // reads better as a horizontal compact-row (label/value left, chart right)
  // than as a stacked card where the chart would be a sliver.
  const isWideShort = dims.w > 0 && dims.h > 0 && dims.w >= 280 && dims.h < 140;
  const resolvedLayout = layout === 'auto'
    ? (isWideShort ? 'compact-row' : 'stacked')
    : layout;

  // The md preset scales with the actual container. Baseline is 320px on the
  // dominant axis; we clamp to a usable range so tiny or huge tiles still
  // look proportional. sm/lg remain fixed for the prototype canvas.
  let sizing;
  if (size === 'md') {
    // Weight width and height so wider-than-tall cards look generous without
    // making short cards overflow vertically.
    const s = Math.max(0.55, Math.min(2.4, Math.min(dims.w, dims.h * 1.3) / 320));
    sizing = {
      padX: Math.round(20 * s),
      padY: Math.round(16 * s),
      valueFS: Math.round(44 * s),
      // Title and date are floored so they stay legible on small tiles, and
      // grow more conservatively than the BAN so they don't dominate.
      labelFS: Math.max(11, Math.round(12 * Math.min(s, 1.4))),
      dateFS: Math.max(12, Math.round(14 * Math.min(s, 1.4))),
      chartH: Math.round(80 * s),
      gap: Math.max(4, Math.round(6 * s)),
    };
  } else if (size === 'sm') {
    sizing = { padX: 14, padY: 12, valueFS: 30, labelFS: 11, dateFS: 11, chartH: 48, gap: 4 };
  } else {
    sizing = { padX: 32, padY: 26, valueFS: 68, labelFS: 13, dateFS: 14, chartH: 130, gap: 8 };
  }

  // Density overrides — purely user-driven. We used to auto-hide the chart on
  // short tiles, but that turned off charts on realistic dashboard layouts;
  // the compact-row auto-layout handles wide-short tiles by laying the chart
  // out horizontally instead.
  const visibility = {
    minimal: { date: false, comparison: false, chart: false, footer: false },
    comfortable: {
      date: showDate, comparison: showComparison, chart: showChart, footer: false,
    },
    rich: { date: showDate, comparison: showComparison, chart: showChart, footer: true },
  }[density];

  // Animate the headline number on change. Hidden behind a prop so we can
  // disable it in the configure-dialog preview (where every keystroke would
  // re-trigger).
  const displayValue = useAnimatedNumber(value, animateValue ? 450 : 0);
  const valueText = formatNumber(displayValue, formatOpts);
  // Full (non-compact) value text — used as the hover title so users can
  // recover the unrounded number from a "1.2K" abbreviation. Always derived
  // from `value`, not `displayValue`, so an in-flight count-up animation
  // doesn't surface a transient mid-animation number on hover.
  const fullValueText = formatNumber(value, { ...formatOpts, compact: false });

  // Compact value-label formatter for sparkline annotations (bar labels).
  // Always renders compactly so labels fit above narrow bars: durations drop
  // the hours segment when zero, numbers/currency use K/M/B abbreviations.
  function valueLabelFor(v) {
    if (v == null || isNaN(v)) return '';
    if (format === 'duration') {
      const s = Math.round(Math.abs(v));
      const h = Math.floor(s / 3600);
      const m = Math.floor((s % 3600) / 60);
      const sec = s % 60;
      const pad = (n) => String(n).padStart(2, '0');
      return h > 0 ? `${h}:${pad(m)}:${pad(sec)}` : `${pad(m)}:${pad(sec)}`;
    }
    return formatNumber(v, { ...formatOpts, compact: true });
  }

  // Header: title gets a full-width row (no ellipsis competition from the
  // date), with the period label stacked below it. One item per row.
  const Header = (
    <>
      <div style={{ display: 'flex', alignItems: 'center', gap: 7, minWidth: 0 }}>
        <span style={{
          width: 8, height: 8, borderRadius: 2, background: color, flexShrink: 0,
        }} />
        <div style={{
          fontWeight: 700, fontSize: sizing.labelFS, color: KPI_TOKENS.ink,
          letterSpacing: '0.08em', textTransform: 'uppercase',
          // Allow wrapping on word boundaries when the card is narrow;
          // never split inside a word.
          whiteSpace: 'normal', wordBreak: 'normal', overflowWrap: 'normal',
          lineHeight: 1.2,
          flex: 1, minWidth: 0,
        }}>{label}</div>
        {icon && (
          <div style={{
            width: 22, height: 22, borderRadius: 6, background: KPI_TOKENS.primaryWash,
            color, display: 'flex', alignItems: 'center', justifyContent: 'center',
            fontSize: 13, flexShrink: 0, fontWeight: 700,
          }}>{icon}</div>
        )}
      </div>
      {visibility.date && date && (
        <div style={{
          color: KPI_TOKENS.inkFaint, fontSize: sizing.dateFS,
          fontVariantNumeric: 'tabular-nums', letterSpacing: '0.01em',
          marginTop: 2,
        }}>{date}</div>
      )}
    </>
  );

  // Value + inline delta chip side-by-side (distinct from reference's
  // "giant number on its own row" treatment).
  const Value = (
    <div style={{
      display: 'flex', alignItems: 'baseline', gap: 10, flexWrap: 'wrap',
      marginTop: sizing.gap + 6,
    }}>
      <div title={fullValueText} style={{
        fontSize: sizing.valueFS, fontWeight: 700, color: KPI_TOKENS.ink,
        letterSpacing: '-0.03em', lineHeight: 1, fontVariantNumeric: 'tabular-nums',
        cursor: compact ? 'help' : 'default',
      }}>{valueText}</div>
      {visibility.comparison && delta != null && comparisonTreatment === 'inline' && pct != null && (
        <ComparisonTag
          delta={delta} pct={pct} label={null}
          isGood={isGood} treatment="chip"
          formatOpts={formatOpts} size={size}
        />
      )}
    </div>
  );

  // Comparison label as muted text below the value+chip row.
  const Comparison = visibility.comparison && delta != null && (
    <div style={{ marginTop: sizing.gap + 2 }}>
      {comparisonTreatment === 'inline' ? (
        <div style={{
          fontSize: sizing.dateFS + 1, color: KPI_TOKENS.inkMuted,
          fontWeight: 500, letterSpacing: '-0.005em',
        }}>
          {formatDelta(delta, formatOpts).replace(/^[+−]\s/, (delta > 0 ? '+' : '−') + '')}
          {' '}{comparisonLabel}
        </div>
      ) : (
        <ComparisonTag
          delta={delta} pct={pct} label={comparisonLabel}
          isGood={isGood} treatment={comparisonTreatment}
          formatOpts={formatOpts} size={size}
        />
      )}
    </div>
  );

  // Auto-insight — a short narrative line derived from the series. Skipped on
  // the minimal density (label + value only) where there's no room for prose.
  const insightText = (showInsight && density !== 'minimal')
    ? buildInsight({ series, seriesLabels, pct, delta, comparisonLabel })
    : null;
  const Insight = insightText && (
    <div style={{
      marginTop: sizing.gap, fontSize: Math.max(11, sizing.dateFS - 1),
      color: KPI_TOKENS.inkMuted, fontWeight: 500, lineHeight: 1.35,
      letterSpacing: '-0.005em',
    }}>{insightText}</div>
  );

  const ChartImpl = chartStyle === 'area' ? TrendArea
    : chartStyle === 'jitter' ? TrendJitter
    : TrendBars;
  const isJitter = chartStyle === 'jitter';
  const Chart = visibility.chart && series && series.length > 1 && (
    <div style={{
      flex: 1,                 // fill remaining vertical space — no big gap
      minHeight: sizing.chartH,
      marginLeft: chartStyle === 'area' ? -sizing.padX : 0,
      marginRight: chartStyle === 'area' ? -sizing.padX : 0,
      marginBottom: chartStyle === 'area' ? -sizing.padY : 0,
      position: 'relative',
      display: 'flex', flexDirection: 'column',
    }}>
      <div style={{ flex: 1, position: 'relative', minHeight: 0 }}>
        <ChartImpl
          series={series}
          width={300} height={sizing.chartH}
          color={color}
          interactive={interactive}
          hoverIndex={hoverIndex}
          onHover={setHoverIndex}
          scaleMode={scaleMode}
          boundaryIndex={boundaryIndex}
          onBucketClick={onBucketClick}
          showValueLabels={showValueLabels}
          valueLabelFor={valueLabelFor}
          seriesLabels={seriesLabels}
          goodDirection={goodDirection}
          showRangeBand={showRangeBand}
          ghostSeries={ghostSeries}
        />
        {hoverIndex != null && interactive && !isJitter && (
          <Tooltip
            index={hoverIndex} total={series.length}
            value={formatNumber(series[hoverIndex], formatOpts)}
            date={seriesLabels ? seriesLabels[hoverIndex] : null}
            color={color}
          />
        )}
      </div>
    </div>
  );

  const Footer = visibility.footer && footer && (
    <div style={{
      fontSize: sizing.dateFS, color: KPI_TOKENS.inkMuted, marginTop: 8,
      paddingTop: 8, borderTop: `1px solid ${KPI_TOKENS.border}`,
    }}>{footer}</div>
  );

  // Layout dispatch.
  let body;
  if (resolvedLayout === 'centered') {
    body = (
      <>
        <div style={{ textAlign: 'center' }}>
          <div style={{
            display: 'inline-flex', alignItems: 'center', gap: 7,
            fontWeight: 700, fontSize: sizing.labelFS, color: KPI_TOKENS.ink,
            letterSpacing: '0.08em', textTransform: 'uppercase',
          }}>
            <span style={{ width: 8, height: 8, borderRadius: 2, background: color }} />
            {label}
          </div>
          {visibility.date && date && (
            <div style={{ color: KPI_TOKENS.inkFaint, fontSize: sizing.dateFS, marginTop: 4 }}>{date}</div>
          )}
          <div title={fullValueText} style={{
            fontSize: sizing.valueFS, fontWeight: 700, color: KPI_TOKENS.ink,
            letterSpacing: '-0.03em', lineHeight: 1, marginTop: sizing.gap + 8,
            fontVariantNumeric: 'tabular-nums',
            cursor: compact ? 'help' : 'default',
          }}>{valueText}</div>
          {Comparison && (
            <div style={{ display: 'flex', justifyContent: 'center', marginTop: 2 }}>{Comparison}</div>
          )}
          {Insight && (
            <div style={{ display: 'flex', justifyContent: 'center', textAlign: 'center' }}>{Insight}</div>
          )}
        </div>
        {Chart}
        {Footer}
      </>
    );
  } else if (resolvedLayout === 'with-icon') {
    body = (
      <>
        {Header}
        {Value}
        {Comparison}
        {Insight}
        {Chart}
        {Footer}
      </>
    );
  } else if (resolvedLayout === 'compact-row') {
    body = (
      <div style={{ display: 'flex', alignItems: 'center', gap: 16, width: '100%', height: '100%' }}>
        <div style={{ flex: '0 0 auto' }}>
          <div style={{
            display: 'flex', alignItems: 'center', gap: 7,
            fontWeight: 700, fontSize: sizing.labelFS, color: KPI_TOKENS.ink,
            letterSpacing: '0.08em', textTransform: 'uppercase',
          }}>
            <span style={{ width: 7, height: 7, borderRadius: 2, background: color }} />
            {label}
          </div>
          <div title={fullValueText} style={{
            fontSize: sizing.valueFS * 0.85, fontWeight: 700, color: KPI_TOKENS.ink,
            letterSpacing: '-0.03em', lineHeight: 1, marginTop: 6,
            fontVariantNumeric: 'tabular-nums',
            cursor: compact ? 'help' : 'default',
          }}>{valueText}</div>
          {visibility.comparison && delta != null && (
            <div style={{ marginTop: 6 }}>
              <ComparisonTag
                delta={delta} pct={pct} label={comparisonLabel}
                isGood={isGood} treatment={comparisonTreatment === 'inline' ? 'chip' : comparisonTreatment}
                formatOpts={formatOpts} size="sm"
              />
            </div>
          )}
        </div>
        {visibility.chart && series && (
          <div style={{ flex: 1, height: '70%', minWidth: 0 }}>
            <ChartImpl
              series={series} width={200} height={80} color={color}
              interactive={interactive} hoverIndex={hoverIndex} onHover={setHoverIndex}
              scaleMode={scaleMode}
              boundaryIndex={boundaryIndex}
              onBucketClick={onBucketClick}
              showValueLabels={showValueLabels}
              valueLabelFor={valueLabelFor}
              seriesLabels={seriesLabels}
              goodDirection={goodDirection}
              showRangeBand={showRangeBand}
              ghostSeries={ghostSeries}
            />
          </div>
        )}
      </div>
    );
  } else {
    // 'stacked' — the screenshot layout
    body = (
      <>
        {Header}
        {Value}
        {Comparison}
        {Insight}
        {Chart}
        {Footer}
      </>
    );
  }

  const notability = highlightNotable
    ? notabilityStyle({ percentile: notabilityScore, pct, goodDirection })
    : null;
  return (
    <div ref={containerRef} style={{
      width: '100%', height: '100%', background: KPI_TOKENS.surface,
      border: `1px solid ${KPI_TOKENS.border}`,
      borderRadius: 12, padding: `${sizing.padY}px ${sizing.padX}px`,
      display: 'flex', flexDirection: 'column',
      fontFamily: '"Raleway", -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif',
      color: KPI_TOKENS.ink, position: 'relative', overflow: 'hidden',
      boxSizing: 'border-box',
      ...(notability || {}),
    }}>
      {body}
    </div>
  );
}

// ─── chart hover tooltip ─────────────────────────────────────────────────
function Tooltip({ index, total, value, date, color }) {
  const xPct = total > 1 ? (index / (total - 1)) * 100 : 50;
  // Keep tooltip on screen at edges.
  let translate = '-50%';
  if (xPct < 12) translate = '0%';
  else if (xPct > 88) translate = '-100%';

  return (
    <div style={{
      position: 'absolute', left: `${xPct}%`, top: 4,
      transform: `translateX(${translate})`,
      background: KPI_TOKENS.surface, color: KPI_TOKENS.ink,
      padding: '6px 10px', borderRadius: 4, fontSize: 11,
      fontWeight: 600, fontVariantNumeric: 'tabular-nums',
      pointerEvents: 'none', whiteSpace: 'nowrap',
      border: `1px solid ${KPI_TOKENS.border}`,
      boxShadow: '0 2px 8px rgba(15, 23, 42, 0.10)',
      letterSpacing: '-0.01em', textAlign: 'left',
      lineHeight: 1.35,
    }}>
      {date && (
        <div style={{
          color: KPI_TOKENS.inkMuted, fontWeight: 500, fontSize: 10,
          marginBottom: 2,
        }}>{date}</div>
      )}
      <div>
        <span style={{ color, marginRight: 6 }}>●</span>
        {value}
      </div>
    </div>
  );
}

Object.assign(window, { KPICard, TrendArea, TrendBars, TrendJitter, ComparisonTag, Tooltip, KPI_TOKENS });
