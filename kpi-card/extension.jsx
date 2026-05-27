// extension.jsx — lifecycle and Tableau-API glue for the viz extension.
//
// Reads bound data via the viz-extension API (getVisualSpecificationAsync
// when present, getSummaryDataAsync always), derives the KPI value / delta /
// pct / sparkline series, and renders the KPICard component.
//
// When data can't be derived, renders a diagnostic panel showing every
// observable input (worksheet name, encoding bindings, column types, row
// count, error from any catch) so blank-iframe debugging is impossible.

const DEFAULTS = {
  label: 'KPI',
  comparisonLabel: 'vs prior period',
  format: 'number',
  decimals: 0,
  currency: '$',
  compact: true,
  goodDirection: 'up',
  showComparison: true,
  showChart: true,
  chartStyle: 'bars',
  color: '#0D9488',
  highlightNotable: true,
  scaleMode: 'fromZero',   // 'fromZero' | 'tight' — sparkline y-axis behavior
  showValueLabels: false,  // draw value labels above each bar (off by default)
  showInsight: true,       // auto-generated narrative line under the value (trend / streak / record)
  showRangeBand: true,     // faint ±1σ "normal range" band + min/max markers behind the sparkline
  showYoY: false,          // overlay the prior-year series as a faint ghost line (needs 2+ years of data)
  clickParamName: '',      // when set, clicking a bar writes that bucket's value to this workbook parameter
  aggregation: 'auto',     // 'auto' | 'sum' | 'avg' | 'min' | 'max' | 'median'
  granularityOverride: 'auto',   // 'auto' | 'day' | 'week' | 'month' | 'quarter' | 'year' — set by the on-card D/W/M/Q/Y buttons
  priorStartParam: 'Prior Period Start',   // name of the workbook parameter that bounds the prior-period start
  priorEndParam: 'Prior Period End',       // name of the workbook parameter that bounds the prior-period end
  priorFlagField: 'In Prior Period',       // name of a boolean dimension on the marks card; when truthy, the row contributes to the prior-period reference value instead of the current-window BAN
  priorPeriodRule: 'none',                 // 'none' | 'sameLengthPreceding' — when set, the extension derives prior bounds from the visible time-dim's min/max instead of requiring parameters. Precedence: bound calc fields > rule > parameters.
};

const NUMERIC_TYPES = new Set(['int', 'integer', 'float', 'number', 'real']);
const TEMPORAL_TYPES = new Set(['date', 'datetime', 'date-time']);

// `tableau.extensions.settings` is per-instance: remove an extension and re-add
// it (or drop one onto a fresh worksheet) and the saved settings are gone.
// We mirror saved settings into localStorage on the extension's origin so the
// NEXT instance seeds from the user's last configuration instead of the
// built-in DEFAULTS. The precedence is:
//   built-in DEFAULTS  <  localStorage user-defaults  <  per-instance settings
// so a per-card override in the configure dialog always wins over the user's
// "this is what I usually want" baseline.
const USER_DEFAULTS_KEY = 'kpi-card.user-defaults';

