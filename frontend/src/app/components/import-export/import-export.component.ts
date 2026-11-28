import { Component, OnInit } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { getApiBaseUrl } from '../../utils/api-url.util';

type MessageType = 'success' | 'error' | 'info';

type GdriveSettings = {
  clientId: string;
  clientSecretSet?: boolean;
  clientSecretMasked?: string;
  refreshTokenSet?: boolean;
  refreshTokenMasked?: string;
  folderName: string;
  folderId: string;
  keepBackups: number;
  connected?: boolean;
  redirectUri?: string;
};

@Component({
  selector: 'app-import-export',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './import-export.component.html',
  styleUrl: './import-export.component.css'
})
export class ImportExportComponent implements OnInit {
  loading = false;
  message = '';
  messageType: MessageType = 'info';
  sqlImportMode: 'merge' | 'fresh' = 'merge';
  mongoImportMode: 'merge' | 'fresh' = 'merge';
  pendingSqlFile: File | null = null;
  pendingMongoFile: File | null = null;

  gdriveBusy = false;
  gdriveClientSecretInput = '';
  gdriveRefreshTokenInput = '';
  gdrive: GdriveSettings = {
    clientId: '',
    folderName: 'PORTFOLIO_BK',
    folderId: '',
    keepBackups: 4
  };

  constructor(
    private http: HttpClient,
    private route: ActivatedRoute,
    private router: Router
  ) {}

  ngOnInit(): void {
    this.loadGdriveSettings();
    this.route.queryParamMap.subscribe((params) => {
      const status = params.get('gdrive');
      if (!status) return;
      if (status === 'connected') {
        this.showMessage('Google Drive connected — refresh token saved on the server.', 'success');
        this.loadGdriveSettings();
      } else if (status === 'error') {
        this.showMessage(
          'Google Drive connect failed: ' + (params.get('gdrive_msg') || 'unknown error'),
          'error'
        );
      }
      this.router.navigate([], {
        relativeTo: this.route,
        queryParams: { gdrive: null, gdrive_msg: null },
        queryParamsHandling: 'merge',
        replaceUrl: true
      });
    });
  }

  private get apiUrl(): string {
    return getApiBaseUrl();
  }

  loadGdriveSettings(): void {
    this.http.get<{ success: boolean; data: GdriveSettings }>(`${this.apiUrl}/config/google-drive`).subscribe({
      next: (res) => {
        if (res.success && res.data) {
          this.gdrive = {
            ...this.gdrive,
            ...res.data,
            keepBackups: res.data.keepBackups || 4,
            folderName: res.data.folderName || 'PORTFOLIO_BK'
          };
        }
      },
      error: (error) => {
        console.error('Failed to load Google Drive settings', error);
      }
    });
  }

  saveGdriveSettings(): void {
    this.gdriveBusy = true;
    const body: Record<string, unknown> = {
      clientId: this.gdrive.clientId,
      folderName: this.gdrive.folderName,
      folderId: this.gdrive.folderId,
      keepBackups: this.gdrive.keepBackups
    };
    if (this.gdriveClientSecretInput.trim()) {
      body['clientSecret'] = this.gdriveClientSecretInput.trim();
    }
    if (this.gdriveRefreshTokenInput.trim()) {
      body['refreshToken'] = this.gdriveRefreshTokenInput.trim();
    }

    this.http.put<{ success: boolean; data: GdriveSettings; message?: string; error?: string }>(
      `${this.apiUrl}/config/google-drive`,
      body
    ).subscribe({
      next: (res) => {
        this.gdriveBusy = false;
        if (res.success && res.data) {
          this.gdrive = { ...this.gdrive, ...res.data };
          this.gdriveClientSecretInput = '';
          this.gdriveRefreshTokenInput = '';
          this.showMessage(res.message || 'Google Drive settings saved.', 'success');
        } else {
          this.showMessage(res.error || 'Failed to save settings', 'error');
        }
      },
      error: (error) => {
        this.gdriveBusy = false;
        this.showMessage('Save failed: ' + this.errorText(error), 'error');
      }
    });
  }

