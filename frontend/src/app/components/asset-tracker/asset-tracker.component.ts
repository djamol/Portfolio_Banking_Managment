import { Component, HostListener, OnInit } from '@angular/core';
import { forkJoin, of } from 'rxjs';
import { catchError } from 'rxjs/operators';
import { AnalyticsFilters, AnalyticsService, DeltaRow } from '../../services/analytics.service';
import { BankTransactionsService } from '../../services/banking/bank-transactions.service';
import { ConfigService } from '../../services/config.service';
import { ChartConfiguration, ChartOptions } from 'chart.js';
import { INVESTMENT_TYPES } from '../../constants/investment-types.constants';
import { hasMultiSelectFilter, pruneSelections } from '../../utils/advanced-filter.util';
import { getIndianAmountBreakdown, IndianAmountBreakdown, formatIndianFull } from '../../utils/indian-number.util';
import { isIgnoredPlatform } from '../../utils/ignore-platform.util';

export interface AssetTrackerRow {
  date: string;
  dateLabel: string;
  amount: number;
  diffPreviousDate: number;
  diffPreviousPercent: number;
  daysSincePrevious: number | null;
  diffInL: number;
  monthsDiff: number;
  diffWithCurrent: number;
  percent: number;
  isLatest: boolean;
}

export interface AssetTrackerStats {
  currentAmount: number;
  latestSnapshotLabel: string;
  latestSnapshotAmount: number;
  firstSnapshotLabel: string;
  firstAmount: number;
  snapshotCount: number;
  totalGrowth: number;
  totalGrowthPercent: number;
  sinceLastSnapshot: number;
  sinceLastSnapshotPercent: number;
  highestAmount: number;
  highestDateLabel: string;
  lowestAmount: number;
  lowestDateLabel: string;
  cagr: number | null;
  trackingMonths: number;
  trackingDays: number;
  trackingPeriodLabel: string;
  avgPeriodChange: number;
  daysSinceLastSnapshot: number;
  drawdownFromPeak: number;
  drawdownFromPeakPercent: number;
  riseFromLow: number;
  riseFromLowPercent: number;
  positivePeriods: number;
  negativePeriods: number;
  bestPeriodLabel: string;
  bestPeriodPercent: number;
  worstPeriodLabel: string;
  worstPeriodPercent: number;
  lastPeriodChange: number;
  lastPeriodChangePercent: number;
  insights: string[];
  winRate: number;
  avgPeriodPercent: number;
  volatilityPercent: number;
  maxGapDays: number;
  avgGapDays: number;
  healthScore: number;
  healthLabel: string;
  healthHints: string[];
}

export interface DailyReportRow {
  dateKey: string;
  dateLabel: string;
  startAmount: number;
  endAmount: number;
  change: number;
  changePercent: number;
  snapshotCount: number;
  bestPercent: number;
  worstPercent: number;
  daysGap: number | null;
}

export interface MonthlyReportRow {
  monthKey: string;
  monthLabel: string;
  startAmount: number;
  endAmount: number;
  change: number;
  changePercent: number;
  snapshotCount: number;
  bestPercent: number;
  worstPercent: number;
  /** Book at the start of this calendar year (prior year-end, or the first snapshot). */
  yearStartAmount: number;
  /** Change from yearStartAmount through this month-end. */
  ytdChange: number;
  /** ytdChange as a percent of yearStartAmount. Null when the year opened at zero. */
  ytdChangePercent: number | null;
}

export interface YearlyReportRow {
  year: string;
  startAmount: number;
  endAmount: number;
  change: number;
  changePercent: number;
  snapshotCount: number;
  bestPercent: number;
  worstPercent: number;
}

export interface AllocationSlice {
  label: string;
  value: number;
  percent: number;
}

export interface SnapshotCompare {
  fromDate: string;
  toDate: string;
  fromLabel: string;
  toLabel: string;
  fromAmount: number;
  toAmount: number;
  change: number;
  changePercent: number;
  days: number;
  annualizedPercent: number | null;
}

export interface FilterChip {
  id: string;
  label: string;
}

export interface RollingReturnRow {
  period: string;
  periodKey: '1m' | '3m' | '6m' | '1y' | 'ytd';
  startDate: string;
  endDate: string;
  startLabel: string;
  endLabel: string;
  startAmount: number;
  endAmount: number;
  change: number;
  changePercent: number;
  salaryCredits: number;
  adjustedChange: number;
  adjustedChangePercent: number;
  days: number;
  insufficient: boolean;
}

type RollingReturnMode = 'include_salary' | 'exclude_salary';

export interface HeatmapCell {
  monthKey: string;
  monthIndex: number;
  monthShort: string;
  changePercent: number | null;
  change: number | null;
  endAmount: number | null;
  bookLabel: string | null;
  changeLakhLabel: string | null;
  freshLakhLabel: string | null;
  freshCount: number;
  yoyLakh: number | null;
  yoyLakhLabel: string | null;
  snapshotCount: number;
  intensityClass: string;
  isBest: boolean;
  isWorst: boolean;
  title: string;
}

export interface HeatmapYearRow {
  year: string;
  cells: HeatmapCell[];
  yearly: HeatmapCell;
}

export interface CashflowDecomposeSummary {
  fromDate: string;
  toDate: string;
  fromLabel: string;
  toLabel: string;
  startAmount: number;
  endAmount: number;
  portfolioChange: number;
  netCashflow: number;
  contributions: number;
  withdrawals: number;
  marketReturn: number;
  marketReturnPercent: number | null;
  hasCashflows: boolean;
}

export interface CashflowMonthPoint {
  month: string;
  monthLabel: string;
  portfolioChange: number;
  netCashflow: number;
  marketReturn: number;
}

export interface PeriodChangeDetail {
  kind: 'day' | 'month' | 'year';
  label: string;
  fromDate: string;
  toDate: string;
  startAmount: number;
  endAmount: number;
  change: number;
  changePercent: number;
}

export interface PeriodChangeMover {
  investmentId: number;
  platform: string;
  investmentType: string;
  subTypeName: string;
  subTypeCategory: string;
  label: string;
  amountFrom: number;
  amountTo: number;
  delta: number;
  changePercent: number | null;
  /** Mutual Fund / ETF only. Null when history never stored units. */
  tracksUnits: boolean;
  unitsFrom: number | null;
  unitsTo: number | null;
  unitsDelta: number | null;
  unitsChanged: boolean;
  /** Excel Legacy / Bank Reconstruct snapshot cutovers — not economic P&L. */
  isBookkeeping: boolean;
}

export interface PeriodHistoryStep {
  date: string;
  dateLabel: string;
  amount: number;
  prevAmount: number | null;
  delta: number | null;
  changeType: string;
  notes: string;
}

type PeriodChangeFilter = 'all' | 'gains' | 'losses';
type PeriodChangeSortColumn = 'holding' | 'previous' | 'current' | 'change' | 'percent' | 'units';
type SortDirection = 'asc' | 'desc';
type RangePreset = '1m' | '3m' | '6m' | '1y' | 'ytd' | 'all';
type SnapshotSortColumn = 'date' | 'amount' | 'diffPreviousDate' | 'diffPreviousPercent' | 'daysSincePrevious' | 'diffWithCurrent' | 'percent';

const GOAL_STORAGE_KEY = 'asset-tracker-goal-amount';

@Component({
  selector: 'app-asset-tracker',
  templateUrl: './asset-tracker.component.html',
  styleUrls: ['./asset-tracker.component.css'],
  standalone: false
})
export class AssetTrackerComponent implements OnInit {
  rows: AssetTrackerRow[] = [];
  displayRows: AssetTrackerRow[] = [];
  stats: AssetTrackerStats | null = null;
  currentTotalBreakdown: IndianAmountBreakdown | null = null;
  growthBreakdown: IndianAmountBreakdown | null = null;
  peakBreakdown: IndianAmountBreakdown | null = null;
  firstAmountBreakdown: IndianAmountBreakdown | null = null;
  lastSnapshotBreakdown: IndianAmountBreakdown | null = null;
  loading = false;
  errorMessage = '';
  currentAmount = 0;
  sortDirection: SortDirection = 'asc';
  filterEmptyMessage = '';

  showAdvancedFilters = false;
  applyingFilters = false;
  filterFrom = '';
  filterTo = '';
  filterPlatforms: string[] = [];
  filterTypes: string[] = [];
  filterSubTypes: string[] = [];
  filterCategories: string[] = [];
  filterMinAmount: number | null = null;
  filterMaxAmount: number | null = null;
  filterIgnoreZero = false;
  /** Include IGNORE_PLATFORM holdings (PLOT / Real Estate) in book and calendar. */
  filterIncludeIgnored = false;
  ignorePlatformNames: string[] = [];
  /** When true (default), hide Period % / Growth vs Current points above 400% (impossible outliers). */
  filterIgnoreExtremePercent = true;
  /** When true (default), hide Period % / Growth vs Current points at or below -100%. */
  filterIgnoreFloorPercent = true;
  private readonly extremePercentLimit = 400;
  private readonly floorPercentLimit = -100;

  investmentTypes: string[] = INVESTMENT_TYPES;
  filterPlatformsOptions: string[] = [];
  filterSummaryData: any[] = [];

  private allSortedDates: string[] = [];
  private allByDate = new Map<string, number>();

  amountDiffChartData: ChartConfiguration<'line'>['data'] = { labels: [], datasets: [] };
  periodChangeChartData: ChartConfiguration['data'] = { labels: [], datasets: [] };
  growthChartData: ChartConfiguration<'line'>['data'] = { labels: [], datasets: [] };
  cumulativeChartData: ChartConfiguration<'line'>['data'] = { labels: [], datasets: [] };
  allocationChartData: ChartConfiguration<'doughnut'>['data'] = {
    labels: [],
    datasets: [{
      data: [],
      backgroundColor: [
        'rgba(102, 126, 234, 0.85)',
        'rgba(16, 185, 129, 0.85)',
        'rgba(245, 158, 11, 0.85)',
        'rgba(239, 68, 68, 0.85)',
        'rgba(118, 75, 162, 0.85)',
        'rgba(59, 130, 246, 0.85)',
        'rgba(236, 72, 153, 0.85)',
        'rgba(14, 165, 233, 0.85)'
      ]
    }]
  };

  dailyReport: DailyReportRow[] = [];
  dailyPage = 1;
  dailyPageSize = 31;
  dailyTotalPages = 0;
  pagedDailyReport: DailyReportRow[] = [];
  monthlyReport: MonthlyReportRow[] = [];
  yearlyReport: YearlyReportRow[] = [];
  allocationBreakdown: AllocationSlice[] = [];
  activeRangePreset: RangePreset | null = null;
  goalAmount: number | null = null;
  goalInput: number | null = null;
  goalProgressPercent = 0;
  goalRemaining = 0;
  goalEtaLabel = '';
  showGoalEditor = false;
  allocationLoading = false;
  allocationEmpty = false;
  copyMessage = '';
  troughBreakdown: IndianAmountBreakdown | null = null;

  compareFrom = '';
  compareTo = '';
  snapshotSearch = '';
  tableSortBy: SnapshotSortColumn = 'date';
  snapshotPage = 1;
  snapshotPageSize = 25;
  snapshotTotalPages = 0;
  pagedDisplayRows: AssetTrackerRow[] = [];

  rollingReturns: RollingReturnRow[] = [];
  rollingReturnMode: RollingReturnMode = 'exclude_salary';
  salaryLoading = false;
  salaryTxnCount = 0;
  salaryTotalLoaded = 0;
  private salaryCredits: Array<{ date: string; amount: number }> = [];
  heatmapYears: HeatmapYearRow[] = [];
  heatmapMonthLabels = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  private freshByMonth = new Map<string, { amount: number; count: number }>();
  cashflowSummary: CashflowDecomposeSummary | null = null;
  cashflowMonthPoints: CashflowMonthPoint[] = [];
  cashflowLoading = false;
  cashflowEmpty = false;
  private cashflowsByMonth = new Map<string, { net: number; inflow: number; outflow: number }>();
  showPeriodChangeModal = false;
  periodChangeLoading = false;
  periodChangeError = '';
  periodChangeDetail: PeriodChangeDetail | null = null;
  periodChangeMovers: PeriodChangeMover[] = [];
  periodChangeFilter: PeriodChangeFilter = 'all';
  periodChangeSearch = '';
  periodChangeTypeFilter: string[] = [];
  periodChangeSubTypeFilter: string[] = [];
  periodChangeCategoryFilter: string[] = [];
  periodChangePlatformFilter: string[] = [];
  periodChangeSortBy: PeriodChangeSortColumn = 'change';
  periodChangeSortDir: SortDirection = 'desc';
  /** Hide Excel Legacy / Bank Reconstruct cutovers by default — they are bookkeeping, not market moves. */
  showBookkeepingCutovers = false;
  expandedMoverId: number | null = null;
  moverHistoryLoading = false;
  moverHistoryError = '';
  moverHistorySteps: PeriodHistoryStep[] = [];

  cashflowChartData: ChartConfiguration['data'] = { labels: [], datasets: [] };
  cashflowChartOptions: ChartOptions = {
    responsive: true,
    maintainAspectRatio: false,
    plugins: {
      legend: { display: true, position: 'top' },
      tooltip: {
        callbacks: {
          label: (context) => {
            const value = context.parsed.y ?? 0;
            return `${context.dataset.label}: ${this.inrTooltip(value)}`;
          }
        }
      }
    },
    scales: {
      y: {
        title: { display: true, text: 'Amount (₹)' },
        ticks: { callback: (value) => '₹' + Number(value).toLocaleString('en-IN') }
      }
    }
  };