function readUserDefaults() {
  try {
    const raw = localStorage.getItem(USER_DEFAULTS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch { return {}; }
}

function writeUserDefaults(partial) {
  if (!partial || typeof partial !== 'object') return;
  try {
    const current = readUserDefaults();
    const next = { ...current, ...partial };
    localStorage.setItem(USER_DEFAULTS_KEY, JSON.stringify(next));
  } catch { /* localStorage disabled / quota — ignore */ }
}

function readSettings() {
  if (!window.tableau || !tableau.extensions || !tableau.extensions.settings) return { ...DEFAULTS };
  const out = { ...DEFAULTS, ...readUserDefaults() };
  const raw = tableau.extensions.settings.getAll();
  for (const k of Object.keys(DEFAULTS)) {
    if (raw[k] == null) continue;
    try { out[k] = JSON.parse(raw[k]); } catch { out[k] = raw[k]; }
  }
  return out;
}

function getWorksheet() {
  const wc = tableau.extensions.worksheetContent;
  return wc ? wc.worksheet : null;
}

// ── data shape we collect for both render and diagnostic display ────────
function blankState() {
  return {
    worksheetName: null,
    apiSurfaces: {
      worksheetContent: false,
      getVisualSpecificationAsync: false,
      getSummaryDataAsync: false,
    },
    visualSpec: null,           // raw result of getVisualSpecificationAsync, if any
    encodingMap: {},            // { value: [{fieldName, ...}], time: [...] }
    columns: [],                // from getSummaryDataAsync
    rowCount: 0,
    error: null,
    sampleRow: null,
  };
}

async function collectState() {
  const state = blankState();
  const ws = getWorksheet();
  state.apiSurfaces.worksheetContent = !!ws;
  if (!ws) { state.error = 'tableau.extensions.worksheetContent.worksheet is unavailable'; return state; }
  state.worksheetName = ws.name || null;

  // Encoding map via getVisualSpecificationAsync — preferred when present.
  if (typeof ws.getVisualSpecificationAsync === 'function') {
    state.apiSurfaces.getVisualSpecificationAsync = true;
    try {
      const spec = await ws.getVisualSpecificationAsync();
      state.visualSpec = spec;
      state.encodingMap = extractEncodingMap(spec);
    } catch (err) {
      console.warn('[kpi-card] getVisualSpecificationAsync threw', err);
      state.error = `getVisualSpecificationAsync: ${err.message || err}`;
    }
  }

  // Workbook parameters — used to read `[Prior Period Start/End]` (or whatever
  // the user has named theirs) so we can split current vs prior rows without
  // forcing a per-measure calc field. Keyed by parameter name.
  state.parameters = {};
  if (typeof ws.getParametersAsync === 'function') {
    try {
      const params = await ws.getParametersAsync();
      state._parameterObjects = params;   // kept so attachEvents can subscribe
      for (const p of params) {
        const cv = p.currentValue;
        state.parameters[p.name] = {
          name: p.name,
          dataType: p.dataType,
          value: cv ? cv.value : null,
          nativeValue: cv ? cv.nativeValue : null,
          formattedValue: cv ? cv.formattedValue : null,
        };
      }
    } catch (err) {
      console.warn('[kpi-card] getParametersAsync threw', err);
    }
  }

  // Summary data — also drives the heuristic fallback for column detection.
  if (typeof ws.getSummaryDataAsync === 'function') {
    state.apiSurfaces.getSummaryDataAsync = true;
    try {
      const summary = await ws.getSummaryDataAsync({ maxRows: 5000, ignoreSelection: true });
      state.columns = (summary.columns || []).map((c) => ({
        fieldName: c.fieldName,
        dataType: c.dataType,
        index: c.index,
      }));
      state.rowCount = (summary.data || []).length;
      state.sampleRow = summary.data && summary.data[0]
        ? summary.data[0].map((cell) => ({
            value: cell.value,
            formatted: cell.formattedValue,
          }))
        : null;
      state._summary = summary;   // kept for parseSeries, stripped before diagnostic render
    } catch (err) {
      console.warn('[kpi-card] getSummaryDataAsync threw', err);
      state.error = state.error || `getSummaryDataAsync: ${err.message || err}`;
    }
  }

  return state;
}

// Walk the visual-spec result and produce { encodingId: [{fieldName, dataType}] }.
// The exact shape varies across Tableau versions; we try the common paths
// and fall back silently.
function extractEncodingMap(spec) {
  const map = {};
  if (!spec) return map;
  const marksList = spec.marksSpecifications || spec.markSpecifications || [];
  for (const mark of marksList) {
    const encodings = mark.encodings || [];
    for (const enc of encodings) {
      const id = enc.id || enc.encodingId || enc.name;
      if (!id) continue;
      const fieldName = enc.fieldName || (enc.field && enc.field.name) || enc.fieldDisplayName;
      if (!fieldName) continue;
      (map[id] = map[id] || []).push({
        fieldName,
        dataType: enc.dataType || (enc.field && enc.field.dataType) || null,
      });
    }
  }
  return map;
}

// Map encoding-role IDs (`value`, `time`, `comparison`) to summary-data
// column indices. Uses the visual-spec encoding map first (authoritative
// when present), then falls back to a heuristic for older Tableau versions
// that don't return encoding info.
function classifyColumns(columns, encodingMap, priorFlagFieldName) {
  let measureIdx = -1;
  let dimIdx = -1;
  let comparisonIdx = -1;
  let priorFlagIdx = -1;
  let priorStartIdx = -1;
  let priorEndIdx = -1;
  let dimIsTemporal = false;

  // Build a lookup of column index by field name so we can resolve encoding
  // -> column without doing string comparisons inline.
  const indexByName = new Map();
  for (let i = 0; i < columns.length; i++) {
    indexByName.set(columns[i].fieldName, i);
  }

  function findEncodingIdx(role) {
    const entries = (encodingMap && encodingMap[role]) || [];
    for (const e of entries) {
      const idx = indexByName.get(e.fieldName);
      if (idx != null) return idx;
    }
    return -1;
  }

  if (encodingMap) {
    measureIdx = findEncodingIdx('value');
    comparisonIdx = findEncodingIdx('comparison');
    dimIdx = findEncodingIdx('time');
    priorFlagIdx = findEncodingIdx('priorFlag');
    // No dedicated priorStart / priorEnd encodings any more — the manifest
    // exposes a generic `detail` shelf. Detection happens by field-name match
    // below so the user just drops their existing `[period start]` /
    // `[period end]` calcs onto Detail with no extra configuration.
    if (dimIdx !== -1) {
      const t = String(columns[dimIdx].dataType || '').toLowerCase();
      dimIsTemporal = TEMPORAL_TYPES.has(t);
    }
  }

  // Name-fallback for the prior-period flag: if no priorFlag encoding is
  // resolved (older manifest, or the user dropped the boolean calc into a
  // different shelf that ended up in summary data anyway), match by the
  // user-configured field name. Exact name first, then a cleaned form so
  // wrappers like `ATTR([In Prior Period])` still resolve.
  if (priorFlagIdx === -1 && priorFlagFieldName) {
    const target = priorFlagFieldName.trim();
    const targetLc = target.toLowerCase();
    for (let i = 0; i < columns.length; i++) {
      const raw = String(columns[i].fieldName || '');
      if (raw === target) { priorFlagIdx = i; break; }
    }
    if (priorFlagIdx === -1) {
      for (let i = 0; i < columns.length; i++) {
        const cleaned = cleanFieldName(columns[i].fieldName);
        if (cleaned && cleaned.toLowerCase() === targetLc) {
          priorFlagIdx = i; break;
        }
      }
    }
  }

  // Auto-detect prior-period bounds by column name across every bound shelf.
  // Lets the user drop `[period start]` / `[period end]` onto Detail (or any
  // shelf) and have the extension pick them up with zero configuration.
  // Common naming variants are accepted; cleaned form strips Tableau
  // aggregation wrappers like `ATTR([period start])`.
  const PERIOD_START_RE = /^(prior\s*)?period\s*start$|^prior\s*period\s*start$|^prior\s*start$/i;
  const PERIOD_END_RE = /^(prior\s*)?period\s*end$|^prior\s*period\s*end$|^prior\s*end$/i;
  if (priorStartIdx === -1) {
    for (let i = 0; i < columns.length; i++) {
      const raw = String(columns[i].fieldName || '').trim();
      const cleaned = (cleanFieldName(raw) || raw).trim();
      if (PERIOD_START_RE.test(raw) || PERIOD_START_RE.test(cleaned)) {
        priorStartIdx = i; break;
      }
    }
  }
  if (priorEndIdx === -1) {
    for (let i = 0; i < columns.length; i++) {
      const raw = String(columns[i].fieldName || '').trim();
      const cleaned = (cleanFieldName(raw) || raw).trim();
      if (PERIOD_END_RE.test(raw) || PERIOD_END_RE.test(cleaned)) {
        priorEndIdx = i; break;
      }
    }
  }

  // Heuristic fallback for anything the encoding map didn't pin down.
  if (measureIdx === -1) {
    for (let i = 0; i < columns.length; i++) {
      const t = String(columns[i].dataType || '').toLowerCase();
      if (NUMERIC_TYPES.has(t)) { measureIdx = i; break; }
    }
  }
  if (comparisonIdx === -1) {
    // Second numeric column (skipping the value measure).
    for (let i = 0; i < columns.length; i++) {
      if (i === measureIdx) continue;
      const t = String(columns[i].dataType || '').toLowerCase();
      if (NUMERIC_TYPES.has(t)) { comparisonIdx = i; break; }
    }
  }
  if (dimIdx === -1) {
    for (let i = 0; i < columns.length; i++) {
      // Skip the prior-bound columns — they're temporal too, so a naive
      // "first temporal column" heuristic would steal them as the time dim.
      if (i === priorStartIdx || i === priorEndIdx) continue;
      const t = String(columns[i].dataType || '').toLowerCase();
      if (TEMPORAL_TYPES.has(t)) { dimIdx = i; dimIsTemporal = true; break; }
    }
  }
  if (dimIdx === -1) {
    for (let i = 0; i < columns.length; i++) {
      if (i === measureIdx || i === comparisonIdx || i === priorFlagIdx
          || i === priorStartIdx || i === priorEndIdx) continue;
      const t = String(columns[i].dataType || '').toLowerCase();
      if (!NUMERIC_TYPES.has(t)) { dimIdx = i; break; }
    }
  }
  return {
    measureIdx, dimIdx, dimIsTemporal, comparisonIdx, priorFlagIdx,
    priorStartIdx, priorEndIdx,
  };
}

// Coerce Tableau cell values to boolean. Tableau ships booleans variously as
// real booleans, the strings "True"/"False" (case-insensitive), or 1/0; be
// liberal in what we accept so the flag works regardless of the data source.
function isTruthyFlag(v) {
  if (v === true) return true;
  if (v === false || v == null) return false;
  if (typeof v === 'number') return v !== 0;
  const s = String(v).trim().toLowerCase();
  return s === 'true' || s === '1' || s === 'yes' || s === 'y' || s === 't';
}

const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTH_FULL = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

// ── aggregator detection + numeric aggregation ──────────────────────────
// Tableau emits field names like "SUM(Cases)", "AVG(Wait Time)", etc.
// We respect the user's aggregation when we bucket data ourselves so a
// week's value is computed with the same math Tableau would use.
// "SUM(Sales)" → "Sales"; falls through to the raw name if no recognized
// aggregation wrapper is present.
function cleanFieldName(name) {
  if (!name) return null;
  const m = String(name).match(
    /^(SUM|AVG|AVERAGE|MIN|MAX|COUNT|COUNTD|MEDIAN|ATTR|VAR|VARP|STDEV|STDEVP|PCT|TOTAL|RUNNING_SUM|WINDOW_SUM)\((.+)\)$/i,
  );
  return (m ? m[2] : String(name)).trim();
}

// Field-name heuristic for duration measures stored in seconds. Matches
// "Decision Time", "Wait Time (sec)", "Talk Duration", "Elapsed Seconds",
// etc. Used to default `format: 'duration'` when the user hasn't set one.
// Conservative: `\btime\b` only matches whole-word "time", not "datetime".
function looksLikeDurationField(fieldName) {
  if (!fieldName) return false;
  return /(seconds?\b|duration|elapsed|\btime\b)/i.test(fieldName);
}

// Aggregation-prefix sniffer. Returns one of the operators when the field
// name carries an explicit prefix, otherwise null. Used to distinguish
// "explicitly SUM" from "no prefix, defaulting to SUM".
const AGG_PREFIX_RE = /^(SUM|AVG|AVERAGE|MIN|MAX|COUNT|COUNTD|MEDIAN|ATTR|VAR|VARP|STDEV|STDEVP|PCT|TOTAL|RUNNING_SUM|WINDOW_SUM)\s*\(/i;
function explicitAggPrefix(fieldName) {
  if (!fieldName) return null;
  const m = String(fieldName).match(AGG_PREFIX_RE);
  if (!m) return null;
  const tag = m[1].toUpperCase();
  if (tag === 'AVG' || tag === 'AVERAGE') return 'avg';
  if (tag === 'MEDIAN') return 'median';
  if (tag === 'MIN') return 'min';
  if (tag === 'MAX') return 'max';
  return 'sum';   // SUM, COUNT, COUNTD, ATTR, RUNNING_SUM, etc. all aggregate additively for our purposes
}

function detectAggregation(fieldName) {
  const explicit = explicitAggPrefix(fieldName);
  if (explicit) return explicit;
  // No prefix → Tableau viz extensions sometimes omit the aggregation wrapper
  // in the field name. For duration-shaped measures (seconds), SUM is
  // almost always wrong: summing per-bucket averages produces a meaningless
  // total. AVG is what users invariably want. Other field types keep the
  // SUM default so we don't change behavior for revenue / counts.
  if (looksLikeDurationField(cleanFieldName(fieldName))) return 'avg';
  return 'sum';
}

// Resolve the aggregation kind from the user's setting + the auto-detect.
// `override` of 'auto' (or absent) defers to detection; anything else wins.
function resolveAggregation(override, fieldName) {
  if (override && override !== 'auto') return override;
  return detectAggregation(fieldName);
}

function aggregate(values, kind) {
  if (!values || values.length === 0) return 0;
  if (kind === 'avg') return values.reduce((s, v) => s + v, 0) / values.length;
  if (kind === 'min') return Math.min(...values);
  if (kind === 'max') return Math.max(...values);
  if (kind === 'median') {
    const sorted = [...values].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  }
  return values.reduce((s, v) => s + v, 0);
}

// Where does `value` sit in the distribution? Returns a 0–100 percentile
// rank (50 = median). Uses midpoint convention for ties.
function percentileRank(value, distribution) {
  if (!distribution || distribution.length < 2) return null;
  let below = 0, equal = 0;
  for (const v of distribution) {
    if (v < value) below++;
    else if (v === value) equal++;
  }
  return ((below + equal / 2) / distribution.length) * 100;
}

// ── chart-series bucketing ──────────────────────────────────────────────
// Picks a sparkline granularity based on the visible date span so:
//   ≤ 14 days  → daily points
//   ≤ 120 days → weekly points (covers a quarter selection)
//   ≤ ~3 yrs   → monthly points
//   >  3 yrs   → quarterly points
function pickGranularity(spanDays) {
  if (spanDays <= 14) return 'day';
  if (spanDays <= 120) return 'week';
  if (spanDays <= 1095) return 'month';
  return 'quarter';
}

function bucketStart(d, granularity) {
  const y = d.getUTCFullYear(), m = d.getUTCMonth(), day = d.getUTCDate();
  if (granularity === 'day') return new Date(Date.UTC(y, m, day));
  if (granularity === 'week') {
    const dow = d.getUTCDay();
    return new Date(Date.UTC(y, m, day - dow));
  }
  if (granularity === 'month') return new Date(Date.UTC(y, m, 1));
  if (granularity === 'quarter') return new Date(Date.UTC(y, Math.floor(m / 3) * 3, 1));
  if (granularity === 'year') return new Date(Date.UTC(y, 0, 1));
  return new Date(Date.UTC(y, 0, 1));
}

function bucketDateLabel(d, granularity) {
  if (granularity === 'day') return `${MONTH_SHORT[d.getUTCMonth()]} ${d.getUTCDate()}, ${d.getUTCFullYear()}`;
  if (granularity === 'week') return `Week of ${MONTH_SHORT[d.getUTCMonth()]} ${d.getUTCDate()}`;
  if (granularity === 'month') return `${MONTH_SHORT[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
  if (granularity === 'quarter') return `Q${Math.floor(d.getUTCMonth() / 3) + 1} ${d.getUTCFullYear()}`;
  if (granularity === 'year') return `${d.getUTCFullYear()}`;
  return `${d.getUTCFullYear()}`;
}

function bucketSeries(datedPairs, granularity, aggKind) {
  const groups = new Map(); // ISO key → { start, values, comparisonValues, dimValues, minDataDate, dates }
  for (const p of datedPairs) {
    const start = bucketStart(p.date, granularity);
    const key = start.toISOString();
    if (!groups.has(key)) {
      groups.set(key, {
        start, values: [], comparisonValues: [], dimValues: [], dates: [],
        minDataDate: p.date,
      });
    }
    const g = groups.get(key);
    g.values.push(p.value);
    g.dimValues.push(p.dimValue);
    g.dates.push(p.date);
    if (p.date < g.minDataDate) g.minDataDate = p.date;
    if (p.comparisonValue != null && !Number.isNaN(p.comparisonValue)) {
      g.comparisonValues.push(p.comparisonValue);
    }
  }
  const ordered = [...groups.values()].sort((a, b) => a.start - b.start);

  // Filter-edge artifact: a `[Date] <= [End] + 1` style filter can drag a
  // single trailing day into a brand-new bucket (e.g. Feb 1 spawning its
  // own "Week of Feb 1" bar when only Jan was intended). Fold a last
  // bucket whose data lives entirely on its anchor day into the previous
  // bucket so the math still ties out but the chart doesn't show a sliver.
  // Skipped for daily granularity — every daily bucket is one day by
  // definition.
  if (granularity !== 'day' && ordered.length >= 2) {
    const dayKey = (d) => `${d.getUTCFullYear()}-${d.getUTCMonth()}-${d.getUTCDate()}`;
    const last = ordered[ordered.length - 1];
    const prev = ordered[ordered.length - 2];
    const lastDays = new Set(last.dates.map(dayKey));
    const prevDays = new Set(prev.dates.map(dayKey));
    // Only fold when the last bucket is a genuine filter-edge sliver: a single
    // day sitting on its own anchor, AND the neighboring bucket normally spans
    // multiple days. When EVERY bucket holds just one day on its anchor, the
    // source is a truncated date pill (e.g. MONTH(date) = the 1st), not a stray
    // trailing day — folding there would wrongly merge two real periods.
    if (lastDays.size === 1 && lastDays.has(dayKey(last.start)) && prevDays.size > 1) {
      prev.values.push(...last.values);
      prev.comparisonValues.push(...last.comparisonValues);
      prev.dimValues.push(...last.dimValues);
      prev.dates.push(...last.dates);
      ordered.pop();
    }
  }

  return ordered.map((g) => ({
    date: g.start,
    // Label a weekly bucket by the earliest data date in it rather than
    // the Sunday anchor. When the filter starts mid-week (e.g. Jan 1 on a
    // Thursday) the bucket's calendar-Sunday falls outside the filter and
    // makes the bar label read like data from the prior month. Month and
    // quarter labels are calendar-aligned by definition, so keep those.
    label: bucketDateLabel(
      granularity === 'week' ? g.minDataDate : g.start,
      granularity,
    ),
    value: aggregate(g.values, aggKind),
    comparisonValue: g.comparisonValues.length > 0
      ? aggregate(g.comparisonValues, aggKind)
      : null,
    dimValues: g.dimValues,    // raw dim values that fell in this bucket
  }));
}

// Pick a label-friendly granularity from the actual window endpoints,
// independent of the chart's bucketing. "Jan 1 → Jan 31 of the same year"
// → 'month' (so we render "Jan 2026" instead of "Jan 1–31, 2026"). Quarter-
// or year-aligned windows are detected similarly. Returns null when the
// window doesn't snap to any calendar boundary.
function pickLabelGranularity(start, end) {
  if (!start || !end) return null;
  const sY = start.getUTCFullYear();
  const sM = start.getUTCMonth();
  const sD = start.getUTCDate();
  const eY = end.getUTCFullYear();
  const eM = end.getUTCMonth();
  const eD = end.getUTCDate();
  const lastDayOfMonth = new Date(Date.UTC(eY, eM + 1, 0)).getUTCDate();

  // Single full month: starts on day 1, ends on the last day of that same month.
  if (sY === eY && sM === eM && sD === 1 && eD === lastDayOfMonth) return 'month';
  // Single full quarter: 3-month span starting at a quarter-start month.
  if (sD === 1 && sM % 3 === 0 && eD === lastDayOfMonth && (sM + 2) === eM && sY === eY) {
    return 'quarter';
  }
  return null;
}

// Compact range formatter. Drops redundant year/month parts when both
// endpoints share them, and omits day numbers when the chart bucketing is
// monthly/quarterly (where the underlying dim values don't carry day info).
function formatRange(start, end, granularity) {
  if (!start || !end) return '';
  const sameYear = start.getUTCFullYear() === end.getUTCFullYear();
  const sameMonth = sameYear && start.getUTCMonth() === end.getUTCMonth();
  const sMonth = MONTH_SHORT[start.getUTCMonth()];
  const eMonth = MONTH_SHORT[end.getUTCMonth()];
  const sYear = start.getUTCFullYear();
  const eYear = end.getUTCFullYear();

  if (granularity === 'month' || granularity === 'quarter') {
    if (sameMonth) return `${sMonth} ${sYear}`;
    if (sameYear) return `${sMonth} – ${eMonth} ${sYear}`;
    return `${sMonth} ${sYear} – ${eMonth} ${eYear}`;
  }

  const sDay = start.getUTCDate();
  const eDay = end.getUTCDate();
  if (sameMonth && sDay === eDay) return `${sMonth} ${sDay}, ${sYear}`;
  if (sameMonth) return `${sMonth} ${sDay}–${eDay}, ${sYear}`;
  if (sameYear) return `${sMonth} ${sDay} – ${eMonth} ${eDay}, ${sYear}`;
  return `${sMonth} ${sDay}, ${sYear} – ${eMonth} ${eDay}, ${eYear}`;
}

function shortenMonths(label) {
  if (!label) return label;
  let out = label;
  for (let i = 0; i < MONTH_FULL.length; i++) {
    // Word-boundary replace so "January" → "Jan" but "Jan" stays "Jan".
    out = out.replace(new RegExp(`\\b${MONTH_FULL[i]}\\b`, 'g'), MONTH_SHORT[i]);
  }
  return out;
}

function parseDate(v) {
  if (v == null) return null;
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
}


// Fallback comparison for non-temporal series: split the visible points in
// half and aggregate each side. There's no real "prior period" without a
// date dim, so the midpoint split is the best signal we can give.
function nonTemporalCompare(pairs, aggKind) {
  const allValues = pairs.map((p) => p.value);
  const banValue = aggregate(allValues, aggKind);
  if (pairs.length < 2) {
    return {
      current: banValue, previous: null, delta: null, pct: null,
      comparisonLabel: '',
      currentLabel: pairs.length ? (pairs[0].dimLabel || '') : '',
    };
  }
  const mid = Math.floor(allValues.length / 2);
  const firstTotal = aggregate(allValues.slice(0, mid), aggKind);
  const secondTotal = aggregate(allValues.slice(mid), aggKind);
  const firstLabel = pairs[0].dimLabel || '';
  const lastLabel = pairs[pairs.length - 1].dimLabel || '';
  return {
    current: banValue,
    previous: firstTotal,
    delta: secondTotal - firstTotal,
    pct: firstTotal !== 0 ? ((secondTotal - firstTotal) / Math.abs(firstTotal)) * 100 : null,
    comparisonLabel: 'vs first half',
    currentLabel: firstLabel === lastLabel ? lastLabel : `${firstLabel} – ${lastLabel}`,
  };
}

function parseSeries(state, options) {
  const opts = options || {};
  const aggregationOverride = opts.aggregation;
  const granularityOverride = opts.granularityOverride && opts.granularityOverride !== 'auto'
    ? opts.granularityOverride
    : null;
  const priorStart = opts.priorStart || null;   // Date or null
  const priorEnd = opts.priorEnd || null;       // Date or null
  const priorFlagField = opts.priorFlagField || null;
  const priorPeriodRule = opts.priorPeriodRule || 'none';
  const showYoY = !!opts.showYoY;
  const summary = state._summary;
  const empty = {
    value: null, delta: null, pct: null,
    series: [], seriesLabels: [], ghostSeries: null,
    dateLabel: '', comparisonLabelAuto: null,
    notabilityScore: null, boundaryIndex: null, hasTime: false,
  };
  if (!summary || !summary.data || summary.data.length === 0) return empty;

  const {
    measureIdx, dimIdx, dimIsTemporal, comparisonIdx, priorFlagIdx,
    priorStartIdx, priorEndIdx,
  } = classifyColumns(state.columns, state.encodingMap, priorFlagField);
  if (measureIdx === -1) return empty;

  // Prior-bound resolution. Precedence (lowest → highest):
  //   1. workbook parameters (passed in via opts.priorStart / opts.priorEnd)
  //   2. priorPeriodRule (when set, derives bounds from the visible time-dim
  //      min/max — overrides parameters so the user doesn't have to maintain
  //      Prior Period Start/End by hand)
  //   3. bound calc fields on the priorStart / priorEnd shelves — always win
  //      when present
  let resolvedPriorStart = priorStart;
  let resolvedPriorEnd = priorEnd;
  // Rule path. 'sameLengthPreceding' splits the visible date range in half:
  // earliest..midpoint = prior, midpoint+1ms..latest = current. The user has
  // to keep their worksheet filter wide enough to span both periods.
  if (priorPeriodRule === 'sameLengthPreceding' && dimIdx !== -1 && dimIsTemporal
      && summary.data.length > 0) {
    let dataDateMin = null, dataDateMax = null;
    for (const row of summary.data) {
      const c = row[dimIdx];
      if (!c) continue;
      const d = parseDate(c.value ?? c.nativeValue);
      if (!d) continue;
      if (dataDateMin == null || d < dataDateMin) dataDateMin = d;
      if (dataDateMax == null || d > dataDateMax) dataDateMax = d;
    }
    if (dataDateMin && dataDateMax && dataDateMax.getTime() > dataDateMin.getTime()) {
      const midpoint = new Date((dataDateMin.getTime() + dataDateMax.getTime()) / 2);
      resolvedPriorStart = dataDateMin;
      resolvedPriorEnd = new Date(midpoint.getTime() - 1);
    }
  }
  // Calc-field path. When the user has dropped their existing [period start]
  // / [period end] calc fields onto the priorStart / priorEnd shelves the
  // values are present in every row's summary cell (the calc is global, not
  // row-dependent). Read row[0] for each and parse to Date — these always win.
  if (summary.data.length > 0) {
    if (priorStartIdx !== -1) {
      const c = summary.data[0][priorStartIdx];
      const d = parseDate(c ? (c.value ?? c.nativeValue) : null);
      if (d) resolvedPriorStart = d;
    }
    if (priorEndIdx !== -1) {
      const c = summary.data[0][priorEndIdx];
      const d = parseDate(c ? (c.value ?? c.nativeValue) : null);
      if (d) resolvedPriorEnd = d;
    }
  }

  const measureFieldName = state.columns[measureIdx].fieldName;
  const comparisonFieldName = comparisonIdx !== -1 ? state.columns[comparisonIdx].fieldName : null;
  const aggKind = resolveAggregation(aggregationOverride, measureFieldName);
  console.log('[kpi-card] aggregation', {
    fieldName: measureFieldName,
    comparisonField: comparisonFieldName,
    priorFlagField: priorFlagIdx !== -1 ? state.columns[priorFlagIdx].fieldName : null,
    priorStartField: priorStartIdx !== -1 ? state.columns[priorStartIdx].fieldName : null,
    priorEndField: priorEndIdx !== -1 ? state.columns[priorEndIdx].fieldName : null,
    priorStart: resolvedPriorStart ? resolvedPriorStart.toISOString() : null,
    priorEnd: resolvedPriorEnd ? resolvedPriorEnd.toISOString() : null,
    override: aggregationOverride || 'auto',
    resolved: aggKind,
  });
  const rows = summary.data;
  const hasTime = dimIdx !== -1;
  const hasComparisonMeasure = comparisonIdx !== -1;
  const hasPriorFlag = priorFlagIdx !== -1;
  // `pairs` holds rows that contribute to the value series (chart + BAN).
  // `priorOnlyValues` holds comparison-measure values from rows where the
  // value column is null — these are the prior-period rows that come along
  // when the filter spans both periods (the standard pattern with a
  // `[In Prior Period]` flag calc). They feed the reference line but
  // shouldn't show up as empty bars on the chart.
  //
  // When a prior-flag dimension is bound (path 2 in the README), each row
  // is tagged with `priorFlag = true|false`. Flagged rows are pulled out of
  // the chart series and routed to the reference value, regardless of
  // whether the measure happens to be numeric for that row.
  const pairs = [];
  const priorOnlyValues = [];
  const priorFlagValues = [];
  for (const row of rows) {
    const cell = row[measureIdx];
    const n = cell == null ? NaN : Number(cell.value ?? cell.nativeValue);
    const cmpCell = hasComparisonMeasure ? row[comparisonIdx] : null;
    const cmpN = cmpCell == null ? NaN : Number(cmpCell.value ?? cmpCell.nativeValue);
    const flagCell = hasPriorFlag ? row[priorFlagIdx] : null;
    const isPrior = hasPriorFlag
      ? isTruthyFlag(flagCell ? (flagCell.value ?? flagCell.nativeValue) : null)
      : false;
    if (Number.isNaN(n)) {
      if (hasComparisonMeasure && !Number.isNaN(cmpN)) priorOnlyValues.push(cmpN);
      continue;
    }
    if (isPrior) {
      // Prior-period row: contributes only to the reference value, not the
      // chart series. Keep its numeric value out of `pairs` so the bars
      // reflect just the current window.
      priorFlagValues.push(n);
      continue;
    }
    const dimCell = hasTime ? row[dimIdx] : null;
    pairs.push({
      dimValue: dimCell ? dimCell.value : null,
      dimNativeValue: dimCell ? (dimCell.nativeValue ?? null) : null,
      dimLabel: dimCell ? shortenMonths(dimCell.formattedValue || String(dimCell.value ?? '')) : null,
      value: n,
      comparisonValue: Number.isNaN(cmpN) ? null : cmpN,
    });
  }
  if (pairs.length === 0) return empty;

  // No time dimension: just one aggregate number — show that and a delta
  // chip only if the flag bucket has values to compare against. No sparkline.
  if (!hasTime) {
    const noTimeBan = aggregate(pairs.map((p) => p.value), aggKind);
    let noTimeDelta = null, noTimePct = null, noTimeTarget = null, noTimeLabelAuto = null;
    if (priorFlagValues.length > 0) {
      noTimeTarget = aggregate(priorFlagValues, aggKind);
      noTimeDelta = noTimeBan - noTimeTarget;
      noTimePct = noTimeTarget !== 0 ? (noTimeDelta / Math.abs(noTimeTarget)) * 100 : null;
      noTimeLabelAuto = 'vs prior period';
    }
    return {
      value: noTimeBan,
      delta: noTimeDelta, pct: noTimePct,
      series: [], seriesLabels: [],
      dateLabel: '', comparisonLabelAuto: noTimeLabelAuto,
      notabilityScore: null, chartGranularity: null,
      boundaryIndex: null,
      targetValue: noTimeTarget,
      measureFieldName, hasTime: false,
    };
  }

  pairs.sort((a, b) => {
    if (dimIsTemporal) {
      const ta = new Date(a.dimValue).getTime();
      const tb = new Date(b.dimValue).getTime();
      if (!Number.isNaN(ta) && !Number.isNaN(tb)) return ta - tb;
    }
    if (a.dimValue < b.dimValue) return -1;
    if (a.dimValue > b.dimValue) return 1;
    return 0;
  });

  // Bucket the sparkline series by date span (daily / weekly / monthly /
  // quarterly), then:
  //   - BAN = latest bucket's aggregate of the `value` measure
  //   - Comparison = the bound `comparison` measure's latest bucket value
  //     when present, otherwise the immediately preceding bucket of the
  //     `value` measure.
  // When a comparison measure is bound, the chart draws a horizontal
  // reference line at that value instead of the vertical period boundary.
  let series, seriesLabels, chartGranularity = null;
  let ghostSeries = null;
  let boundaryIndex = null;
  let bucketDimValues = null;     // bucket index → list of raw dim values that fed it
  let banValue = null;
  let delta = null;
  let pct = null;
  let comparisonLabelAuto = null;
  let currentLabel = '';
  let targetValue = null;         // horizontal reference line value (from bound comparison)
  let comparisonSeries = null;    // optional series of comparison-measure values per bucket

  // Prefer the cell's native (typed) value for date parsing — for a date
  // dimension it's a real Date / ISO string, whereas `.value` can arrive as a
  // display label (e.g. "May 2018") or a date-part number that doesn't parse.
  const datedPairs = pairs.map((p) => ({ ...p, date: parseDate(p.dimNativeValue ?? p.dimValue) }));
  const allDated = datedPairs.every((p) => p.date !== null);

  if (allDated && datedPairs.length >= 1) {
    // ── prior-period split, when bounds resolve from either workbook
    // parameters or the priorStart / priorEnd encoded calc fields ──
    // The author keeps the worksheet filter wide enough to cover both
    // periods (e.g. `[Date] BETWEEN [period start] AND [Current Period
    // End]`). We then slice rows by date here: rows in [priorStart,
    // priorEnd] feed the reference line; rows after priorEnd are the
    // current period and feed the chart + BAN. No per-measure calc fields
    // needed.
    const hasPriorBounds =
      resolvedPriorStart instanceof Date && resolvedPriorEnd instanceof Date &&
      !Number.isNaN(resolvedPriorStart.getTime()) && !Number.isNaN(resolvedPriorEnd.getTime()) &&
      resolvedPriorEnd.getTime() >= resolvedPriorStart.getTime();

    let currentPairs = datedPairs;
    let priorValues = [];
    if (hasPriorBounds) {
      const ps = resolvedPriorStart.getTime();
      const pe = resolvedPriorEnd.getTime();
      currentPairs = [];
      for (const p of datedPairs) {
        const t = p.date.getTime();
        if (t >= ps && t <= pe) priorValues.push(p.value);
        else if (t > pe) currentPairs.push(p);
        // rows before priorStart are ignored — they'd be neither prior nor current
      }
    }

    if (currentPairs.length === 0) {
      // Filter narrowed away all current-period rows. Fall back to showing
      // whatever IS there so the card never goes blank.
      currentPairs = datedPairs;
    }

    const earliest = currentPairs[0].date;
    const latest = currentPairs[currentPairs.length - 1].date;
    const spanDays = (latest.getTime() - earliest.getTime()) / 86400000;
    chartGranularity = granularityOverride || pickGranularity(spanDays);
    const bucketed = bucketSeries(currentPairs, chartGranularity, aggKind);
    series = bucketed.map((b) => b.value);
    seriesLabels = bucketed.map((b) => b.label);
    bucketDimValues = bucketed.map((b) => b.dimValues);

    // Prior-year ghost overlay: for each current bucket, look up the same
    // calendar bucket one year earlier. Bucketed from the FULL visible window
    // (datedPairs), not just the current period, so the prior year resolves
    // whenever the filter spans 2+ years. ghostSeries stays parallel to
    // `series`; entries with no prior-year match are null (drawn as a gap).
    if (showYoY) {
      const allBucketed = bucketSeries(datedPairs, chartGranularity, aggKind);
      const byKey = new Map();
      for (const b of allBucketed) byKey.set(b.date.toISOString(), b.value);
      ghostSeries = bucketed.map((b) => {
        const d = b.date;
        const priorYearKey = bucketStart(
          new Date(Date.UTC(d.getUTCFullYear() - 1, d.getUTCMonth(), d.getUTCDate())),
          chartGranularity,
        ).toISOString();
        return byKey.has(priorYearKey) ? byKey.get(priorYearKey) : null;
      });
      // Suppress a 1–2 point stub at the edge — it reads as unfinished. Only
      // overlay when the prior year covers a real run of the current window.
      if (ghostSeries.filter((v) => v != null).length < 3) ghostSeries = null;
    }

    // BAN is the aggregate over the FULL current window — always. Matches
    // what Tableau natively shows for the same filter and stays stable as
    // the chart re-buckets (daily → weekly → monthly) on selection changes.
    // It is NOT the latest bar's value.
    banValue = aggregate(currentPairs.map((p) => p.value), aggKind);

    // The date label should describe the BAN — so the full current window,
    // not the latest bucket. "Jan 2026" reads more cleanly than "Jan 1–31,
    // 2026" when the window aligns to a calendar boundary.
    const labelGran = pickLabelGranularity(earliest, latest) || chartGranularity;
    currentLabel = formatRange(earliest, latest, labelGran);

    if (priorFlagValues.length > 0) {
      // Flag-driven path (Option 2): a boolean dimension on the marks card
      // marks each row as prior (true) or current (false). The prior rows
      // were already separated above; aggregate them as the reference value.
      targetValue = aggregate(priorFlagValues, aggKind);
      delta = banValue - targetValue;
      pct = targetValue !== 0 ? (delta / Math.abs(targetValue)) * 100 : null;
      comparisonLabelAuto = 'vs prior period';
    } else if (hasPriorBounds && priorValues.length > 0) {
      // Parameter-driven path: compare BAN to the prior-period aggregate.
      // Shown as a horizontal reference line on the chart.
      targetValue = aggregate(priorValues, aggKind);
      delta = banValue - targetValue;
      pct = targetValue !== 0 ? (delta / Math.abs(targetValue)) * 100 : null;
      comparisonLabelAuto = 'vs prior period';
    } else if (hasComparisonMeasure) {
      // Author has bound an explicit comparison measure (typically a calc
      // like `AVG(IF [In Prior Period] THEN [Decision Time] END)`).
      const allComparisonValues = [
        ...pairs.filter((p) => p.comparisonValue != null).map((p) => p.comparisonValue),
        ...priorOnlyValues,
      ];
      comparisonSeries = bucketed.map((b) => b.comparisonValue);
      if (allComparisonValues.length > 0) {
        targetValue = aggregate(allComparisonValues, aggKind);
        delta = banValue - targetValue;
        pct = targetValue !== 0 ? (delta / Math.abs(targetValue)) * 100 : null;
        comparisonLabelAuto = `vs ${cleanFieldName(comparisonFieldName) || 'prior period'}`;
      }
    }
    // No fallback comparison: without a real prior reference (params or
    // comparison measure), we don't fabricate one from the visible bars.
    // The card still renders BAN + chart cleanly with no delta chip.
  } else {
    // No usable date dim — fall back to point-count comparison. Same
    // horizontal-reference visual as the temporal paths: the first half's
    // aggregate becomes the reference line, BAN is the full aggregate.
    const cmp = nonTemporalCompare(pairs, aggKind);
    // Group rows by their period label so repeated periods collapse into one
    // bar. Without this, two rows that both read "May 2018" (a second
    // dimension splitting the month, or a date-part that didn't parse) would
    // render as two adjacent bars — the "two entries per month" artifact.
    // Aggregated with the same kind as the BAN so each bar ties out. The BAN
    // and delta still come from `cmp` over the raw rows, so totals are
    // unchanged.
    const fbGroups = new Map();
    for (const p of pairs) {
      const key = p.dimLabel || '';
      if (!fbGroups.has(key)) fbGroups.set(key, { label: key, values: [], dimValues: [] });
      const g = fbGroups.get(key);
      g.values.push(p.value);
      if (p.dimValue != null) g.dimValues.push(p.dimValue);
    }
    const fbGrouped = [...fbGroups.values()];
    series = fbGrouped.map((g) => aggregate(g.values, aggKind));
    seriesLabels = fbGrouped.map((g) => g.label);
    bucketDimValues = fbGrouped.map((g) => g.dimValues);
    banValue = cmp.current;
    if (priorFlagValues.length > 0) {
      // Flag-driven reference still works without a parseable date dim —
      // we just can't show a chart split, but the BAN-vs-prior comparison
      // is still meaningful.
      targetValue = aggregate(priorFlagValues, aggKind);
      delta = banValue - targetValue;
      pct = targetValue !== 0 ? (delta / Math.abs(targetValue)) * 100 : null;
      comparisonLabelAuto = 'vs prior period';
    } else {
      delta = cmp.delta;
      pct = cmp.pct;
      comparisonLabelAuto = cmp.comparisonLabel || null;
      if (cmp.previous != null) targetValue = cmp.previous;
    }
    currentLabel = cmp.currentLabel;
  }

  // Percentile of the latest chart bucket among the other buckets — drives
  // the attention outline ("is the most recent value unusual?").
  let notabilityScore = null;
  if (series.length >= 3) {
    const latest = series[series.length - 1];
    const pool = series.slice(0, -1);
    notabilityScore = percentileRank(latest, pool);
  }

  // dateLabel reflects what the BAN represents — the whole current window
  // when prior-period parameters are bound (e.g. "Jan 2026"), or the latest
  // bucket's own label when we're in bar-vs-prior-bar mode (e.g. "Week of
  // May 4, 2026").
  const dateLabel = currentLabel || '';

  return {
    value: banValue,
    delta,
    pct,
    series,
    seriesLabels,
    ghostSeries,
    dateLabel,
    comparisonLabelAuto,
    notabilityScore,
    chartGranularity,    // 'day' | 'week' | 'month' | 'quarter' | null
    boundaryIndex,       // bucket index where the current period begins (null when targetValue is set)
    bucketDimValues,     // [[dimValue, …], …] — bucket index → raw dim values for click-to-drill
    measureFieldName,    // raw measure field name, used to default the card label
    comparisonFieldName, // raw comparison field name when bound; null otherwise
    targetValue,         // horizontal reference value from a bound comparison measure
    comparisonSeries,    // full comparison series (parallel to `series`) when bound; null otherwise
    timeFieldName: dimIdx !== -1 ? state.columns[dimIdx].fieldName : null,
    hasTime: true,
  };
}

function getBoundFieldsSummary(state) {
  // Prefer the visual-spec encoding map; fall back to all columns.
  const out = [];
  for (const [role, fields] of Object.entries(state.encodingMap || {})) {
    // `time` is a dimension; `value` and `comparison` are measures.
    const type = role === 'time' ? 'dimension' : 'measure';
    for (const f of fields) {
      out.push({ role, fieldName: f.fieldName, dataType: f.dataType, type });
    }
  }
  if (out.length === 0) {
    for (const c of state.columns) {
      const isMeasure = NUMERIC_TYPES.has(String(c.dataType || '').toLowerCase());
      out.push({ role: null, fieldName: c.fieldName, dataType: c.dataType, type: isMeasure ? 'measure' : 'dimension' });
    }
  }
  return out;
}

// ── render targets ──────────────────────────────────────────────────────
let rootEl = null;
let lastState = null;

// Tableau Desktop doesn't expose DevTools, so when the user needs to see
// what data the extension is actually receiving (row count, columns,
// resolved aggregation, BAN math), they can add `?debug=1` to the manifest
// URL and a small strip will render over the card with the same fields
// otherwise written to console.
function isDebugMode() {
  try {
    return new URLSearchParams(window.location.search).has('debug');
  } catch { return false; }
}

function DebugStrip({ state, parsed, settings, priorStart, priorEnd }) {
  const aggResolved = parsed && parsed.measureFieldName
    ? resolveAggregation(settings.aggregation, parsed.measureFieldName)
    : '(no field)';
  const fmtNum = (v) => Number.isFinite(v) ? Number(v).toLocaleString('en-US') : String(v);
  const previewSeries = (arr) => {
    if (!arr || arr.length === 0) return '[]';
    if (arr.length <= 10) return `[${arr.map(fmtNum).join(', ')}]`;
    return `[${arr.slice(0, 5).map(fmtNum).join(', ')}, …, ${arr.slice(-5).map(fmtNum).join(', ')}]`;
  };
  const priorStartStr = priorStart instanceof Date ? priorStart.toISOString().slice(0, 10) : 'none';
  const priorEndStr = priorEnd instanceof Date ? priorEnd.toISOString().slice(0, 10) : 'none';
  const seriesMin = parsed && parsed.series && parsed.series.length
    ? Math.min(...parsed.series) : null;
  const seriesMax = parsed && parsed.series && parsed.series.length
    ? Math.max(...parsed.series) : null;
  const seriesSum = parsed && parsed.series && parsed.series.length
    ? parsed.series.reduce((s, v) => s + (Number.isFinite(v) ? v : 0), 0) : null;
  return (
    <div style={{
      position: 'fixed', bottom: 0, left: 0, right: 0,
      background: 'rgba(15, 23, 42, 0.95)', color: '#fff',
      padding: '6px 10px', fontSize: 10, lineHeight: 1.45,
      fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
      maxHeight: '50%', overflow: 'auto', zIndex: 9999,
      borderTop: '2px solid #0D9488', whiteSpace: 'pre-wrap', wordBreak: 'break-all',
    }}>
      <div><b>rows</b>={state.rowCount}  <b>cols</b>=[{state.columns.map(c => `${c.fieldName}:${c.dataType}`).join(' | ')}]</div>
      <div><b>encodings</b>={JSON.stringify(state.encodingMap || {})}</div>
      <div><b>aggregation</b> setting={String(settings.aggregation)} → resolved=<b>{aggResolved}</b></div>
      <div><b>measureField</b>={parsed && parsed.measureFieldName} <b>timeField</b>={parsed && parsed.timeFieldName}</div>
      <div><b>priorStartParam</b>={settings.priorStartParam} → {priorStartStr}  <b>priorEndParam</b>={settings.priorEndParam} → {priorEndStr}</div>
      <div><b>BAN</b>={parsed && fmtNum(parsed.value)}  <b>seriesLen</b>={parsed && parsed.series ? parsed.series.length : 0}  <b>seriesSum</b>={fmtNum(seriesSum)}  <b>min</b>={fmtNum(seriesMin)}  <b>max</b>={fmtNum(seriesMax)}</div>
      <div><b>series</b>={previewSeries(parsed && parsed.series)}</div>
      <div><b>seriesLabels</b>={parsed && parsed.seriesLabels ? JSON.stringify(parsed.seriesLabels) : '[]'}</div>
    </div>
  );
}

function getRoot() {
  if (!rootEl) rootEl = ReactDOM.createRoot(document.getElementById('root'));
  return rootEl;
}

function DiagnosticPanel({ state, settings, reason }) {
  const card = {
    width: '100%', height: '100%', boxSizing: 'border-box', padding: 20,
    background: '#FFFFFF', color: '#0F172A', overflow: 'auto',
    fontFamily: '"Raleway", -apple-system, BlinkMacSystemFont, system-ui, sans-serif',
    fontSize: 12, lineHeight: 1.5,
  };
  const head = { display: 'flex', alignItems: 'center', gap: 10, marginBottom: 12 };
  const badge = {
    width: 28, height: 28, borderRadius: 6, background: '#CCFBF1',
    color: '#0D9488', display: 'flex', alignItems: 'center', justifyContent: 'center',
    fontWeight: 800, fontSize: 14,
  };
  const heading = { fontSize: 13, fontWeight: 700 };
  const reasonStyle = {
    padding: '8px 10px', background: '#FEF3C7', border: '1px solid #FCD34D',
    borderRadius: 6, color: '#78350F', fontWeight: 600, fontSize: 12, marginBottom: 14,
  };
  const section = { marginBottom: 10 };
  const sectionLabel = {
    fontSize: 10, fontWeight: 700, color: '#64748B', textTransform: 'uppercase',
    letterSpacing: '0.06em', marginBottom: 4,
  };
  const kv = { display: 'grid', gridTemplateColumns: '120px 1fr', gap: '2px 10px' };
  const muted = { color: '#94A3B8' };

  const apis = state.apiSurfaces;
  const encodings = state.encodingMap || {};
  const encodingKeys = Object.keys(encodings);

  return (
    <div style={card}>
      <div style={head}>
        <div style={badge}>K</div>
        <div>
          <div style={heading}>KPI Card — needs setup</div>
          <div style={muted}>Diagnostic view. Bind fields on the Marks card to render the KPI.</div>
        </div>
      </div>

      <div style={reasonStyle}>{reason}</div>

      <div style={section}>
        <div style={sectionLabel}>Worksheet</div>
        <div style={kv}>
          <span style={muted}>Name</span><span>{state.worksheetName ?? <em style={muted}>—</em>}</span>
          <span style={muted}>API surfaces</span>
          <span>
            worksheetContent: <b>{apis.worksheetContent ? 'yes' : 'no'}</b>{' · '}
            getVisualSpecificationAsync: <b>{apis.getVisualSpecificationAsync ? 'yes' : 'no'}</b>{' · '}
            getSummaryDataAsync: <b>{apis.getSummaryDataAsync ? 'yes' : 'no'}</b>
          </span>
        </div>
      </div>

      <div style={section}>
        <div style={sectionLabel}>Encoding bindings (visual spec)</div>
        {encodingKeys.length === 0
          ? <div style={muted}>Empty or unavailable.</div>
          : encodingKeys.map((k) => (
              <div key={k} style={{ marginBottom: 4 }}>
                <b>{k}</b>:{' '}
                {encodings[k].map((f, i) => (
                  <span key={i}>
                    {i > 0 ? ', ' : ''}{f.fieldName}{f.dataType ? <span style={muted}> ({f.dataType})</span> : null}
                  </span>
                ))}
              </div>
            ))}
      </div>

      <div style={section}>
        <div style={sectionLabel}>Columns from summary data ({state.columns.length})</div>
        {state.columns.length === 0
          ? <div style={muted}>No columns returned by getSummaryDataAsync.</div>
          : (
            <div>
              {state.columns.map((c, i) => (
                <div key={i}>· {c.fieldName} <span style={muted}>({c.dataType})</span></div>
              ))}
            </div>
          )}
      </div>

      <div style={section}>
        <div style={sectionLabel}>Rows</div>
        <div>{state.rowCount}</div>
      </div>

      {state.sampleRow && (
        <div style={section}>
          <div style={sectionLabel}>First row</div>
          <div style={{ whiteSpace: 'pre-wrap', fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', fontSize: 11 }}>
            {JSON.stringify(state.sampleRow, null, 2)}
          </div>
        </div>
      )}

      {state.error && (
        <div style={section}>
          <div style={sectionLabel}>Last error</div>
          <div style={{ color: '#B91C1C' }}>{state.error}</div>
        </div>
      )}
    </div>
  );
}

async function render() {
  const settings = readSettings();
  let state;
  try {
    state = await collectState();
  } catch (err) {
    console.error('[kpi-card] collectState failed', err);
    state = blankState();
    state.error = String(err && err.message ? err.message : err);
  }
  lastState = state;
  console.log('[kpi-card] state', state);

  // Diagnose first — clear reasons that block rendering.
  if (!state.apiSurfaces.worksheetContent) {
    getRoot().render(<DiagnosticPanel state={state} settings={settings}
      reason="Tableau host did not expose worksheetContent — this may be an outdated Extensions API or a non-viz host." />);
    return;
  }
  if (state.columns.length === 0) {
    getRoot().render(<DiagnosticPanel state={state} settings={settings}
      reason="No bound fields. Drop a measure on the Marks card to render the KPI." />);
    return;
  }

  // Resolve prior-period bounds from workbook parameters (e.g. "Prior Period
  // Start" / "Prior Period End"). Either or both may be missing — parseSeries
  // ignores the bounds when they don't resolve to valid dates.
  const priorStartRaw = settings.priorStartParam && state.parameters
    ? state.parameters[settings.priorStartParam]
    : null;
  const priorEndRaw = settings.priorEndParam && state.parameters
    ? state.parameters[settings.priorEndParam]
    : null;
  const priorStart = priorStartRaw ? parseDate(priorStartRaw.nativeValue ?? priorStartRaw.value) : null;
  const priorEnd = priorEndRaw ? parseDate(priorEndRaw.nativeValue ?? priorEndRaw.value) : null;

  const parsed = parseSeries(state, {
    aggregation: settings.aggregation,
    granularityOverride: settings.granularityOverride,
    priorStart, priorEnd,
    priorFlagField: settings.priorFlagField,
    priorPeriodRule: settings.priorPeriodRule,
    showYoY: settings.showYoY,
  });
  // Diagnostic dump — helps reconcile BAN vs sparkline values when the
  // aggregation kind detected by detectAggregation doesn't match what
  // Tableau is actually doing. Look for "[kpi-card] parsed" in DevTools.
  if (parsed && parsed.series) {
    const seriesSummary = parsed.series.length <= 24
      ? parsed.series
      : [...parsed.series.slice(0, 6), '…', ...parsed.series.slice(-6)];
    console.log('[kpi-card] parsed', {
      measureFieldName: parsed.measureFieldName,
      timeFieldName: parsed.timeFieldName,
      ban: parsed.value,
      seriesLen: parsed.series.length,
      seriesPreview: seriesSummary,
      seriesMin: parsed.series.length ? Math.min(...parsed.series) : null,
      seriesMax: parsed.series.length ? Math.max(...parsed.series) : null,
      chartGranularity: parsed.chartGranularity,
    });
  }
  if (parsed.value == null) {
    getRoot().render(<DiagnosticPanel state={state} settings={settings}
      reason="A measure is bound, but no numeric value could be read from the summary rows. See columns/sample row below." />);
    return;
  }

  // Auto-default to duration formatting when the bound measure looks like a
  // seconds-valued duration field (e.g. "Decision Time"). User-chosen format
  // always wins; this only fills in the default.
  const cleanedFieldName = cleanFieldName(parsed.measureFieldName);
  const resolvedFormat =
    settings.format === DEFAULTS.format && looksLikeDurationField(cleanedFieldName)
      ? 'duration'
      : settings.format;

  // Descriptor for the headline number so its meaning is explicit: the
  // aggregation kind + the period it covers (e.g. "Total · Jan – Dec 2025",
  // "Average · 2025"). Shown in the header beneath the measure label.
  const aggKindResolved = parsed.measureFieldName
    ? resolveAggregation(settings.aggregation, parsed.measureFieldName)
    : 'sum';
  const AGG_WORD = { sum: 'Total', avg: 'Average', min: 'Min', max: 'Max', median: 'Median' };
  const banDescriptor = [AGG_WORD[aggKindResolved] || 'Total', parsed.dateLabel]
    .filter(Boolean).join(' · ');

  getRoot().render(
    <>
      <KPICard
        label={
          // If the user hasn't typed a custom label, derive it from the bound
          // measure's field name (e.g. "SUM(Sales)" → "Sales").
          settings.label === DEFAULTS.label && parsed.measureFieldName
            ? cleanedFieldName
            : settings.label
        }
        date={banDescriptor}
        value={parsed.value}
        delta={parsed.delta}
        pct={parsed.pct}
        series={parsed.series}
        seriesLabels={parsed.seriesLabels}
        comparisonLabel={
          // Prefer the auto-generated label ("vs 2025 YTD", "vs Apr 2026", etc.)
          // unless the user has explicitly overridden it in the configure dialog.
          settings.comparisonLabel === DEFAULTS.comparisonLabel
            ? (parsed.comparisonLabelAuto || settings.comparisonLabel)
            : settings.comparisonLabel
        }
        format={resolvedFormat}
        decimals={settings.decimals}
        currency={settings.currency}
        compact={settings.compact}
        goodDirection={settings.goodDirection}
        // Auto-hide chart/comparison when there's no time dim — single-measure mode.
        showComparison={settings.showComparison && parsed.hasTime}
        showChart={settings.showChart && parsed.hasTime}
        chartStyle={settings.chartStyle}
        color={settings.color}
        notabilityScore={parsed.notabilityScore}
        highlightNotable={settings.highlightNotable}
        scaleMode={settings.scaleMode}
        showValueLabels={settings.showValueLabels}
        showRangeBand={settings.showRangeBand}
        ghostSeries={parsed.ghostSeries}
        showInsight={settings.showInsight}
        boundaryIndex={parsed.boundaryIndex}
        bucketDimValues={parsed.bucketDimValues}
        onBucketClick={(idx) => handleBucketClick(idx, parsed.bucketDimValues, parsed.timeFieldName, settings.clickParamName)}
        size="md"
      />
      {isDebugMode() && (
        <DebugStrip
          state={state}
          parsed={parsed}
          settings={settings}
          priorStart={priorStart}
          priorEnd={priorEnd}
        />
      )}
    </>
  );
}

// Click-to-drill: select the underlying marks for the clicked bucket so
// other viz on the same dashboard filter to that period. We pass every dim
// value that contributed to the bucket (a week-bucket usually contributes
// 7, a month-bucket ~30), as separate SelectionCriteria entries — Tableau
// treats multiple criteria on the same field as an OR.
async function handleBucketClick(index, bucketDimValues, timeFieldName, clickParamName) {
  const ws = getWorksheet();
  if (!ws || !timeFieldName) return;
  if (!Array.isArray(bucketDimValues) || index == null || index < 0 || index >= bucketDimValues.length) return;
  const values = bucketDimValues[index] || [];
  if (values.length === 0) return;
  try {
    const selections = values.map((v) => ({ fieldName: timeFieldName, value: v }));
    await ws.selectMarksByValueAsync(selections, tableau.SelectionUpdateType.Replace);
  } catch (err) {
    console.warn('[kpi-card] selectMarksByValueAsync failed', err);
  }
  // Optional parameter write-back: push the clicked bucket's value into a
  // workbook parameter so the cards can drive the dashboard (e.g. a "Focus
  // Period" date param other sheets read). Writes the bucket's earliest dim
  // value; Tableau coerces it to the parameter's type.
  if (clickParamName && typeof ws.getParametersAsync === 'function') {
    try {
      const params = await ws.getParametersAsync();
      const target = params.find((p) => p.name === clickParamName);
      if (target && typeof target.changeValueAsync === 'function') {
        await target.changeValueAsync(values[0]);
      } else {
        console.warn('[kpi-card] click-to-set param not found:', clickParamName);
      }
    } catch (err) {
      console.warn('[kpi-card] changeValueAsync failed', err);
    }
  }
}

function configureUrl() {
  const here = location.href.split('?')[0].split('#')[0];
  return here.replace(/index\.html?(\?.*)?$/i, 'configure.html');
}

function openConfigure() {
  const params = (lastState && lastState.parameters) || {};
  const parameterList = Object.values(params).map((p) => ({
    name: p.name,
    dataType: p.dataType,
    formattedValue: p.formattedValue,
  }));
  // Compute the visible time-dim's min/max so the dialog can live-preview
  // what the prior-period rule would resolve to ("current Jan 16–31 · prior
  // Jan 1–15"). Null when there's no temporal dim bound — the dialog falls
  // back to a generic explanation.
  let dataDateRange = null;
  if (lastState && lastState._summary && lastState.columns && lastState.columns.length > 0) {
    const { dimIdx, dimIsTemporal } = classifyColumns(
      lastState.columns,
      lastState.encodingMap,
      null,
    );
    if (dimIdx !== -1 && dimIsTemporal) {
      let dmin = null, dmax = null;
      for (const row of lastState._summary.data) {
        const c = row[dimIdx];
        if (!c) continue;
        const d = parseDate(c.value ?? c.nativeValue);
        if (!d) continue;
        if (dmin == null || d < dmin) dmin = d;
        if (dmax == null || d > dmax) dmax = d;
      }
      if (dmin && dmax) {
        dataDateRange = { min: dmin.toISOString(), max: dmax.toISOString() };
      }
    }
  }
  const payload = JSON.stringify({
    settings: readSettings(),
    boundFields: lastState ? getBoundFieldsSummary(lastState) : [],
    parameters: parameterList,
    dataDateRange,
  });
  // Dialog is wider than before to fit the live-preview pane next to the form.
  return tableau.extensions.ui.displayDialogAsync(configureUrl(), payload, { height: 620, width: 820 })
    .catch((err) => {
      if (err && err.errorCode === tableau.ErrorCodes.DialogClosedByUser) return;
      console.error('[kpi-card] dialog error', err);
    });
}

// Track per-parameter unsubscribes so we don't double-bind across renders
// when parameters get re-fetched.
const parameterUnsubs = [];

async function attachEvents() {
  const ws = getWorksheet();
  if (ws && ws.addEventListener) {
    if (tableau.TableauEventType.SummaryDataChanged) {
      ws.addEventListener(tableau.TableauEventType.SummaryDataChanged, render);
    }
    if (tableau.TableauEventType.FilterChanged) {
      ws.addEventListener(tableau.TableauEventType.FilterChanged, render);
    }
    if (tableau.TableauEventType.MarkSelectionChanged) {
      ws.addEventListener(tableau.TableauEventType.MarkSelectionChanged, render);
    }
    if (tableau.TableauEventType.VizContentChanged) {
      ws.addEventListener(tableau.TableauEventType.VizContentChanged, render);
    }
  }
  if (tableau.extensions.settings && tableau.extensions.settings.addEventListener) {
    tableau.extensions.settings.addEventListener(
      tableau.TableauEventType.SettingsChanged,
      render
    );
  }
  // ParameterChanged fires on the parameter object, not the worksheet, so we
  // have to bind each one. The user's prior-period bounds are usually two
  // parameters — but bind ALL of them so any param that might drive the
  // worksheet's filter triggers a re-render.
  if (ws && typeof ws.getParametersAsync === 'function' && tableau.TableauEventType.ParameterChanged) {
    try {
      // Clear any previously-bound parameter listeners first.
      while (parameterUnsubs.length) {
        const unsub = parameterUnsubs.pop();
        try { unsub(); } catch { /* ignore */ }
      }
      const params = await ws.getParametersAsync();
      for (const p of params) {
        if (p.addEventListener) {
          p.addEventListener(tableau.TableauEventType.ParameterChanged, render);
          parameterUnsubs.push(() => {
            try { p.removeEventListener(tableau.TableauEventType.ParameterChanged, render); }
            catch { /* ignore */ }
          });
        }
      }
    } catch (err) {
      console.warn('[kpi-card] parameter listener bind failed', err);
    }
  }
}

// Babel transforms `type="text/babel"` scripts asynchronously after
// DOMContentLoaded has already fired, so this code runs unconditionally.
// The <div id="root"> is already in the DOM by the time we get here.
if (!window.tableau || !tableau.extensions) {
  getRoot().render(
    <DiagnosticPanel
      state={blankState()}
      settings={DEFAULTS}
      reason="Tableau Extensions API failed to load. Check that tableau.extensions.1.latest.js is served by the host."
    />
  );
} else {
  tableau.extensions.initializeAsync({ configure: openConfigure })
    .then(async () => { attachEvents(); await render(); })
    .catch((err) => {
      console.error('[kpi-card] initializeAsync failed', err);
      const s = blankState();
      s.error = String(err && err.message ? err.message : err);
      getRoot().render(<DiagnosticPanel state={s} settings={DEFAULTS}
        reason="initializeAsync rejected — see Last error below." />);
    });
}