  connectGoogleDrive(): void {
    this.gdriveBusy = true;
    const returnUrl = `${window.location.origin}${window.location.pathname || '/'}#/import-export`;
    this.http.post<{ success: boolean; data?: { authUrl: string; redirectUri?: string }; error?: string }>(
      `${this.apiUrl}/config/google-drive/oauth/start`,
      { returnUrl }
    ).subscribe({
      next: (res) => {
        this.gdriveBusy = false;
        if (res.success && res.data?.authUrl) {
          if (res.data.redirectUri) {
            this.gdrive.redirectUri = res.data.redirectUri;
          }
          window.location.href = res.data.authUrl;
        } else {
          this.showMessage(res.error || 'Could not start Google OAuth', 'error');
        }
      },
      error: (error) => {
        this.gdriveBusy = false;
        this.showMessage('Connect failed: ' + this.errorText(error), 'error');
      }
    });
  }

  testGoogleDrive(): void {
    this.gdriveBusy = true;
    this.showMessage('Testing Google Drive connection...', 'info');
    this.http.post<{ success: boolean; data?: any; error?: string }>(
      `${this.apiUrl}/config/google-drive/test`,
      {}
    ).subscribe({
      next: (res) => {
        this.gdriveBusy = false;
        if (res.success && res.data) {
          const latest = res.data.latest?.name ? `; latest: ${res.data.latest.name}` : '';
          this.showMessage(
            `Drive OK — folder ${res.data.folderName} (${res.data.backupFileCount} backup zip(s))${latest}`,
            'success'
          );
        } else {
          this.showMessage(res.error || 'Test failed', 'error');
        }
      },
      error: (error) => {
        this.gdriveBusy = false;
        this.showMessage('Test failed: ' + this.errorText(error), 'error');
      }
    });
  }

  runDriveBackup(): void {
    this.gdriveBusy = true;
    this.showMessage('Creating SQL zip and uploading to Google Drive...', 'info');
    // Unauthenticated cron route; credentials still sent (harmless)
    this.http.get<{ success: boolean; data?: any; error?: string }>(
      `${this.apiUrl}/upload_drive?create=1`
    ).subscribe({
      next: (res) => {
        this.gdriveBusy = false;
        if (res.success) {
          this.showMessage(res.data?.message || 'Backup uploaded to Google Drive.', 'success');
        } else {
          this.showMessage(res.error || 'Backup upload failed', 'error');
        }
      },
      error: (error) => {
        this.gdriveBusy = false;
        this.showMessage('Backup failed: ' + this.errorText(error), 'error');
      }
    });
  }

  disconnectGoogleDrive(): void {
    if (!window.confirm('Clear the stored Google Drive refresh token?')) return;
    this.gdriveBusy = true;
    this.http.post<{ success: boolean; data?: GdriveSettings; message?: string; error?: string }>(
      `${this.apiUrl}/config/google-drive/disconnect`,
      {}
    ).subscribe({
      next: (res) => {
        this.gdriveBusy = false;
        if (res.success && res.data) {
          this.gdrive = { ...this.gdrive, ...res.data };
          this.showMessage(res.message || 'Disconnected.', 'success');
        } else {
          this.showMessage(res.error || 'Disconnect failed', 'error');
        }
      },
      error: (error) => {
        this.gdriveBusy = false;
        this.showMessage('Disconnect failed: ' + this.errorText(error), 'error');
      }
    });
  }

  copyRedirectUri(): void {
    const uri = this.gdrive.redirectUri;
    if (!uri) return;
    navigator.clipboard?.writeText(uri).then(
      () => this.showMessage('Redirect URI copied.', 'success'),
      () => this.showMessage('Could not copy — select the URI manually.', 'info')
    );
  }

  exportCsv() {
    this.loading = true;
    this.showMessage('Exporting CSV...', 'info');

    this.http.get(`${this.apiUrl}/portfolio/export`).subscribe({
      next: (response: any) => {
        if (response.success && response.data?.length) {
          const csvContent = this.convertToCSV(response.data);
          this.downloadFile(
            csvContent,
            `portfolio_data_${this.today()}.csv`,
            'text/csv;charset=utf-8;'
          );
          this.showMessage('CSV export completed successfully!', 'success');
        } else {
          this.showMessage('No data to export', 'error');
        }
        this.loading = false;
      },
      error: (error) => {
        console.error('CSV export error:', error);
        this.showMessage('CSV export failed: ' + this.errorText(error), 'error');
        this.loading = false;
      }
    });
  }