  private readonly inrTooltip = (value: number) =>
    '₹' + value.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  amountDiffChartOptions: ChartOptions<'line'> = {
    responsive: true,
    maintainAspectRatio: false,
    interaction: { mode: 'index', intersect: false },
    plugins: {
      legend: { display: true, position: 'top' },
      tooltip: {
        callbacks: {
          label: (context) => {
            const value = context.parsed.y ?? 0;
            if (context.dataset.yAxisID === 'y1') {
              const prefix = value >= 0 ? '+' : '-';
              return `${context.dataset.label}: ${prefix}${this.inrTooltip(Math.abs(value)).slice(1)}`;
            }
            return `${context.dataset.label}: ${this.inrTooltip(value)}`;
          }
        }
      }
    },
    scales: {
      y: {
        position: 'left',
        title: { display: true, text: 'Portfolio Value' },
        ticks: { callback: (value) => '₹' + Number(value).toLocaleString('en-IN') }
      },
      y1: {
        position: 'right',
        grid: { drawOnChartArea: false },
        title: { display: true, text: 'Period Change' },
        ticks: { callback: (value) => '₹' + Number(value).toLocaleString('en-IN') }
      }
    }
  };

  periodChangeChartOptions: ChartOptions = {
    responsive: true,
    maintainAspectRatio: false,
    plugins: {
      legend: { display: true, position: 'top' },
      tooltip: {
        callbacks: {
          label: (context) => {
            const value = context.parsed.y ?? 0;
            const prefix = value >= 0 ? '+' : '';
            return `${context.dataset.label}: ${prefix}${value.toFixed(2)}%`;
          }
        }
      }
    },
    scales: {
      y: {
        title: { display: true, text: '% vs Previous Snapshot' },
        ticks: { callback: (value) => `${value}%` }
      }
    }
  };

  growthChartOptions: ChartOptions<'line'> = {
    responsive: true,
    maintainAspectRatio: false,
    plugins: {
      legend: { display: true, position: 'top' },
      tooltip: {
        callbacks: {
          label: (context) => `${context.dataset.label}: ${(context.parsed.y ?? 0).toFixed(2)}%`
        }
      }
    },
    scales: {
      y: {
        title: { display: true, text: '% Growth vs Current' },
        ticks: { callback: (value) => `${value}%` }
      }
    }
  };

  cumulativeChartOptions: ChartOptions<'line'> = {
    responsive: true,
    maintainAspectRatio: false,
    plugins: {
      legend: { display: true, position: 'top' },
      tooltip: {
        callbacks: {
          label: (context) => `${context.dataset.label}: ${(context.parsed.y ?? 0).toFixed(2)}`
        }
      }
    },
    scales: {
      y: {
        title: { display: true, text: 'Indexed (first snapshot = 100)' },
        ticks: { callback: (value) => Number(value).toFixed(0) }
      }
    }
  };

  allocationChartOptions: ChartOptions<'doughnut'> = {
    responsive: true,
    maintainAspectRatio: false,
    plugins: {
      legend: { display: true, position: 'right' },
      tooltip: {
        callbacks: {
          label: (context) => {
            const value = Number(context.parsed) || 0;
            const total = (context.dataset.data as number[]).reduce((a, b) => a + (Number(b) || 0), 0);
            const pct = total > 0 ? (value / total) * 100 : 0;
            return `${context.label}: ${this.inrTooltip(value)} (${pct.toFixed(1)}%)`;
          }
        }
      }
    }
  };

  constructor(
    private analyticsService: AnalyticsService,
    private bankTransactionsService: BankTransactionsService,
    private configService: ConfigService
  ) {}

  ngOnInit() {
    this.loadGoalFromStorage();
    this.loadFilterOptions();
    this.loadData();
  }

  applyRangePreset(preset: RangePreset) {
    this.activeRangePreset = preset;
    const today = new Date();
    const toKey = this.toDateKey(today);

    if (preset === 'all') {
      this.filterFrom = '';
      this.filterTo = '';
    } else if (preset === 'ytd') {
      this.filterFrom = `${today.getFullYear()}-01-01`;
      this.filterTo = toKey;
    } else {
      const months = preset === '1m' ? 1 : preset === '3m' ? 3 : preset === '6m' ? 6 : 12;
      const from = this.subtractMonthsClamped(today, months);
      this.filterFrom = this.toDateKey(from);
      this.filterTo = toKey;
    }

    this.applyingFilters = true;
    this.loadData();
  }

  toggleGoalEditor() {
    this.showGoalEditor = !this.showGoalEditor;
    if (this.showGoalEditor) {
      this.goalInput = this.goalAmount;
    }
  }

  saveGoal() {
    const value = this.goalInput;
    if (value === null || value === undefined || Number.isNaN(value) || value <= 0) {
      this.clearGoal();
      return;
    }
    this.goalAmount = value;
    try {
      localStorage.setItem(GOAL_STORAGE_KEY, String(value));
    } catch { /* ignore */ }
    this.updateGoalProgress();
    this.showGoalEditor = false;
  }

  clearGoal() {
    this.goalAmount = null;
    this.goalInput = null;
    this.goalProgressPercent = 0;
    this.goalRemaining = 0;
    this.goalEtaLabel = '';
    this.showGoalEditor = false;
    try {
      localStorage.removeItem(GOAL_STORAGE_KEY);
    } catch { /* ignore */ }
  }

  exportCsv() {
    this.exportSnapshotCsv();
  }

  exportSnapshotCsv() {
    if (!this.displayRows.length) return;

    const headers = [
      'Date',
      'Amount',
      'Diff Previous',
      'Period %',
      'Days Gap',
      'Diff in L',
      'Months to Latest',
      'Diff vs Current',
      '% vs Current'
    ];
    const lines = this.displayRows.map((row) => [
      row.date,
      row.amount.toFixed(2),
      row.diffPreviousDate.toFixed(2),
      row.diffPreviousPercent.toFixed(4),
      row.daysSincePrevious ?? '',
      row.diffInL.toFixed(4),
      row.monthsDiff,
      row.diffWithCurrent.toFixed(2),
      row.percent.toFixed(4)
    ].join(','));

    this.downloadCsv(`asset-tracker-snapshots-${this.toDateKey(new Date())}.csv`, [headers.join(','), ...lines].join('\n'));
  }

  exportDailyCsv() {
    if (!this.dailyReport.length) return;
    const headers = ['Date', 'Days gap', 'Snapshots', 'Start', 'End', 'Change', 'Change %', 'Best %', 'Worst %'];
    const lines = this.dailyReport.map((d) => [
      d.dateKey,
      d.daysGap ?? '',
      d.snapshotCount,
      d.startAmount.toFixed(2),
      d.endAmount.toFixed(2),
      d.change.toFixed(2),
      d.changePercent.toFixed(4),
      d.bestPercent.toFixed(4),
      d.worstPercent.toFixed(4)
    ].join(','));
    this.downloadCsv(`asset-tracker-daily-${this.toDateKey(new Date())}.csv`, [headers.join(','), ...lines].join('\n'));
  }

  exportMonthlyCsv() {
    if (!this.monthlyReport.length) return;
    const headers = ['Month', 'Snapshots', 'Start', 'End', 'Change', 'Change %', 'YTD change', 'YTD change %', 'Best %', 'Worst %'];
    const lines = this.monthlyReport.map((m) => [
      m.monthLabel,
      m.snapshotCount,
      m.startAmount.toFixed(2),
      m.endAmount.toFixed(2),
      m.change.toFixed(2),
      m.changePercent.toFixed(4),
      m.ytdChange.toFixed(2),
      m.ytdChangePercent == null ? '' : m.ytdChangePercent.toFixed(4),
      m.bestPercent.toFixed(4),
      m.worstPercent.toFixed(4)
    ].join(','));
    this.downloadCsv(`asset-tracker-monthly-${this.toDateKey(new Date())}.csv`, [headers.join(','), ...lines].join('\n'));
  }

  exportYearlyCsv() {
    if (!this.yearlyReport.length) return;
    const headers = ['Year', 'Snapshots', 'Start', 'End', 'Change', 'Change %', 'Best %', 'Worst %'];
    const lines = this.yearlyReport.map((y) => [
      y.year,
      y.snapshotCount,
      y.startAmount.toFixed(2),
      y.endAmount.toFixed(2),
      y.change.toFixed(2),
      y.changePercent.toFixed(4),
      y.bestPercent.toFixed(4),
      y.worstPercent.toFixed(4)
    ].join(','));
    this.downloadCsv(`asset-tracker-yearly-${this.toDateKey(new Date())}.csv`, [headers.join(','), ...lines].join('\n'));
  }

  private downloadCsv(filename: string, csv: string) {
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = filename;
    anchor.click();
    URL.revokeObjectURL(url);
  }

  healthToneClass(): string {
    const score = this.stats?.healthScore ?? 0;
    if (score >= 75) return 'health-good';
    if (score >= 50) return 'health-ok';
    return 'health-low';
  }

  private loadGoalFromStorage() {
    try {
      const raw = localStorage.getItem(GOAL_STORAGE_KEY);
      if (!raw) return;
      const value = parseFloat(raw);
      if (Number.isFinite(value) && value > 0) {
        this.goalAmount = value;
        this.goalInput = value;
      }
    } catch { /* ignore */ }
  }

  private updateGoalProgress() {
    if (!this.goalAmount || this.goalAmount <= 0) {
      this.goalProgressPercent = 0;
      this.goalRemaining = 0;
      this.goalEtaLabel = '';
      return;
    }
    this.goalProgressPercent = Math.min(100, (this.currentAmount / this.goalAmount) * 100);
    this.goalRemaining = Math.max(0, this.goalAmount - this.currentAmount);
    this.goalEtaLabel = this.computeGoalEta();
  }

  refresh() {
    this.loadData();
  }

  toggleSort() {
    this.tableSortBy = 'date';
    this.sortDirection = this.sortDirection === 'asc' ? 'desc' : 'asc';
    this.applySort();
  }

  onSnapshotSearch() {
    this.snapshotPage = 1;
    this.applySort();
  }

  onSnapshotPageSizeChange() {
    this.snapshotPage = 1;
    this.applySort();
  }

  onSnapshotPageChange(page: number) {
    if (page >= 1 && page <= this.snapshotTotalPages) {
      this.snapshotPage = page;
      this.applySort();
    }
  }

  onTableSort(column: SnapshotSortColumn) {
    if (this.tableSortBy === column) {
      this.sortDirection = this.sortDirection === 'asc' ? 'desc' : 'asc';
    } else {
      this.tableSortBy = column;
      this.sortDirection = column === 'date' ? 'desc' : 'desc';
    }
    this.snapshotPage = 1;
    this.applySort();
  }

  tableSortIcon(column: SnapshotSortColumn): string {
    if (this.tableSortBy !== column) return '↕';
    return this.sortDirection === 'asc' ? '↑' : '↓';
  }

  toggleAdvancedFilters() {
    this.showAdvancedFilters = !this.showAdvancedFilters;
  }

  get availableFilterSubTypes(): string[] {
    let source = this.filterSummaryData;
    if (this.filterTypes.length) {
      source = source.filter((item) => this.filterTypes.includes(item.investment_type));
    }
    return [...new Set(source.map((item) => item.sub_type_name))].filter(Boolean).sort();
  }

  get availableFilterCategories(): string[] {
    let source = this.filterSummaryData;
    if (this.filterTypes.length) {
      source = source.filter((item) => this.filterTypes.includes(item.investment_type));
    }
    if (this.filterSubTypes.length) {
      source = source.filter((item) => this.filterSubTypes.includes(item.sub_type_name));
    }
    return [...new Set(source.map((item) => item.sub_type_category))].filter(Boolean).sort();
  }

  hasActiveFilters(): boolean {
    return !!(
      hasMultiSelectFilter(this.filterTypes) ||
      hasMultiSelectFilter(this.filterSubTypes) ||
      hasMultiSelectFilter(this.filterCategories) ||
      hasMultiSelectFilter(this.filterPlatforms) ||
      this.filterFrom ||
      this.filterTo ||
      this.isPriceFilterActive() ||
      this.filterIgnoreZero
    );
  }

  isPriceFilterActive(): boolean {
    return (this.filterMinAmount !== null && this.filterMinAmount !== undefined && !Number.isNaN(this.filterMinAmount)) ||
      (this.filterMaxAmount !== null && this.filterMaxAmount !== undefined && !Number.isNaN(this.filterMaxAmount));
  }

  onAdvancedTypeChange() {
    this.filterSubTypes = pruneSelections(this.filterSubTypes, this.availableFilterSubTypes);
    this.filterCategories = pruneSelections(this.filterCategories, this.availableFilterCategories);
  }

  onAdvancedSubTypeChange() {
    this.filterCategories = pruneSelections(this.filterCategories, this.availableFilterCategories);
  }

  getAnalyticsFilters(): AnalyticsFilters {
    return {
      from: this.filterFrom || undefined,
      to: this.filterTo || undefined,
      platform: this.filterPlatforms,
      type: this.filterTypes,
      subType: this.filterSubTypes,
      category: this.filterCategories,
      minAmount: this.filterMinAmount,
      maxAmount: this.filterMaxAmount,
      ignoreZero: this.filterIgnoreZero,
      includeIgnored: this.filterIncludeIgnored || undefined,
      // Keep one portfolio total; auto platform breakdown undercounts CR cells.
      breakdown: 'none'
    };
  }

  onIncludeIgnoredChange() {
    this.applyingFilters = true;
    this.loadData();
  }

  applyFilters() {
    this.activeRangePreset = null;
    this.applyingFilters = true;
    this.loadData();
  }

  clearFilters() {
    this.filterPlatforms = [];
    this.filterTypes = [];
    this.filterSubTypes = [];
    this.filterCategories = [];
    this.filterFrom = '';
    this.filterTo = '';
    this.filterMinAmount = null;
    this.filterMaxAmount = null;
    this.filterIgnoreZero = false;
    this.filterIncludeIgnored = false;
    this.filterIgnoreExtremePercent = true;
    this.filterIgnoreFloorPercent = true;
    this.filterEmptyMessage = '';
    this.activeRangePreset = 'all';
    this.applyingFilters = true;
    this.loadData();
  }

