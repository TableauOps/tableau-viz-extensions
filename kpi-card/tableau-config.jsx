// tableau-config.jsx — configuration dialog for the Tableau viz extension.
// Visual treatment is lifted verbatim from the prototype; state is rewired
// to round-trip through tableau.extensions.settings via props.

// Palette + shared style tokens — kept module-level so the helper components
// below can be hoisted out of TableauConfig. Hoisting matters: declaring
// these helpers inside the parent component creates new component types on
// every render, which makes React unmount/remount inputs on each keystroke
// and lose focus.
const CFG = {
  ink: '#1F2937',
  muted: '#6B7280',
  border: '#E5E7EB',
  surface: '#FFFFFF',
  surfaceAlt: '#F5F6F8',
  tableauBlue: '#1F77B4',
  accent: '#0D9488',
};

const labelStyle = {
  fontSize: 12, fontWeight: 500, color: CFG.ink, marginBottom: 4,
  display: 'block',
};
const inputStyle = {
  width: '100%', padding: '7px 10px', fontSize: 13,
  border: `1px solid ${CFG.border}`, borderRadius: 4,
  background: CFG.surface, color: CFG.ink, outline: 'none',
  fontFamily: 'inherit',
};
const sectionTitle = {
  fontSize: 11, fontWeight: 700, color: CFG.muted,
  letterSpacing: '0.06em', textTransform: 'uppercase',
  marginBottom: 10,
};

function CfgRow({ children }) {
  return <div style={{ marginBottom: 14 }}>{children}</div>;
}

function CfgToggle({ checked, onChange, children }) {
  return (
    <label style={{
      display: 'flex', alignItems: 'center', gap: 10,
      cursor: 'pointer', userSelect: 'none', padding: '6px 0',
      fontSize: 13, color: CFG.ink,
    }}>
      <span style={{
        width: 32, height: 18, borderRadius: 999,
        background: checked ? CFG.accent : '#CBD5E1',
        position: 'relative', flexShrink: 0,
        transition: 'background 150ms ease',
      }}>
        <span style={{
          position: 'absolute', top: 2, left: checked ? 16 : 2,
          width: 14, height: 14, borderRadius: '50%',
          background: '#fff', boxShadow: '0 1px 2px rgba(0,0,0,0.2)',
          transition: 'left 150ms ease',
        }} />
      </span>
      <input
        type="checkbox" checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        style={{ display: 'none' }}
      />
      {children}
    </label>
  );
}

function CfgFieldPill({ label, type = 'measure' }) {
  const typeColor = type === 'measure' ? '#16A34A' : '#1F77B4';
  return (
    <div style={{
      display: 'flex', alignItems: 'center', gap: 8,
      padding: '6px 8px', background: CFG.surfaceAlt,
      border: `1px solid ${CFG.border}`, borderRadius: 4,
      fontSize: 13,
    }}>
      <span style={{
        width: 14, height: 14, borderRadius: 2,
        background: typeColor, display: 'inline-flex',
        alignItems: 'center', justifyContent: 'center',
        color: '#fff', fontSize: 9, fontWeight: 700,
      }}>{type === 'measure' ? '#' : 'Abc'}</span>
      <span style={{ flex: 1, color: CFG.ink }}>{label}</span>
    </div>
  );
}

function CfgDropZone({ children }) {
  return (
    <div style={{
      padding: '8px 10px', background: CFG.surface,
      border: `1px dashed ${CFG.border}`, borderRadius: 4,
      fontSize: 12, color: CFG.muted, fontStyle: 'italic',
    }}>{children}</div>
  );
}

// Accent-color picker: preset swatches + native OS color picker + hex text
// input. Any of the three can drive `onChange`; they all stay in sync because
// the rendered swatches and inputs reflect the controlled `value`. Free-typed
// hex is accepted with or without the leading `#` and committed when it
// parses to a full 6-digit color.
const COLOR_PRESETS = [
  '#0D9488', '#0891B2', '#2563EB', '#4F46E5',
  '#7C3AED', '#DB2777', '#DC2626', '#EA580C',
  '#D97706', '#059669', '#65A30D', '#475569',
];

function CfgColorPicker({ value, onChange }) {
  const [draft, setDraft] = React.useState(value);
  // Keep the text field synced when the value changes via swatch or native picker.
  React.useEffect(() => { setDraft(value); }, [value]);

  function normalize(v) {
    const s = String(v || '').trim().replace(/^#/, '');
    if (/^[0-9a-fA-F]{6}$/.test(s)) return '#' + s.toUpperCase();
    return null;
  }
  function commitDraft(v) {
    const n = normalize(v);
    if (n) onChange(n);
  }

  const norm = (value || '').toUpperCase();
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
        {COLOR_PRESETS.map((p) => {
          const active = p === norm;
          return (
            <button
              key={p}
              type="button"
              onClick={() => onChange(p)}
              title={p}
              style={{
                width: 24, height: 24, borderRadius: 4,
                background: p, cursor: 'pointer', padding: 0,
                border: active ? '2px solid #0F172A' : `1px solid ${CFG.border}`,
                boxShadow: active ? 'inset 0 0 0 2px #FFFFFF' : 'none',
              }}
            />
          );
        })}
      </div>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
        <input
          type="color"
          value={value}
          onChange={(e) => onChange(e.target.value.toUpperCase())}
          style={{
            width: 38, height: 30, padding: 0, cursor: 'pointer',
            border: `1px solid ${CFG.border}`, borderRadius: 4,
            background: 'transparent',
          }}
        />
        <input
          type="text"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={(e) => commitDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') { commitDraft(e.target.value); e.currentTarget.blur(); }
          }}
          spellCheck={false}
          style={{
            ...inputStyle, width: 110, textTransform: 'uppercase',
            fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
            letterSpacing: '0.02em',
          }}
        />
        <span style={{ fontSize: 11, color: CFG.muted }}>hex</span>
      </div>
    </div>
  );
}