  exportSql() {
    this.loading = true;
    this.showMessage('Exporting SQL...', 'info');

    this.http.get(`${this.apiUrl}/portfolio/export/sql`, { responseType: 'text' }).subscribe({
      next: (sql) => {
        if (!sql?.trim()) {
          this.showMessage('No SQL data to export', 'error');
          this.loading = false;
          return;
        }
        this.downloadFile(sql, `portfolio_export_${this.today()}.sql`, 'application/sql;charset=utf-8;');
        this.showMessage('SQL export completed successfully!', 'success');
        this.loading = false;
      },
      error: (error) => {
        console.error('SQL export error:', error);
        this.showMessage('SQL export failed: ' + this.errorText(error), 'error');
        this.loading = false;
      }
    });
  }

  exportMongo() {
    this.loading = true;
    this.showMessage('Exporting MongoDB JSON...', 'info');

    this.http.get(`${this.apiUrl}/portfolio/export/mongo`, { responseType: 'text' }).subscribe({
      next: (json) => {
        if (!json?.trim()) {
          this.showMessage('No MongoDB data to export', 'error');
          this.loading = false;
          return;
        }
        this.downloadFile(json, `portfolio_export_${this.today()}.mongo.json`, 'application/json;charset=utf-8;');
        this.showMessage('MongoDB export completed successfully!', 'success');
        this.loading = false;
      },
      error: (error) => {
        console.error('MongoDB export error:', error);
        this.showMessage('MongoDB export failed: ' + this.errorText(error), 'error');
        this.loading = false;
      }
    });
  }

  importCsv(event: Event) {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;

    if (!file.name.toLowerCase().endsWith('.csv')) {
      this.showMessage('Please select a CSV file', 'error');
      input.value = '';
      return;
    }

    this.loading = true;
    this.showMessage('Processing CSV file...', 'info');

    const reader = new FileReader();
    reader.onload = (e) => {
      try {
        const parsedData = this.parseImportCSV(String(e.target?.result || ''));
        if (!parsedData.length) {
          this.showMessage('No valid data found in CSV file', 'error');
          this.loading = false;
          input.value = '';
          return;
        }

        this.http.post(`${this.apiUrl}/portfolio/import`, parsedData).subscribe({
          next: (response: any) => {
            if (response.success) {
              const result = response.data;
              this.showMessage(
                `CSV import completed: ${result.imported} added, ${result.updated} updated.`,
                'success'
              );
            } else {
              this.showMessage('CSV import failed: ' + (response.error || 'Unknown error'), 'error');
            }
            this.loading = false;
            input.value = '';
          },
          error: (error) => {
            console.error('CSV import error:', error);
            this.showMessage('CSV import failed: ' + this.errorText(error), 'error');
            this.loading = false;
            input.value = '';
          }
        });
      } catch (error) {
        console.error('CSV parsing error:', error);
        this.showMessage('Error parsing CSV file: ' + (error as Error).message, 'error');
        this.loading = false;
        input.value = '';
      }
    };
    reader.readAsText(file);
  }

  onSqlFileSelected(event: Event) {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;

    if (!file.name.toLowerCase().endsWith('.sql')) {
      this.showMessage('Please select a .sql file', 'error');
      input.value = '';
      return;
    }

    this.pendingSqlFile = file;

    if (this.sqlImportMode === 'fresh') {
      const confirmed = window.confirm(
        'Fresh install will DELETE ALL existing data from all portfolio tables before importing.\n\nThis cannot be undone. Continue?'
      );
      if (!confirmed) {
        this.pendingSqlFile = null;
        input.value = '';
        return;
      }
    }

    this.importSqlFile(file, input);
  }