  onIgnoreChartPercentChange() {
    this.buildCharts();
  }

  loadFilterOptions() {
    forkJoin({
      summary: this.analyticsService.getSummaryTable(),
      ignored: this.configService.ensureLoaded()
    }).subscribe({
      next: ({ summary, ignored }) => {
        this.ignorePlatformNames = ignored || [];
        const fromSummary = (summary.data || [])
          .map((item: any) => item.website_app_name)
          .filter(Boolean);
        // Ignored platforms must stay selectable so users can opt them back in.
        this.filterSummaryData = summary.data || [];
        this.filterPlatformsOptions = [...new Set([...fromSummary, ...this.ignorePlatformNames])]
          .filter(Boolean)
          .sort((a, b) => a.localeCompare(b));
      },
      error: (error) => console.error('Error loading filter options:', error)
    });
  }

  loadData() {
    this.loading = true;
    this.errorMessage = '';
    this.filterEmptyMessage = '';
    const filters = this.getAnalyticsFilters();
    const hasScopedFilters = this.hasScopedFilters();

    forkJoin({
      series: this.analyticsService.getValueSeriesFiltered(filters),
      fresh: this.analyticsService.getFreshEntries(filters).pipe(
        catchError(() => of({ success: false, data: [] as Array<{ month: string; fresh_amount: number | string; fresh_count: number | string }> }))
      )
    }).subscribe({
      next: ({ series: response, fresh }) => {
        this.freshByMonth = new Map();
        for (const row of fresh.data || []) {
          const month = String(row.month || '').slice(0, 7);
          if (!month) continue;
          this.freshByMonth.set(month, {
            amount: this.toNumber(row.fresh_amount),
            count: this.toNumber(row.fresh_count)
          });
        }
        const rawRows = response.data?.rows || [];
        const byDate = this.portfolioTotalsByDate(response.data?.mode, rawRows);

        const sortedDates = [...byDate.keys()].sort(
          (a, b) => this.parseDateKey(a).getTime() - this.parseDateKey(b).getTime()
        );

        this.allSortedDates = sortedDates;
        this.allByDate = byDate;

        if (sortedDates.length === 0) {
          this.allSortedDates = [];
          this.allByDate = new Map();
          this.currentAmount = 0;
          this.clearView();
          this.filterEmptyMessage = this.hasActiveFilters()
            ? 'No snapshots found for the selected filters.'
            : '';
          this.finishLoading();
          return;
        }

        const latestDate = sortedDates[sortedDates.length - 1];
        const latestSnapshotAmount = byDate.get(latestDate) ?? 0;

        if (hasScopedFilters) {
          this.currentAmount = latestSnapshotAmount;
          this.rebuildFromStoredData();
          this.finishLoading();
          return;
        }

        this.analyticsService.getTotal(filters).subscribe({
          next: (totalResponse) => {
            const liveTotal = this.toNumber(totalResponse.data?.total_amount);
            this.currentAmount = liveTotal > 0 ? liveTotal : latestSnapshotAmount;
            this.rebuildFromStoredData();
            this.finishLoading();
          },
          error: () => {
            this.currentAmount = latestSnapshotAmount;
            this.rebuildFromStoredData();
            this.finishLoading();
          }
        });
      },
      error: (error) => {
        console.error('Error loading asset tracker data:', error);
        this.errorMessage = 'Failed to load asset tracker data. ' + (error.message || 'Please check if backend is running.');
        this.finishLoading();
      }
    });
  }

  private hasScopedFilters(): boolean {
    return !!(
      hasMultiSelectFilter(this.filterTypes) ||
      hasMultiSelectFilter(this.filterSubTypes) ||
      hasMultiSelectFilter(this.filterCategories) ||
      hasMultiSelectFilter(this.filterPlatforms) ||
      this.isPriceFilterActive() ||
      this.filterIgnoreZero
    );
  }

  private finishLoading() {
    this.loading = false;
    this.applyingFilters = false;
  }

  private rebuildFromStoredData() {
    if (this.allSortedDates.length === 0) {
      this.clearView();
      return;
    }

    this.filterEmptyMessage = '';
    const latestInView = this.allSortedDates[this.allSortedDates.length - 1];
    this.buildRows(this.allSortedDates, this.allByDate, latestInView);
    this.updateGoalProgress();
    this.loadAllocation();
    this.loadCashflows();
    this.loadSalaryCredits();
  }

  private clearView() {
    this.rows = [];
    this.displayRows = [];
    this.stats = null;
    this.dailyReport = [];
    this.pagedDailyReport = [];
    this.dailyPage = 1;
    this.dailyTotalPages = 0;
    this.monthlyReport = [];
    this.yearlyReport = [];
    this.allocationBreakdown = [];
    this.rollingReturns = [];
    this.salaryCredits = [];
    this.salaryTxnCount = 0;
    this.salaryTotalLoaded = 0;
    this.heatmapYears = [];
    this.cashflowSummary = null;
    this.cashflowMonthPoints = [];
    this.cashflowEmpty = false;
    this.cashflowChartData = { labels: [], datasets: [] };
    this.currentTotalBreakdown = null;
    this.growthBreakdown = null;
    this.peakBreakdown = null;
    this.troughBreakdown = null;
    this.firstAmountBreakdown = null;
    this.lastSnapshotBreakdown = null;
    this.goalProgressPercent = 0;
    this.goalRemaining = 0;
    this.goalEtaLabel = '';
    this.allocationEmpty = true;
    this.allocationChartData = {
      labels: [],
      datasets: [{
        ...this.allocationChartData.datasets[0],
        data: []
      }]
    };
    this.buildCharts();
  }

  private loadAllocation() {
    this.allocationLoading = true;
    this.allocationEmpty = false;
    this.analyticsService.getAllocationLatestFiltered(this.getAnalyticsFilters()).subscribe({
      next: (response) => {
        const rows = response.data || [];
        if (!rows.length) {
          this.allocationEmpty = true;
          this.allocationBreakdown = [];
          this.allocationChartData = {
            labels: [],
            datasets: [{
              ...this.allocationChartData.datasets[0],
              data: []
            }]
          };
        } else {
          const sorted = [...rows].sort(
            (a, b) => this.toNumber(b.value) - this.toNumber(a.value)
          );
          const total = sorted.reduce((sum, r) => sum + this.toNumber(r.value), 0);
          this.allocationEmpty = false;
          this.allocationBreakdown = sorted.map((r) => {
            const value = this.toNumber(r.value);
            return {
              label: r.investment_type,
              value,
              percent: total > 0 ? (value / total) * 100 : 0
            };
          });
          this.allocationChartData = {
            labels: sorted.map((r) => r.investment_type),
            datasets: [{
              ...this.allocationChartData.datasets[0],
              data: sorted.map((r) => this.toNumber(r.value))
            }]
          };
        }
        this.allocationLoading = false;
      },
      error: () => {
        this.allocationEmpty = true;
        this.allocationBreakdown = [];
        this.allocationLoading = false;
      }
    });
  }

  private buildRows(sortedDates: string[], byDate: Map<string, number>, latestDate: string) {
    this.rows = sortedDates.map((dateKey, index) => {
      const amount = byDate.get(dateKey) ?? 0;
      const prevAmount = index > 0 ? (byDate.get(sortedDates[index - 1]) ?? 0) : 0;
      const prevDateKey = index > 0 ? sortedDates[index - 1] : null;
      const diffPreviousDate = index === 0 ? 0 : amount - prevAmount;
      const diffPreviousPercent = index === 0 || prevAmount === 0
        ? 0
        : (diffPreviousDate / prevAmount) * 100;
      const daysSincePrevious = prevDateKey
        ? this.daysBetween(this.parseDateKey(prevDateKey), this.parseDateKey(dateKey))
        : null;
      const diffWithCurrent = this.currentAmount - amount;
      const diffInL = diffWithCurrent / 100000;
      const monthsDiff = this.monthsBetween(this.parseDateKey(dateKey), this.parseDateKey(latestDate));
      const percent = amount !== 0 ? (diffWithCurrent / amount) * 100 : 0;

      return {
        date: dateKey,
        dateLabel: this.formatDateLabel(dateKey),
        amount,
        diffPreviousDate,
        diffPreviousPercent,
        daysSincePrevious,
        diffInL,
        monthsDiff,
        diffWithCurrent,
        percent,
        isLatest: dateKey === latestDate
      };
    });

    this.computeStats(latestDate);
    this.buildDailyReport();
    this.buildMonthlyReport();
    this.buildYearlyReport();
    this.buildRollingReturns();
    this.buildHeatmap();
    this.syncCompareDates();
    this.rebuildCashflowDecompose();
    this.currentTotalBreakdown = getIndianAmountBreakdown(this.currentAmount);
    this.growthBreakdown = getIndianAmountBreakdown(this.stats?.totalGrowth ?? 0);
    this.peakBreakdown = getIndianAmountBreakdown(this.stats?.highestAmount ?? 0);
    this.troughBreakdown = getIndianAmountBreakdown(this.stats?.lowestAmount ?? 0);
    this.firstAmountBreakdown = getIndianAmountBreakdown(this.stats?.firstAmount ?? 0);
    this.lastSnapshotBreakdown = getIndianAmountBreakdown(this.stats?.latestSnapshotAmount ?? 0);
    this.snapshotPage = 1;
    this.applySort();
    this.buildCharts();
  }

  private computeStats(latestDate: string) {
    if (this.rows.length === 0) {
      this.stats = null;
      return;
    }

    const first = this.rows[0];
    const latest = this.rows[this.rows.length - 1];
    const amounts = this.rows.map((r) => r.amount);
    const highest = Math.max(...amounts);
    const lowest = Math.min(...amounts);
    const highestRow = this.rows.find((r) => r.amount === highest)!;
    const lowestRow = this.rows.find((r) => r.amount === lowest)!;

    const periodRows = this.rows.slice(1);
    const periodChanges = periodRows.map((r) => r.diffPreviousDate);
    const periodPercents = periodRows.map((r) => r.diffPreviousPercent);
    const avgPeriodChange = periodChanges.length
      ? periodChanges.reduce((a, b) => a + b, 0) / periodChanges.length
      : 0;
    const avgPeriodPercent = periodPercents.length
      ? periodPercents.reduce((a, b) => a + b, 0) / periodPercents.length
      : 0;

    let volatilityPercent = 0;
    if (periodPercents.length > 1) {
      const variance = periodPercents.reduce((sum, p) => sum + Math.pow(p - avgPeriodPercent, 2), 0)
        / periodPercents.length;
      volatilityPercent = Math.sqrt(variance);
    }

    const positivePeriods = periodRows.filter((r) => r.diffPreviousDate > 0).length;
    const negativePeriods = periodRows.filter((r) => r.diffPreviousDate < 0).length;
    const totalPeriods = periodRows.length;
    const winRate = totalPeriods > 0 ? (positivePeriods / totalPeriods) * 100 : 0;

    const gaps = periodRows
      .map((r) => r.daysSincePrevious)
      .filter((d): d is number => d !== null);
    const maxGapDays = gaps.length ? Math.max(...gaps) : 0;
    const avgGapDays = gaps.length
      ? gaps.reduce((a, b) => a + b, 0) / gaps.length
      : 0;

    let bestPeriod = periodRows.length > 0 ? periodRows[0] : null;
    let worstPeriod = periodRows.length > 0 ? periodRows[0] : null;
    for (const row of periodRows) {
      if (bestPeriod && row.diffPreviousPercent > bestPeriod.diffPreviousPercent) bestPeriod = row;
      if (worstPeriod && row.diffPreviousPercent < worstPeriod.diffPreviousPercent) worstPeriod = row;
    }

    const trackingMonths = Math.max(1, this.monthsBetween(
      this.parseDateKey(first.date),
      this.parseDateKey(latestDate)
    ));
    const trackingDays = this.daysBetween(
      this.parseDateKey(first.date),
      this.parseDateKey(latestDate)
    );
    const daysSinceLastSnapshot = this.daysBetween(
      this.parseDateKey(latestDate),
      new Date()
    );

    let cagr: number | null = null;
    if (first.amount > 0 && trackingMonths > 0) {
      const years = trackingMonths / 12;
      cagr = (Math.pow(this.currentAmount / first.amount, 1 / years) - 1) * 100;
    }

    const sinceLastSnapshot = this.currentAmount - latest.amount;
    const sinceLastSnapshotPercent = latest.amount !== 0
      ? (sinceLastSnapshot / latest.amount) * 100
      : 0;

    const totalGrowth = this.currentAmount - first.amount;
    const totalGrowthPercent = first.amount !== 0
      ? (totalGrowth / first.amount) * 100
      : 0;

    const drawdownFromPeak = this.currentAmount - highest;
    const drawdownFromPeakPercent = highest !== 0 ? (drawdownFromPeak / highest) * 100 : 0;
    const riseFromLow = this.currentAmount - lowest;
    const riseFromLowPercent = lowest !== 0 ? (riseFromLow / lowest) * 100 : 0;

    const lastPeriodChange = latest.diffPreviousDate;
    const lastPeriodChangePercent = latest.diffPreviousPercent;

    const insights = this.buildInsights({
      totalGrowthPercent,
      firstSnapshotLabel: first.dateLabel,
      drawdownFromPeakPercent,
      highestDateLabel: highestRow.dateLabel,
      sinceLastSnapshot,
      latestSnapshotLabel: latest.dateLabel,
      daysSinceLastSnapshot,
      positivePeriods,
      negativePeriods,
      snapshotCount: this.rows.length,
      trackingPeriodLabel: `${first.dateLabel} → ${latest.dateLabel}`,
      bestPeriodLabel: bestPeriod?.dateLabel ?? '',
      bestPeriodPercent: bestPeriod?.diffPreviousPercent ?? 0,
      worstPeriodLabel: worstPeriod?.dateLabel ?? '',
      worstPeriodPercent: worstPeriod?.diffPreviousPercent ?? 0,
      cagr,
      winRate,
      volatilityPercent,
      maxGapDays
    });

    const { healthScore, healthLabel, healthHints } = this.computeHealthScore({
      winRate,
      daysSinceLastSnapshot,
      drawdownFromPeakPercent,
      volatilityPercent,
      maxGapDays,
      avgGapDays,
      snapshotCount: this.rows.length
    });

    this.stats = {
      currentAmount: this.currentAmount,
      latestSnapshotLabel: latest.dateLabel,
      latestSnapshotAmount: latest.amount,
      firstSnapshotLabel: first.dateLabel,
      firstAmount: first.amount,
      snapshotCount: this.rows.length,
      totalGrowth,
      totalGrowthPercent,
      sinceLastSnapshot,
      sinceLastSnapshotPercent,
      highestAmount: highest,
      highestDateLabel: highestRow.dateLabel,
      lowestAmount: lowest,
      lowestDateLabel: lowestRow.dateLabel,
      cagr,
      trackingMonths,
      trackingDays,
      trackingPeriodLabel: `${first.dateLabel} → ${latest.dateLabel}`,
      avgPeriodChange,
      daysSinceLastSnapshot,
      drawdownFromPeak,
      drawdownFromPeakPercent,
      riseFromLow,
      riseFromLowPercent,
      positivePeriods,
      negativePeriods,
      bestPeriodLabel: bestPeriod?.dateLabel ?? '—',
      bestPeriodPercent: bestPeriod?.diffPreviousPercent ?? 0,
      worstPeriodLabel: worstPeriod?.dateLabel ?? '—',
      worstPeriodPercent: worstPeriod?.diffPreviousPercent ?? 0,
      lastPeriodChange,
      lastPeriodChangePercent,
      insights,
      winRate,
      avgPeriodPercent,
      volatilityPercent,
      maxGapDays,
      avgGapDays,
      healthScore,
      healthLabel,
      healthHints
    };
  }

