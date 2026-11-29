const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');
const typescript = require('typescript');

function loadComponent(relativePath, stubs) {
  const filename = path.join(__dirname, relativePath);
  const source = fs.readFileSync(filename, 'utf8');
  const compiled = typescript.transpileModule(source, {
    compilerOptions: { module: typescript.ModuleKind.CommonJS, experimentalDecorators: true }
  }).outputText;
  const exportsObject = {};
  vm.runInNewContext(compiled, {
    exports: exportsObject,
    require: (name) => stubs[name] || {},
    console,
    Date,
    Intl,
    setTimeout,
    clearTimeout
  });
  return exportsObject;
}

const componentDecorator = { Component: () => (target) => target };
const trackerModule = loadComponent('../src/app/components/asset-tracker/asset-tracker.component.ts', {
  '@angular/core': componentDecorator,
  rxjs: { forkJoin: () => null, of: (value) => value },
  'rxjs/operators': { catchError: () => (source) => source },
  '../../constants/investment-types.constants': { INVESTMENT_TYPES: [] },
  '../../utils/advanced-filter.util': { hasMultiSelectFilter: () => false, pruneSelections: (selected) => selected },
  '../../utils/indian-number.util': { getIndianAmountBreakdown: () => null, formatIndianFull: String },
  '../../utils/ignore-platform.util': { isIgnoredPlatform: () => false }
});

const dashboardModule = loadComponent('../src/app/components/dashboard/dashboard.component.ts', {
  '@angular/core': componentDecorator,
  '../../utils/indian-number.util': { getIndianAmountBreakdown: () => null },
  '../../utils/ignore-platform.util': { isIgnoredPlatform: () => false },
  '../../utils/maturity-notes.util': { MATURITY_HELPER_TYPES: [], parseMaturityDateObject: () => null },
  '../../utils/net-worth.util': {
    computeBucketsFromHoldings: () => ({ invested: 0, fds: 0, cash: 0, realEstate: 0, total: 0 }),
    isExcelLegacy: () => false,
    isFunded: (amount) => amount > 0
  }
});

test('including ignored platforms preserves the all-platform selection', () => {
  const component = new trackerModule.AssetTrackerComponent(null, null, null);
  component.filterPlatforms = [];
  component.filterIncludeIgnored = true;
  component.ignorePlatformNames = ['PLOT'];
  component.loadData = () => {};
  component.onIncludeIgnoredChange();
  assert.deepEqual(component.filterPlatforms, []);
  assert.equal(component.getAnalyticsFilters().includeIgnored, true);
});

test('month-end rolling returns use a clamped calendar month and require a full window', () => {
  const component = new trackerModule.AssetTrackerComponent(null, null, null);
  component.allSortedDates = ['2025-02-28', '2025-03-02', '2025-03-31'];
  component.allByDate = new Map([
    ['2025-02-28', 100],
    ['2025-03-02', 105],
    ['2025-03-31', 110]
  ]);
  component.salaryCredits = [];
  component.buildRollingReturns();
  assert.equal(component.rollingReturns[0].startDate, '2025-02-28');
  assert.equal(component.rollingReturns[0].insufficient, false);

  component.allSortedDates = ['2025-03-02', '2025-03-31'];
  component.allByDate = new Map([['2025-03-02', 105], ['2025-03-31', 110]]);
  component.buildRollingReturns();
  assert.equal(component.rollingReturns[0].insufficient, true);
});

test('dashboard ignores an older movers response after a newer date request', () => {
  const requests = [];
  const analytics = {
    getDelta: (from, to) => ({ subscribe: (observer) => requests.push({ from, to, observer }) })
  };
  const component = new dashboardModule.DashboardComponent(analytics, null, null);
  component.moversFrom = '2025-01-01';
  component.moversTo = '2025-02-01';
  component.loadMovers();
  component.moversFrom = '2025-02-01';
  component.moversTo = '2025-03-01';
  component.loadMovers();

  requests[1].observer.next({ data: [{ delta: 20, website_app_name: 'Dhan' }] });
  requests[0].observer.next({ data: [{ delta: 10, website_app_name: 'Dhan' }] });
  assert.equal(component.totalGain, 20);
});

test('MySQL summary holdings use latest history amounts without resurrecting zeroed values', () => {
  const analyticsRoute = fs.readFileSync(path.join(__dirname, '../../backend/routes/analytics.js'), 'utf8');
  const summaryQuery = analyticsRoute.slice(analyticsRoute.indexOf("router.get('/summary-table'"));
  assert.match(summaryQuery, /\$\{currentAmountSubquery\('i'\)\} AS amount/);
  assert.doesNotMatch(summaryQuery, /THEN i\.amount/);
});