  private importSqlFile(file: File, input: HTMLInputElement) {
    this.loading = true;
    this.showMessage(
      this.sqlImportMode === 'fresh' ? 'Running fresh SQL install...' : 'Importing SQL (merge mode)...',
      'info'
    );

    const reader = new FileReader();
    reader.onload = (e) => {
      const sql = String(e.target?.result || '');
      if (!sql.trim()) {
        this.showMessage('SQL file is empty', 'error');
        this.loading = false;
        input.value = '';
        this.pendingSqlFile = null;
        return;
      }

      this.http.post(`${this.apiUrl}/portfolio/import/sql`, {
        sql,
        freshInstall: this.sqlImportMode === 'fresh',
        confirmFreshInstall: this.sqlImportMode === 'fresh'
      }).subscribe({
        next: (response: any) => {
          if (response.success) {
            const result = response.data;
            const counts = result.tableCounts
              ? Object.entries(result.tableCounts).map(([t, c]) => `${t}: ${c}`).join(', ')
              : '';
            const hist = result.tableCounts?.investment_history;
            const warn = Array.isArray(result.errors) ? result.errors : [];
            if (warn.length) {
              const sample = warn.slice(0, 3).join(' | ');
              this.showMessage(
                `SQL import finished with ${warn.length} statement error(s). ${sample}${warn.length > 3 ? '…' : ''} Rows — ${counts}`,
                'error'
              );
              console.warn('SQL import warnings:', result.errors);
            } else if (hist === 0) {
              this.showMessage(
                `SQL import completed but investment_history is empty — Asset Tracker will stay blank. Rows — ${counts}`,
                'error'
              );
            } else {
              this.showMessage(
                `${response.message || 'SQL import completed.'} Rows — ${counts}`,
                'success'
              );
            }
          } else {
            this.showMessage('SQL import failed: ' + (response.error || 'Unknown error'), 'error');
          }
          this.loading = false;
          input.value = '';
          this.pendingSqlFile = null;
        },
        error: (error) => {
          console.error('SQL import error:', error);
          this.showMessage('SQL import failed: ' + this.errorText(error), 'error');
          this.loading = false;
          input.value = '';
          this.pendingSqlFile = null;
        }
      });
    };

    reader.onerror = () => {
      this.showMessage('Failed to read SQL file', 'error');
      this.loading = false;
      input.value = '';
      this.pendingSqlFile = null;
    };

    reader.readAsText(file);
  }

  onMongoFileSelected(event: Event) {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;

    if (!file.name.toLowerCase().endsWith('.json')) {
      this.showMessage('Please select a .json or .mongo.json file', 'error');
      input.value = '';
      return;
    }

    this.pendingMongoFile = file;

    if (this.mongoImportMode === 'fresh') {
      const confirmed = window.confirm(
        'Fresh install will DELETE ALL existing data from all portfolio collections before importing.\n\nThis cannot be undone. Continue?'
      );
      if (!confirmed) {
        this.pendingMongoFile = null;
        input.value = '';
        return;
      }
    }

    this.importMongoFile(file, input);
  }