  private buildInsights(ctx: {
    totalGrowthPercent: number;
    firstSnapshotLabel: string;
    drawdownFromPeakPercent: number;
    highestDateLabel: string;
    sinceLastSnapshot: number;
    latestSnapshotLabel: string;
    daysSinceLastSnapshot: number;
    positivePeriods: number;
    negativePeriods: number;
    snapshotCount: number;
    trackingPeriodLabel: string;
    bestPeriodLabel: string;
    bestPeriodPercent: number;
    worstPeriodLabel: string;
    worstPeriodPercent: number;
    cagr: number | null;
    winRate: number;
    volatilityPercent: number;
    maxGapDays: number;
  }): string[] {
    const insights: string[] = [];

    if (ctx.totalGrowthPercent > 0) {
      insights.push(`Portfolio grew ${ctx.totalGrowthPercent.toFixed(2)}% since first snapshot (${ctx.firstSnapshotLabel}).`);
    } else if (ctx.totalGrowthPercent < 0) {
      insights.push(`Portfolio is down ${Math.abs(ctx.totalGrowthPercent).toFixed(2)}% since first snapshot (${ctx.firstSnapshotLabel}).`);
    } else {
      insights.push(`Portfolio is flat since first snapshot (${ctx.firstSnapshotLabel}).`);
    }

    if (ctx.drawdownFromPeakPercent < -0.01) {
      insights.push(`Currently ${Math.abs(ctx.drawdownFromPeakPercent).toFixed(2)}% below peak on ${ctx.highestDateLabel}.`);
    } else if (Math.abs(ctx.drawdownFromPeakPercent) <= 0.01) {
      insights.push(`At all-time high — peak recorded on ${ctx.highestDateLabel}.`);
    }

    if (Math.abs(ctx.sinceLastSnapshot) < 0.01) {
      insights.push(`Live total matches latest snapshot (${ctx.latestSnapshotLabel}) — ${ctx.daysSinceLastSnapshot} day(s) ago.`);
    } else if (ctx.sinceLastSnapshot > 0) {
      insights.push(`Live total is ₹${ctx.sinceLastSnapshot.toLocaleString('en-IN')} above last snapshot (${ctx.latestSnapshotLabel}).`);
    } else {
      insights.push(`Live total is ₹${Math.abs(ctx.sinceLastSnapshot).toLocaleString('en-IN')} below last snapshot (${ctx.latestSnapshotLabel}).`);
    }

    const totalPeriods = ctx.snapshotCount - 1;
    if (totalPeriods > 0) {
      insights.push(
        `${ctx.positivePeriods} up / ${ctx.negativePeriods} down periods · win rate ${ctx.winRate.toFixed(0)}% · vol ${ctx.volatilityPercent.toFixed(1)}%.`
      );
    }

    if (ctx.maxGapDays >= 45) {
      insights.push(`Largest snapshot gap is ${ctx.maxGapDays} days — denser history improves trend accuracy.`);
    }

    if (ctx.bestPeriodPercent > 0 && ctx.bestPeriodLabel) {
      insights.push(`Best period: +${ctx.bestPeriodPercent.toFixed(2)}% on ${ctx.bestPeriodLabel}.`);
    }
    if (ctx.worstPeriodPercent < 0 && ctx.worstPeriodLabel) {
      insights.push(`Worst period: ${ctx.worstPeriodPercent.toFixed(2)}% on ${ctx.worstPeriodLabel}.`);
    }

    if (ctx.cagr !== null) {
      insights.push(`Tracking ${ctx.trackingPeriodLabel} (${ctx.snapshotCount} snapshots).`);
    }

    return insights;
  }

  private computeHealthScore(ctx: {
    winRate: number;
    daysSinceLastSnapshot: number;
    drawdownFromPeakPercent: number;
    volatilityPercent: number;
    maxGapDays: number;
    avgGapDays: number;
    snapshotCount: number;
  }): { healthScore: number; healthLabel: string; healthHints: string[] } {
    let score = 0;
    const hints: string[] = [];

    // Win rate (0–30)
    const winPts = Math.min(30, (ctx.winRate / 100) * 30);
    score += winPts;
    if (ctx.winRate < 45) hints.push('More down periods than usual — review recent movers.');

    // Freshness (0–25)
    let freshPts = 0;
    if (ctx.daysSinceLastSnapshot <= 7) freshPts = 25;
    else if (ctx.daysSinceLastSnapshot <= 21) freshPts = 18;
    else if (ctx.daysSinceLastSnapshot <= 45) freshPts = 10;
    else freshPts = 3;
    score += freshPts;
    if (ctx.daysSinceLastSnapshot > 14) {
      hints.push(`Last snapshot was ${ctx.daysSinceLastSnapshot} days ago — add a fresh entry.`);
    }

    // Drawdown resilience (0–25)
    const dd = Math.abs(Math.min(0, ctx.drawdownFromPeakPercent));
    let ddPts = 25;
    if (dd > 20) ddPts = 5;
    else if (dd > 10) ddPts = 12;
    else if (dd > 5) ddPts = 18;
    else if (dd > 1) ddPts = 22;
    score += ddPts;
    if (dd > 5) hints.push(`${dd.toFixed(1)}% below peak — watch recovery path.`);

    // Consistency / cadence (0–20)
    let cadencePts = 20;
    if (ctx.maxGapDays > 60) cadencePts = 6;
    else if (ctx.maxGapDays > 35) cadencePts = 12;
    else if (ctx.avgGapDays > 20) cadencePts = 14;
    if (ctx.volatilityPercent > 15) cadencePts = Math.max(4, cadencePts - 6);
    score += cadencePts;
    if (ctx.snapshotCount < 4) hints.push('Few snapshots yet — score stabilizes with more history.');

    score = Math.round(Math.max(0, Math.min(100, score)));
    let healthLabel = 'Needs attention';
    if (score >= 75) healthLabel = 'Strong';
    else if (score >= 50) healthLabel = 'Steady';

    if (hints.length === 0) {
      hints.push('Tracking looks healthy — keep a regular snapshot cadence.');
    }

    return { healthScore: score, healthLabel, healthHints: hints.slice(0, 3) };
  }

  /** Inclusive YYYY-MM list from first snapshot month through last. */
  private enumerateMonthKeys(fromMonth: string, toMonth: string): string[] {
    const keys: string[] = [];
    let [y, m] = fromMonth.split('-').map(Number);
    const [ty, tm] = toMonth.split('-').map(Number);
    while (y < ty || (y === ty && m <= tm)) {
      keys.push(`${y}-${String(m).padStart(2, '0')}`);
      m += 1;
      if (m > 12) {
        m = 1;
        y += 1;
      }
    }
    return keys;
  }

  /** Calendar last day of YYYY-MM, or the latest snapshot day when that month is still open. */
  private periodEndAsOf(monthKey: string, latestDate: string): string {
    const [y, m] = monthKey.split('-').map(Number);
    const last = new Date(y, m, 0);
    const end = `${last.getFullYear()}-${String(last.getMonth() + 1).padStart(2, '0')}-${String(last.getDate()).padStart(2, '0')}`;
    return end > latestDate ? latestDate : end;
  }

  private amountOnOrBefore(dateKey: string): number | null {
    const snap = this.findSnapshotOnOrBefore(this.allSortedDates, dateKey);
    if (!snap) return null;
    return this.allByDate.get(snap) ?? null;
  }

  /**
   * Day return = previous snapshot book → this snapshot's book.
   * One row per date that has history. Best/Worst % match the monthly
   * report: with a single point they equal that day's change %.
   */
  private buildDailyReport() {
    if (!this.rows.length) {
      this.dailyReport = [];
      this.pagedDailyReport = [];
      this.dailyTotalPages = 0;
      return;
    }

    this.dailyReport = this.rows.map((row, index) => {
      const prev = index > 0 ? this.rows[index - 1] : null;
      const startAmount = prev ? prev.amount : row.amount;
      const endAmount = row.amount;
      const change = endAmount - startAmount;
      const changePercent = startAmount !== 0 ? (change / startAmount) * 100 : 0;
      return {
        dateKey: row.date,
        dateLabel: row.dateLabel,
        startAmount,
        endAmount,
        change,
        changePercent,
        snapshotCount: 1,
        bestPercent: changePercent,
        worstPercent: changePercent,
        daysGap: row.daysSincePrevious
      };
    }).reverse();
    this.dailyPage = 1;
    this.applyDailyPage();
  }

  private applyDailyPage() {
    const rows = this.dailyReport;
    const size = this.dailyPageSize > 0 ? this.dailyPageSize : (rows.length || 1);
    this.dailyTotalPages = rows.length ? Math.max(1, Math.ceil(rows.length / size)) : 0;
    if (this.dailyPage > this.dailyTotalPages) {
      this.dailyPage = this.dailyTotalPages || 1;
    }
    if (!rows.length) {
      this.pagedDailyReport = [];
      return;
    }
    const start = (this.dailyPage - 1) * size;
    this.pagedDailyReport = rows.slice(start, start + size);
  }

  onDailyPageChange(page: number) {
    if (page < 1 || page > this.dailyTotalPages) return;
    this.dailyPage = page;
    this.applyDailyPage();
  }

  onDailyPageSizeChange() {
    this.dailyPage = 1;
    this.applyDailyPage();
  }

  get dailyRangeLabel(): string {
    if (!this.dailyReport.length) return 'No snapshot days';
    const size = this.dailyPageSize > 0 ? this.dailyPageSize : this.dailyReport.length;
    const start = (this.dailyPage - 1) * size + 1;
    const end = Math.min(this.dailyPage * size, this.dailyReport.length);
    return `${start}–${end} of ${this.dailyReport.length}`;
  }

