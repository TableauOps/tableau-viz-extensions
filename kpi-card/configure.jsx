// configure.jsx — bootstrap for the configuration dialog page.
// Reads the payload passed by extension.jsx (settings + bound-field summary),
// renders TableauConfig, and saves through tableau.extensions.settings.

const DIALOG_DEFAULTS = {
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
  scaleMode: 'fromZero',
  showValueLabels: false,
  showInsight: true,
  showRangeBand: true,
  showYoY: false,
  clickParamName: '',
  aggregation: 'auto',
  granularityOverride: 'auto',
  priorStartParam: 'Prior Period Start',
  priorEndParam: 'Prior Period End',
  priorFlagField: 'In Prior Period',
  priorPeriodRule: 'none',
};

async function saveAndClose(form) {
  for (const [k, v] of Object.entries(form)) {
    tableau.extensions.settings.set(k, JSON.stringify(v));
  }
  try {
    await tableau.extensions.settings.saveAsync();
  } catch (err) {
    console.error('[kpi-card] settings.saveAsync failed', err);
  }
  // Mirror to localStorage so the next instance the user adds — different
  // worksheet, different workbook, or just re-adding after a remove — starts
  // from these values instead of the built-in DEFAULTS. Merges with whatever
  // is there so on-card setters (e.g. granularityOverride) aren't clobbered.
  try {
    const KEY = 'kpi-card.user-defaults';
    let current = {};
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) current = parsed;
      }
    } catch { /* parse fail — start fresh */ }
    localStorage.setItem(KEY, JSON.stringify({ ...current, ...form }));
  } catch { /* localStorage disabled / quota — ignore */ }
  tableau.extensions.ui.closeDialog(JSON.stringify(form));
}

function cancelAndClose() {
  tableau.extensions.ui.closeDialog('');
}

// Babel processes `type="text/babel"` scripts after DOMContentLoaded fires,
// so run immediately. #root is already in the DOM by the time we reach here.
if (!window.tableau || !tableau.extensions) {
  document.getElementById('root').textContent = 'Tableau Extensions API failed to load.';
} else {
  tableau.extensions.initializeDialogAsync()
    .then((openPayload) => {
      let initial = { ...DIALOG_DEFAULTS };
      let boundFields = [];
      let parameters = [];
      let dataDateRange = null;
      if (openPayload) {
        try {
          const parsed = JSON.parse(openPayload);
          if (parsed && typeof parsed === 'object') {
            if (parsed.settings && typeof parsed.settings === 'object') {
              initial = { ...DIALOG_DEFAULTS, ...parsed.settings };
            }
            if (Array.isArray(parsed.boundFields)) {
              boundFields = parsed.boundFields;
            }
            if (Array.isArray(parsed.parameters)) {
              parameters = parsed.parameters;
            }
            if (parsed.dataDateRange && typeof parsed.dataDateRange === 'object') {
              dataDateRange = parsed.dataDateRange;
            }
          }
        } catch {
          /* legacy payload — fall back to defaults */
        }
      }
      const root = ReactDOM.createRoot(document.getElementById('root'));
      root.render(
        <TableauConfig
          initial={initial}
          boundFields={boundFields}
          parameters={parameters}
          dataDateRange={dataDateRange}
          onSave={saveAndClose}
          onCancel={cancelAndClose}
        />
      );
    })
    .catch((err) => {
      console.error('[kpi-card] initializeDialogAsync failed', err);
      document.getElementById('root').textContent =
        'Dialog failed to initialize. Check the console for details.';
    });
}