function CfgChoiceGroup({ value, options, onChange, columns = 3 }) {
  return (
    <div style={{ display: 'grid', gridTemplateColumns: `repeat(${columns}, 1fr)`, gap: 6 }}>
      {options.map((opt) => (
        <button
          key={opt.id}
          onClick={() => onChange(opt.id)}
          style={{
            padding: '8px 10px',
            border: `1px solid ${value === opt.id ? CFG.accent : CFG.border}`,
            background: value === opt.id ? '#F4F3FE' : CFG.surface,
            color: value === opt.id ? CFG.accent : CFG.ink,
            borderRadius: 4, fontSize: 13, cursor: 'pointer',
            fontWeight: value === opt.id ? 600 : 500,
            fontFamily: 'inherit', textAlign: 'left',
          }}
        >{opt.label}</button>
      ))}
    </div>
  );
}

// Synthetic series for the live preview. We swap by format so the rendered
// numbers always look plausible: short integers for percent, second-counts
// for duration, larger numbers for number/currency.
const PREVIEW_SERIES = {
  duration: [3380, 3500, 3210, 3680, 3540, 3850, 3720, 3990, 4120, 4060, 4280, 4400],
  percent:  [55, 58, 53, 60, 62, 65, 68, 70, 67, 72, 74, 76],
  number:   [600, 720, 580, 900, 820, 1050, 980, 1240, 1180, 1320, 1500, 1800],
  currency: [600, 720, 580, 900, 820, 1050, 980, 1240, 1180, 1320, 1500, 1800],
};
const PREVIEW_LABELS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// Style presets — one-click bundles of *look* settings (chart style, scale,
// overlays, accent). They deliberately leave data-specific settings alone
// (format, decimals, currency, aggregation, label, prior-period) so applying
// a preset never changes what the number means — only how the card looks.
// Designed to be visually distinct so five cards on one dashboard showcase the
// range. Applying one sets the controls below; the user can still tweak after.
const STYLE_PRESETS = [
  {
    id: 'executive', label: 'Executive',
    settings: {
      chartStyle: 'bars', scaleMode: 'fromZero', compact: true,
      showRangeBand: true, showYoY: false, showValueLabels: false,
      showInsight: true, highlightNotable: true, color: '#0D9488',
    },
  },
  {
    id: 'trend', label: 'Trend + YoY',
    settings: {
      chartStyle: 'area', scaleMode: 'tight', compact: true,
      showRangeBand: false, showYoY: true, showValueLabels: false,
      showInsight: true, highlightNotable: true, color: '#2563EB',
    },
  },
  {
    id: 'distribution', label: 'Distribution',
    settings: {
      chartStyle: 'jitter', scaleMode: 'tight', compact: true,
      showRangeBand: false, showYoY: false, showValueLabels: false,
      showInsight: true, highlightNotable: false, color: '#7C3AED',
    },
  },
  {
    id: 'labeled', label: 'Labeled bars',
    settings: {
      chartStyle: 'bars', scaleMode: 'fromZero', compact: false,
      showRangeBand: true, showYoY: false, showValueLabels: true,
      showInsight: false, highlightNotable: true, color: '#D97706',
    },
  },
  {
    id: 'minimal', label: 'Minimal',
    settings: {
      chartStyle: 'bars', scaleMode: 'fromZero', compact: true,
      showRangeBand: false, showYoY: false, showValueLabels: false,
      showInsight: false, highlightNotable: false, color: '#475569',
    },
  },
];

