import { Component, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { firstValueFrom } from 'rxjs';
import { InvestmentService } from '../../services/investment.service';
import { MutualFundScheme, MutualFundService } from '../../services/mutual-fund.service';
import { CategoryService, SubTypeName, Category } from '../../services/category.service';
import { FdImportService, FdStatementDeposit, FdStatementPreview } from '../../services/fd-import.service';
import { PayoutFrequency } from '../../services/fd-analytics.service';
import { ACTIVE_PORTFOLIO_KEY, PortfolioService, WorkspacePortfolio } from '../../services/portfolio.service';
import { INVESTMENT_TYPES } from '../../constants/investment-types.constants';
import { formatIndianFull } from '../../utils/indian-number.util';

@Component({
  selector: 'app-import-data',
  templateUrl: './import-data.component.html',
  styleUrls: ['./import-data.component.css'],
  standalone: false
})
export class ImportDataComponent implements OnInit {
  portfolios: WorkspacePortfolio[] = [];
  portfolioId: number | null = null;
  platforms: string[] = [];
  platformChoice = '';
  customPlatform = '';
  investmentType = '';
  selectedFile: File | null = null;
  uploadProgress = 0;
  isUploading = false;
  message = '';
  messageType: 'success' | 'error' | 'info' = 'info';
  parsedData: any[] = [];
  originalRecordCount = 0; // Track original count
  showPreview = false;
  previewData: any[] = [];
  existingAMCs: Set<string> = new Set();
  existingSchemeCategories: Set<string> = new Set();
  hasNewAMC = false; // Flag to indicate if there are new AMCs
  hasNewScheme = false; // Flag to indicate if there are new schemes
  previewSearch = '';
  previewFilter: 'all' | 'new' | 'update' | 'unchanged' | 'newLookup' | 'missing' = 'all';
  previewSortColumn = '';
  previewSortDir: 'asc' | 'desc' = 'asc';
  readonly investmentTypes = INVESTMENT_TYPES;
  editingMissing: any = null;
  missingEdit: {
    website_app_name: string;
    investment_type: string;
    sub_type_name: string;
    sub_type_category: string;
    units: number | null;
    nav_price: number | null;
    avg_buy_price: number | null;
    invested_amount: number | null;
    profit_loss: number | null;
    amount: number | null;
    investment_date: string;
    notes: string;
  } | null = null;
  savingMissingEdit = false;
  
  // Optional date selection
  useCustomDate = false;
  customDate: string = new Date().toISOString().split('T')[0]; // Default to today's date
  csvPortfolioDate: string | null = null;
  mfSearchQueries: { [key: string]: string } = {};
  mfSearchResults: { [key: string]: MutualFundScheme[] } = {};
  private mfSearchTimers: { [key: string]: ReturnType<typeof setTimeout> } = {};

  /** Selected platform, or the typed name when Custom is chosen. */
  get platform(): string {
    if (this.platformChoice === '__custom__') return this.customPlatform.trim();
    return (this.platformChoice || '').trim();
  }

  get supportsCsvImport(): boolean {
    return this.investmentType === 'Mutual Fund' || this.investmentType === 'ETF' || this.investmentType === 'Stock';
  }

  // --- Deposit (FD / Bond / PPF / EPF) statement import ---
  readonly depositTypes = ['FD', 'Bond', 'PPF', 'EPF'];
  readonly payoutFrequencies: PayoutFrequency[] = ['at-maturity', 'monthly', 'quarterly', 'half-yearly', 'yearly'];
  fdSubTypeName = 'Bank FD';
  fdPayoutFrequency: PayoutFrequency = 'quarterly';
  fdCompounding = 'quarterly';
  fdPassword = '';
  fdPreview: FdStatementPreview | null = null;
  fdSearch = '';

  get supportsFdImport(): boolean {
    return this.depositTypes.includes(this.investmentType);
  }

  get fdDeposits(): FdStatementDeposit[] {
    const rows = this.fdPreview?.deposits || [];
    const term = this.fdSearch.trim().toLowerCase();
    if (!term) return rows;
    return rows.filter((row) =>
      [row.account_no, row.branch, row.maturity_date, row.status]
        .filter(Boolean)
        .some((field) => String(field).toLowerCase().includes(term)));
  }

  get fdSelectedCount(): number {
    return (this.fdPreview?.deposits || []).filter((row) => row.selected).length;
  }

  get fdSelectedPrincipal(): number {
    return (this.fdPreview?.deposits || [])
      .filter((row) => row.selected)
      .reduce((sum, row) => sum + (row.principal || 0), 0);
  }

  fdStatusCount(status: FdStatementDeposit['status']): number {
    return (this.fdPreview?.deposits || []).filter((row) => row.status === status).length;
  }

  selectAllFd(selected: boolean) {
    (this.fdPreview?.deposits || []).forEach((row) => { row.selected = selected; });
  }

  /** Effective payout shown per row: cumulative deposits ignore the bulk default. */
  fdEffectivePayout(row: FdStatementDeposit): string {
    return row.payout_frequency || (row.cumulative ? 'at-maturity' : this.fdPayoutFrequency);
  }

  async previewFdImport() {
    if (!this.selectedFile) {
      this.showMessage('Please select an FD statement file.', 'error');
      return;
    }
    this.isUploading = true;
    this.message = 'Reading FD statement...';
    this.messageType = 'info';
    try {
      const preview = await this.usingSelectedPortfolio(() =>
        firstValueFrom(this.fdImportService.preview(this.selectedFile!, this.fdPassword, this.portfolioId)));
      preview.deposits.forEach((row) => { row.selected = row.status !== 'unchanged'; });
      this.fdPreview = preview;
      if (!this.platform && preview.bank) this.applyDetectedPlatform(preview.bank);
      const skipNote = preview.skipped ? ` ${preview.skipped} non-deposit row(s) ignored.` : '';
      this.showMessage(`Found ${preview.count} deposit(s) totalling ${this.formatCurrency(preview.total_principal)}.${skipNote}`, 'success');
    } catch (error: any) {
      this.fdPreview = null;
      this.showMessage('Could not read the statement: ' + (error?.error?.error || error?.message || error), 'error');
    } finally {
      this.isUploading = false;
    }
  }

  async importFdData() {
    if (!this.portfolioId) {
      this.showMessage('Please select a portfolio.', 'error');
      return;
    }
    if (!this.platform) {
      this.showMessage('Please select a platform, or choose Custom and enter a new name.', 'error');
      return;
    }
    const deposits = (this.fdPreview?.deposits || []).filter((row) => row.selected);
    if (!deposits.length) {
      this.showMessage('No rows selected. Check at least one deposit to import.', 'error');
      return;
    }

    this.isUploading = true;
    this.message = `Importing ${deposits.length} deposit(s)...`;
    this.messageType = 'info';
    try {
      const result = await this.usingSelectedPortfolio(() => firstValueFrom(this.fdImportService.import({
        platform: this.platform,
        investment_type: this.investmentType,
        sub_type_name: this.fdSubTypeName,
        payout_frequency: this.fdPayoutFrequency,
        compounding: this.fdCompounding,
        portfolio_id: this.portfolioId,
        deposits
      })));
      const errorNote = result.errors.length ? ` ${result.errors.length} row(s) failed.` : '';
      this.showMessage(`${result.imported} added, ${result.updated} updated.${errorNote}`, result.errors.length ? 'info' : 'success');
      this.fdPreview = null;
      this.selectedFile = null;
      this.fdPassword = '';
    } catch (error: any) {
      this.showMessage('Import failed: ' + (error?.error?.error || error?.message || error), 'error');
    } finally {
      this.isUploading = false;
    }
  }

  formatCurrency(value: number | null | undefined): string {
    if (value === null || value === undefined || !Number.isFinite(Number(value))) return '—';
    return `₹${Number(value).toLocaleString('en-IN', { maximumFractionDigits: 0 })}`;
  }
  
  // Method to reset custom date to today when checkbox is toggled
  resetCustomDate() {
    this.customDate = new Date().toISOString().split('T')[0];
  }

  // Comprehensive list of AMC names - Order matters: longer names first
  private amcs = [
    // Longest names first
    'Aditya Birla Sun Life', 
    'Bandhan Mutual Fund',
    'Bank of India', 
    'ICICI Prudential',
    'ICICI Pru',
    'Kotak Mahindra', 
    'Mirae Asset', 
    'Nippon India', 
    'Franklin Templeton', 
    'Canara Robeco',
    'JM Financial', 
    'Motilal Oswal', 
    'Parag Parikh',
    'BOI AXA', 
    'BNP Paribas', 
    'SBI Life',
    'Jio BlackRock',
    'JioBlackRock',
    'DSP BlackRock',
    
    // Medium length names
    'Aditya Birla',
    'Axis',
    'DSP',
    'Edelweiss',
    'HDFC', 
    'SBI', 
    'Tata',
    'UTI',
    'Quant',
    'Baroda', 
    'Navi', 
    'PGIM India', 
    'Invesco', 
    'ITI',
    'Sundaram',
    'IIFL', 
    'L&T',
    'WhiteOak Capital',
    'Bandhan MF',
    'Bandhan',
    'HSBC', 
    'ICICI', 
    'Nippon', 
    'Shriram',
    'IDFC', 
    'Mirae', 
    'LIC',
    'Kotak', 
    'Aditya', 
    'Birla', 
    'Sun Life', 
    'AXA', 
    'Bajaj',
    'Mahindra',
    'BlackRock', 
    'Templeton', 
    
    // Short names - these should be last to avoid false positives
    'Taurus', 
    'Principal', 
    'Union',
    'Quantum', 
    'Quantified',
    'Motilal', // This is kept but will only match if "Motilal Oswal" doesn't match first
    'JM' // This is kept but will only match if "JM Financial" doesn't match first
  ];

  constructor(
    private investmentService: InvestmentService,
    private categoryService: CategoryService,
    private mutualFundService: MutualFundService,
    private fdImportService: FdImportService,
    private portfolioService: PortfolioService
  ) {}

  async ngOnInit() {
    try {
      const context = await firstValueFrom(this.portfolioService.loadContext());
      this.portfolios = context?.data?.portfolios || [];
      const active = this.portfolioService.activeId;
      const preferred = active !== 'all' ? Number(active) : context?.data?.writePortfolioId;
      this.portfolioId = this.portfolios.some((item) => item.id === preferred)
        ? (preferred ?? null)
        : (this.portfolios[0]?.id ?? null);
    } catch (error) {
      console.error('Error loading portfolios:', error);
    }
    await this.loadExistingData();
  }

  onPortfolioChange() {
    this.fdPreview = null;
    this.resetPreviewState();
    void this.loadExistingData();
  }

  /** Point API calls at the portfolio chosen on this form, then restore the nav selection. */
  private async usingSelectedPortfolio<T>(work: () => Promise<T>): Promise<T> {
    if (!this.portfolioId) return work();
    const previous = localStorage.getItem(ACTIVE_PORTFOLIO_KEY);
    localStorage.setItem(ACTIVE_PORTFOLIO_KEY, String(this.portfolioId));
    try {
      return await work();
    } finally {
      if (previous == null) localStorage.removeItem(ACTIVE_PORTFOLIO_KEY);
      else localStorage.setItem(ACTIVE_PORTFOLIO_KEY, previous);
    }
  }

  private applyDetectedPlatform(name: string) {
    const trimmed = (name || '').trim();
    if (!trimmed) return;
    const match = this.platforms.find((item) => item.toLowerCase() === trimmed.toLowerCase());
    if (match) {
      this.platformChoice = match;
      this.customPlatform = '';
    } else {
      this.platformChoice = '__custom__';
      this.customPlatform = trimmed;
    }
  }

  async loadExistingData() {
    try {
      const existingInvestments = await this.usingSelectedPortfolio(() =>
        this.investmentService.getAll().toPromise());
      const names = new Set<string>();
      this.existingAMCs = new Set();
      this.existingSchemeCategories = new Set();
      if (existingInvestments) {
        existingInvestments.forEach(investment => {
          if (investment.website_app_name) names.add(investment.website_app_name);
          if (investment.sub_type_name) {
            this.existingAMCs.add(investment.sub_type_name);
          }
          if (investment.sub_type_category) {
            this.existingSchemeCategories.add(investment.sub_type_category);
          }
        });
      }
      this.platforms = [...names].sort((a, b) => a.localeCompare(b));
      if (this.platformChoice && this.platformChoice !== '__custom__' && !this.platforms.includes(this.platformChoice)) {
        this.platformChoice = '';
      }
    } catch (error) {
      console.error('Error loading existing data:', error);
    }
  }

  onFileSelected(event: any) {
    const file = event.target.files[0];
    if (file) {
      this.selectedFile = file;
      this.message = `Selected file: ${file.name}`;
      this.messageType = 'info';
      this.fdPreview = null;
      this.resetPreviewState();
    }
  }

  async previewDataImport() {
    if (!this.selectedFile) {
      this.showMessage('Please select a file to import.', 'error');
      return;
    }

    if (!this.portfolioId) {
      this.showMessage('Please select a portfolio.', 'error');
      return;
    }

    if (!this.platform.trim()) {
      this.showMessage('Please select a platform, or choose Custom and enter a new name.', 'error');
      return;
    }

    if (!this.supportsCsvImport) {
      this.showMessage('Currently only Mutual Fund, ETF, and Stock CSV imports are supported.', 'error');
      return;
    }

    this.message = 'Processing file for preview...';
    this.messageType = 'info';

    try {
      const text = await this.readFileAsText(this.selectedFile);
      this.parseCSV(text);
      
      // Store original count before aggregation
      this.originalRecordCount = this.parsedData.length;
      
      if (this.parsedData.length > 0) {
        const [existingInvestments, existingCategoriesResp] = await this.usingSelectedPortfolio(() => Promise.all([
          this.investmentService.getAll().toPromise(),
          this.categoryService.getCategories(this.investmentType).toPromise()
        ]));
        const typeAmcs = new Set<string>();
        const typeSchemes = new Set<string>();
        existingInvestments
          ?.filter(inv => inv.investment_type === this.investmentType)
          .forEach(inv => {
            if (inv.sub_type_name) typeAmcs.add(inv.sub_type_name);
            if (inv.sub_type_category) typeSchemes.add(inv.sub_type_category);
          });
        existingCategoriesResp?.data?.forEach(cat => {
          if (cat.category) typeSchemes.add(cat.category);
        });

        // Prefer existing category without trailing "Fund" (e.g. FoF) before aggregating
        for (const record of this.parsedData) {
          record.subTypeCategory = this.resolveCategoryForImport(
            record.subTypeCategory,
            typeSchemes
          );
        }

        // Aggregate duplicate records (same platform, AMC, and scheme name)
        this.parsedData = this.aggregateDuplicateRecords(this.parsedData);

        // Prepare preview data
        this.previewData = this.parsedData.map(record => {
          const matches = (existingInvestments || []).filter(inv => this.investmentMatchesRecord(inv, record));
          const previousValue = matches.reduce((total, inv) => total + (Number(inv.amount) || 0), 0);
          const newValue = Number(record.presentValue) || 0;
          const change = newValue - previousValue;
          // Inherit scheme code only from name matches — never from AMC+category-only hits
          // (those can be a different fund wrongly sharing a generic category like Mid Cap Fund).
          if (!record.mutualFundSchemeCode) {
            const normalize = (value: any) => String(value || '').trim().replace(/\s+/g, ' ').toLowerCase();
            const recordName = normalize(record.originalSchemeName || record.schemeName);
            const nameMatch = matches.find(inv => {
              const invName = normalize(inv.mutual_fund_scheme_name);
              return !!inv.mutual_fund_scheme_code && !!invName && !!recordName && invName === recordName;
            });
            record.mutualFundSchemeCode = nameMatch?.mutual_fund_scheme_code || '';
          }
          return {
            key: this.getRecordKey(record.subTypeName, record.subTypeCategory),
            folioNo: record.folioNo,
            originalSchemeName: record.originalSchemeName || record.schemeName,
            extractedAMC: record.subTypeName,
            extractedScheme: record.subTypeCategory,
            presentValue: newValue,
            units: record.units,
            navPrice: record.navPrice,
            investedAmount: record.investedAmount,
            profitLoss: record.profitLoss,
            newValue,
            previousValue,
            change,
            mutualFundSchemeCode: record.mutualFundSchemeCode,
            status: this.getRowStatus(previousValue, newValue),
            selected: true,
            isNewAMC: !typeAmcs.has(record.subTypeName),
            isNewScheme: !this.categoryExistsInSet(typeSchemes, record.subTypeCategory)
          };
        });

        this.appendMissingHoldings(existingInvestments);
        this.resetPreviewControls();

        // Set flags for new indicators in headers
        this.hasNewAMC = this.previewData.some(record => record.isNewAMC);
        this.hasNewScheme = this.previewData.some(record => record.isNewScheme);
        
        this.showPreview = true;
        const missingCount = this.previewData.filter(row => row.missingFromFile).length;
        const missingNote = missingCount
          ? ` ${missingCount} database holding${missingCount === 1 ? '' : 's'} with a value ${missingCount === 1 ? 'is' : 'are'} not in this file.`
          : '';
        this.message = `Preview ready. ${this.parsedData.length} unique records found (${this.originalRecordCount} total entries in file).${missingNote} Uncheck rows to skip them on import.`;
        this.messageType = 'info';
      } else {
        this.showMessage('No valid investment records found in the file.', 'error');
      }
    } catch (error) {
      console.error('Error processing file for preview:', error);
      this.showMessage('Error processing file: ' + (error as Error).message, 'error');
    }
  }

  // Aggregate duplicate records by combining their present values
  private aggregateDuplicateRecords(records: any[]): any[] {
    const aggregatedMap = new Map<string, any>();
    
    for (const record of records) {
      // Create a key based on platform, AMC, and scheme name (what makes it a "duplicate")
      const key = `${this.platform}_${record.subTypeName}_${record.subTypeCategory}`;
      
      if (aggregatedMap.has(key)) {
        // If key exists, aggregate the present value
        const existingRecord = aggregatedMap.get(key);
        existingRecord.presentValue += record.presentValue;
        if (record.units != null) {
          existingRecord.units = this.roundUnits((existingRecord.units || 0) + record.units);
        }
        if (record.investedAmount != null) {
          existingRecord.investedAmount = (existingRecord.investedAmount || 0) + record.investedAmount;
        }
        if (record.profitLoss != null) {
          existingRecord.profitLoss = (existingRecord.profitLoss || 0) + record.profitLoss;
        }
        // Recompute derived NAV/avg buy price after combining units/amounts
        existingRecord.navPrice = existingRecord.units
          ? existingRecord.presentValue / existingRecord.units
          : (record.navPrice ?? existingRecord.navPrice);
        existingRecord.avgBuyPrice = (existingRecord.investedAmount && existingRecord.units)
          ? existingRecord.investedAmount / existingRecord.units
          : existingRecord.avgBuyPrice;
        // Update folio no to show multiple folios if needed
        if (record.folioNo && existingRecord.folioNo !== record.folioNo) {
          existingRecord.folioNo = `${existingRecord.folioNo},${record.folioNo}`;
        }
        // Keep track of how many records were combined
        existingRecord.count = (existingRecord.count || 1) + 1;
      } else {
        // If key doesn't exist, add the record as-is
        aggregatedMap.set(key, { ...record, count: 1 });
      }
    }
    
    // Convert map back to array
    return Array.from(aggregatedMap.values());
  }

  async importData() {
    if (!this.selectedFile) {
      this.showMessage('Please select a file to import.', 'error');
      return;
    }

    if (!this.portfolioId) {
      this.showMessage('Please select a portfolio.', 'error');
      return;
    }

    if (!this.platform.trim()) {
      this.showMessage('Please select a platform, or choose Custom and enter a new name.', 'error');
      return;
    }

    if (!this.supportsCsvImport) {
      this.showMessage('Currently only Mutual Fund, ETF, and Stock CSV imports are supported.', 'error');
      return;
    }

    if (this.parsedData.length === 0) {
      this.showMessage('No data to import. Please process the file first.', 'error');
      return;
    }

    const recordsToImport = this.getSelectedParsedRecords();
    if (recordsToImport.length === 0) {
      this.showMessage('No rows selected. Check at least one preview row to import.', 'error');
      return;
    }

    this.isUploading = true;
    this.uploadProgress = 0;

    try {
      await this.usingSelectedPortfolio(async () => {
        await this.processParsedData(recordsToImport);
      });
      await this.loadExistingData();
      const skipped = this.parsedData.length - recordsToImport.length;
      const skipNote = skipped > 0 ? ` ${skipped} unselected row${skipped === 1 ? '' : 's'} skipped.` : '';
      this.showMessage(`${recordsToImport.length} unique record${recordsToImport.length === 1 ? '' : 's'} processed successfully (${this.originalRecordCount} total entries in file).${skipNote}`, 'success');
      // Reset after successful import
      this.resetForm();
    } catch (error) {
      console.error('Error importing data:', error);
      this.showMessage('Error importing data: ' + (error as Error).message, 'error');
    } finally {
      this.isUploading = false;
    }
  }

  private resetForm() {
    this.platformChoice = '';
    this.customPlatform = '';
    this.selectedFile = null;
    this.parsedData = [];
    this.originalRecordCount = 0;
    this.previewData = [];
    this.showPreview = false;
    this.resetPreviewControls();
    this.uploadProgress = 0;
    this.isUploading = false;
    this.message = '';
    this.hasNewAMC = false;
    this.hasNewScheme = false;
    this.csvPortfolioDate = null;
    this.editingMissing = null;
    this.missingEdit = null;
    this.savingMissingEdit = false;
    this.mfSearchQueries = {};
    this.mfSearchResults = {};
    Object.values(this.mfSearchTimers).forEach(timer => clearTimeout(timer));
    this.mfSearchTimers = {};
  }

  private getInvestmentDate(): string {
    if (this.useCustomDate) {
      return this.customDate;
    }
    return this.csvPortfolioDate || new Date().toISOString().split('T')[0];
  }

  private readFileAsText(file: File): Promise<string> {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = (e) => resolve((e.target?.result as string) || '');
      reader.onerror = (e) => reject(new Error('Error reading file'));
      reader.readAsText(file);
    });
  }

  private parseCSV(csvText: string) {
    const lines = csvText.split('\n');
    this.parsedData = [];
    this.csvPortfolioDate = null;

    const firstLine = lines[0]?.trim().toLowerCase() || '';
    const lowerText = csvText.toLowerCase();
    const isDhanEqFile = firstLine.startsWith('eq,');
    const isDhanEtfFile = firstLine.startsWith('etf,');
    const hasScripColumns = lowerText.includes('scrip name') && lowerText.includes('avg. buy rate');
    const isDhanEtfFormat = isDhanEtfFile || (!isDhanEqFile && hasScripColumns);

    if (this.investmentType === 'Stock') {
      if (isDhanEtfFile) {
        this.showMessage('This file is a Dhan ETF export. Select investment type ETF.', 'error');
        return;
      }
      if (isDhanEqFile || (hasScripColumns && lowerText.includes('quantity') && lowerText.includes('ltp'))) {
        this.parseDhanScripFormat(lines, 'stock');
      } else {
        this.showMessage('Unsupported stock CSV. Upload a Dhan equity portfolio export (the first line starts with EQ).', 'error');
      }
      return;
    }

    if (this.investmentType === 'ETF') {
      if (isDhanEqFile) {
        this.showMessage('This file is a Dhan equity export. Select investment type Stock.', 'error');
        return;
      }
      if (isDhanEtfFormat) {
        this.parseDhanScripFormat(lines, 'etf');
      } else {
        this.showMessage('Unsupported ETF CSV format. Please upload a Dhan ETF portfolio export.', 'error');
      }
      return;
    }

    const isDhanMfPortfolioFormat = firstLine.startsWith('mf,');

    const isMfPortfolioFormat = !isDhanMfPortfolioFormat &&
      lowerText.includes('fund') &&
      lowerText.includes('scheme') &&
      lowerText.includes('value at cost');

    const isDhanAppFormat = !isDhanEtfFormat && !isDhanEqFile && !isDhanMfPortfolioFormat &&
      lowerText.includes('name') &&
      lowerText.includes('current value') &&
      lowerText.includes('nav') &&
      !lowerText.includes('folio no');

    if (isDhanMfPortfolioFormat || isDhanAppFormat) {
      this.parseDhanAppFormat(lines);
    } else if (isMfPortfolioFormat) {
      this.parseMfPortfolioFormat(lines);
    } else {
      this.parseOriginalFormat(lines);
    }
  }

  private extractDhanPortfolioDate(lines: string[]): string | null {
    const firstLine = lines[0]?.trim();
    if (!firstLine) return null;

    const match = firstLine.match(/For\s+(\d{2})-(\d{2})-(\d{4})/i);
    if (match) {
      return `${match[3]}-${match[2]}-${match[1]}`;
    }
    return null;
  }

  /** Dhan equity (EQ) and ETF portfolio exports share the scrip-name column layout. */
  private parseDhanScripFormat(lines: string[], kind: 'stock' | 'etf') {
    this.csvPortfolioDate = this.extractDhanPortfolioDate(lines);

    let headerIndex = -1;
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();
      if (line.toLowerCase().includes('scrip name') && line.toLowerCase().includes('current value')) {
        headerIndex = i;
        break;
      }
    }

    if (headerIndex === -1) {
      this.showMessage(
        kind === 'stock'
          ? 'Could not find the expected stock header row in the CSV.'
          : 'Could not find the expected ETF header row in the CSV.',
        'error'
      );
      return;
    }

    const headers = this.parseCSVLine(lines[headerIndex]);
    const scripNameColIndex = headers.findIndex(h => h.toLowerCase().includes('scrip name'));
    const currentValueColIndex = headers.findIndex(h => h.toLowerCase().includes('current value'));
    const quantityColIndex = headers.findIndex(h => h.toLowerCase().includes('quantity'));
    const avgBuyRateColIndex = headers.findIndex(h => h.toLowerCase().includes('avg. buy rate') || h.toLowerCase().includes('avg buy rate'));
    const buyValueColIndex = headers.findIndex(h => h.toLowerCase().includes('buy value'));
    const ltpColIndex = headers.findIndex(h => h.toLowerCase().trim() === 'ltp');
    const plColIndex = headers.findIndex(h => {
      const name = h.toLowerCase().trim();
      return name.startsWith('p&l') && !name.includes('%');
    });

    for (let i = headerIndex + 1; i < lines.length; i++) {
      const line = lines[i].trim();
      if (!line) continue;
      if (line.toLowerCase().startsWith('investment,') || line.toLowerCase().startsWith('note')) continue;

      const fields = this.parseCSVLine(line);
      if (fields.length <= Math.max(scripNameColIndex, currentValueColIndex)) continue;

      const scripName = fields[scripNameColIndex]?.trim();
      const currentValue = fields[currentValueColIndex]?.trim();
      if (!scripName || !currentValue) continue;

      const currentValueNum = parseFloat(currentValue.replace(/,/g, ''));
      if (isNaN(currentValueNum) || currentValueNum <= 0) continue;

      const quantityNum = quantityColIndex >= 0 ? this.parseNumericField(fields[quantityColIndex]) : null;
      const avgBuyRateNum = avgBuyRateColIndex >= 0 ? this.parseNumericField(fields[avgBuyRateColIndex]) : null;
      const buyValueNum = buyValueColIndex >= 0 ? this.parseNumericField(fields[buyValueColIndex]) : null;
      const ltpNum = ltpColIndex >= 0 ? this.parseNumericField(fields[ltpColIndex]) : null;
      const profitLossNum = plColIndex >= 0
        ? this.parseNumericField(fields[plColIndex])
        : (buyValueNum != null ? currentValueNum - buyValueNum : null);

      let subTypeName: string;
      let subTypeCategory: string;
      if (kind === 'stock') {
        subTypeName = 'Individual Stock';
        subTypeCategory = scripName;
      } else {
        const { amcName, schemeNameWithoutAMC } = this.extractAMCAndScheme(scripName, true);
        subTypeName = amcName || 'Unknown Issuer';
        subTypeCategory = schemeNameWithoutAMC || scripName;
      }

      this.parsedData.push({
        folioNo: '',
        originalSchemeName: scripName,
        schemeName: scripName,
        presentValue: currentValueNum,
        subTypeName,
        subTypeCategory,
        units: quantityNum,
        avgBuyPrice: avgBuyRateNum,
        investedAmount: buyValueNum,
        profitLoss: profitLossNum,
        navPrice: ltpNum ?? (quantityNum ? currentValueNum / quantityNum : null)
      });
    }
  }

  private findDhanMfHeaderIndex(lines: string[]): number {
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();
      if (!line) continue;

      const headers = this.parseCSVLine(line);
      const lowerHeaders = headers.map(h => h.toLowerCase().trim());

      if (
        lowerHeaders.includes('name') &&
        lowerHeaders.includes('units') &&
        lowerHeaders.includes('nav') &&
        lowerHeaders.some(h => h.includes('current value'))
      ) {
        return i;
      }
    }
    return -1;
  }

  private parseDhanAppFormat(lines: string[]) {
    if (lines[0]?.trim().toLowerCase().startsWith('mf,')) {
      this.csvPortfolioDate = this.extractDhanPortfolioDate(lines);
    }

    const headerIndex = this.findDhanMfHeaderIndex(lines);
    if (headerIndex === -1) {
      this.showMessage('Could not find the expected Dhan MF header row in the CSV.', 'error');
      return;
    }

    const headers = this.parseCSVLine(lines[headerIndex]);
    
    // Identify column indices
    const nameColIndex = headers.findIndex(h => h.toLowerCase().trim() === 'name');
    const currentValueColIndex = headers.findIndex(h => h.toLowerCase().includes('current value'));
    const navColIndex = headers.findIndex(h => h.toLowerCase().trim() === 'nav');
    const investmentColIndex = headers.findIndex(h => h.toLowerCase().includes('investment'));
    const plColIndex = headers.findIndex(h => h.toLowerCase().includes('p&l') && !h.toLowerCase().includes('%'));
    const unitsColIndex = headers.findIndex(h => h.toLowerCase().trim() === 'units');
    
    // Parse data rows starting after header
    for (let i = headerIndex + 1; i < lines.length; i++) {
      const line = lines[i].trim();
      if (!line) continue;
      if (line.toLowerCase().startsWith('investment,') || line.toLowerCase().startsWith('note')) continue;

      const fields = this.parseCSVLine(line);
      
      // Check if we have enough fields and the required fields exist
      if (fields.length > Math.max(nameColIndex, currentValueColIndex) &&
          fields[nameColIndex] && 
          fields[currentValueColIndex]) {
        
        const schemeName = fields[nameColIndex]?.trim();
        const currentValue = fields[currentValueColIndex]?.trim();
        const navValue = navColIndex >= 0 ? fields[navColIndex]?.trim() : '';
        const investmentValue = investmentColIndex >= 0 ? fields[investmentColIndex]?.trim() : '';
        const plValue = plColIndex >= 0 ? fields[plColIndex]?.trim() : '';
        const unitsValue = unitsColIndex >= 0 ? fields[unitsColIndex]?.trim() : '';

        // Skip if current value is not a number or if scheme name is empty
        if (!schemeName || !currentValue) {
          continue;
        }

        // Remove commas and convert to number for currentValue
        const currentValueNum = parseFloat(currentValue.replace(/,/g, ''));
        
        // Skip if current value is not a valid number
        if (isNaN(currentValueNum) || currentValueNum <= 0) {
          continue;
        }

        const unitsNum = this.parseNumericField(unitsValue);
        const navNum = this.parseNumericField(navValue);
        const investedAmountNum = this.parseNumericField(investmentValue);
        const profitLossNum = this.parseNumericField(plValue);

        // Clean up the scheme name to extract AMC and actual scheme name
        const { amcName, schemeNameWithoutAMC } = this.extractAMCAndScheme(schemeName);

        this.parsedData.push({
          folioNo: '', // No folio number in this format
          originalSchemeName: schemeName,
          schemeName: schemeName,
          presentValue: currentValueNum,
          subTypeName: amcName || 'Unknown AMC', // Use extracted AMC or default
          subTypeCategory: schemeNameWithoutAMC || 'Uncategorized', // Use extracted scheme name or default
          units: unitsNum,
          navPrice: navNum ?? (unitsNum ? currentValueNum / unitsNum : null),
          investedAmount: investedAmountNum,
          profitLoss: profitLossNum,
          avgBuyPrice: (investedAmountNum && unitsNum) ? investedAmountNum / unitsNum : null
        });
      }
    }
  }

  private parseMfPortfolioFormat(lines: string[]) {
    // Find the header line (first line typically contains the headers)
    const headerLine = lines[0];
    const headers = this.parseCSVLine(headerLine);
    
    // Identify column indices
    const fundColIndex = headers.findIndex(h => h.toLowerCase().includes('fund'));
    const schemeColIndex = headers.findIndex(h => h.toLowerCase().includes('scheme'));
    const valueAtCostColIndex = headers.findIndex(h => h.toLowerCase().includes('value at cost'));
    const profitLossColIndex = headers.findIndex(h => h.toLowerCase().includes('profit/ loss'));
    const categoryColIndex = headers.findIndex(h => h.toLowerCase().includes('category'));
    const subCategoryColIndex = headers.findIndex(h => h.toLowerCase().includes('sub category'));
    const unitsHeldColIndex = headers.findIndex(h => h.toLowerCase().includes('units held'));
    const avgCostPriceColIndex = headers.findIndex(h => h.toLowerCase().includes('average cost price'));
    const lastRecordedNavColIndex = headers.findIndex(h => h.toLowerCase().includes('last recorded nav') && !h.toLowerCase().includes('on'));
    
    // Parse data rows starting from line 1 (skip header)
    for (let i = 1; i < lines.length; i++) {
      const line = lines[i].trim();
      if (!line) continue;

      const fields = this.parseCSVLine(line);
      
      // Check if we have enough fields and the required fields exist
      if (fields.length > Math.max(fundColIndex, schemeColIndex, valueAtCostColIndex) &&
          fields[schemeColIndex] && 
          (fields[valueAtCostColIndex] || fields[profitLossColIndex])) {
        
        const schemeName = fields[schemeColIndex]?.trim();
        const valueAtCost = fields[valueAtCostColIndex]?.trim();
        const profitLoss = profitLossColIndex >= 0 ? fields[profitLossColIndex]?.trim() : '0';
        const fundHouse = fundColIndex >= 0 ? fields[fundColIndex]?.trim() : '';
        const category = categoryColIndex >= 0 ? fields[categoryColIndex]?.trim() : '';
        const subCategory = subCategoryColIndex >= 0 ? fields[subCategoryColIndex]?.trim() : '';
        const unitsHeldValue = unitsHeldColIndex >= 0 ? fields[unitsHeldColIndex]?.trim() : '';
        const avgCostPriceValue = avgCostPriceColIndex >= 0 ? fields[avgCostPriceColIndex]?.trim() : '';
        const lastRecordedNavValue = lastRecordedNavColIndex >= 0 ? fields[lastRecordedNavColIndex]?.trim() : '';

        // Skip if scheme name is empty
        if (!schemeName) {
          continue;
        }

        // Calculate present value as sum of value at cost and profit/loss
        let valueAtCostNum = 0;
        let profitLossNum = 0;
        
        if (valueAtCost) {
          // Remove commas and convert to number
          valueAtCostNum = parseFloat(valueAtCost.replace(/,/g, ''));
        }
        
        if (profitLoss) {
          // Remove commas and convert to number
          profitLossNum = parseFloat(profitLoss.replace(/,/g, ''));
        }
        
        // Calculate present value as sum of value at cost and profit/loss
        const presentValue = valueAtCostNum + profitLossNum;

        // Skip if present value calculation results in NaN or zero
        if (isNaN(presentValue) || presentValue <= 0) {
          continue;
        }

        const unitsNum = this.parseNumericField(unitsHeldValue);
        const navNum = this.parseNumericField(lastRecordedNavValue) ?? (unitsNum ? presentValue / unitsNum : null);
        const avgCostPriceNum = this.parseNumericField(avgCostPriceValue);

        // Clean up the scheme name to extract AMC and actual scheme name
        const { amcName, schemeNameWithoutAMC } = this.extractAMCAndScheme(schemeName);

        this.parsedData.push({
          folioNo: '', // No folio number in this format
          originalSchemeName: schemeName,
          schemeName: schemeName,
          presentValue: presentValue,
          subTypeName: amcName || fundHouse || 'Unknown AMC', // Use fund house if AMC not found
          subTypeCategory: schemeNameWithoutAMC || subCategory || category || 'Uncategorized', // Prioritize extracted scheme name
          units: unitsNum,
          navPrice: navNum,
          investedAmount: valueAtCostNum || null,
          avgBuyPrice: avgCostPriceNum ?? ((valueAtCostNum && unitsNum) ? valueAtCostNum / unitsNum : null)
        });
      }
    }
  }

  private parseOriginalFormat(lines: string[]) {
    // Find the header line containing "Folio No", "Scheme Name", "Invested Amt.", "Present Value"
    let headerIndex = -1;
    for (let i = 0; i < lines.length; i++) {
      if (lines[i].includes('Folio No') && lines[i].includes('Scheme Name')) {
        headerIndex = i;
        break;
      }
    }

    if (headerIndex === -1) {
      this.showMessage('Could not find the expected header row in the CSV.', 'error');
      return;
    }

    const headerFields = this.parseCSVLine(lines[headerIndex]);
    const investedAmtColIndex = headerFields.findIndex(h => h.toLowerCase().includes('invested amt'));
    const balanceUnitsColIndex = headerFields.findIndex(h => h.toLowerCase().includes('balance units'));

    // Parse data starting from the header row
    for (let i = headerIndex + 1; i < lines.length; i++) {
      const line = lines[i].trim();
      if (!line) continue;

      // Split by comma and handle quoted fields
      const fields = this.parseCSVLine(line);
      
      // Check if we have enough fields (at least Folio No, Scheme Name, Present Value)
      if (fields.length >= 4) {
        const folioNo = fields[0]?.trim();
        const schemeName = fields[1]?.trim();
        const presentValue = fields[3]?.trim();

        // Skip if present value is not a number or if scheme name is empty
        if (!schemeName || !presentValue || isNaN(parseFloat(presentValue))) {
          continue;
        }

        const presentValueNum = parseFloat(presentValue);
        const investedAmountNum = investedAmtColIndex >= 0 ? this.parseNumericField(fields[investedAmtColIndex]) : null;
        const unitsNum = balanceUnitsColIndex >= 0 ? this.parseNumericField(fields[balanceUnitsColIndex]) : null;

        // Clean up the scheme name to extract AMC and actual scheme name
        const { amcName, schemeNameWithoutAMC } = this.extractAMCAndScheme(schemeName);

        this.parsedData.push({
          folioNo,
          originalSchemeName: schemeName, // Store original for reference
          schemeName: schemeName,
          presentValue: presentValueNum,
          subTypeName: amcName,
          subTypeCategory: schemeNameWithoutAMC,
          units: unitsNum,
          navPrice: unitsNum ? presentValueNum / unitsNum : null,
          investedAmount: investedAmountNum,
          avgBuyPrice: (investedAmountNum && unitsNum) ? investedAmountNum / unitsNum : null
        });
      }
    }
  }

  private parseCSVLine(line: string): string[] {
    const fields: string[] = [];
    let currentField = '';
    let inQuotes = false;

    for (let i = 0; i < line.length; i++) {
      const char = line[i];
      
      if (char === '"') {
        inQuotes = !inQuotes;
      } else if (char === ',' && !inQuotes) {
        fields.push(currentField.trim());
        currentField = '';
      } else {
        currentField += char;
      }
    }
    
    fields.push(currentField.trim());
    return fields;
  }

  private roundUnits(value: number): number {
    return Math.round((Number(value) || 0) * 10000) / 10000;
  }

  private parseNumericField(value: string | undefined | null): number | null {
    if (value == null) return null;
    const trimmed = String(value).trim();
    if (!trimmed) return null;
    const num = parseFloat(trimmed.replace(/,/g, ''));
    return isNaN(num) ? null : num;
  }

  private cleanSchemeName(schemeName: string): string {
    // Remove common suffixes like "Growth", "Direct", "Regular", etc.
    let cleaned = schemeName.replace(/[-]?[\s]*Growth\s*$/i, '');
    cleaned = cleaned.replace(/\s*Growth\s*[-]?/i, ' ');
    cleaned = cleaned.replace(/\s*Direct\s*$/i, '');
    cleaned = cleaned.replace(/\s*Regular\s*$/i, '');
    cleaned = cleaned.trim();
    return cleaned;
  }

  private extractAMCAndScheme(fullSchemeName: string, skipNormalization = false) {
    let cleanedSchemeName = skipNormalization
      ? fullSchemeName.trim()
      : this.cleanSchemeName(fullSchemeName);
    
    // Look for the longest matching AMC name in the scheme name
    let foundAMC = '';
    let maxLength = 0;

    for (const amc of this.amcs) {
      // Case-insensitive search
      const lowerSchemeName = cleanedSchemeName.toLowerCase();
      const lowerAMC = amc.toLowerCase();
      
      // Check if the scheme name contains the AMC name as a whole word
      // We use word boundaries to prevent partial matches like matching "JM" in "JMO"
      const regex = new RegExp('\\b' + lowerAMC.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b', 'i');
      
      if (regex.test(lowerSchemeName)) {
        if (amc.length > maxLength) {
          maxLength = amc.length;
          foundAMC = amc;
        }
      }
    }

    if (foundAMC) {
      // Remove the AMC name from the scheme name to get the actual scheme name
      const regex = new RegExp(foundAMC, 'gi');
      let schemeWithoutAMC = cleanedSchemeName.replace(regex, '').trim();
      
      // Clean up any extra spaces or separators
      schemeWithoutAMC = schemeWithoutAMC.replace(/^\s*[-–—]\s*/, '').trim(); // Remove leading dash
      schemeWithoutAMC = schemeWithoutAMC.replace(/^\s*[,\.\s]\s*/, '').trim(); // Remove leading comma/dot/space
      schemeWithoutAMC = schemeWithoutAMC.replace(/\s+[-–—]\s*$/, '').trim(); // Remove trailing dash with spaces
      schemeWithoutAMC = schemeWithoutAMC.replace(/\s+[-–—]\s+[-–—]\s*$/, '').trim(); // Remove double trailing dashes
      schemeWithoutAMC = schemeWithoutAMC.replace(/\s+[-–—]+$/, '').trim(); // Remove any trailing dashes
      schemeWithoutAMC = schemeWithoutAMC.replace(/\s+$/, '').trim(); // Remove trailing spaces
      
      const schemeName = skipNormalization
        ? schemeWithoutAMC
        : this.normalizeFundCategory(schemeWithoutAMC);

      return {
        amcName: foundAMC,
        schemeNameWithoutAMC: schemeName
      };
    } else {
      const parts = cleanedSchemeName.split(' ');
      if (parts.length >= 2) {
        const potentialAMC = parts.slice(0, 2).join(' ');
        const remainingScheme = parts.slice(2).join(' ');
        const schemeName = skipNormalization
          ? remainingScheme.trim()
          : this.normalizeFundCategory(remainingScheme.trim());
        return {
          amcName: potentialAMC,
          schemeNameWithoutAMC: schemeName
        };
      } else {
        const schemeName = skipNormalization
          ? cleanedSchemeName
          : this.normalizeFundCategory(cleanedSchemeName);
        return {
          amcName: skipNormalization ? 'Unknown Issuer' : 'Unknown AMC',
          schemeNameWithoutAMC: schemeName
        };
      }
    }
  }
  
  /**
   * Dhan names often end with "FoF Fund" while older imports used "FoF".
   * Treat those as the same category by dropping the redundant trailing Fund.
   */
  private canonicalizeFoFCategory(schemeName: string): string {
    if (!schemeName) return schemeName;
    return schemeName.replace(/\bfof\s+fund\b/gi, 'FoF').trim();
  }

  /** Category name variants that should match the same holding (e.g. FoF vs FoF Fund). */
  private getCategoryNameVariants(category: string): string[] {
    if (!category) return [];
    const trimmed = category.trim();
    const variants = new Set<string>([trimmed]);
    const canonical = this.canonicalizeFoFCategory(trimmed);
    variants.add(canonical);
    if (/\bFoF$/i.test(canonical)) {
      variants.add(`${canonical} Fund`);
    }
    return Array.from(variants);
  }

  private categoryExistsInSet(schemes: Set<string>, category: string): boolean {
    return this.getCategoryNameVariants(category).some(variant => schemes.has(variant));
  }

  /**
   * Reuse an existing category when present (prefer without trailing "Fund").
   * Only keep/create a new name when no FoF / FoF Fund variant exists yet.
   */
  private resolveCategoryForImport(category: string, existing: Set<string>): string {
    if (!category) return category;
    const canonical = this.canonicalizeFoFCategory(category.trim());
    const preferredOrder = [canonical, `${canonical} Fund`, ...this.getCategoryNameVariants(category)];
    for (const variant of preferredOrder) {
      if (existing.has(variant)) {
        return variant;
      }
    }
    return canonical;
  }

  /**
   * Normalize fund categories to group similar fund types
   * This helps in consolidating similar funds like "Mid Cap Fund", "Midcap Fund", "Mid Cap Fund - Regular Plan", etc.
   */
  private normalizeFundCategory(schemeName: string): string {
    if (!schemeName) return schemeName;

    // Dhan App: "Multi Asset Active FoF Fund" === "Multi Asset Active FoF"
    const withoutFoFFund = this.canonicalizeFoFCategory(schemeName);
    if (withoutFoFFund !== schemeName) {
      return this.normalizeFundCategory(withoutFoFFund);
    }
    
    // Convert to lowercase for comparison
    const lowerSchemeName = schemeName.toLowerCase().trim();
    
    // Define patterns and their normalized equivalents
    const normalizationPatterns: { [key: string]: string } = {
      // Large & Mid Cap must be listed before plain Mid Cap so "large and midcap" is not swallowed by "midcap"
      'large and midcap fund': 'Large & Mid Cap Fund',
      'large and mid cap fund': 'Large & Mid Cap Fund',
      'large & midcap fund': 'Large & Mid Cap Fund',
      'large & mid cap fund': 'Large & Mid Cap Fund',
      'large and midcap fund - regular plan': 'Large & Mid Cap Fund',
      'large and mid cap fund - regular plan': 'Large & Mid Cap Fund',
      'large & midcap fund - regular plan': 'Large & Mid Cap Fund',
      'large & mid cap fund - regular plan': 'Large & Mid Cap Fund',

      // Mid Cap variations
      'mid cap fund': 'Mid Cap Fund',
      'midcap fund': 'Mid Cap Fund',
      'mid cap fund - regular plan': 'Mid Cap Fund',
      'midcap fund - regular plan': 'Mid Cap Fund',
      'mid cap fund - growth': 'Mid Cap Fund',
      'midcap fund - growth': 'Mid Cap Fund',
      
      // Large Cap variations
      'large cap fund': 'Large Cap Fund',
      'largecap fund': 'Large Cap Fund',
      'large cap fund - regular plan': 'Large Cap Fund',
      'largecap fund - regular plan': 'Large Cap Fund',
      'large cap fund - growth': 'Large Cap Fund',
      'largecap fund - growth': 'Large Cap Fund',
      
      // Small Cap variations
      'small cap fund': 'Small Cap Fund',
      'smallcap fund': 'Small Cap Fund',
      'small cap fund - regular plan': 'Small Cap Fund',
      'smallcap fund - regular plan': 'Small Cap Fund',
      'small cap fund - growth': 'Small Cap Fund',
      'smallcap fund - growth': 'Small Cap Fund',
      
      // Nifty 50 variations
      'nifty 50 index fund': 'Nifty 50 Index Fund',
      'nifty50 index fund': 'Nifty 50 Index Fund',
      'nifty fifty index fund': 'Nifty 50 Index Fund',
      
      // Flexi Cap variations
      'flexi cap fund': 'Flexi Cap Fund',
      'flexicap fund': 'Flexi Cap Fund',
      'flexi cap fund - regular plan': 'Flexi Cap Fund',
      'flexicap fund - regular plan': 'Flexi Cap Fund',
      
      // Multi Cap variations
      'multi cap fund': 'Multi Cap Fund',
      'multicap fund': 'Multi Cap Fund',
      'multi cap fund - regular plan': 'Multi Cap Fund',
      'multicap fund - regular plan': 'Multi Cap Fund',
      
      // Aggressive Hybrid variations
      'aggressive hybrid fund': 'Aggressive Hybrid Fund',
      'aggressive hybrid fund - growth': 'Aggressive Hybrid Fund',
      
      // Dividend Yield variations
      'dividend yield fund': 'Dividend Yield Fund',
      
      // Focused Fund variations
      'focused fund': 'Focused Fund',
      'focused fund - growth': 'Focused Fund',
      
      // Power & Infrastructure variations
      'power & infra fund': 'Power & Infrastructure Fund',
      'power & infrastructure fund': 'Power & Infrastructure Fund',
      'power and infra fund': 'Power & Infrastructure Fund',
      'power infrastructure fund': 'Power & Infrastructure Fund',
      
      // Next 50 variations
      'nifty next 50 index fund': 'Nifty Next 50 Index Fund',
      'nifty next50 index fund': 'Nifty Next 50 Index Fund',
      
      // Sectoral variations
      'banking fund': 'Banking Fund',
      'technology fund': 'Technology Fund',
      'healthcare fund': 'Healthcare Fund',
      
      // Tax Saving / ELSS variations - NEW
      'elss tax saver fund': 'Tax Saving Fund',
      'elss tax saver fund regular plan': 'Tax Saving Fund',
      'elss tax saver fund direct plan': 'Tax Saving Fund',
      'elss tax saver fund growth': 'Tax Saving Fund',
      'elss tax saving fund': 'Tax Saving Fund',
      'elss tax saving fund regular plan': 'Tax Saving Fund',
      'elss tax saving fund direct plan': 'Tax Saving Fund',
      'elss tax saving fund growth': 'Tax Saving Fund',
      'elss fund': 'Tax Saving Fund',
      'elss fund regular plan': 'Tax Saving Fund',
      'elss fund direct plan': 'Tax Saving Fund',
      'elss fund growth': 'Tax Saving Fund',
      'tax saving fund': 'Tax Saving Fund',
      'tax saving fund regular plan': 'Tax Saving Fund',
      'tax saving fund direct plan': 'Tax Saving Fund',
      'tax saving fund growth': 'Tax Saving Fund',
      'tax saver fund': 'Tax Saving Fund',
      'tax saver fund regular plan': 'Tax Saving Fund',
      'tax saver fund direct plan': 'Tax Saving Fund',
      'tax saver fund growth': 'Tax Saving Fund',
      'tax saving elss fund': 'Tax Saving Fund',
      'elss tax saver': 'Tax Saving Fund',
      'elss tax saving': 'Tax Saving Fund',
      'tax saving elss': 'Tax Saving Fund',
      'tax saver elss': 'Tax Saving Fund',
      'elss': 'Tax Saving Fund',
      'tax saver': 'Tax Saving Fund',
      'tax saving': 'Tax Saving Fund',
      
      // Liquid variations
      'liquid fund': 'Liquid Fund',
      'liquid fund - regular plan': 'Liquid Fund',
      
      // Equity variations
      'equity fund': 'Equity Fund',
      'equity fund - regular plan': 'Equity Fund',
      
      // Debt variations
      'debt fund': 'Debt Fund',
      'debt fund - regular plan': 'Debt Fund',
      
      // Balanced/Hybrid variations
      'balanced fund': 'Balanced Fund',
      'balanced advantage fund': 'Balanced Advantage Fund',
      'hybrid fund': 'Hybrid Fund',
      
      // Index variations
      'index fund': 'Index Fund',
      
      // International variations
      'international fund': 'International Fund',
      'global fund': 'International Fund',
      'world fund': 'International Fund',
      
      // Commodity variations
      'gold fund': 'Commodity Fund',
      'commodity fund': 'Commodity Fund',
      'metal fund': 'Commodity Fund',
      'silver fund': 'Commodity Fund',
    };
    
    // Check for exact matches first
    if (normalizationPatterns[lowerSchemeName]) {
      return normalizationPatterns[lowerSchemeName];
    }

    // Match the longest category phrase that starts the scheme name.
    // A shorter phrase later in the name (midcap inside "large and midcap") is a different fund.
    let bestPattern = '';
    let bestNormalized = '';
    for (const [pattern, normalized] of Object.entries(normalizationPatterns)) {
      const index = lowerSchemeName.indexOf(pattern);
      if (index < 0) continue;
      const before = index === 0 ? '' : lowerSchemeName[index - 1];
      const afterIndex = index + pattern.length;
      const after = afterIndex < lowerSchemeName.length ? lowerSchemeName[afterIndex] : '';
      const startsOnBoundary = index === 0 || /[^a-z0-9]/.test(before);
      const endsOnBoundary = after === '' || /[^a-z0-9]/.test(after);
      if (!startsOnBoundary || !endsOnBoundary) continue;
      // A real word before the phrase means a different scheme
      // ("large and midcap", "nasdaq 100 index"), not the shorter category inside it.
      const prefixWords = lowerSchemeName.slice(0, index).toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
      const filler = new Set(['direct', 'regular', 'growth', 'plan', 'option', 'india', 'and', 'the', 'of']);
      if (prefixWords.some((word) => !filler.has(word))) continue;
      if (pattern.length > bestPattern.length) {
        bestPattern = pattern;
        bestNormalized = normalized;
      }
    }
    if (bestPattern) return bestNormalized;
    
    // If no specific pattern matched, try to normalize based on common endings
    if (lowerSchemeName.endsWith(' - regular plan') || lowerSchemeName.endsWith(' - direct plan') ||
        lowerSchemeName.endsWith(' - growth') || lowerSchemeName.endsWith(' - dividend')) {
      // Remove common endings that don't affect the fund category
      const cleaned = lowerSchemeName
        .replace(/\s*-\s*regular\s*plan\s*$/i, '')
        .replace(/\s*-\s*direct\s*plan\s*$/i, '')
        .replace(/\s*-\s*growth\s*$/i, '')
        .replace(/\s*-\s*dividend\s*$/i, '')
        .replace(/\s*-\s*income\s*option\s*$/i, '')
        .replace(/\s*-\s*wealth\s*option\s*$/i, '')
        .trim();
      
      // Recursively normalize the cleaned version
      return this.normalizeFundCategory(cleaned);
    }
    
    // If still no match, return the original name capitalized appropriately
    return schemeName.charAt(0).toUpperCase() + schemeName.slice(1);
  }

  private async processParsedData(records: any[] = this.parsedData) {
    // First, collect all unique sub-type names and categories
    const uniqueSubTypeNames = new Map<string, string>(); // name -> investment_type
    const uniqueCategories = new Map<string, {category: string, investment_type: string}>(); // category -> {category, investment_type}

    const existingCategoriesResp = await this.categoryService.getCategories(this.investmentType).toPromise();
    const existingCategoryNames = new Set<string>();
    existingCategoriesResp?.data?.forEach(cat => {
      if (cat.category) existingCategoryNames.add(cat.category);
    });

    // Prefer existing category without trailing "Fund" before creating lookup rows
    for (const record of records) {
      record.subTypeCategory = this.resolveCategoryForImport(
        record.subTypeCategory,
        existingCategoryNames
      );
    }
    
    // Collect unique values from parsed data
    for (const record of records) {
      if (record.subTypeName && !uniqueSubTypeNames.has(record.subTypeName)) {
        uniqueSubTypeNames.set(record.subTypeName, this.investmentType);
      }
      if (record.subTypeCategory && !uniqueCategories.has(record.subTypeCategory)) {
        uniqueCategories.set(record.subTypeCategory, {
          category: record.subTypeCategory,
          investment_type: this.investmentType
        });
      }
    }
    
    // Create sub-type names in database
    for (const [name, investmentType] of uniqueSubTypeNames.entries()) {
      try {
        const subTypeName: SubTypeName = {
          name: name,
          investment_type: investmentType
        };
        await this.categoryService.createSubTypeName(subTypeName).toPromise();
        console.log(`Created sub-type name: ${name}`);
      } catch (error: any) {
        // Handle duplicate entry error gracefully
        if (error.status !== 409) { // 409 is conflict/duplicate
          console.error(`Error creating sub-type name ${name}:`, error);
        }
      }
    }
    
    // Create categories only when no FoF / FoF Fund variant already exists
    for (const categoryData of uniqueCategories.values()) {
      if (this.categoryExistsInSet(existingCategoryNames, categoryData.category)) {
        console.log(`Skipped category create (already exists): ${categoryData.category}`);
        continue;
      }
      try {
        const category: Category = {
          category: categoryData.category,
          investment_type: categoryData.investment_type,
          sub_type_name_id: null
        };
        await this.categoryService.createCategory(category).toPromise();
        existingCategoryNames.add(categoryData.category);
        console.log(`Created category: ${categoryData.category}`);
      } catch (error: any) {
        // Handle duplicate entry error gracefully
        if (error.status !== 409) { // 409 is conflict/duplicate
          console.error(`Error creating category ${categoryData.category}:`, error);
        }
      }
    }
    
    // Process investments
    const failures: string[] = [];
    for (let i = 0; i < records.length; i++) {
      const record = records[i];
      this.uploadProgress = Math.floor(((i + 1) / records.length) * 100);

      try {
        const matchingInvestments = await this.findExistingInvestmentsForRecord(record);

        if (matchingInvestments.length > 0) {
          const toUpdate = this.resolveMatchingHoldingsForImport(matchingInvestments, record);
          const primary = toUpdate[0];
          // Keep canonical FoF name (without trailing Fund) when updating
          const categoryToKeep = this.canonicalizeFoFCategory(
            record.subTypeCategory || primary.sub_type_category
          );
          await this.updateExistingInvestment(primary, record.presentValue, categoryToKeep, undefined, record);

          for (const duplicate of matchingInvestments) {
            if (duplicate.id === primary.id) continue;
            // Only remove empty shells or same-category clones. Leave differently
            // categorized active siblings (e.g. Mid Cap mis-tagged with Large & Mid Cap code).
            const sameCategory = this.normalizeCategoryKey(duplicate.sub_type_category)
              === this.normalizeCategoryKey(primary.sub_type_category);
            if (!this.isEmptyHoldingShell(duplicate) && !sameCategory) {
              continue;
            }
            try {
              await this.investmentService.delete(duplicate.id).toPromise();
            } catch (deleteError) {
              console.error(`Error deleting duplicate investment ${duplicate.id}:`, deleteError);
            }
          }
        } else {
          // Create new investment with the aggregated value
          await this.createInvestment(record);
        }
      } catch (error) {
        const label = record.originalSchemeName || record.schemeName || record.subTypeCategory || 'row';
        console.error(`Error processing record ${label}:`, error);
        failures.push(`${label}: ${this.failureText(error)}`);
      }
    }
    if (failures.length) {
      throw new Error(failures.join(' '));
    }
  }

  private failureText(error: any): string {
    const body = error?.error;
    if (body && typeof body.error === 'string' && body.error.trim()) return body.error;
    if (typeof error?.message === 'string' && error.message.trim()) return error.message;
    return 'Unknown error';
  }

  private async findExistingInvestmentsForRecord(record: any): Promise<any[]> {
    const existingInvestments = await this.investmentService.getAll().toPromise();
    return (existingInvestments || []).filter(inv => this.investmentMatchesRecord(inv, record));
  }

  /** Empty legacy shells (0 units + 0 amount) left after category renames. */
  private isEmptyHoldingShell(inv: any): boolean {
    return (Number(inv?.units) || 0) <= 0 && (Number(inv?.amount) || 0) <= 0;
  }

  private normalizeCategoryKey(value: any): string {
    return String(value || '').trim().replace(/\s+/g, ' ').toLowerCase();
  }

  private holdingMatchesRecordCategory(inv: any, record: any): boolean {
    const invCat = this.normalizeCategoryKey(inv?.sub_type_category);
    return this.getCategoryNameVariants(record?.subTypeCategory)
      .some(variant => this.normalizeCategoryKey(variant) === invCat);
  }

  /**
   * Pick holdings to update when several rows share a scheme code.
   * Drops empty shells; if categories still conflict, keep the CSV category match.
   */
  private resolveMatchingHoldingsForImport(matches: any[], record: any): any[] {
    let candidates = [...matches];
    const nonEmpty = candidates.filter(inv => !this.isEmptyHoldingShell(inv));
    if (nonEmpty.length > 0) {
      candidates = nonEmpty;
    }

    const categories = new Set(candidates.map(inv => this.normalizeCategoryKey(inv.sub_type_category)));
    if (this.investmentType === 'Mutual Fund' && categories.size > 1) {
      const exact = candidates.filter(inv => this.holdingMatchesRecordCategory(inv, record));
      if (exact.length === 0) {
        throw new Error('Multiple existing holdings match this scheme under different categories. Resolve the duplicate holdings before importing.');
      }
      candidates = exact;
      const exactCats = new Set(candidates.map(inv => this.normalizeCategoryKey(inv.sub_type_category)));
      if (exactCats.size > 1) {
        throw new Error('Multiple existing holdings match this scheme under different categories. Resolve the duplicate holdings before importing.');
      }
    }

    // Prefer highest amount so FoF / FoF Fund duplicates consolidate
    candidates.sort((a, b) => (Number(b.amount) || 0) - (Number(a.amount) || 0));
    return candidates;
  }

  private investmentMatchesRecord(inv: any, record: any): boolean {
    const normalize = (value: any) => String(value || '').trim().replace(/\s+/g, ' ').toLowerCase();
    if (inv.investment_type !== this.investmentType || normalize(inv.website_app_name) !== normalize(this.platform)) return false;
    if (this.investmentType === 'Mutual Fund') {
      const investmentCode = normalize(inv.mutual_fund_scheme_code);
      const recordCode = normalize(record.mutualFundSchemeCode);
      if (investmentCode && recordCode) return investmentCode === recordCode;
      const investmentName = normalize(inv.mutual_fund_scheme_name);
      const recordName = normalize(record.originalSchemeName || record.schemeName);
      if (investmentName && recordName && investmentName === recordName) return true;
    }
    if (normalize(inv.sub_type_name) !== normalize(record.subTypeName)) return false;
    return this.getCategoryNameVariants(record.subTypeCategory)
      .some(variant => normalize(variant) === normalize(inv.sub_type_category));
  }

  private async updateExistingInvestment(
    investment: any,
    newValue: number,
    canonicalCategory?: string,
    notesOverride?: string,
    record?: any
  ) {
    const updatedInvestment = {
      ...investment,
      amount: newValue,
      ...(canonicalCategory ? { sub_type_category: canonicalCategory } : {}),
      ...(record?.units != null ? { units: record.units } : {}),
      ...(record?.navPrice != null ? { nav_price: record.navPrice } : {}),
      ...(record?.navPrice != null ? { nav_source: 'imported' } : {}),
      ...(record?.avgBuyPrice != null ? { avg_buy_price: record.avgBuyPrice } : {}),
      ...(record?.investedAmount != null ? { invested_amount: record.investedAmount } : {}),
      ...(record?.profitLoss != null ? { profit_loss: record.profitLoss } : {}),
      ...(record?.mutualFundSchemeCode ? { mutual_fund_scheme_code: record.mutualFundSchemeCode } : {}),
      ...(record?.originalSchemeName ? { mutual_fund_scheme_name: record.originalSchemeName } : {}),
      investment_date: this.getInvestmentDate(),
      notes: notesOverride
        || investment.notes
        || `Updated via import on ${new Date().toLocaleDateString()} - Total aggregated value from CSV`
    };

    try {
      await this.investmentService.update(investment.id, updatedInvestment).toPromise();
    } catch (error) {
      console.error('Error updating investment:', error);
      throw error;
    }
  }

  private async createInvestment(record: any) {
    const newInvestment = {
      website_app_name: this.platform,
      portfolio_id: this.portfolioId,
      investment_type: this.investmentType,
      sub_type_name: record.subTypeName,
      sub_type_category: record.subTypeCategory,
      amount: record.presentValue,
      ...(record.units != null ? { units: record.units } : {}),
      ...(record.navPrice != null ? { nav_price: record.navPrice } : {}),
      ...(record.navPrice != null ? { nav_source: 'imported' } : {}),
      ...(record.avgBuyPrice != null ? { avg_buy_price: record.avgBuyPrice } : {}),
      ...(record.investedAmount != null ? { invested_amount: record.investedAmount } : {}),
      ...(record.profitLoss != null ? { profit_loss: record.profitLoss } : {}),
      ...(record.mutualFundSchemeCode ? { mutual_fund_scheme_code: record.mutualFundSchemeCode } : {}),
      ...(record.originalSchemeName ? { mutual_fund_scheme_name: record.originalSchemeName } : {}),
      investment_date: this.getInvestmentDate(),
      notes: this.investmentType === 'ETF'
        ? `Imported from Dhan ETF CSV on ${new Date().toLocaleDateString()}`
        : this.investmentType === 'Stock'
          ? `Imported from Dhan equity CSV on ${new Date().toLocaleDateString()}`
          : `Imported from CSV on ${new Date().toLocaleDateString()} - Aggregated value from ${record.count || 1} folio${(record.count || 1) > 1 ? 's' : ''}: ${record.folioNo}`
    };

    try {
      await this.investmentService.create(newInvestment).toPromise();
    } catch (error) {
      console.error('Error creating investment:', error);
      throw error;
    }
  }

  private showMessage(msg: string, type: 'success' | 'error' | 'info') {
    this.message = msg;
    this.messageType = type;
    const wait = type === 'error' ? 20000 : 5000;
    setTimeout(() => {
      if (this.message === msg) {
        this.message = '';
      }
    }, wait);
  }

  searchImportMutualFunds(row: any) {
    const query = (this.mfSearchQueries[row.key] || '').trim();
    if (this.mfSearchTimers[row.key]) clearTimeout(this.mfSearchTimers[row.key]);
    if (query.length < 2) {
      this.mfSearchResults[row.key] = [];
      return;
    }
    this.mfSearchTimers[row.key] = setTimeout(() => {
      this.mutualFundService.search(query).subscribe({
        next: results => this.mfSearchResults[row.key] = results.slice(0, 10),
        error: () => this.mfSearchResults[row.key] = []
      });
    }, 300);
  }

  selectImportMutualFund(row: any, scheme: MutualFundScheme) {
    row.mutualFundSchemeCode = String(scheme.schemeCode);
    this.mfSearchQueries[row.key] = scheme.schemeName;
    this.mfSearchResults[row.key] = [];
    const record = this.parsedData.find(item => this.getRecordKey(item.subTypeName, item.subTypeCategory) === row.key);
    if (record) record.mutualFundSchemeCode = row.mutualFundSchemeCode;
  }

  /** Holdings for this platform and type that the file does not contain, still with a value. */
  private appendMissingHoldings(existingInvestments: any[] | undefined) {
    const platform = this.platform.trim().toLowerCase();
    for (const inv of existingInvestments || []) {
      if (inv.investment_type !== this.investmentType) continue;
      if ((inv.website_app_name || '').trim().toLowerCase() !== platform) continue;
      const amount = Number(inv.amount) || 0;
      if (Math.abs(amount) < 0.005) continue;
      if (this.holdingIsInImportFile(inv)) continue;
      this.previewData.push({
        key: `db_${inv.id}`,
        investmentId: inv.id,
        sourceInvestment: { ...inv },
        missingFromFile: true,
        folioNo: '',
        originalSchemeName: inv.mutual_fund_scheme_name || inv.sub_type_category || inv.sub_type_name || 'Existing holding',
        extractedAMC: inv.sub_type_name,
        extractedScheme: inv.sub_type_category,
        presentValue: amount,
        units: inv.units,
        navPrice: inv.nav_price,
        avgBuyPrice: inv.avg_buy_price,
        investedAmount: inv.invested_amount,
        profitLoss: inv.profit_loss,
        newValue: amount,
        previousValue: amount,
        change: 0,
        mutualFundSchemeCode: inv.mutual_fund_scheme_code || '',
        status: 'missing',
        selected: false,
        isNewAMC: false,
        isNewScheme: false
      });
    }
  }

  private holdingIsInImportFile(inv: any): boolean {
    return this.parsedData.some(record => this.investmentMatchesRecord(inv, record));
  }

  openMissingEdit(row: any) {
    const source = row.sourceInvestment || {};
    this.editingMissing = row;
    this.missingEdit = {
      website_app_name: source.website_app_name || this.platform,
      investment_type: source.investment_type || this.investmentType,
      sub_type_name: source.sub_type_name || '',
      sub_type_category: source.sub_type_category || '',
      units: source.units ?? null,
      nav_price: source.nav_price ?? null,
      avg_buy_price: source.avg_buy_price ?? null,
      invested_amount: source.invested_amount ?? null,
      profit_loss: source.profit_loss ?? null,
      amount: source.amount ?? row.previousValue ?? 0,
      investment_date: this.toDateInput(source.investment_date),
      notes: source.notes || ''
    };
  }

  closeMissingEdit() {
    if (this.savingMissingEdit) return;
    this.editingMissing = null;
    this.missingEdit = null;
  }

  async saveMissingEdit() {
    const row = this.editingMissing;
    const form = this.missingEdit;
    if (!row?.investmentId || !form) return;
    if (!form.website_app_name.trim() || !form.investment_type || !form.sub_type_name.trim() || !form.sub_type_category.trim()) {
      this.showMessage('Platform, type, sub type, and category are required.', 'error');
      return;
    }
    if (!form.investment_date) {
      this.showMessage('Investment date is required.', 'error');
      return;
    }
    const amount = this.optionalNumber(form.amount);
    if (amount == null) {
      this.showMessage('Current value is required.', 'error');
      return;
    }

    const payload = {
      ...row.sourceInvestment,
      website_app_name: form.website_app_name.trim(),
      investment_type: form.investment_type,
      sub_type_name: form.sub_type_name.trim(),
      sub_type_category: form.sub_type_category.trim(),
      units: this.optionalNumber(form.units),
      nav_price: this.optionalNumber(form.nav_price),
      avg_buy_price: this.optionalNumber(form.avg_buy_price),
      invested_amount: this.optionalNumber(form.invested_amount),
      profit_loss: this.optionalNumber(form.profit_loss),
      amount,
      investment_date: form.investment_date,
      notes: form.notes
    };

    this.savingMissingEdit = true;
    try {
      const updated = await this.usingSelectedPortfolio(() =>
        firstValueFrom(this.investmentService.update(row.investmentId, payload)));
      if (!updated) {
        this.showMessage('Could not update that holding.', 'error');
        return;
      }
      const savedAmount = Number(updated.amount ?? amount) || 0;
      row.sourceInvestment = { ...row.sourceInvestment, ...updated };
      row.originalSchemeName = updated.mutual_fund_scheme_name || updated.sub_type_category || updated.sub_type_name || row.originalSchemeName;
      row.extractedAMC = updated.sub_type_name;
      row.extractedScheme = updated.sub_type_category;
      row.units = updated.units;
      row.navPrice = updated.nav_price;
      row.avgBuyPrice = updated.avg_buy_price;
      row.investedAmount = updated.invested_amount;
      row.profitLoss = updated.profit_loss;
      row.previousValue = savedAmount;
      row.newValue = savedAmount;
      row.presentValue = savedAmount;
      row.change = 0;
      this.editingMissing = null;
      this.missingEdit = null;
      this.showMessage('Holding updated.', 'success');
    } catch (error: any) {
      this.showMessage('Could not update that holding: ' + (error?.error?.error || error?.message || error), 'error');
    } finally {
      this.savingMissingEdit = false;
    }
  }

  private optionalNumber(value: any): number | null {
    if (value === '' || value === null || value === undefined) return null;
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }

  private toDateInput(value: any): string {
    if (!value) return new Date().toISOString().split('T')[0];
    const text = String(value);
    const iso = text.match(/^(\d{4}-\d{2}-\d{2})/);
    if (iso) return iso[1];
    const dmy = text.match(/^(\d{2})-(\d{2})-(\d{4})/);
    if (dmy) return `${dmy[3]}-${dmy[2]}-${dmy[1]}`;
    const parsed = new Date(text);
    if (Number.isNaN(parsed.getTime())) return new Date().toISOString().split('T')[0];
    const month = String(parsed.getMonth() + 1).padStart(2, '0');
    const day = String(parsed.getDate()).padStart(2, '0');
    return `${parsed.getFullYear()}-${month}-${day}`;
  }

  private getRecordKey(amc: string, scheme: string): string {
    return `${this.platform}_${amc}_${scheme}`;
  }

  private getRowStatus(previousValue: number, newValue: number): 'new' | 'update' | 'unchanged' {
    if (!previousValue) return 'new';
    if (Math.abs(newValue - previousValue) < 0.005) return 'unchanged';
    return 'update';
  }

  private getSelectedParsedRecords(): any[] {
    const selectedKeys = new Set(
      this.previewData.filter(row => row.selected).map(row => row.key)
    );
    return this.parsedData.filter(record =>
      selectedKeys.has(this.getRecordKey(record.subTypeName, record.subTypeCategory))
    );
  }

  private resetPreviewControls() {
    this.previewSearch = '';
    this.previewFilter = 'all';
    this.previewSortColumn = '';
    this.previewSortDir = 'asc';
  }

  resetPreviewState() {
    this.showPreview = false;
    this.previewData = [];
    this.hasNewAMC = false;
    this.hasNewScheme = false;
    this.editingMissing = null;
    this.missingEdit = null;
    this.resetPreviewControls();
  }

  get displayedPreviewData(): any[] {
    let rows = this.previewData;
    const query = this.previewSearch.trim().toLowerCase();
    if (query) {
      rows = rows.filter(row =>
        (row.originalSchemeName || '').toLowerCase().includes(query) ||
        (row.extractedAMC || '').toLowerCase().includes(query) ||
        (row.extractedScheme || '').toLowerCase().includes(query) ||
        String(row.folioNo || '').toLowerCase().includes(query)
      );
    }
    if (this.previewFilter === 'new') {
      rows = rows.filter(row => row.status === 'new');
    } else if (this.previewFilter === 'update') {
      rows = rows.filter(row => row.status === 'update');
    } else if (this.previewFilter === 'unchanged') {
      rows = rows.filter(row => row.status === 'unchanged');
    } else if (this.previewFilter === 'newLookup') {
      rows = rows.filter(row => row.isNewAMC || row.isNewScheme);
    } else if (this.previewFilter === 'missing') {
      rows = rows.filter(row => row.missingFromFile);
    }

    if (this.previewSortColumn) {
      const column = this.previewSortColumn;
      const direction = this.previewSortDir === 'asc' ? 1 : -1;
      rows = [...rows].sort((a, b) => {
        const av = a[column];
        const bv = b[column];
        if (typeof av === 'number' && typeof bv === 'number') {
          return (av - bv) * direction;
        }
        return String(av ?? '').localeCompare(String(bv ?? ''), undefined, { numeric: true, sensitivity: 'base' }) * direction;
      });
    }
    return rows;
  }

  get selectedPreviewCount(): number {
    return this.previewData.filter(row => row.selected).length;
  }

  get selectedPreviousTotal(): number {
    return this.previewData
      .filter(row => row.selected)
      .reduce((sum, row) => sum + (Number(row.previousValue) || 0), 0);
  }

  get selectedNewTotal(): number {
    return this.previewData
      .filter(row => row.selected)
      .reduce((sum, row) => sum + (Number(row.newValue) || 0), 0);
  }

  get selectedChangeTotal(): number {
    return this.selectedNewTotal - this.selectedPreviousTotal;
  }

  get allVisibleSelected(): boolean {
    const rows = this.displayedPreviewData.filter(row => !row.missingFromFile);
    return rows.length > 0 && rows.every(row => row.selected);
  }

  set allVisibleSelected(value: boolean) {
    this.displayedPreviewData.forEach(row => {
      if (!row.missingFromFile) row.selected = value;
    });
  }

  get someVisibleSelected(): boolean {
    const rows = this.displayedPreviewData;
    return rows.some(row => row.selected) && !this.allVisibleSelected;
  }

  previewStatusCount(status: 'new' | 'update' | 'unchanged' | 'missing'): number {
    return this.previewData.filter(row => row.status === status).length;
  }

  previewNewLookupCount(): number {
    return this.previewData.filter(row => row.isNewAMC || row.isNewScheme).length;
  }

  setPreviewFilter(filter: 'all' | 'new' | 'update' | 'unchanged' | 'newLookup' | 'missing') {
    this.previewFilter = filter;
  }

  sortPreview(column: string) {
    if (this.previewSortColumn === column) {
      this.previewSortDir = this.previewSortDir === 'asc' ? 'desc' : 'asc';
    } else {
      this.previewSortColumn = column;
      this.previewSortDir = column === 'newValue' || column === 'previousValue' || column === 'change' ? 'desc' : 'asc';
    }
  }

  sortIndicator(column: string): string {
    if (this.previewSortColumn !== column) return '';
    return this.previewSortDir === 'asc' ? ' ▲' : ' ▼';
  }

  deselectUnchanged() {
    this.previewData.forEach(row => {
      if (row.status === 'unchanged') {
        row.selected = false;
      }
    });
  }

  selectAllPreview() {
    this.previewData.forEach(row => {
      if (!row.missingFromFile) row.selected = true;
    });
  }

  deselectAllPreview() {
    this.previewData.forEach(row => {
      row.selected = false;
    });
  }

  formatInr(value: number): string {
    return `₹${formatIndianFull(Number(value) || 0)}`;
  }

  formatSignedInr(value: number): string {
    const amount = Number(value) || 0;
    if (Math.abs(amount) < 0.005) return `₹${formatIndianFull(0)}`;
    const sign = amount > 0 ? '+' : '-';
    return `${sign}₹${formatIndianFull(Math.abs(amount))}`;
  }

  changeClass(value: number): string {
    const amount = Number(value) || 0;
    if (amount > 0.004) return 'change-up';
    if (amount < -0.004) return 'change-down';
    return 'change-flat';
  }

  changePercent(row: any): string {
    const previous = Number(row.previousValue) || 0;
    if (!previous) return '—';
    const pct = ((Number(row.newValue) || 0) - previous) / previous * 100;
    const sign = pct > 0 ? '+' : '';
    return `${sign}${pct.toFixed(1)}%`;
  }

  statusLabel(status: string): string {
    if (status === 'new') return 'New';
    if (status === 'unchanged') return 'Unchanged';
    if (status === 'missing') return 'Not in file';
    return 'Update';
  }

  trackPreviewRow(_index: number, row: any): string {
    return row.key || row.originalSchemeName;
  }
}