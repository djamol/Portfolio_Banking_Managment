import { Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';
import { getApiBaseUrl } from '../utils/api-url.util';

export type AnalyticsFilters = {
  from?: string;
  to?: string;
  platform?: string[];
  type?: string[];
  subType?: string[];
  category?: string[];
  minAmount?: number | null;
  maxAmount?: number | null;
  ignoreZero?: boolean;
  /** Include IGNORE_PLATFORM holdings (e.g. PLOT / Real Estate) in totals and series. */
  includeIgnored?: boolean;
  /** Force value-series mode: `none` = one portfolio total (needed when platforms are selected). */
  breakdown?: 'none' | 'platform' | 'type' | 'subType' | 'category';
};

function appendAnalyticsFilters(qs: URLSearchParams, filters: AnalyticsFilters = {}) {
  if (filters.from) qs.set('from', filters.from);
  if (filters.to) qs.set('to', filters.to);
  if (filters.platform?.length) qs.set('platform', filters.platform.join(','));
  if (filters.type?.length) qs.set('type', filters.type.join(','));
  if (filters.subType?.length) qs.set('subType', filters.subType.join(','));
  if (filters.category?.length) qs.set('category', filters.category.join(','));
  if (filters.minAmount !== null && filters.minAmount !== undefined && !Number.isNaN(filters.minAmount)) {
    qs.set('minAmount', String(filters.minAmount));
  }
  if (filters.maxAmount !== null && filters.maxAmount !== undefined && !Number.isNaN(filters.maxAmount)) {
    qs.set('maxAmount', String(filters.maxAmount));
  }
  if (filters.ignoreZero) qs.set('ignoreZero', 'true');
  if (filters.includeIgnored) qs.set('includeIgnored', 'true');
  if (filters.breakdown) qs.set('breakdown', filters.breakdown);
}

export type PortfolioValueSeriesPoint = {
  change_date: string;
  total_value: number | string;
  series_name?: string | null;
};

export type ValueSeriesResponse = {
  mode: 'total' | 'series';
  breakdown: string | null;
  rows: PortfolioValueSeriesPoint[];
};
export type AllocationLatestRow = { investment_type: string; value: number | string };
export type DeltaRow = {
  investment_id: number;
  website_app_name: string;
  investment_type: string;
  sub_type_name: string | null;
  sub_type_category: string | null;
  amount_to: number | string;
  amount_from: number | string;
  delta: number | string;
  units_to?: number | string | null;
  units_from?: number | string | null;
};
export type CashflowByMonthRow = { month: string; net_cashflow: number | string; outflow: number | string; inflow: number | string };
export type InsightsResponse = {
  latestDate: string | null;
  prevDate: string | null;
  daysSinceLatestSnapshot: number | null;
  portfolio: null | {
    latestValue: number | string;
    prevValue: number | string | null;
    changeAbs: number | string | null;
    changePct: number | string | null;
  };
  topHoldings: Array<{
    investment_id: number;
    website_app_name: string;
    investment_type: string;
    sub_type_name: string | null;
    sub_type_category: string | null;
    amount: number | string;
    pct_of_portfolio: number | string;
  }>;
};

@Injectable({
  providedIn: 'root'
})
export class AnalyticsService {
  private getApiUrl(): string {
    return getApiBaseUrl();
  }
  
  constructor(private http: HttpClient) {}

  getTotal(filters: AnalyticsFilters = {}): Observable<{ success: boolean; data: { total_amount: number; total_investments: number } }> {
    const qs = new URLSearchParams();
    appendAnalyticsFilters(qs, filters);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return this.http.get<{ success: boolean; data: { total_amount: number; total_investments: number } }>(`${this.getApiUrl()}/analytics/total${suffix}`);
  }

  getByType(): Observable<{ success: boolean; data: any[] }> {
    return this.http.get<{ success: boolean; data: any[] }>(`${this.getApiUrl()}/analytics/by-type`);
  }

  getByMonth(): Observable<{ success: boolean; data: any[] }> {
    return this.http.get<{ success: boolean; data: any[] }>(`${this.getApiUrl()}/analytics/by-month`);
  }

  getByYear(): Observable<{ success: boolean; data: any[] }> {
    return this.http.get<{ success: boolean; data: any[] }>(`${this.getApiUrl()}/analytics/by-year`);
  }

  getMonthlyChanges(): Observable<{ success: boolean; data: any[] }> {
    return this.http.get<{ success: boolean; data: any[] }>(`${this.getApiUrl()}/analytics/monthly-changes`);
  }

  getYearlyChanges(): Observable<{ success: boolean; data: any[] }> {
    return this.http.get<{ success: boolean; data: any[] }>(`${this.getApiUrl()}/analytics/yearly-changes`);
  }

  getByPlatform(): Observable<{ success: boolean; data: any[] }> {
    return this.http.get<{ success: boolean; data: any[] }>(`${this.getApiUrl()}/analytics/by-platform`);
  }

  getGrowth(): Observable<{ success: boolean; data: any[] }> {
    return this.http.get<{ success: boolean; data: any[] }>(`${this.getApiUrl()}/analytics/growth`);
  }

  getBySubTypeName(): Observable<{ success: boolean; data: any[] }> {
    return this.http.get<{ success: boolean; data: any[] }>(`${this.getApiUrl()}/analytics/by-sub-type-name`);
  }

  getBySubTypeCategory(): Observable<{ success: boolean; data: any[] }> {
    return this.http.get<{ success: boolean; data: any[] }>(`${this.getApiUrl()}/analytics/by-sub-type-category`);
  }

  getSummaryTable(): Observable<{ success: boolean; data: any[] }> {
    return this.http.get<{ success: boolean; data: any[] }>(`${this.getApiUrl()}/analytics/summary-table`);
  }

  getInvestmentHistory(id: number): Observable<{ success: boolean; data: any[] }> {
    return this.http.get<{ success: boolean; data: any[] }>(`${this.getApiUrl()}/analytics/investment-history/${id}`);
  }

  getValueSeries(): Observable<{ success: boolean; data: PortfolioValueSeriesPoint[] }> {
    return this.http.get<{ success: boolean; data: PortfolioValueSeriesPoint[] }>(`${this.getApiUrl()}/analytics/value-series`);
  }

  getFreshEntries(filters: AnalyticsFilters = {}): Observable<{ success: boolean; data: Array<{ month: string; fresh_amount: number | string; fresh_count: number | string }> }> {
    const qs = new URLSearchParams();
    appendAnalyticsFilters(qs, filters);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return this.http.get<{ success: boolean; data: Array<{ month: string; fresh_amount: number | string; fresh_count: number | string }> }>(
      `${this.getApiUrl()}/analytics/fresh-entries${suffix}`
    );
  }

  getValueSeriesFiltered(filters: AnalyticsFilters = {}): Observable<{ success: boolean; data: ValueSeriesResponse }> {
    const qs = new URLSearchParams();
    appendAnalyticsFilters(qs, filters);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return this.http.get<{ success: boolean; data: ValueSeriesResponse }>(`${this.getApiUrl()}/analytics/value-series${suffix}`);
  }

  getAllocationLatest(): Observable<{ success: boolean; data: AllocationLatestRow[] }> {
    return this.http.get<{ success: boolean; data: AllocationLatestRow[] }>(`${this.getApiUrl()}/analytics/allocation-latest`);
  }

  getAllocationLatestFiltered(filters: AnalyticsFilters = {}): Observable<{ success: boolean; data: AllocationLatestRow[] }> {
    const qs = new URLSearchParams();
    appendAnalyticsFilters(qs, filters);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return this.http.get<{ success: boolean; data: AllocationLatestRow[] }>(`${this.getApiUrl()}/analytics/allocation-latest${suffix}`);
  }

  getDelta(
    from: string,
    to: string,
    filters: AnalyticsFilters = {}
  ): Observable<{ success: boolean; meta: { from: string; to: string }; data: DeltaRow[] }> {
    const qs = new URLSearchParams();
    // Period bounds win over any advanced from/to on the filter object.
    appendAnalyticsFilters(qs, { ...filters, from: undefined, to: undefined });
    qs.set('from', from);
    qs.set('to', to);
    return this.http.get<{ success: boolean; meta: { from: string; to: string }; data: DeltaRow[] }>(
      `${this.getApiUrl()}/analytics/delta?${qs.toString()}`
    );
  }

  getCashflowsByMonth(filters: AnalyticsFilters = {}): Observable<{ success: boolean; data: CashflowByMonthRow[] }> {
    const qs = new URLSearchParams();
    appendAnalyticsFilters(qs, filters);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return this.http.get<{ success: boolean; data: CashflowByMonthRow[] }>(`${this.getApiUrl()}/analytics/cashflows-by-month${suffix}`);
  }

  getInsights(filters: AnalyticsFilters = {}): Observable<{ success: boolean; data: InsightsResponse }> {
    const qs = new URLSearchParams();
    appendAnalyticsFilters(qs, filters);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return this.http.get<{ success: boolean; data: InsightsResponse }>(`${this.getApiUrl()}/analytics/insights${suffix}`);
  }
}