function LivePreview(props) {
  if (typeof window.KPICard !== 'function') {
    // Defensive: kpi-card.jsx hasn't been parsed yet. Show a placeholder
    // instead of crashing the dialog.
    return (
      <div style={{
        width: '100%', height: '100%',
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        color: CFG.muted, fontSize: 12,
      }}>Preview loading…</div>
    );
  }
  const KPICard = window.KPICard;
  const series = PREVIEW_SERIES[props.format] || PREVIEW_SERIES.number;
  const value = series[series.length - 1];
  // Compare last point to the midpoint average for a representative delta.
  const mid = series[Math.floor(series.length / 2) - 1];
  const delta = value - mid;
  const pct = mid !== 0 ? (delta / Math.abs(mid)) * 100 : null;
  const AGG_WORD = { sum: 'Total', avg: 'Average', min: 'Min', max: 'Max', median: 'Median' };
  const banDesc = `${AGG_WORD[props.aggregation] || 'Total'} · Jan – Dec 2026`;
  return (
    <KPICard
      label={props.label}
      date={banDesc}
      value={value}
      delta={delta}
      pct={pct}
      series={series}
      seriesLabels={PREVIEW_LABELS}
      comparisonLabel={props.comparisonLabel}
      format={props.format}
      decimals={props.decimals}
      currency={props.currency}
      compact={props.compact}
      goodDirection={props.goodDirection}
      showComparison={props.showComparison}
      showChart={props.showChart}
      chartStyle={props.chartStyle}
      color={props.color}
      highlightNotable={props.highlightNotable}
      scaleMode={props.scaleMode}
      showValueLabels={props.showValueLabels}
      showRangeBand={props.showRangeBand}
      showInsight={props.showInsight}
      ghostSeries={props.showYoY ? series.map((v) => Math.round(v * 0.88)) : null}
      boundaryIndex={6}
      animateValue={false}
      interactive={false}
      size="md"
      layout="stacked"
    />
  );
}

// Mirror of the engine's 'sameLengthPreceding' rule: midpoint split of the
// visible date range. Returns { prior: {start, end}, current: {start, end} }
// or null when there isn't enough range to split. Kept side-effect-free so
// the dialog can preview the same math the extension renders with.
function computePriorPeriod(rule, dataDateRange) {
  if (!dataDateRange || !dataDateRange.min || !dataDateRange.max) return null;
  const min = new Date(dataDateRange.min);
  const max = new Date(dataDateRange.max);
  if (Number.isNaN(min.getTime()) || Number.isNaN(max.getTime())) return null;
  if (max.getTime() <= min.getTime()) return null;
  if (rule === 'sameLengthPreceding') {
    const midpoint = new Date((min.getTime() + max.getTime()) / 2);
    return {
      prior:   { start: min, end: new Date(midpoint.getTime() - 1) },
      current: { start: midpoint, end: max },
    };
  }
  return null;
}