  private importMongoFile(file: File, input: HTMLInputElement) {
    this.loading = true;
    this.showMessage(
      this.mongoImportMode === 'fresh' ? 'Running fresh MongoDB install...' : 'Importing MongoDB (merge mode)...',
      'info'
    );

    const reader = new FileReader();
    reader.onload = (e) => {
      const raw = String(e.target?.result || '');
      if (!raw.trim()) {
        this.showMessage('MongoDB file is empty', 'error');
        this.loading = false;
        input.value = '';
        this.pendingMongoFile = null;
        return;
      }

      let data;
      try {
        data = JSON.parse(raw);
      } catch {
        this.showMessage('Invalid JSON file', 'error');
        this.loading = false;
        input.value = '';
        this.pendingMongoFile = null;
        return;
      }

      this.http.post(`${this.apiUrl}/portfolio/import/mongo`, {
        data,
        freshInstall: this.mongoImportMode === 'fresh',
        confirmFreshInstall: this.mongoImportMode === 'fresh'
      }).subscribe({
        next: (response: any) => {
          if (response.success) {
            const result = response.data;
            const counts = result.tableCounts
              ? Object.entries(result.tableCounts).map(([t, c]) => `${t}: ${c}`).join(', ')
              : '';
            this.showMessage(
              `${response.message || 'MongoDB import completed.'} Rows — ${counts}`,
              result.errors?.length ? 'info' : 'success'
            );
            if (result.errors?.length) {
              console.warn('MongoDB import warnings:', result.errors);
            }
          } else {
            this.showMessage('MongoDB import failed: ' + (response.error || 'Unknown error'), 'error');
          }
          this.loading = false;
          input.value = '';
          this.pendingMongoFile = null;
        },
        error: (error) => {
          console.error('MongoDB import error:', error);
          this.showMessage('MongoDB import failed: ' + this.errorText(error), 'error');
          this.loading = false;
          input.value = '';
          this.pendingMongoFile = null;
        }
      });
    };

    reader.onerror = () => {
      this.showMessage('Failed to read MongoDB file', 'error');
      this.loading = false;
      input.value = '';
      this.pendingMongoFile = null;
    };

    reader.readAsText(file);
  }

  private downloadFile(content: string, filename: string, mimeType: string) {
    const blob = new Blob([content], { type: mimeType });
    const link = document.createElement('a');
    const url = URL.createObjectURL(blob);
    link.href = url;
    link.download = filename;
    link.style.visibility = 'hidden';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  }

  private today(): string {
    return new Date().toISOString().split('T')[0];
  }

  private errorText(error: any): string {
    return error?.error?.error || error?.message || 'Unknown error';
  }

  private convertToCSV(data: any[]): string {
    const headers = [
      'ID', 'Website/App Name', 'Investment Type', 'Sub Type Name',
      'Sub Type Category', 'Amount', 'Investment Date', 'Notes', 'Created At', 'Updated At'
    ];

    const rows = data.map((item) => [
      item.id,
      `"${item.website_app_name || ''}"`,
      `"${item.investment_type || ''}"`,
      `"${item.sub_type_name || ''}"`,
      `"${item.sub_type_category || ''}"`,
      item.amount,
      item.investment_date,
      `"${item.notes || ''}"`,
      item.created_at,
      item.updated_at
    ]);

    return [headers.join(','), ...rows.map((row) => row.join(','))].join('\n');
  }

  private parseImportCSV(csvText: string): any[] {
    const lines = csvText.split('\n');
    const result: any[] = [];
    if (lines.length < 2) return result;

    for (let i = 1; i < lines.length; i++) {
      const line = lines[i].trim();
      if (!line) continue;

      const fields = this.parseCSVLine(line);
      if (fields.length < 7) continue;

      const investment = {
        website_app_name: fields[1]?.replace(/^"|"$/g, '')?.trim(),
        investment_type: fields[2]?.replace(/^"|"$/g, '')?.trim(),
        sub_type_name: fields[3]?.replace(/^"|"$/g, '')?.trim() || null,
        sub_type_category: fields[4]?.replace(/^"|"$/g, '')?.trim() || null,
        amount: parseFloat(fields[5]) || 0,
        investment_date: fields[6]?.trim(),
        notes: fields[7]?.replace(/^"|"$/g, '')?.trim() || null
      };

      if (investment.website_app_name && investment.investment_type &&
          investment.amount > 0 && investment.investment_date) {
        result.push(investment);
      }
    }

    return result;
  }

  private parseCSVLine(line: string): string[] {
    const result: string[] = [];
    let current = '';
    let inQuotes = false;

    for (let i = 0; i < line.length; i++) {
      const char = line[i];
      if (char === '"') {
        if (inQuotes && line[i + 1] === '"') {
          current += '"';
          i++;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (char === ',' && !inQuotes) {
        result.push(current.trim());
        current = '';
      } else {
        current += char;
      }
    }

    result.push(current.trim());
    return result;
  }

  private showMessage(msg: string, type: MessageType) {
    this.message = msg;
    this.messageType = type;
    setTimeout(() => {
      if (this.message === msg) {
        this.message = '';
      }
    }, 8000);
  }
}
