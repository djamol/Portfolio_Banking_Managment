const { isMongoDb, getPool } = require('../config/index');
const mongoStore = require('../db/mongo-store');
const { runUnrestricted } = require('./portfolio-scope');

/** Parents before children so restores stay readable even with FK checks on. */
const TABLES = [
  'sub_type_names',
  'sub_type_categories',
  'investments',
  'investment_history',
  'investment_transactions',
  'bank_accounts',
  'bank_category_rules',
  'bank_budgets',
  'bank_transactions'
];

/** Synthetic columns injected by portfolio-scoped SELECTs — never dump these. */
const EXPORT_SKIP_COLUMNS = new Set(['pf_id', '_id']);

function escapeSqlValue(value) {
  if (value === null || value === undefined) {
    return 'NULL';
  }
  if (value instanceof Date) {
    return `'${value.toISOString().slice(0, 19).replace('T', ' ')}'`;
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return String(value);
  }
  if (typeof value === 'boolean') {
    return value ? '1' : '0';
  }
  if (typeof value === 'object' && value.$date) {
    return `'${String(value.$date).slice(0, 19).replace('T', ' ')}'`;
  }
  const str = String(value);
  return `'${str.replace(/\\/g, '\\\\').replace(/'/g, "''")}'`;
}

function normalizeRowForSql(row) {
  const out = {};
  for (const [key, value] of Object.entries(row)) {
    if (EXPORT_SKIP_COLUMNS.has(key)) continue;
    if (value instanceof Date) {
      out[key] = value;
    } else if (value && typeof value === 'object' && value.$date) {
      out[key] = new Date(value.$date);
    } else {
      out[key] = value;
    }
  }
  return out;
}

function buildInsertStatement(table, rows) {
  if (!rows.length) {
    return `-- No data for table \`${table}\`\n`;
  }

  const columns = Object.keys(rows[0]).filter((c) => !EXPORT_SKIP_COLUMNS.has(c));
  const columnList = columns.map((c) => `\`${c}\``).join(', ');
  const valueGroups = rows.map((row) => {
    const values = columns.map((col) => escapeSqlValue(row[col]));
    return `(${values.join(', ')})`;
  });

  const chunks = [];
  const batchSize = 100;
  for (let i = 0; i < valueGroups.length; i += batchSize) {
    const batch = valueGroups.slice(i, i + batchSize);
    chunks.push(`INSERT INTO \`${table}\` (${columnList}) VALUES\n${batch.join(',\n')};`);
  }

  return chunks.join('\n\n') + '\n';
}

async function listTableColumns(pool, table) {
  const [rows] = await pool.query(
    `SELECT COLUMN_NAME AS name
     FROM information_schema.columns
     WHERE table_schema = DATABASE() AND table_name = ?
     ORDER BY ORDINAL_POSITION`,
    [table]
  );
  return rows.map((r) => r.name).filter((name) => !EXPORT_SKIP_COLUMNS.has(name));
}

async function fetchMysqlRows(pool, table) {
  // Bypass portfolio scope so child tables don't gain synthetic join columns (pf_id).
  return runUnrestricted(async () => {
    const columns = await listTableColumns(pool, table);
    if (!columns.length) {
      const [rows] = await pool.query(`SELECT * FROM \`${table}\``);
      return rows.map(normalizeRowForSql);
    }
    const selectList = columns.map((c) => `\`${c}\``).join(', ');
    const [rows] = await pool.query(`SELECT ${selectList} FROM \`${table}\``);
    return rows.map(normalizeRowForSql);
  });
}

async function fetchMongoRows(table) {
  const rows = await mongoStore.getCollectionData(table);
  return rows.map(normalizeRowForSql);
}

async function exportDatabaseSql(pool) {
  const lines = [];
  const exportedAt = new Date().toISOString();
  const source = isMongoDb() ? 'mongodb' : 'mysql';

  lines.push('-- Portfolio Management SQL Export');
  lines.push(`-- Generated: ${exportedAt}`);
  lines.push(`-- Source: ${source}`);
  lines.push('SET NAMES utf8mb4;');
  lines.push('SET FOREIGN_KEY_CHECKS=0;');
  lines.push('');

  const counts = {};
  const activePool = isMongoDb() ? null : (pool || getPool());

  for (const table of TABLES) {
    const rows = isMongoDb()
      ? await fetchMongoRows(table)
      : await fetchMysqlRows(activePool, table);

    counts[table] = rows.length;
    lines.push(`-- Table: ${table} (${rows.length} rows)`);
    lines.push(buildInsertStatement(table, rows).trimEnd());
    lines.push('');
  }

  lines.push('SET FOREIGN_KEY_CHECKS=1;');
  lines.push('');

  return {
    sql: lines.join('\n'),
    counts,
    exportedAt,
    source
  };
}

module.exports = {
  TABLES,
  exportDatabaseSql
};