function fmtDateShort(d) {
  if (!(d instanceof Date) || Number.isNaN(d.getTime())) return '—';
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${months[d.getUTCMonth()]} ${d.getUTCDate()}, ${d.getUTCFullYear()}`;
}

function TableauConfig({ initial = {}, boundFields = [], parameters = [], dataDateRange = null, onSave = () => {}, onCancel = () => {} }) {
  const [tab, setTab] = React.useState('data');
  const [label, setLabel] = React.useState(initial.label ?? 'KPI');
  const [comparisonLabel, setComparisonLabel] = React.useState(initial.comparisonLabel ?? 'vs first half');
  const [showChart, setShowChart] = React.useState(initial.showChart ?? true);
  const [showComparison, setShowComparison] = React.useState(initial.showComparison ?? true);
  const [format, setFormat] = React.useState(initial.format ?? 'number');
  const [decimals, setDecimals] = React.useState(initial.decimals ?? 0);
  const [currency, setCurrency] = React.useState(initial.currency ?? '$');
  const [compact, setCompact] = React.useState(initial.compact ?? false);
  const [goodDirection, setGoodDirection] = React.useState(initial.goodDirection ?? 'up');
  const [chartStyle, setChartStyle] = React.useState(initial.chartStyle ?? 'bars');
  const [highlightNotable, setHighlightNotable] = React.useState(initial.highlightNotable ?? true);
  const [scaleMode, setScaleMode] = React.useState(initial.scaleMode ?? 'fromZero');
  const [showValueLabels, setShowValueLabels] = React.useState(initial.showValueLabels ?? false);
  const [showInsight, setShowInsight] = React.useState(initial.showInsight ?? true);
  const [showRangeBand, setShowRangeBand] = React.useState(initial.showRangeBand ?? true);
  const [showYoY, setShowYoY] = React.useState(initial.showYoY ?? false);
  const [clickParamName, setClickParamName] = React.useState(initial.clickParamName ?? '');
  const [aggregation, setAggregation] = React.useState(initial.aggregation ?? 'auto');
  const [granularityOverride, setGranularityOverride] = React.useState(initial.granularityOverride ?? 'auto');
  const [priorStartParam, setPriorStartParam] = React.useState(initial.priorStartParam ?? 'Prior Period Start');
  const [priorEndParam, setPriorEndParam] = React.useState(initial.priorEndParam ?? 'Prior Period End');
  const [priorFlagField, setPriorFlagField] = React.useState(initial.priorFlagField ?? 'In Prior Period');
  const [priorPeriodRule, setPriorPeriodRule] = React.useState(initial.priorPeriodRule ?? 'none');
  const [color, setColor] = React.useState(initial.color ?? '#0D9488');
  // Carry through any settings not exposed in the UI so they survive a save.
  const passThrough = {};

  // Apply a style preset: set only the look settings it carries, leaving the
  // number's format/meaning untouched. State flows straight into the live
  // preview, so the card updates instantly.
  function applyPreset(preset) {
    const s = preset.settings || {};
    if (s.chartStyle != null) setChartStyle(s.chartStyle);
    if (s.scaleMode != null) setScaleMode(s.scaleMode);
    if (s.compact != null) setCompact(s.compact);
    if (s.showRangeBand != null) setShowRangeBand(s.showRangeBand);
    if (s.showYoY != null) setShowYoY(s.showYoY);
    if (s.showValueLabels != null) setShowValueLabels(s.showValueLabels);
    if (s.showInsight != null) setShowInsight(s.showInsight);
    if (s.highlightNotable != null) setHighlightNotable(s.highlightNotable);
    if (s.color != null) setColor(s.color);
  }

  function handleSave() {
    onSave({
      label, comparisonLabel,
      format, decimals, currency, compact,
      goodDirection,
      showComparison, showChart,
      chartStyle, highlightNotable, scaleMode, showValueLabels,
      showInsight, showRangeBand, showYoY, clickParamName,
      aggregation, granularityOverride,
      priorStartParam, priorEndParam, priorFlagField, priorPeriodRule,
      color,
      ...passThrough,
    });
  }

  // Group bound fields by encoding role so we can render one pill per binding.
  // When the encoding map is present (role is set), filter strictly by role
  // so the comparison measure doesn't double-render under "value". When the
  // map is absent (role: null fallback), use type-based heuristics: first
  // measure → value, second measure → comparison, dimension → time.
  const explicitValue = boundFields.filter((f) => f.role === 'value');
  const explicitComparison = boundFields.filter((f) => f.role === 'comparison');
  const explicitTime = boundFields.filter((f) => f.role === 'time');
  const fallbackMeasures = boundFields.filter((f) => f.role == null && f.type === 'measure');
  const fallbackDimensions = boundFields.filter((f) => f.role == null && f.type === 'dimension');
  const valueBindings = explicitValue.length > 0 ? explicitValue : fallbackMeasures.slice(0, 1);
  const comparisonBindings = explicitComparison.length > 0
    ? explicitComparison
    : fallbackMeasures.slice(1, 2);
  const timeBindings = explicitTime.length > 0 ? explicitTime : fallbackDimensions;

  return (
    <div style={{
      width: '100%', height: '100%',
      background: CFG.surface, borderRadius: 8,
      border: `1px solid ${CFG.border}`,
      boxShadow: '0 12px 40px rgba(15, 23, 42, 0.18)',
      fontFamily: '"Raleway", -apple-system, BlinkMacSystemFont, system-ui, sans-serif',
      display: 'flex', flexDirection: 'column', overflow: 'hidden',
      color: CFG.ink,
    }}>
      {/* Title bar */}
      <div style={{
        display: 'flex', alignItems: 'center', justifyContent: 'space-between',
        padding: '12px 16px', borderBottom: `1px solid ${CFG.border}`,
        background: CFG.surface,
      }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <div style={{
            width: 22, height: 22, borderRadius: 4, background: CFG.accent,
            color: '#fff', display: 'flex', alignItems: 'center',
            justifyContent: 'center', fontSize: 11, fontWeight: 800,
            letterSpacing: '-0.02em',
          }}>K</div>
          <div style={{ fontSize: 14, fontWeight: 600 }}>Configure KPI Card</div>
        </div>
        <button
          onClick={onCancel}
          style={{
            width: 24, height: 24, border: 'none', background: 'transparent',
            color: CFG.muted, cursor: 'pointer', fontSize: 16, lineHeight: 1,
            borderRadius: 4,
          }}
        >×</button>
      </div>

      {/* Tabs */}
      <div style={{
        display: 'flex', borderBottom: `1px solid ${CFG.border}`,
        background: CFG.surface, padding: '0 16px',
      }}>
        {[
          { id: 'data', label: 'Data' },
          { id: 'format', label: 'Format' },
          { id: 'display', label: 'Display' },
        ].map((t) => (
          <button
            key={t.id}
            onClick={() => setTab(t.id)}
            style={{
              padding: '10px 14px', border: 'none', background: 'transparent',
              fontSize: 13, fontWeight: tab === t.id ? 600 : 500,
              color: tab === t.id ? CFG.ink : CFG.muted, cursor: 'pointer',
              borderBottom: tab === t.id ? `2px solid ${CFG.tableauBlue}` : '2px solid transparent',
              marginBottom: -1, fontFamily: 'inherit',
            }}
          >{t.label}</button>
        ))}
      </div>

      {/* Body — form on the left, live preview on the right */}
      <div style={{
        flex: 1, display: 'flex', minHeight: 0,
        background: CFG.surface,
      }}>
      <div style={{
        flex: 1, overflow: 'auto', padding: 16,
        borderRight: `1px solid ${CFG.border}`,
        minWidth: 0,
      }}>
        {tab === 'data' && (
          <>
            <div style={sectionTitle}>Fields from sheet</div>
            <CfgRow>
              <span style={labelStyle}>Value (measure)</span>
              {valueBindings.length > 0
                ? valueBindings.map((f, i) => (
                    <div key={`v-${i}`} style={{ marginBottom: i < valueBindings.length - 1 ? 6 : 0 }}>
                      <CfgFieldPill label={f.fieldName} type="measure" />
                    </div>
                  ))
                : <CfgDropZone>No measure bound. Drop a measure on the viz to render the KPI value.</CfgDropZone>}
            </CfgRow>
            <CfgRow>
              <span style={labelStyle}>Comparison <span style={{ color: CFG.muted, fontWeight: 400 }}>(optional measure)</span></span>
              {comparisonBindings.length > 0
                ? comparisonBindings.map((f, i) => (
                    <div key={`c-${i}`} style={{ marginBottom: i < comparisonBindings.length - 1 ? 6 : 0 }}>
                      <CfgFieldPill label={f.fieldName} type="measure" />
                    </div>
                  ))
                : <CfgDropZone>Drop a measure (e.g. a same-period-last-year calc) and the headline value will be compared against its aggregate.</CfgDropZone>}
            </CfgRow>
            <CfgRow>
              <span style={labelStyle}>Time dimension <span style={{ color: CFG.muted, fontWeight: 400 }}>(optional)</span></span>
              {timeBindings.length > 0
                ? timeBindings.map((f, i) => (
                    <div key={`t-${i}`} style={{ marginBottom: i < timeBindings.length - 1 ? 6 : 0 }}>
                      <CfgFieldPill label={f.fieldName} type="dimension" />
                    </div>
                  ))
                : <CfgDropZone>Drop a dimension to drive the trend chart and date label.</CfgDropZone>}
            </CfgRow>

            <div style={{
              marginTop: 8, padding: '10px 12px',
              background: '#EEF2FF', border: `1px solid #C7D2FE`,
              borderRadius: 4, fontSize: 12, color: '#3730A3', lineHeight: 1.5,
            }}>
              <strong style={{ fontWeight: 600 }}>Field binding</strong> is managed in
              Tableau itself — drag fields onto the viz to add or change them. This
              panel shows what's currently bound.
            </div>

            <div style={{ ...sectionTitle, marginTop: 18 }}>Prior period — automatic (from selected range)</div>
            <CfgRow>
              <span style={labelStyle}>How is the prior period determined?</span>
              <CfgChoiceGroup
                value={priorPeriodRule}
                onChange={setPriorPeriodRule}
                columns={2}
                options={[
                  { id: 'sameLengthPreceding', label: 'Same length, immediately preceding' },
                  { id: 'none', label: 'Off (use parameters or bound calc fields)' },
                ]}
              />
            </CfgRow>
            {priorPeriodRule === 'sameLengthPreceding' && (() => {
              const split = computePriorPeriod('sameLengthPreceding', dataDateRange);
              return (
                <div style={{
                  padding: '10px 12px',
                  background: '#ECFDF5', border: `1px solid #A7F3D0`,
                  borderRadius: 4, fontSize: 12, color: '#065F46', lineHeight: 1.5,
                }}>
                  {split ? (
                    <>
                      <div style={{ marginBottom: 4 }}>
                        <b>Based on the current worksheet's date range:</b>
                      </div>
                      <div style={{ fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', fontSize: 12 }}>
                        Current: <b>{fmtDateShort(split.current.start)} – {fmtDateShort(split.current.end)}</b>
                      </div>
                      <div style={{ fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', fontSize: 12 }}>
                        Prior:&nbsp;&nbsp; <b>{fmtDateShort(split.prior.start)} – {fmtDateShort(split.prior.end)}</b>
                      </div>
                      <div style={{ marginTop: 6, color: '#047857' }}>
                        The visible date range is split in half — earliest dates feed
                        the prior aggregate, later dates feed the headline value.
                        Keep your worksheet filter wide enough to span both periods
                        (e.g. set the dashboard's date range to cover prior + current).
                      </div>
                    </>
                  ) : (
                    <>
                      <div style={{ marginBottom: 4 }}>
                        <b>No bound time dimension detected.</b>
                      </div>
                      <div>
                        Drop a date field on the marks card to enable this rule. Once
                        bound, the extension will split the visible range in half:
                        first half = prior, second half = current.
                      </div>
                    </>
                  )}
                </div>
              );
            })()}

            <div style={{ ...sectionTitle, marginTop: 18 }}>Prior period (from parameters)</div>
            <CfgRow>
              <span style={labelStyle}>Prior period start parameter</span>
              <input
                style={inputStyle} value={priorStartParam}
                onChange={(e) => setPriorStartParam(e.target.value)}
                placeholder="Prior Period Start"
                list="kpi-param-names"
              />
            </CfgRow>
            <CfgRow>
              <span style={labelStyle}>Prior period end parameter</span>
              <input
                style={inputStyle} value={priorEndParam}
                onChange={(e) => setPriorEndParam(e.target.value)}
                placeholder="Prior Period End"
                list="kpi-param-names"
              />
            </CfgRow>
            <datalist id="kpi-param-names">
              {parameters.map((p) => (
                <option key={p.name} value={p.name}>
                  {p.dataType ? `${p.dataType} · ${p.formattedValue || ''}` : ''}
                </option>
              ))}
            </datalist>
            <div style={{
              marginTop: 4, fontSize: 11, color: CFG.muted, lineHeight: 1.5,
            }}>
              {priorPeriodRule !== 'none' && (
                <span style={{ display: 'block', marginBottom: 4, color: '#92400E' }}>
                  <b>Overridden by the rule above.</b> Set the rule to <i>Off</i>
                  &nbsp;to use these parameters instead.
                </span>
              )}
              When these workbook parameters resolve to dates, the extension
              splits the bound rows itself: rows in <code>[start, end]</code>
              feed the prior-period aggregate used by the comparison chip,
              rows after <code>end</code> feed the headline value and the bars.
              Keep the worksheet's date filter wide enough to cover both periods.
              Leave blank to skip and fall back to bar-vs-prior-bar comparison.
              {parameters.length > 0 && (
                <span style={{ display: 'block', marginTop: 4 }}>
                  Found <b>{parameters.length}</b> workbook parameter{parameters.length === 1 ? '' : 's'} — start typing for autocomplete.
                </span>
              )}
            </div>

            <div style={{ ...sectionTitle, marginTop: 18 }}>Prior period (from bound calc fields)</div>
            <div style={{
              padding: '10px 12px',
              background: CFG.surfaceAlt, border: `1px solid ${CFG.border}`,
              borderRadius: 4, fontSize: 12, color: CFG.ink, lineHeight: 1.5,
            }}>
              Drag your existing prior-period date calcs onto the
              <b> Prior period start</b> and <b>Prior period end</b> shelves
              on the marks card. The extension reads the first row's value
              from each, parses to a date, and splits rows by date. No new
              calc fields needed, no parameters required. Takes precedence
              over both the rule and the parameter-name path above when bound.
            </div>

            <div style={{ ...sectionTitle, marginTop: 18 }}>Interactivity</div>
            <CfgRow>
              <span style={labelStyle}>Click a bar to set parameter <span style={{ color: CFG.muted, fontWeight: 400 }}>(optional)</span></span>
              <input
                style={inputStyle} value={clickParamName}
                onChange={(e) => setClickParamName(e.target.value)}
                placeholder="(none)"
                list="kpi-param-names"
              />
              <div style={{ marginTop: 4, fontSize: 11, color: CFG.muted, lineHeight: 1.5 }}>
                When set, clicking a bar writes that period's value to this workbook
                parameter — so a card can drive other sheets (e.g. a <i>Focus Period</i>
                &nbsp;date). Clicking still cross-filters the dashboard as before. Leave
                blank to disable.
              </div>
            </CfgRow>
          </>
        )}

        {tab === 'format' && (
          <>
            <div style={sectionTitle}>Style preset</div>
            <CfgRow>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 6 }}>
                {STYLE_PRESETS.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => applyPreset(p)}
                    style={{
                      display: 'flex', alignItems: 'center', gap: 8,
                      padding: '8px 10px', border: `1px solid ${CFG.border}`,
                      background: CFG.surface, color: CFG.ink, borderRadius: 4,
                      fontSize: 13, fontWeight: 500, cursor: 'pointer',
                      fontFamily: 'inherit', textAlign: 'left',
                    }}
                  >
                    <span style={{
                      width: 10, height: 10, borderRadius: 2,
                      background: p.settings.color, flexShrink: 0,
                    }} />
                    {p.label}
                  </button>
                ))}
              </div>
              <div style={{ marginTop: 6, fontSize: 11, color: CFG.muted, lineHeight: 1.5 }}>
                One-click look — sets the chart style, scale, overlays and accent
                below; tweak anything afterward. The number's format and meaning are
                left untouched. Use a different preset on each card to showcase the range.
              </div>
            </CfgRow>

            <div style={{ ...sectionTitle, marginTop: 18 }}>Number Format</div>
            <CfgRow>
              <span style={labelStyle}>Format</span>
              <CfgChoiceGroup
                value={format}
                onChange={setFormat}
                columns={2}
                options={[
                  { id: 'number', label: 'Number' },
                  { id: 'currency', label: 'Currency' },
                  { id: 'percent', label: 'Percent' },
                  { id: 'duration', label: 'Duration (HH:MM:SS)' },
                ]}
              />
              {format === 'duration' && (
                <div style={{ marginTop: 6, fontSize: 11, color: CFG.muted, lineHeight: 1.5 }}>
                  Expects the measure to be in <b>seconds</b>. 3,386 → 00:56:26.
                </div>
              )}
            </CfgRow>
            <CfgRow>
              <span style={labelStyle}>Decimal places</span>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <button
                  onClick={() => setDecimals(Math.max(0, decimals - 1))}
                  style={{
                    width: 28, height: 28, border: `1px solid ${CFG.border}`,
                    background: CFG.surface, borderRadius: 4, cursor: 'pointer',
                    fontSize: 14, color: CFG.ink,
                  }}
                >−</button>
                <input
                  value={decimals} readOnly
                  style={{
                    ...inputStyle, width: 60, textAlign: 'center',
                    fontVariantNumeric: 'tabular-nums',
                  }}
                />
                <button
                  onClick={() => setDecimals(Math.min(6, decimals + 1))}
                  style={{
                    width: 28, height: 28, border: `1px solid ${CFG.border}`,
                    background: CFG.surface, borderRadius: 4, cursor: 'pointer',
                    fontSize: 14, color: CFG.ink,
                  }}
                >+</button>
                <span style={{ fontSize: 12, color: CFG.muted, marginLeft: 8 }}>
                  e.g. {(1234.5678).toLocaleString('en-US', {
                    minimumFractionDigits: decimals,
                    maximumFractionDigits: decimals,
                  })}
                </span>
              </div>
            </CfgRow>
            {format === 'currency' && (
              <CfgRow>
                <span style={labelStyle}>Currency symbol</span>
                <input
                  style={{ ...inputStyle, width: 80 }}
                  value={currency}
                  onChange={(e) => setCurrency(e.target.value)}
                />
              </CfgRow>
            )}
            <CfgRow>
              <CfgToggle checked={compact} onChange={setCompact}>
                Abbreviate large numbers (1.2K, 4.5M, 3.1B)
              </CfgToggle>
            </CfgRow>

            <div style={{ ...sectionTitle, marginTop: 18 }}>Aggregation</div>
            <CfgRow>
              <span style={labelStyle}>How values are rolled up</span>
              <CfgChoiceGroup
                value={aggregation}
                onChange={setAggregation}
                columns={3}
                options={[
                  { id: 'auto', label: 'Auto-detect' },
                  { id: 'avg', label: 'Average' },
                  { id: 'sum', label: 'Sum' },
                  { id: 'min', label: 'Minimum' },
                  { id: 'max', label: 'Maximum' },
                  { id: 'median', label: 'Median' },
                ]}
              />
              <div style={{ marginTop: 6, fontSize: 11, color: CFG.muted, lineHeight: 1.5 }}>
                The headline value and each bar use the same aggregation. Auto-detect
                reads it from the measure's field name (<code>AVG(...)</code>, <code>SUM(...)</code>),
                and defaults to <b>Average</b> for duration-style measures so summing
                daily averages doesn't produce a misleading total.
              </div>
            </CfgRow>

            <div style={{ ...sectionTitle, marginTop: 18 }}>Trend Chart</div>
            <CfgRow>
              <span style={labelStyle}>Date grain</span>
              <CfgChoiceGroup
                value={granularityOverride}
                onChange={setGranularityOverride}
                columns={3}
                options={[
                  { id: 'auto', label: 'Auto' },
                  { id: 'day', label: 'Day' },
                  { id: 'week', label: 'Week' },
                  { id: 'month', label: 'Month' },
                  { id: 'quarter', label: 'Quarter' },
                  { id: 'year', label: 'Year' },
                ]}
              />
              <div style={{ marginTop: 6, fontSize: 11, color: CFG.muted, lineHeight: 1.5 }}>
                How dates are grouped into bars. <b>Auto</b> picks a grain from the
                visible span (daily for short ranges, up to quarterly for multi-year
                ranges) — so a long range rolls up to quarters even when the field is
                set to Exact Date in Tableau. Choose a specific grain to override.
                The headline value always reflects the full selected range regardless
                of grain.
              </div>
            </CfgRow>
            <CfgRow>
              <span style={labelStyle}>Chart style</span>
              <CfgChoiceGroup
                value={chartStyle}
                onChange={setChartStyle}
                columns={3}
                options={[
                  { id: 'bars', label: 'Bars' },
                  { id: 'area', label: 'Area (line + gradient)' },
                  { id: 'jitter', label: 'Jitter + boxplot' },
                ]}
              />
            </CfgRow>
            <CfgRow>
              <span style={labelStyle}>Y-axis scale</span>
              <CfgChoiceGroup
                value={scaleMode}
                onChange={setScaleMode}
                columns={2}
                options={[
                  { id: 'fromZero', label: 'Anchored at zero' },
                  { id: 'tight', label: 'Fit to data' },
                ]}
              />
              <div style={{ marginTop: 6, fontSize: 11, color: CFG.muted, lineHeight: 1.5 }}>
                The chart's range is shown above the sparkline so cards with
                different magnitudes aren't misleading at a glance.
              </div>
            </CfgRow>
            <CfgRow>
              <CfgToggle checked={showValueLabels} onChange={setShowValueLabels}>
                Show value above each bar
              </CfgToggle>
            </CfgRow>
            <CfgRow>
              <CfgToggle checked={showRangeBand} onChange={setShowRangeBand}>
                Sparkline context (±1σ band + min/max markers)
              </CfgToggle>
              <div style={{ marginTop: 2, fontSize: 11, color: CFG.muted, lineHeight: 1.5 }}>
                Shades the normal range behind the chart and dots the highest/lowest
                points, so "is this unusual?" reads at a glance.
              </div>
            </CfgRow>
            <CfgRow>
              <CfgToggle checked={showYoY} onChange={setShowYoY}>
                Year-over-year overlay (prior-year ghost line)
              </CfgToggle>
              <div style={{ marginTop: 2, fontSize: 11, color: CFG.muted, lineHeight: 1.5 }}>
                Draws the same period one year earlier as a faint dashed line. Needs
                the worksheet's date range to span 2+ years; otherwise it stays hidden.
              </div>
            </CfgRow>
          </>
        )}

        {tab === 'display' && (
          <>
            <div style={sectionTitle}>Card Label</div>
            <CfgRow>
              <span style={labelStyle}>KPI label</span>
              <input
                style={inputStyle} value={label}
                onChange={(e) => setLabel(e.target.value)}
              />
            </CfgRow>
            <CfgRow>
              <span style={labelStyle}>Comparison label</span>
              <input
                style={inputStyle} value={comparisonLabel}
                onChange={(e) => setComparisonLabel(e.target.value)}
              />
            </CfgRow>

            <div style={{ ...sectionTitle, marginTop: 18 }}>Direction</div>
            <CfgRow>
              <span style={labelStyle}>A higher value is</span>
              <CfgChoiceGroup
                value={goodDirection}
                onChange={setGoodDirection}
                columns={2}
                options={[
                  { id: 'up', label: 'Good (e.g. revenue)' },
                  { id: 'down', label: 'Bad (e.g. churn)' },
                ]}
              />
            </CfgRow>

            <div style={{ ...sectionTitle, marginTop: 18 }}>Accent color</div>
            <CfgRow>
              <CfgColorPicker value={color} onChange={setColor} />
            </CfgRow>

            <div style={{ ...sectionTitle, marginTop: 18 }}>Visibility</div>
            <CfgToggle checked={showComparison} onChange={setShowComparison}>
              Show comparison vs prior period
            </CfgToggle>
            <CfgToggle checked={showChart} onChange={setShowChart}>
              Show trend chart
            </CfgToggle>
            <CfgToggle checked={highlightNotable} onChange={setHighlightNotable}>
              Highlight notable values (green/red card tint)
            </CfgToggle>
            <CfgToggle checked={showInsight} onChange={setShowInsight}>
              Auto-insight line (trend / streak / record)
            </CfgToggle>
          </>
        )}
      </div>

      {/* Live preview pane — reflects the current form state instantly so
          you can see formatting changes without saving + reopening. */}
      <div style={{
        flex: '0 0 320px', padding: '16px 16px 16px 14px',
        background: CFG.surfaceAlt, minWidth: 0,
        display: 'flex', flexDirection: 'column',
      }}>
        <div style={{ ...sectionTitle, marginBottom: 8 }}>Live preview</div>
        <div style={{
          flex: 1, minHeight: 0, borderRadius: 8,
          border: `1px solid ${CFG.border}`,
          background: CFG.surface, overflow: 'hidden',
          boxShadow: '0 1px 2px rgba(15,23,42,0.04)',
        }}>
          <LivePreview
            label={label}
            comparisonLabel={comparisonLabel}
            aggregation={aggregation}
            format={format}
            decimals={decimals}
            currency={currency}
            compact={compact}
            goodDirection={goodDirection}
            showComparison={showComparison}
            showChart={showChart}
            chartStyle={chartStyle}
            color={color}
            highlightNotable={highlightNotable}
            scaleMode={scaleMode}
            showValueLabels={showValueLabels}
            showRangeBand={showRangeBand}
            showInsight={showInsight}
            showYoY={showYoY}
          />
        </div>
        <div style={{
          marginTop: 8, fontSize: 10, color: CFG.muted, lineHeight: 1.4,
          letterSpacing: '0.02em',
        }}>
          Sample data — your actual values are bound from the worksheet.
        </div>
      </div>
      </div>

      {/* Footer */}
      <div style={{
        display: 'flex', alignItems: 'center', gap: 8,
        padding: '12px 16px', borderTop: `1px solid ${CFG.border}`,
        background: CFG.surfaceAlt,
      }}>
        <button
          type="button"
          onClick={() => {
            // Clears the per-browser user-defaults so new instances of the
            // extension stop seeding from this user's last configuration.
            // Doesn't touch the current card's saved settings — those live in
            // tableau.extensions.settings and persist until the user saves
            // again or removes the extension.
            const ok = typeof window !== 'undefined' && window.confirm
              ? window.confirm('Clear saved defaults for new KPI cards on this browser? Existing cards keep their current settings.')
              : true;
            if (!ok) return;
            try { localStorage.removeItem('kpi-card.user-defaults'); }
            catch { /* localStorage disabled — ignore */ }
          }}
          title="Clears the per-browser localStorage entry that seeds new instances. Does not affect any card's currently saved settings."
          style={{
            padding: '8px 12px', border: `1px solid ${CFG.border}`,
            background: CFG.surface, color: CFG.muted, borderRadius: 4,
            fontSize: 12, fontWeight: 500, cursor: 'pointer',
            fontFamily: 'inherit',
          }}
        >Clear local defaults</button>
        <div style={{ flex: 1 }} />
        <button
          onClick={onCancel}
          style={{
            padding: '8px 16px', border: `1px solid ${CFG.border}`,
            background: CFG.surface, color: CFG.ink, borderRadius: 4,
            fontSize: 13, fontWeight: 500, cursor: 'pointer',
            fontFamily: 'inherit',
          }}
        >Cancel</button>
        <button
          onClick={handleSave}
          style={{
            padding: '8px 18px', border: 'none',
            background: CFG.tableauBlue, color: '#fff', borderRadius: 4,
            fontSize: 13, fontWeight: 600, cursor: 'pointer',
            fontFamily: 'inherit',
          }}
        >OK</button>
      </div>
    </div>
  );
}

Object.assign(window, { TableauConfig });