  /**
   * Month return = previous month-end book → this month-end book.
   * Using first→last snapshot inside the month hides cliffs on day 1
   * (e.g. FD maturity / bulk restates dated the 1st).
   */
  private buildMonthlyReport() {
    if (this.allSortedDates.length === 0) {
      this.monthlyReport = [];
      return;
    }

    const dates = this.allSortedDates;
    const latestDate = dates[dates.length - 1];
    const monthKeys = this.enumerateMonthKeys(dates[0].slice(0, 7), latestDate.slice(0, 7));
    const snapsByMonth = new Map<string, AssetTrackerRow[]>();
    for (const row of this.rows) {
      const key = row.date.slice(0, 7);
      const list = snapsByMonth.get(key) ?? [];
      list.push(row);
      snapsByMonth.set(key, list);
    }

    const chronological = monthKeys.map((monthKey) => {
      const asOf = this.periodEndAsOf(monthKey, latestDate);
      const endAmount = this.amountOnOrBefore(asOf);
      const [y, m] = monthKey.split('-').map(Number);
      const prevMonthEnd = this.periodEndAsOf(
        m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`,
        latestDate
      );
      // Only use prior month-end when it is strictly before this month.
      const priorAsOf = prevMonthEnd < `${monthKey}-01` ? prevMonthEnd : null;
      const monthRows = snapsByMonth.get(monthKey) || [];
      let startAmount = priorAsOf != null ? this.amountOnOrBefore(priorAsOf) : null;
      // First month in history: fall back to the first snapshot inside the month.
      if (startAmount == null) {
        startAmount = monthRows[0]?.amount ?? endAmount;
      }
      const safeStart = startAmount ?? 0;
      const safeEnd = endAmount ?? 0;
      const change = safeEnd - safeStart;
      const changePercent = safeStart !== 0 ? (change / safeStart) * 100 : 0;
      const periodPercents = monthRows
        .filter((r) => r.diffPreviousPercent !== 0 || r.daysSincePrevious !== null)
        .map((r) => r.diffPreviousPercent);
      const labelDate = new Date(y, m - 1, 1);
      const monthLabel = labelDate.toLocaleDateString('en-GB', { month: 'short', year: 'numeric' });

      return {
        monthKey,
        monthLabel,
        startAmount: safeStart,
        endAmount: safeEnd,
        change,
        changePercent,
        snapshotCount: monthRows.length,
        bestPercent: periodPercents.length ? Math.max(...periodPercents) : changePercent,
        worstPercent: periodPercents.length ? Math.min(...periodPercents) : changePercent
      };
    });

    const yearStartByYear = new Map<string, number>();
    for (const row of chronological) {
      const year = row.monthKey.slice(0, 4);
      if (!yearStartByYear.has(year)) {
        yearStartByYear.set(year, row.startAmount);
      }
    }

    this.monthlyReport = chronological.map((row) => {
      const yearStartAmount = yearStartByYear.get(row.monthKey.slice(0, 4)) ?? row.startAmount;
      const ytdChange = row.endAmount - yearStartAmount;
      const ytdChangePercent = yearStartAmount !== 0 ? (ytdChange / yearStartAmount) * 100 : null;
      return { ...row, yearStartAmount, ytdChange, ytdChangePercent };
    }).reverse();
  }

  ytdTitle(row: MonthlyReportRow): string {
    const year = row.monthKey.slice(0, 4);
    const opened = this.formatFullInr(row.yearStartAmount);
    const amount = this.formatSignedAmount(row.ytdChange);
    if (row.ytdChangePercent == null) {
      return `${year} opened at ${opened}. Year-to-date change through ${row.monthLabel} is ${amount}.`;
    }
    const sign = row.ytdChangePercent > 0 ? '+' : '';
    return `${year} opened at ${opened}. Through ${row.monthLabel}: ${amount} (${sign}${row.ytdChangePercent.toFixed(2)}%).`;
  }

  /** Year return = prior Dec 31 book → this year-end book (latest day if year is open). */
  private buildYearlyReport() {
    if (this.allSortedDates.length === 0) {
      this.yearlyReport = [];
      return;
    }

    const dates = this.allSortedDates;
    const latestDate = dates[dates.length - 1];
    const firstYear = Number(dates[0].slice(0, 4));
    const lastYear = Number(latestDate.slice(0, 4));
    const snapsByYear = new Map<string, AssetTrackerRow[]>();
    for (const row of this.rows) {
      const key = row.date.slice(0, 4);
      const list = snapsByYear.get(key) ?? [];
      list.push(row);
      snapsByYear.set(key, list);
    }

    const years: string[] = [];
    for (let y = firstYear; y <= lastYear; y++) years.push(String(y));

    this.yearlyReport = years.map((year) => {
      const yearEnd = `${year}-12-31`;
      const asOf = yearEnd > latestDate ? latestDate : yearEnd;
      const endAmount = this.amountOnOrBefore(asOf) ?? 0;
      const priorEnd = this.amountOnOrBefore(`${Number(year) - 1}-12-31`);
      const yearRows = snapsByYear.get(year) || [];
      const startAmount = priorEnd != null
        ? priorEnd
        : (yearRows[0]?.amount ?? endAmount);
      const change = endAmount - startAmount;
      const changePercent = startAmount !== 0 ? (change / startAmount) * 100 : 0;
      const periodPercents = yearRows
        .filter((r) => r.diffPreviousPercent !== 0 || r.daysSincePrevious !== null)
        .map((r) => r.diffPreviousPercent);
      return {
        year,
        startAmount,
        endAmount,
        change,
        changePercent,
        snapshotCount: yearRows.length,
        bestPercent: periodPercents.length ? Math.max(...periodPercents) : changePercent,
        worstPercent: periodPercents.length ? Math.min(...periodPercents) : changePercent
      };
    }).reverse();
  }

  private buildRollingReturns() {
    const dates = this.allSortedDates;
    const byDate = this.allByDate;
    if (dates.length < 2) {
      this.rollingReturns = [];
      return;
    }

    const endKey = dates[dates.length - 1];
    const endDate = this.parseDateKey(endKey);
    const endAmount = byDate.get(endKey) ?? 0;
    const windows: Array<{ key: RollingReturnRow['periodKey']; label: string; months?: number; ytd?: boolean }> = [
      { key: '1m', label: '1M', months: 1 },
      { key: '3m', label: '3M', months: 3 },
      { key: '6m', label: '6M', months: 6 },
      { key: '1y', label: '1Y', months: 12 },
      { key: 'ytd', label: 'YTD', ytd: true }
    ];

    this.rollingReturns = windows.map((w) => {
      let startTarget: Date;
      if (w.ytd) {
        startTarget = new Date(endDate.getFullYear(), 0, 1);
      } else {
        startTarget = this.subtractMonthsClamped(endDate, w.months ?? 0);
      }
      const startTargetKey = this.toDateKey(startTarget);
      const startKey = this.findSnapshotOnOrBefore(dates, startTargetKey) ?? dates[0];
      const startAmount = byDate.get(startKey) ?? 0;
      const insufficient = dates[0] > startTargetKey || startKey === endKey || startAmount === 0;
      const change = endAmount - startAmount;
      const changePercent = !insufficient && startAmount !== 0 ? (change / startAmount) * 100 : 0;
      const salaryCredits = this.sumSalaryCredits(startKey, endKey);
      const adjustedChange = change - salaryCredits;
      const adjustedChangePercent = !insufficient && startAmount !== 0
        ? (adjustedChange / startAmount) * 100
        : 0;
      const days = this.daysBetween(this.parseDateKey(startKey), endDate);

      return {
        period: w.label,
        periodKey: w.key,
        startDate: startKey,
        endDate: endKey,
        startLabel: this.formatDateLabel(startKey),
        endLabel: this.formatDateLabel(endKey),
        startAmount,
        endAmount,
        change,
        changePercent,
        salaryCredits,
        adjustedChange,
        adjustedChangePercent,
        days,
        insufficient
      };
    });
  }

  setRollingReturnMode(mode: RollingReturnMode) {
    this.rollingReturnMode = mode;
  }

  displayChange(row: RollingReturnRow): number {
    return this.rollingReturnMode === 'exclude_salary' ? row.adjustedChange : row.change;
  }

  displayChangePercent(row: RollingReturnRow): number {
    return this.rollingReturnMode === 'exclude_salary' ? row.adjustedChangePercent : row.changePercent;
  }

  private loadSalaryCredits() {
    if (!this.allSortedDates.length) {
      this.salaryCredits = [];
      this.salaryTxnCount = 0;
      this.salaryTotalLoaded = 0;
      this.buildRollingReturns();
      return;
    }

    const from = this.allSortedDates[0];
    const to = this.allSortedDates[this.allSortedDates.length - 1];
    this.salaryLoading = true;

    this.bankTransactionsService.getTransactions({
      category: 'Income_Salary_Payroll',
      from,
      to,
      limit: 5000,
      sort: 'date_asc'
    }).subscribe({
      next: (result) => {
        const credits: Array<{ date: string; amount: number }> = [];
        for (const txn of result.rows || []) {
          const dateKey = this.normalizeDateKey(txn.txn_date);
          const amount = this.toNumber(txn.deposit);
          if (!dateKey || amount <= 0) continue;
          const cat = String(txn.category || '');
          if (!this.isSalaryCategory(cat)) continue;
          credits.push({ date: dateKey, amount });
        }
        this.salaryCredits = credits;
        this.salaryTxnCount = credits.length;
        this.salaryTotalLoaded = credits.reduce((sum, c) => sum + c.amount, 0);
        this.salaryLoading = false;
        this.buildRollingReturns();
      },
      error: () => {
        this.salaryCredits = [];
        this.salaryTxnCount = 0;
        this.salaryTotalLoaded = 0;
        this.salaryLoading = false;
        this.buildRollingReturns();
      }
    });
  }

  private isSalaryCategory(category: string): boolean {
    const c = category.toLowerCase();
    return c === 'income_salary_payroll' || c.includes('salary') || c.includes('payroll');
  }

  /** Salary credits strictly after startDate through endDate (inclusive). */
  private sumSalaryCredits(fromDate: string, toDate: string): number {
    let sum = 0;
    for (const credit of this.salaryCredits) {
      if (credit.date > fromDate && credit.date <= toDate) {
        sum += credit.amount;
      }
    }
    return sum;
  }

  private findSnapshotOnOrBefore(sortedDates: string[], targetKey: string): string | null {
    let found: string | null = null;
    for (const key of sortedDates) {
      if (key <= targetKey) found = key;
      else break;
    }
    return found;
  }

  private freshForKey(prefix: string): { amount: number; count: number } {
    let amount = 0;
    let count = 0;
    for (const [month, row] of this.freshByMonth) {
      if (!month.startsWith(prefix)) continue;
      amount += row.amount;
      count += row.count;
    }
    return { amount, count };
  }

  private buildHeatmap() {
    if (!this.monthlyReport.length) {
      this.heatmapYears = [];
      return;
    }

    const byMonth = new Map(this.monthlyReport.map((m) => [m.monthKey, m]));
    const byYear = new Map(this.yearlyReport.map((y) => [y.year, y]));
    const years = [...new Set(this.monthlyReport.map((m) => m.monthKey.slice(0, 4)))].sort().reverse();
    const percents = [
      ...this.monthlyReport.map((m) => m.changePercent),
      ...this.yearlyReport.map((y) => y.changePercent)
    ].filter((p) => Number.isFinite(p));
    const maxAbs = percents.length ? Math.max(...percents.map((p) => Math.abs(p)), 1) : 1;
    const bestKey = this.bestMonthKey;
    const worstKey = this.worstMonthKey;

    this.heatmapYears = years.map((year) => {
      const cells: HeatmapCell[] = this.heatmapMonthLabels.map((monthShort, monthIndex) => {
        const monthKey = `${year}-${String(monthIndex + 1).padStart(2, '0')}`;
        const row = byMonth.get(monthKey);
        const fresh = this.freshByMonth.get(monthKey);
        const prev = byMonth.get(`${Number(year) - 1}-${String(monthIndex + 1).padStart(2, '0')}`);
        if (!row) {
          return this.emptyHeatCell(monthKey, monthIndex, monthShort, `${monthShort} ${year}: no snapshots`);
        }
        const yoy = prev ? row.endAmount - prev.endAmount : null;
        const sign = row.changePercent >= 0 ? '+' : '';
        const freshLabel = fresh && fresh.count > 0 ? this.formatLakhSigned(fresh.amount) : null;
        const yoyLabel = yoy == null ? null : this.formatLakhSigned(yoy);
        const bookLabel = this.formatCrore(row.endAmount);
        return {
          monthKey,
          monthIndex,
          monthShort,
          changePercent: row.changePercent,
          change: row.change,
          endAmount: row.endAmount,
          bookLabel,
          changeLakhLabel: this.formatLakhSigned(row.change),
          freshLakhLabel: freshLabel,
          freshCount: fresh?.count || 0,
          yoyLakh: yoy,
          yoyLakhLabel: yoyLabel,
          snapshotCount: row.snapshotCount,
          intensityClass: this.heatmapIntensityClass(row.changePercent, maxAbs),
          isBest: monthKey === bestKey,
          isWorst: monthKey === worstKey && worstKey !== bestKey,
          title: [
            `${row.monthLabel}: book ${bookLabel} (${this.formatFullInr(row.endAmount)}) · ${sign}${row.changePercent.toFixed(2)}% · ${this.formatSignedAmount(row.change)}`,
            freshLabel ? `New holdings: ${freshLabel} (${fresh?.count} first ${fresh?.count === 1 ? 'entry' : 'entries'})` : '',
            yoyLabel ? `Vs ${monthShort} ${Number(year) - 1}: ${yoyLabel}` : '',
            `${row.snapshotCount} snapshot(s)`
          ].filter(Boolean).join(' · ')
        };
      });

      const yearRow = byYear.get(year);
      let yearly: HeatmapCell;
      if (!yearRow) {
        yearly = this.emptyHeatCell(`${year}-Y`, 12, 'Yearly', `${year}: no yearly data`);
      } else {
        const prevYear = byYear.get(String(Number(year) - 1));
        const yoy = prevYear ? yearRow.endAmount - prevYear.endAmount : null;
        const fresh = this.freshForKey(year);
        const sign = yearRow.changePercent >= 0 ? '+' : '';
        const freshLabel = fresh.count > 0 ? this.formatLakhSigned(fresh.amount) : null;
        const yoyLabel = yoy == null ? null : this.formatLakhSigned(yoy);
        const bookLabel = this.formatCrore(yearRow.endAmount);
        yearly = {
          monthKey: `${year}-Y`,
          monthIndex: 12,
          monthShort: 'Yearly',
          changePercent: yearRow.changePercent,
          change: yearRow.change,
          endAmount: yearRow.endAmount,
          bookLabel,
          changeLakhLabel: this.formatLakhSigned(yearRow.change),
          freshLakhLabel: freshLabel,
          freshCount: fresh.count,
          yoyLakh: yoy,
          yoyLakhLabel: yoyLabel,
          snapshotCount: yearRow.snapshotCount,
          intensityClass: this.heatmapIntensityClass(yearRow.changePercent, maxAbs),
          isBest: false,
          isWorst: false,
          title: [
            `${year}: book ${bookLabel} (${this.formatFullInr(yearRow.endAmount)}) · ${sign}${yearRow.changePercent.toFixed(2)}% · ${this.formatSignedAmount(yearRow.change)}`,
            freshLabel ? `New holdings: ${freshLabel} (${fresh.count})` : '',
            yoyLabel ? `Vs ${Number(year) - 1}: ${yoyLabel}` : '',
            `${yearRow.snapshotCount} snapshot(s)`
          ].filter(Boolean).join(' · ')
        };
      }

      return { year, cells, yearly };
    });
  }

  private emptyHeatCell(monthKey: string, monthIndex: number, monthShort: string, title: string): HeatmapCell {
    return {
      monthKey,
      monthIndex,
      monthShort,
      changePercent: null,
      change: null,
      endAmount: null,
      bookLabel: null,
      changeLakhLabel: null,
      freshLakhLabel: null,
      freshCount: 0,
      yoyLakh: null,
      yoyLakhLabel: null,
      snapshotCount: 0,
      intensityClass: 'hm-empty',
      isBest: false,
      isWorst: false,
      title
    };
  }

  formatCrore(value: number): string {
    return `${(value / 10000000).toFixed(2)} CR`;
  }

  formatLakhSigned(value: number): string {
    const lakhs = value / 100000;
    const abs = Math.abs(lakhs);
    const digits = abs >= 100 ? 0 : abs >= 10 ? 1 : 2;
    const body = abs.toFixed(digits);
    if (lakhs > 0) return `+${body}L`;
    if (lakhs < 0) return `-${body}L`;
    return '0L';
  }

  private heatmapIntensityClass(changePercent: number, maxAbs: number): string {
    if (!Number.isFinite(changePercent) || changePercent === 0) return 'hm-flat';
    const ratio = Math.min(1, Math.abs(changePercent) / maxAbs);
    const band = ratio < 0.25 ? 1 : ratio < 0.5 ? 2 : ratio < 0.75 ? 3 : 4;
    return changePercent > 0 ? `hm-pos-${band}` : `hm-neg-${band}`;
  }

  private loadCashflows() {
    this.cashflowLoading = true;
    this.analyticsService.getCashflowsByMonth(this.getAnalyticsFilters()).subscribe({
      next: (response) => {
        this.cashflowsByMonth.clear();
        for (const row of response.data || []) {
          const month = String(row.month || '').slice(0, 7);
          if (!month) continue;
          this.cashflowsByMonth.set(month, {
            net: this.toNumber(row.net_cashflow),
            inflow: this.toNumber(row.inflow),
            outflow: this.toNumber(row.outflow)
          });
        }
        this.cashflowEmpty = this.cashflowsByMonth.size === 0;
        this.cashflowLoading = false;
        this.rebuildCashflowDecompose();
      },
      error: () => {
        this.cashflowsByMonth.clear();
        this.cashflowEmpty = true;
        this.cashflowLoading = false;
        this.rebuildCashflowDecompose();
      }
    });
  }

  onCompareDatesChange() {
    this.rebuildCashflowDecompose();
  }

  private rebuildCashflowDecompose() {
    if (this.rows.length < 2) {
      this.cashflowSummary = null;
      this.cashflowMonthPoints = [];
      this.cashflowChartData = { labels: [], datasets: [] };
      return;
    }

    const cmp = this.snapshotCompare;
    const startRow = cmp
      ? this.rows.find((r) => r.date === cmp.fromDate)!
      : this.rows[0];
    const endRow = cmp
      ? this.rows.find((r) => r.date === cmp.toDate)!
      : this.rows[this.rows.length - 1];
    if (!startRow || !endRow) {
      this.cashflowSummary = null;
      return;
    }

    const fromDate = startRow.date;
    const toDate = endRow.date;
    const startAmount = startRow.amount;
    const endAmount = endRow.amount;
    const portfolioChange = endAmount - startAmount;

    let netCashflow = 0;
    let contributions = 0;
    let withdrawals = 0;
    const fromMonth = fromDate.slice(0, 7);
    const toMonth = toDate.slice(0, 7);

    for (const [month, cf] of this.cashflowsByMonth) {
      if (month < fromMonth || month > toMonth) continue;
      netCashflow += cf.net;
      contributions += cf.outflow;
      withdrawals += cf.inflow;
    }

    const hasCashflows = this.cashflowsByMonth.size > 0;
    const marketReturn = portfolioChange + netCashflow;
    const marketReturnPercent = startAmount > 0 ? (marketReturn / startAmount) * 100 : null;

    this.cashflowSummary = {
      fromDate,
      toDate,
      fromLabel: startRow.dateLabel,
      toLabel: endRow.dateLabel,
      startAmount,
      endAmount,
      portfolioChange,
      netCashflow,
      contributions,
      withdrawals,
      marketReturn,
      marketReturnPercent,
      hasCashflows
    };

    this.buildCashflowMonthPoints(fromMonth, toMonth);
  }

  private buildCashflowMonthPoints(fromMonth: string, toMonth: string) {
    const chronologicalMonthly = [...this.monthlyReport].reverse();
    const points: CashflowMonthPoint[] = [];

    for (const m of chronologicalMonthly) {
      if (m.monthKey < fromMonth || m.monthKey > toMonth) continue;
      const cf = this.cashflowsByMonth.get(m.monthKey);
      const netCashflow = cf?.net ?? 0;
      const portfolioChange = m.change;
      points.push({
        month: m.monthKey,
        monthLabel: m.monthLabel,
        portfolioChange,
        netCashflow,
        marketReturn: portfolioChange + netCashflow
      });
    }

    this.cashflowMonthPoints = points;
    this.cashflowChartData = {
      labels: points.map((p) => p.monthLabel),
      datasets: [
        {
          type: 'bar',
          label: 'Portfolio Δ',
          data: points.map((p) => p.portfolioChange),
          backgroundColor: 'rgba(59, 130, 246, 0.7)',
          borderColor: 'rgba(59, 130, 246, 1)',
          borderWidth: 1
        } as any,
        {
          type: 'bar',
          label: 'Net cashflow',
          data: points.map((p) => p.netCashflow),
          backgroundColor: 'rgba(245, 158, 11, 0.7)',
          borderColor: 'rgba(245, 158, 11, 1)',
          borderWidth: 1
        } as any,
        {
          type: 'bar',
          label: 'Est. market',
          data: points.map((p) => p.marketReturn),
          backgroundColor: 'rgba(16, 185, 129, 0.7)',
          borderColor: 'rgba(16, 185, 129, 1)',
          borderWidth: 1
        } as any
      ]
    };
  }

  private applySort() {
    const query = this.snapshotSearch.trim().toLowerCase();
    let rows = [...this.rows];
    if (query) {
      rows = rows.filter((row) =>
        row.dateLabel.toLowerCase().includes(query) ||
        row.date.includes(query) ||
        String(Math.round(row.amount)).includes(query)
      );
    }

    const column = this.tableSortBy;
    const direction = this.sortDirection === 'asc' ? 1 : -1;
    rows.sort((a, b) => {
      if (column === 'date') {
        return (this.parseDateKey(a.date).getTime() - this.parseDateKey(b.date).getTime()) * direction;
      }
      const av = Number(a[column]) || 0;
      const bv = Number(b[column]) || 0;
      return (av - bv) * direction;
    });

    this.displayRows = rows;
    this.snapshotTotalPages = Math.max(1, Math.ceil(rows.length / this.snapshotPageSize));
    if (this.snapshotPage > this.snapshotTotalPages) {
      this.snapshotPage = this.snapshotTotalPages;
    }
    if (!rows.length) {
      this.snapshotTotalPages = 0;
      this.pagedDisplayRows = [];
      return;
    }
    const start = (this.snapshotPage - 1) * this.snapshotPageSize;
    this.pagedDisplayRows = rows.slice(start, start + this.snapshotPageSize);
  }

  private buildCharts() {
    const chronological = [...this.rows];
    const labels = chronological.map((row) => row.dateLabel);

    this.amountDiffChartData = {
      labels,
      datasets: [
        {
          label: 'Portfolio Value',
          data: chronological.map((row) => row.amount),
          borderColor: 'rgba(14, 165, 233, 1)',
          backgroundColor: 'rgba(14, 165, 233, 0.12)',
          tension: 0.3,
          fill: true,
          pointRadius: 3,
          yAxisID: 'y'
        },
        {
          label: 'Period Change',
          data: chronological.map((row) => row.diffPreviousDate),
          borderColor: 'rgba(30, 64, 175, 1)',
          backgroundColor: 'rgba(30, 64, 175, 0.08)',
          tension: 0.3,
          fill: false,
          pointRadius: 2,
          yAxisID: 'y1'
        }
      ]
    };

    const periodRows = chronological
      .filter((_, i) => i > 0)
      .filter((row) => !this.shouldIgnoreChartPercent(row.diffPreviousPercent));
    const periodPercents = periodRows.map((row) => row.diffPreviousPercent);
    const rollingWindow = 3;
    const rollingAvg = periodPercents.map((_, index) => {
      const start = Math.max(0, index - rollingWindow + 1);
      const slice = periodPercents.slice(start, index + 1);
      return slice.reduce((a, b) => a + b, 0) / slice.length;
    });

    this.periodChangeChartData = {
      labels: periodRows.map((row) => row.dateLabel),
      datasets: [
        {
          type: 'bar',
          label: 'Period % Change',
          data: periodPercents,
          backgroundColor: periodRows.map((row) =>
            row.diffPreviousPercent >= 0 ? 'rgba(16, 185, 129, 0.7)' : 'rgba(239, 68, 68, 0.7)'
          ),
          borderColor: periodRows.map((row) =>
            row.diffPreviousPercent >= 0 ? 'rgba(16, 185, 129, 1)' : 'rgba(239, 68, 68, 1)'
          ),
          borderWidth: 1,
          order: 2
        } as any,
        {
          type: 'line',
          label: '3-period avg',
          data: rollingAvg,
          borderColor: 'rgba(30, 64, 175, 1)',
          backgroundColor: 'rgba(30, 64, 175, 0.1)',
          tension: 0.35,
          pointRadius: 0,
          borderWidth: 2,
          order: 1
        } as any
      ]
    };

    const growthRows = chronological.filter((row) => !this.shouldIgnoreChartPercent(row.percent));
    this.growthChartData = {
      labels: growthRows.map((row) => row.dateLabel),
      datasets: [{
        label: 'Growth vs Current (%)',
        data: growthRows.map((row) => row.percent),
        borderColor: 'rgba(118, 75, 162, 1)',
        backgroundColor: 'rgba(118, 75, 162, 0.12)',
        tension: 0.35,
        fill: true,
        pointRadius: 3
      }]
    };

    const firstAmount = chronological[0]?.amount ?? 0;
    const indexed = chronological.map((row) =>
      firstAmount > 0 ? (row.amount / firstAmount) * 100 : 100
    );
    this.cumulativeChartData = {
      labels,
      datasets: [
        {
          label: 'Wealth Index (base 100)',
          data: indexed,
          borderColor: 'rgba(16, 185, 129, 1)',
          backgroundColor: 'rgba(16, 185, 129, 0.12)',
          tension: 0.35,
          fill: true,
          pointRadius: 3
        },
        {
          label: 'Baseline',
          data: labels.map(() => 100),
          borderColor: 'rgba(148, 163, 184, 0.9)',
          borderDash: [6, 4],
          pointRadius: 0,
          fill: false,
          tension: 0
        }
      ]
    };
  }

  private shouldIgnoreChartPercent(value: number): boolean {
    if (this.filterIgnoreExtremePercent && value > this.extremePercentLimit) return true;
    if (this.filterIgnoreFloorPercent && value <= this.floorPercentLimit) return true;
    return false;
  }

  /**
   * Build portfolio totals by date. In `series` mode each row is a running total for
   * one series on a change day — sum those rows directly and days are undercounted.
   * Forward-fill each series, then sum across series for every date.
   */
  private portfolioTotalsByDate(
    mode: string | null | undefined,
    rows: Array<{ change_date?: string | null; total_value?: number | string | null; series_name?: string | null }>
  ): Map<string, number> {
    const byDate = new Map<string, number>();
    if (!rows?.length) return byDate;

    if (mode !== 'series') {
      for (const row of rows) {
        if (!row.change_date) continue;
        const dateKey = this.normalizeDateKey(row.change_date);
        if (!dateKey) continue;
        byDate.set(dateKey, (byDate.get(dateKey) ?? 0) + this.toNumber(row.total_value));
      }
      return byDate;
    }

    const dates = [...new Set(
      rows.map((row) => this.normalizeDateKey(row.change_date)).filter(Boolean)
    )].sort((a, b) => this.parseDateKey(a).getTime() - this.parseDateKey(b).getTime());

    const seriesNames = [...new Set(
      rows.map((row) => row.series_name || 'Total').filter(Boolean)
    )] as string[];

    const points = new Map<string, Map<string, number>>();
    for (const row of rows) {
      const dateKey = this.normalizeDateKey(row.change_date);
      if (!dateKey) continue;
      const name = row.series_name || 'Total';
      if (!points.has(name)) points.set(name, new Map());
      points.get(name)!.set(dateKey, this.toNumber(row.total_value));
    }

    const last = new Map<string, number>();
    for (const dateKey of dates) {
      let total = 0;
      for (const name of seriesNames) {
        const hit = points.get(name)?.get(dateKey);
        if (hit !== undefined) last.set(name, hit);
        total += last.get(name) ?? 0;
      }
      byDate.set(dateKey, total);
    }
    return byDate;
  }

  private toNumber(value: unknown): number {
    if (typeof value === 'number') return value;
    if (typeof value === 'string') {
      const n = parseFloat(value);
      return Number.isFinite(n) ? n : 0;
    }
    return 0;
  }

  private normalizeDateKey(value: unknown): string {
    if (value === null || value === undefined || value === '') return '';

    if (value instanceof Date) {
      if (Number.isNaN(value.getTime())) return '';
      return this.toDateKey(value);
    }

    const str = String(value).trim();
    const dateOnlyMatch = str.match(/^(\d{4}-\d{2}-\d{2})$/);
    if (dateOnlyMatch) return dateOnlyMatch[1];

    const parsed = new Date(str);
    if (!Number.isNaN(parsed.getTime())) return this.toDateKey(parsed);

    return '';
  }

  private toDateKey(date: Date): string {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }

  private parseDateKey(dateKey: string): Date {
    const [year, month, day] = dateKey.split('-').map(Number);
    return new Date(year, month - 1, day);
  }

  private subtractMonthsClamped(date: Date, months: number): Date {
    const targetMonth = new Date(date.getFullYear(), date.getMonth() - months, 1);
    const lastDay = new Date(targetMonth.getFullYear(), targetMonth.getMonth() + 1, 0).getDate();
    return new Date(targetMonth.getFullYear(), targetMonth.getMonth(), Math.min(date.getDate(), lastDay));
  }

  

  formatDateLabel(dateKey: string): string {
    const d = this.parseDateKey(dateKey);
    if (Number.isNaN(d.getTime())) return dateKey;
    const day = String(d.getDate()).padStart(2, '0');
    const month = d.toLocaleDateString('en-GB', { month: 'short' });
    return `${day}/${month}/${d.getFullYear()}`;
  }

  private monthsBetween(from: Date, to: Date): number {
    const years = to.getFullYear() - from.getFullYear();
    const months = to.getMonth() - from.getMonth();
    return Math.max(0, years * 12 + months);
  }

  private daysBetween(from: Date, to: Date): number {
    const ms = to.getTime() - from.getTime();
    return Math.max(0, Math.round(ms / (1000 * 60 * 60 * 24)));
  }

  isNegative(value: number | null | undefined): boolean {
    return (value ?? 0) < 0;
  }

  isPositive(value: number | null | undefined): boolean {
    return (value ?? 0) > 0;
  }

  getIndianBreakdown(value: number): IndianAmountBreakdown {
    return getIndianAmountBreakdown(value);
  }

  formatSignedAmount(value: number): string {
    const amount = Number(value) || 0;
    if (Math.abs(amount) < 0.005) return getIndianAmountBreakdown(0).primaryDisplay;
    const sign = amount > 0 ? '+' : '';
    return `${sign}${getIndianAmountBreakdown(amount).primaryDisplay}`;
  }

  formatFullInr(value: number): string {
    const amount = Number(value) || 0;
    const sign = amount < 0 ? '-' : '';
    return `${sign}₹${formatIndianFull(amount)}`;
  }

  private computeGoalEta(): string {
    if (!this.goalAmount || this.currentAmount <= 0) return '';
    if (this.currentAmount >= this.goalAmount) return 'Goal reached';
    const cagr = this.stats?.cagr;
    if (cagr !== null && cagr !== undefined && cagr > 0.1) {
      const years = Math.log(this.goalAmount / this.currentAmount) / Math.log(1 + cagr / 100);
      if (Number.isFinite(years) && years > 0 && years < 80) {
        const eta = new Date();
        eta.setMonth(eta.getMonth() + Math.round(years * 12));
        return `At current CAGR, around ${eta.toLocaleDateString('en-IN', { month: 'short', year: 'numeric' })}`;
      }
    }
    const avgChange = this.stats?.avgPeriodChange ?? 0;
    const avgGap = this.stats?.avgGapDays ?? 0;
    if (avgChange > 0 && avgGap > 0) {
      const periods = (this.goalAmount - this.currentAmount) / avgChange;
      const days = Math.round(periods * avgGap);
      if (days > 0 && days < 365 * 40) {
        const eta = new Date();
        eta.setDate(eta.getDate() + days);
        return `At recent pace, around ${eta.toLocaleDateString('en-IN', { month: 'short', year: 'numeric' })}`;
      }
    }
    return 'Need sustained positive growth to estimate a date';
  }

  suggestedGoals(): number[] {
    if (this.currentAmount <= 0) return [1_00_000, 10_00_000, 1_00_00_000];
    const nextLakh = Math.ceil((this.currentAmount + 1) / 1_00_000) * 1_00_000;
    const next5L = Math.ceil((this.currentAmount + 1) / 5_00_000) * 5_00_000;
    const nextCr = Math.ceil((this.currentAmount + 1) / 1_00_00_000) * 1_00_00_000;
    return [...new Set([nextLakh, next5L, nextCr].filter((v) => v > this.currentAmount))].slice(0, 3);
  }

  applySuggestedGoal(amount: number) {
    this.goalInput = amount;
    this.saveGoal();
  }

  get activeFilterChips(): FilterChip[] {
    const chips: FilterChip[] = [];
    if (this.filterFrom) chips.push({ id: 'from', label: `From ${this.filterFrom}` });
    if (this.filterTo) chips.push({ id: 'to', label: `To ${this.filterTo}` });
    if (this.filterTypes.length) chips.push({ id: 'types', label: `Types: ${this.filterTypes.join(', ')}` });
    if (this.filterSubTypes.length) chips.push({ id: 'subTypes', label: `Sub types: ${this.filterSubTypes.join(', ')}` });
    if (this.filterCategories.length) chips.push({ id: 'categories', label: `Categories: ${this.filterCategories.join(', ')}` });
    if (this.filterPlatforms.length) chips.push({ id: 'platforms', label: `Platforms: ${this.filterPlatforms.join(', ')}` });
    if (this.filterMinAmount != null && !Number.isNaN(this.filterMinAmount)) {
      chips.push({ id: 'min', label: `Min ₹${this.filterMinAmount}` });
    }
    if (this.filterMaxAmount != null && !Number.isNaN(this.filterMaxAmount)) {
      chips.push({ id: 'max', label: `Max ₹${this.filterMaxAmount}` });
    }
    if (this.filterIgnoreZero) chips.push({ id: 'zero', label: 'Ignore 0 value' });
    return chips;
  }

  removeFilterChip(id: string) {
    if (id === 'from') this.filterFrom = '';
    if (id === 'to') this.filterTo = '';
    if (id === 'types') this.filterTypes = [];
    if (id === 'subTypes') this.filterSubTypes = [];
    if (id === 'categories') this.filterCategories = [];
    if (id === 'platforms') this.filterPlatforms = [];
    if (id === 'min') this.filterMinAmount = null;
    if (id === 'max') this.filterMaxAmount = null;
    if (id === 'zero') this.filterIgnoreZero = false;
    this.activeRangePreset = null;
    this.applyingFilters = true;
    this.loadData();
  }

  private syncCompareDates() {
    if (!this.rows.length) {
      this.compareFrom = '';
      this.compareTo = '';
      return;
    }
    const keys = this.rows.map((r) => r.date);
    if (!keys.includes(this.compareFrom)) this.compareFrom = keys[0];
    if (!keys.includes(this.compareTo)) this.compareTo = keys[keys.length - 1];
  }

  get snapshotCompare(): SnapshotCompare | null {
    if (!this.compareFrom || !this.compareTo) return null;
    const fromRow = this.rows.find((r) => r.date === this.compareFrom);
    const toRow = this.rows.find((r) => r.date === this.compareTo);
    if (!fromRow || !toRow) return null;
    const [start, end] = fromRow.date <= toRow.date ? [fromRow, toRow] : [toRow, fromRow];
    const change = end.amount - start.amount;
    const changePercent = start.amount !== 0 ? (change / start.amount) * 100 : 0;
    const days = this.daysBetween(this.parseDateKey(start.date), this.parseDateKey(end.date));
    let annualizedPercent: number | null = null;
    if (start.amount > 0 && days >= 30) {
      const years = days / 365;
      annualizedPercent = (Math.pow(end.amount / start.amount, 1 / years) - 1) * 100;
    }
    return {
      fromDate: start.date,
      toDate: end.date,
      fromLabel: start.dateLabel,
      toLabel: end.dateLabel,
      fromAmount: start.amount,
      toAmount: end.amount,
      change,
      changePercent,
      days,
      annualizedPercent
    };
  }

  isPeakRow(row: AssetTrackerRow): boolean {
    return !!this.stats && row.amount === this.stats.highestAmount;
  }

  isTroughRow(row: AssetTrackerRow): boolean {
    return !!this.stats && row.amount === this.stats.lowestAmount;
  }

  /** Snapshot days that have a previous book. The opening day is a level, not a change. */
  private comparableDailyRows(): DailyReportRow[] {
    const comparable = this.dailyReport.filter((row) => row.daysGap != null);
    return comparable.length ? comparable : this.dailyReport;
  }

  get bestDayKey(): string {
    const rows = this.comparableDailyRows();
    if (!rows.length) return '';
    return rows.reduce((best, row) =>
      row.changePercent > best.changePercent ? row : best
    ).dateKey;
  }

  get worstDayKey(): string {
    const rows = this.comparableDailyRows();
    if (!rows.length) return '';
    return rows.reduce((worst, row) =>
      row.changePercent < worst.changePercent ? row : worst
    ).dateKey;
  }

  get bestMonthKey(): string {
    if (!this.monthlyReport.length) return '';
    return this.monthlyReport.reduce((best, row) =>
      row.changePercent > best.changePercent ? row : best
    ).monthKey;
  }

  get worstMonthKey(): string {
    if (!this.monthlyReport.length) return '';
    return this.monthlyReport.reduce((worst, row) =>
      row.changePercent < worst.changePercent ? row : worst
    ).monthKey;
  }

  get snapshotRangeLabel(): string {
    if (!this.displayRows.length) return 'No snapshots';
    const start = (this.snapshotPage - 1) * this.snapshotPageSize + 1;
    const end = Math.min(this.snapshotPage * this.snapshotPageSize, this.displayRows.length);
    return `${start}–${end} of ${this.displayRows.length}`;
  }

  isStale(): boolean {
    return (this.stats?.daysSinceLastSnapshot ?? 0) > 14;
  }

  scrollToSection(id: string) {
    const el = document.getElementById(id);
    el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  copySummary() {
    if (!this.stats) return;
    const lines = [
      `Asset Tracker summary (${this.toDateKey(new Date())})`,
      `Current: ${this.formatFullInr(this.currentAmount)}`,
      `Growth: ${this.formatSignedAmount(this.stats.totalGrowth)} (${this.stats.totalGrowthPercent.toFixed(2)}%)`,
      this.stats.cagr !== null ? `CAGR: ${this.stats.cagr.toFixed(2)}%` : '',
      `Peak: ${this.formatFullInr(this.stats.highestAmount)} on ${this.stats.highestDateLabel}`,
      `Low: ${this.formatFullInr(this.stats.lowestAmount)} on ${this.stats.lowestDateLabel}`,
      `Snapshots: ${this.stats.snapshotCount} · win ${this.stats.winRate.toFixed(0)}%`,
      this.goalAmount ? `Goal: ${this.formatFullInr(this.goalAmount)} (${this.goalProgressPercent.toFixed(1)}%)` : '',
      '',
      ...this.stats.insights
    ].filter(Boolean);
    const text = lines.join('\n');
    const done = () => {
      this.copyMessage = 'Summary copied';
      setTimeout(() => {
        if (this.copyMessage === 'Summary copied') this.copyMessage = '';
      }, 2500);
    };
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(text).then(done).catch(() => this.fallbackCopy(text, done));
    } else {
      this.fallbackCopy(text, done);
    }
  }

  private fallbackCopy(text: string, done: () => void) {
    const area = document.createElement('textarea');
    area.value = text;
    document.body.appendChild(area);
    area.select();
    try {
      document.execCommand('copy');
      done();
    } catch { /* ignore */ }
    document.body.removeChild(area);
  }

  @HostListener('document:keydown.escape')
  onEscapeClosePeriodModal() {
    if (this.showPeriodChangeModal) this.closePeriodChangeModal();
  }

  openDailyPeriodChange(row: DailyReportRow, event?: Event) {
    event?.stopPropagation();
    const index = this.rows.findIndex((r) => r.date === row.dateKey);
    const prev = index > 0 ? this.rows[index - 1] : null;
    this.openPeriodChangeDetail({
      kind: 'day',
      label: row.dateLabel,
      fromDate: prev ? prev.date : row.dateKey,
      toDate: row.dateKey,
      startAmount: row.startAmount,
      endAmount: row.endAmount,
      change: row.change,
      changePercent: row.changePercent
    });
  }

  openMonthlyPeriodChange(row: MonthlyReportRow, event?: Event) {
    event?.stopPropagation();
    if (!this.allSortedDates.length) return;
    const latestDate = this.allSortedDates[this.allSortedDates.length - 1];
    const toDate = this.periodEndAsOf(row.monthKey, latestDate);
    const [y, m] = row.monthKey.split('-').map(Number);
    const prevMonthKey = m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
    let fromDate = this.periodEndAsOf(prevMonthKey, latestDate);
    if (fromDate >= `${row.monthKey}-01`) {
      fromDate = this.findSnapshotOnOrBefore(this.allSortedDates, `${row.monthKey}-01`) || fromDate;
    }
    this.openPeriodChangeDetail({
      kind: 'month',
      label: row.monthLabel,
      fromDate,
      toDate,
      startAmount: row.startAmount,
      endAmount: row.endAmount,
      change: row.change,
      changePercent: row.changePercent
    });
  }

  openYearlyPeriodChange(row: YearlyReportRow, event?: Event) {
    event?.stopPropagation();
    if (!this.allSortedDates.length) return;
    const latestDate = this.allSortedDates[this.allSortedDates.length - 1];
    const yearEnd = `${row.year}-12-31`;
    const toDate = yearEnd > latestDate ? latestDate : yearEnd;
    const fromDate = `${Number(row.year) - 1}-12-31`;
    this.openPeriodChangeDetail({
      kind: 'year',
      label: row.year,
      fromDate,
      toDate,
      startAmount: row.startAmount,
      endAmount: row.endAmount,
      change: row.change,
      changePercent: row.changePercent
    });
  }

  openHeatmapPeriod(cell: HeatmapCell, event?: Event) {
    event?.stopPropagation();
    if (cell.changePercent == null || cell.endAmount == null) return;
    if (cell.monthKey.endsWith('-Y')) {
      const year = cell.monthKey.slice(0, 4);
      const yearly = this.yearlyReport.find((y) => y.year === year);
      if (yearly) this.openYearlyPeriodChange(yearly);
      return;
    }
    const monthly = this.monthlyReport.find((m) => m.monthKey === cell.monthKey);
    if (monthly) this.openMonthlyPeriodChange(monthly);
  }

  closePeriodChangeModal() {
    this.showPeriodChangeModal = false;
    this.periodChangeLoading = false;
    this.periodChangeError = '';
    this.periodChangeDetail = null;
    this.periodChangeMovers = [];
    this.resetPeriodChangeFilters();
    this.periodChangeSortBy = 'change';
    this.periodChangeSortDir = 'desc';
    this.showBookkeepingCutovers = false;
    this.expandedMoverId = null;
    this.moverHistoryLoading = false;
    this.moverHistoryError = '';
    this.moverHistorySteps = [];
  }

  setPeriodChangeFilter(filter: PeriodChangeFilter) {
    this.periodChangeFilter = filter;
  }

  onPeriodChangeSort(column: PeriodChangeSortColumn) {
    if (this.periodChangeSortBy === column) {
      this.periodChangeSortDir = this.periodChangeSortDir === 'asc' ? 'desc' : 'asc';
    } else {
      this.periodChangeSortBy = column;
      // Holding A→Z by default; numeric columns largest-first.
      this.periodChangeSortDir = column === 'holding' ? 'asc' : 'desc';
    }
  }

  periodChangeSortIcon(column: PeriodChangeSortColumn): string {
    if (this.periodChangeSortBy !== column) return '↕';
    return this.periodChangeSortDir === 'asc' ? '↑' : '↓';
  }

  /** Movers after optional bookkeeping filter (Excel Legacy cutovers). */
  get visiblePeriodChangeMovers(): PeriodChangeMover[] {
    if (this.showBookkeepingCutovers) return this.periodChangeMovers;
    return this.periodChangeMovers.filter((m) => !m.isBookkeeping);
  }

  get periodChangeTypeOptions(): string[] {
    return this.uniqueLabels(this.visiblePeriodChangeMovers.map((m) => m.investmentType));
  }

  get periodChangeSubTypeOptions(): string[] {
    return this.uniqueLabels(this.moversMatchingPeriodTypes().map((m) => m.subTypeName));
  }

  get periodChangeCategoryOptions(): string[] {
    return this.uniqueLabels(this.moversMatchingPeriodTypesAndSubTypes().map((m) => m.subTypeCategory));
  }

  get periodChangePlatformOptions(): string[] {
    return this.uniqueLabels(this.visiblePeriodChangeMovers.map((m) => m.platform));
  }

  get hasPeriodChangeDimensionFilters(): boolean {
    return (
      this.periodChangeTypeFilter.length > 0 ||
      this.periodChangeSubTypeFilter.length > 0 ||
      this.periodChangeCategoryFilter.length > 0 ||
      this.periodChangePlatformFilter.length > 0
    );
  }

  /** Bookkeeping-visible movers narrowed by type, sub type, category, and platform. */
  get periodChangeScopedMovers(): PeriodChangeMover[] {
    return this.visiblePeriodChangeMovers.filter((m) => this.matchesPeriodChangeDimensions(m));
  }

  onPeriodChangeTypeChange() {
    this.periodChangeSubTypeFilter = pruneSelections(this.periodChangeSubTypeFilter, this.periodChangeSubTypeOptions);
    this.periodChangeCategoryFilter = pruneSelections(this.periodChangeCategoryFilter, this.periodChangeCategoryOptions);
  }

  onPeriodChangeSubTypeChange() {
    this.periodChangeCategoryFilter = pruneSelections(this.periodChangeCategoryFilter, this.periodChangeCategoryOptions);
  }

  clearPeriodChangeDimensionFilters() {
    this.periodChangeTypeFilter = [];
    this.periodChangeSubTypeFilter = [];
    this.periodChangeCategoryFilter = [];
    this.periodChangePlatformFilter = [];
  }

  private resetPeriodChangeFilters() {
    this.periodChangeFilter = 'all';
    this.periodChangeSearch = '';
    this.clearPeriodChangeDimensionFilters();
  }

  private moversMatchingPeriodTypes(): PeriodChangeMover[] {
    if (!this.periodChangeTypeFilter.length) return this.visiblePeriodChangeMovers;
    return this.visiblePeriodChangeMovers.filter((m) => this.periodChangeTypeFilter.includes(m.investmentType));
  }

  private moversMatchingPeriodTypesAndSubTypes(): PeriodChangeMover[] {
    const source = this.moversMatchingPeriodTypes();
    if (!this.periodChangeSubTypeFilter.length) return source;
    return source.filter((m) => this.periodChangeSubTypeFilter.includes(m.subTypeName));
  }

  private matchesPeriodChangeDimensions(m: PeriodChangeMover): boolean {
    if (this.periodChangeTypeFilter.length && !this.periodChangeTypeFilter.includes(m.investmentType)) return false;
    if (this.periodChangeSubTypeFilter.length && !this.periodChangeSubTypeFilter.includes(m.subTypeName)) return false;
    if (this.periodChangeCategoryFilter.length && !this.periodChangeCategoryFilter.includes(m.subTypeCategory)) return false;
    if (this.periodChangePlatformFilter.length && !this.periodChangePlatformFilter.includes(m.platform)) return false;
    return true;
  }

  private uniqueLabels(values: string[]): string[] {
    return [...new Set(values.map((value) => value.trim()).filter(Boolean))]
      .sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
  }

  get periodChangeBookkeepingCount(): number {
    return this.periodChangeMovers.filter((m) => m.isBookkeeping).length;
  }

  get periodChangeBookkeepingTotal(): number {
    return this.periodChangeMovers
      .filter((m) => m.isBookkeeping)
      .reduce((sum, m) => sum + m.delta, 0);
  }

  get filteredPeriodChangeMovers(): PeriodChangeMover[] {
    const q = this.periodChangeSearch.trim().toLowerCase();
    const rows = this.periodChangeScopedMovers.filter((m) => {
      if (this.periodChangeFilter === 'gains' && m.delta <= 0) return false;
      if (this.periodChangeFilter === 'losses' && m.delta >= 0) return false;
      if (!q) return true;
      return (
        m.platform.toLowerCase().includes(q) ||
        m.investmentType.toLowerCase().includes(q) ||
        m.subTypeName.toLowerCase().includes(q) ||
        m.subTypeCategory.toLowerCase().includes(q) ||
        m.label.toLowerCase().includes(q)
      );
    });

    const dir = this.periodChangeSortDir === 'asc' ? 1 : -1;
    const column = this.periodChangeSortBy;
    return [...rows].sort((a, b) => {
      let cmp = 0;
      switch (column) {
        case 'holding':
          cmp = `${a.platform} ${a.label}`.localeCompare(`${b.platform} ${b.label}`, undefined, { sensitivity: 'base' });
          break;
        case 'previous':
          cmp = a.amountFrom - b.amountFrom;
          break;
        case 'current':
          cmp = a.amountTo - b.amountTo;
          break;
        case 'percent': {
          const ap = a.changePercent;
          const bp = b.changePercent;
          if (ap == null && bp == null) cmp = 0;
          else if (ap == null) cmp = 1;
          else if (bp == null) cmp = -1;
          else cmp = ap - bp;
          break;
        }
        case 'change':
          cmp = a.delta - b.delta;
          break;
        case 'units': {
          const au = a.tracksUnits && a.unitsDelta != null ? a.unitsDelta : null;
          const bu = b.tracksUnits && b.unitsDelta != null ? b.unitsDelta : null;
          if (au == null && bu == null) cmp = 0;
          else if (au == null) cmp = dir;
          else if (bu == null) cmp = -dir;
          else cmp = au - bu;
          break;
        }
        default:
          cmp = a.delta - b.delta;
          break;
      }
      if (cmp !== 0) return cmp * dir;
      // Stable tie-break: largest absolute change, then holding name.
      const abs = Math.abs(b.delta) - Math.abs(a.delta);
      if (abs !== 0) return abs;
      return a.label.localeCompare(b.label, undefined, { sensitivity: 'base' });
    });
  }

  get periodChangeGainTotal(): number {
    return this.periodChangeScopedMovers.filter((m) => m.delta > 0).reduce((s, m) => s + m.delta, 0);
  }

  get periodChangeLossTotal(): number {
    return this.periodChangeScopedMovers.filter((m) => m.delta < 0).reduce((s, m) => s + m.delta, 0);
  }

  get periodChangeGainCount(): number {
    return this.periodChangeScopedMovers.filter((m) => m.delta > 0).length;
  }

  get periodChangeLossCount(): number {
    return this.periodChangeScopedMovers.filter((m) => m.delta < 0).length;
  }

  toggleMoverHistory(mover: PeriodChangeMover) {
    if (this.expandedMoverId === mover.investmentId) {
      this.expandedMoverId = null;
      this.moverHistorySteps = [];
      this.moverHistoryError = '';
      this.moverHistoryLoading = false;
      return;
    }

    const detail = this.periodChangeDetail;
    if (!detail) return;
    this.expandedMoverId = mover.investmentId;
    this.moverHistoryLoading = true;
    this.moverHistoryError = '';
    this.moverHistorySteps = [];

    this.analyticsService.getInvestmentHistory(mover.investmentId).subscribe({
      next: (response) => {
        const rows = (response.data || [])
          .map((row: any) => ({
            date: this.normalizeDateKey(row.change_date) || '',
            amount: this.toNumber(row.amount),
            changeType: String(row.change_type || ''),
            notes: String(row.notes || '')
          }))
          .filter((row) => !!row.date)
          .sort((a, b) => a.date.localeCompare(b.date));

        const before = [...rows].reverse().find((row) => row.date <= detail.fromDate) || null;
        const inWindow = rows.filter((row) => row.date > detail.fromDate && row.date <= detail.toDate);
        const sequence = before ? [before, ...inWindow] : inWindow;

        this.moverHistorySteps = sequence.map((row, index) => {
          const prev = index > 0 ? sequence[index - 1].amount : null;
          return {
            date: row.date,
            dateLabel: this.formatDateLabel(row.date),
            amount: row.amount,
            prevAmount: prev,
            delta: prev == null ? null : row.amount - prev,
            changeType: row.changeType,
            notes: row.notes
          };
        });
        this.moverHistoryLoading = false;
      },
      error: () => {
        this.moverHistoryLoading = false;
        this.moverHistoryError = 'Could not load history for this holding.';
      }
    });
  }

  private openPeriodChangeDetail(detail: PeriodChangeDetail) {
    this.showPeriodChangeModal = true;
    this.periodChangeDetail = detail;
    this.periodChangeLoading = true;
    this.periodChangeError = '';
    this.periodChangeMovers = [];
    this.resetPeriodChangeFilters();
    this.periodChangeSortBy = 'change';
    this.periodChangeSortDir = 'desc';
    this.showBookkeepingCutovers = false;
    this.expandedMoverId = null;
    this.moverHistorySteps = [];
    this.moverHistoryError = '';

    this.analyticsService.getDelta(detail.fromDate, detail.toDate, this.getAnalyticsFilters()).subscribe({
      next: (response) => {
        this.periodChangeMovers = (response.data || []).map((row) => this.toPeriodChangeMover(row));
        this.periodChangeLoading = false;
      },
      error: () => {
        this.periodChangeLoading = false;
        this.periodChangeError = 'Failed to load holding changes for this period.';
      }
    });
  }

  private toPeriodChangeMover(row: DeltaRow): PeriodChangeMover {
    const amountFrom = this.toNumber(row.amount_from);
    const amountTo = this.toNumber(row.amount_to);
    const delta = this.toNumber(row.delta);
    const subTypeName = String(row.sub_type_name || '');
    const subTypeCategory = String(row.sub_type_category || '');
    const label = [subTypeName, subTypeCategory].filter(Boolean).join(' · ') || row.investment_type;
    const tracksUnits = row.investment_type === 'Mutual Fund' || row.investment_type === 'ETF';
    const unitsFrom = this.toUnits(row.units_from);
    const unitsTo = this.toUnits(row.units_to);
    const unitsKnown = unitsFrom != null && unitsTo != null;
    const unitsDelta = unitsKnown ? unitsTo - unitsFrom : null;
    const unitsChanged = unitsDelta != null && Math.abs(unitsDelta) > 0.00005;
    return {
      investmentId: Number(row.investment_id),
      platform: String(row.website_app_name || ''),
      investmentType: String(row.investment_type || ''),
      subTypeName,
      subTypeCategory,
      label,
      amountFrom,
      amountTo,
      delta,
      changePercent: amountFrom !== 0 ? (delta / amountFrom) * 100 : null,
      tracksUnits,
      unitsFrom,
      unitsTo,
      unitsDelta,
      unitsChanged,
      isBookkeeping: this.isBookkeepingCutoverHolding(subTypeName, subTypeCategory)
    };
  }

  private toUnits(value: number | string | null | undefined): number | null {
    if (value == null || value === '') return null;
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
  }

  formatSignedUnits(value: number): string {
    const abs = Math.abs(value).toLocaleString('en-IN', { maximumFractionDigits: 4 });
    if (value > 0) return `+${abs}`;
    if (value < 0) return `-${abs}`;
    return abs;
  }

  formatUnits(value: number): string {
    return value.toLocaleString('en-IN', { maximumFractionDigits: 4 });
  }

  unitsChangeTitle(mover: PeriodChangeMover): string {
    if (mover.unitsFrom == null || mover.unitsTo == null) return 'Units were not stored on these snapshots';
    const move = mover.unitsChanged ? this.formatSignedUnits(mover.unitsDelta || 0) : 'unchanged';
    return `Units ${this.formatUnits(mover.unitsFrom)} → ${this.formatUnits(mover.unitsTo)} (${move})`;
  }

  /**
   * Migrated platform lumps (Excel Legacy / Bank Reconstruct) were zeroed when
   * detailed per-folio tracking started. Those -100% rows are bookkeeping, not market loss.
   */
  private isBookkeepingCutoverHolding(subTypeName: string, subTypeCategory: string): boolean {
    const name = subTypeName.trim().toLowerCase();
    const category = subTypeCategory.trim().toLowerCase();
    if (name === 'excel legacy' || name === 'bank reconstruct') return true;
    return category === 'historical snapshot' && (name.includes('legacy') || name.includes('reconstruct'));
  }
}
