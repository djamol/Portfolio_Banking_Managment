const { TABLES } = require('./sql-export');
const { ensureTablesExist } = require('../config/database');

const DESTRUCTIVE_PATTERNS = [
  /^\s*DROP\s+TABLE/i,
  /^\s*CREATE\s+TABLE/i,
  /^\s*TRUNCATE\s+TABLE/i,
  /^\s*DELETE\s+FROM/i,
  /^\s*ALTER\s+TABLE/i
];

/** Logical export table → physical base table when schema uses compatibility views. */
const LOGICAL_BASE = {
  bank_accounts: 'bank_accounts_base',
  bank_transactions: 'bank_transactions_base',
  bank_budgets: 'bank_budgets_base',
  bank_category_rules: 'bank_category_rules_base',
  investments: 'investments_base',
  sub_type_names: 'investment_sub_types',
  sub_type_categories: 'investment_category_links'
};

function stripSqlComments(sql) {
  // Strip comments without touching content inside string literals
  // (bank narrations may contain "--" or "/* */" sequences).
  let out = '';
  let inSingleQuote = false;
  let inDoubleQuote = false;
  let escaped = false;

  for (let i = 0; i < sql.length; i++) {
    const char = sql[i];
    const next = sql[i + 1];

    if (escaped) {
      out += char;
      escaped = false;
      continue;
    }

    if (char === '\\' && (inSingleQuote || inDoubleQuote)) {
      out += char;
      escaped = true;
      continue;
    }

    if (char === "'" && !inDoubleQuote) {
      if (inSingleQuote && next === "'") {
        out += "''";
        i++;
        continue;
      }
      inSingleQuote = !inSingleQuote;
      out += char;
      continue;
    }

    if (char === '"' && !inSingleQuote) {
      if (inDoubleQuote && next === '"') {
        out += '""';
        i++;
        continue;
      }
      inDoubleQuote = !inDoubleQuote;
      out += char;
      continue;
    }

    if (!inSingleQuote && !inDoubleQuote) {
      if (char === '-' && next === '-') {
        i += 2;
        while (i < sql.length && sql[i] !== '\n') i++;
        if (i < sql.length) out += '\n';
        continue;
      }
      if (char === '/' && next === '*') {
        i += 2;
        while (i + 1 < sql.length && !(sql[i] === '*' && sql[i + 1] === '/')) i++;
        i += 1; // skip closing /
        continue;
      }
    }

    out += char;
  }

  return out;
}

function splitSqlStatements(sql) {
  const statements = [];
  let current = '';
  let inSingleQuote = false;
  let inDoubleQuote = false;
  let escaped = false;

  for (let i = 0; i < sql.length; i++) {
    const char = sql[i];

    if (escaped) {
      current += char;
      escaped = false;
      continue;
    }

    if (char === '\\') {
      current += char;
      escaped = true;
      continue;
    }

    // MySQL string escape: '' inside a single-quoted string is a literal quote
    if (char === "'" && !inDoubleQuote) {
      if (inSingleQuote && sql[i + 1] === "'") {
        current += "''";
        i++;
        continue;
      }
      inSingleQuote = !inSingleQuote;
      current += char;
      continue;
    }

    if (char === '"' && !inSingleQuote) {
      if (inDoubleQuote && sql[i + 1] === '"') {
        current += '""';
        i++;
        continue;
      }
      inDoubleQuote = !inDoubleQuote;
      current += char;
      continue;
    }

    if (char === ';' && !inSingleQuote && !inDoubleQuote) {
      const trimmed = current.trim();
      if (trimmed) {
        statements.push(trimmed);
      }
      current = '';
      continue;
    }

    current += char;
  }

  const tail = current.trim();
  if (tail) {
    statements.push(tail);
  }

  return statements;
}

function filterMergeStatements(statements) {
  return statements.filter((statement) => {
    const normalized = statement.replace(/\s+/g, ' ').trim();
    if (!normalized) return false;
    if (DESTRUCTIVE_PATTERNS.some((pattern) => pattern.test(normalized))) {
      return false;
    }
    if (/^SET\s+NAMES/i.test(normalized)) return true;
    if (/^SET\s+FOREIGN_KEY_CHECKS/i.test(normalized)) return true;
    // Skip LOCK/UNLOCK — not needed for restore and can leave the session locked
    if (/^LOCK\s+TABLES/i.test(normalized)) return false;
    if (/^UNLOCK\s+TABLES/i.test(normalized)) return false;
    if (/^INSERT\s+INTO/i.test(normalized)) return true;
    return false;
  });
}

async function tableExists(connection, tableName) {
  const [[row]] = await connection.query(
    `SELECT COUNT(*) AS total
     FROM information_schema.tables
     WHERE table_schema = DATABASE() AND table_name = ?`,
    [tableName]
  );
  return Number(row.total) > 0;
}

async function relationType(connection, tableName) {
  const [[row]] = await connection.query(
    `SELECT TABLE_TYPE AS table_type
     FROM information_schema.tables
     WHERE table_schema = DATABASE() AND table_name = ?
     LIMIT 1`,
    [tableName]
  );
  return row?.table_type || null;
}

async function detectNormalizedSchema(connection) {
  const hasBankBase = await tableExists(connection, 'bank_accounts_base');
  const hasInvBase = await tableExists(connection, 'investments_base');
  if (!hasBankBase && !hasInvBase) return false;
  const bankType = await relationType(connection, 'bank_accounts');
  const invType = await relationType(connection, 'investments');
  // View, missing/broken logical name, or base-only install.
  return (
    hasBankBase && (bankType === 'VIEW' || bankType == null)
  ) || (
    hasInvBase && (invType === 'VIEW' || invType == null)
  );
}

/** Physical table to TRUNCATE / COUNT for a logical export name. */
async function resolveCountTable(connection, logicalName, normalizedSchema) {
  if (normalizedSchema && LOGICAL_BASE[logicalName]) {
    const base = LOGICAL_BASE[logicalName];
    if (await tableExists(connection, base)) return base;
  }
  if (await tableExists(connection, logicalName)) return logicalName;
  return null;
}

async function clearAllTables(connection) {
  await connection.query('SET FOREIGN_KEY_CHECKS=0');
  const normalized = await detectNormalizedSchema(connection);
  const truncateOrder = normalized
    ? [
        'bank_transactions_base',
        'bank_budgets_base',
        'bank_category_rules_base',
        'bank_accounts_base',
        'investment_history',
        'investment_transactions',
        'mutual_fund_nav_history',
        'investments_base',
        'investment_category_links',
        'investment_sub_types'
      ]
    : [...TABLES].reverse();

  for (const table of truncateOrder) {
    if (await tableExists(connection, table)) {
      const type = await relationType(connection, table);
      if (type === 'VIEW') continue;
      await connection.query(`TRUNCATE TABLE \`${table}\``);
    }
  }

  // Flat-schema tables (when not normalized).
  if (!normalized) {
    for (const table of TABLES) {
      if (!(await tableExists(connection, table))) continue;
      if ((await relationType(connection, table)) === 'VIEW') continue;
      await connection.query(`TRUNCATE TABLE \`${table}\``);
    }
  }

  await connection.query('SET FOREIGN_KEY_CHECKS=1');
}

function parseSqlLiteral(token) {
  const t = token.trim();
  if (/^null$/i.test(t)) return null;
  if (/^-?\d+(\.\d+)?$/.test(t)) return Number(t);
  if (t.startsWith("'") && t.endsWith("'")) {
    return t.slice(1, -1).replace(/''/g, "'").replace(/\\\\/g, '\\');
  }
  return t;
}

function splitCsvRespectingQuotes(text) {
  const parts = [];
  let current = '';
  let inQuote = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === "'" && inQuote && text[i + 1] === "'") {
      current += "''";
      i++;
      continue;
    }
    if (ch === "'") {
      inQuote = !inQuote;
      current += ch;
      continue;
    }
    if (ch === ',' && !inQuote) {
      parts.push(current.trim());
      current = '';
      continue;
    }
    current += ch;
  }
  if (current.length || parts.length) parts.push(current.trim());
  return parts;
}

function splitValueGroups(valuesSql) {
  const groups = [];
  let depth = 0;
  let current = '';
  let inQuote = false;
  for (let i = 0; i < valuesSql.length; i++) {
    const ch = valuesSql[i];
    if (ch === "'" && inQuote && valuesSql[i + 1] === "'") {
      if (depth >= 1) current += "''";
      i++;
      continue;
    }
    if (ch === "'") {
      inQuote = !inQuote;
      if (depth >= 1) current += ch;
      continue;
    }
    if (!inQuote && ch === '(') {
      depth += 1;
      if (depth === 1) {
        current = '';
        continue;
      }
    }
    if (!inQuote && ch === ')') {
      depth -= 1;
      if (depth === 0) {
        groups.push(current);
        current = '';
        continue;
      }
    }
    if (depth >= 1) current += ch;
  }
  return groups;
}

function parseInsertStatement(statement) {
  const match = statement.match(
    /^INSERT\s+(?:IGNORE\s+)?INTO\s+`?([A-Za-z0-9_]+)`?\s*\(([^)]+)\)\s*VALUES\s*([\s\S]+)$/i
  );
  if (!match) return null;
  const table = match[1];
  const columns = match[2].split(',').map((c) => c.trim().replace(/`/g, ''));
  const groups = splitValueGroups(match[3].replace(/;\s*$/, ''));
  const rows = groups.map((group) => {
    const values = splitCsvRespectingQuotes(group).map(parseSqlLiteral);
    const row = {};
    columns.forEach((col, idx) => {
      row[col] = values[idx] === undefined ? null : values[idx];
    });
    return row;
  });
  return { table, columns, rows };
}

async function ensureBankId(connection, cache, bankName) {
  const name = String(bankName || '').trim() || 'Unknown';
  if (cache.banks.has(name)) return cache.banks.get(name);
  const [existing] = await connection.query('SELECT id FROM banks WHERE name = ? LIMIT 1', [name]);
  if (existing[0]) {
    cache.banks.set(name, existing[0].id);
    return existing[0].id;
  }
  const [result] = await connection.query('INSERT INTO banks (name) VALUES (?)', [name]);
  cache.banks.set(name, result.insertId);
  return result.insertId;
}

async function ensureBranchId(connection, cache, bankId, branchName, ifsc) {
  const branch = String(branchName || '').trim();
  const code = String(ifsc || '').trim();
  if (!branch && !code) return null;
  const key = `${bankId}|${code}|${branch}`;
  if (cache.branches.has(key)) return cache.branches.get(key);

  if (code) {
    const [byIfsc] = await connection.query(
      'SELECT id FROM bank_branches WHERE bank_id = ? AND ifsc = ? LIMIT 1',
      [bankId, code]
    );
    if (byIfsc[0]) {
      cache.branches.set(key, byIfsc[0].id);
      return byIfsc[0].id;
    }
  }
  if (branch) {
    const [byName] = await connection.query(
      'SELECT id FROM bank_branches WHERE bank_id = ? AND name = ? LIMIT 1',
      [bankId, branch]
    );
    if (byName[0]) {
      cache.branches.set(key, byName[0].id);
      return byName[0].id;
    }
  }

  const [result] = await connection.query(
    'INSERT INTO bank_branches (bank_id, ifsc, name) VALUES (?, ?, ?)',
    [bankId, code || null, branch || code || 'Main']
  );
  cache.branches.set(key, result.insertId);
  return result.insertId;
}

async function ensureCategoryId(connection, cache, categoryName) {
  if (categoryName == null || categoryName === '') return null;
  const name = String(categoryName).trim();
  if (!name) return null;
  if (cache.categories.has(name)) return cache.categories.get(name);
  const [existing] = await connection.query(
    'SELECT id FROM bank_categories WHERE name = ? LIMIT 1',
    [name]
  );
  if (existing[0]) {
    cache.categories.set(name, existing[0].id);
    return existing[0].id;
  }
  const [result] = await connection.query(
    'INSERT INTO bank_categories (name) VALUES (?)',
    [name]
  );
  cache.categories.set(name, result.insertId);
  return result.insertId;
}

function createLookupCache() {
  return {
    banks: new Map(),
    branches: new Map(),
    categories: new Map(),
    platforms: new Map(),
    investmentTypes: new Map(),
    subTypes: new Map(),
    invCategories: new Map(),
    schemes: new Map(),
    tableColumns: new Map()
  };
}

async function ensureNamedId(connection, cacheMap, table, name, extraCols = null, extraVals = []) {
  const key = String(name || '').trim();
  if (!key) return null;
  if (cacheMap.has(key)) return cacheMap.get(key);
  const [existing] = await connection.query(`SELECT id FROM \`${table}\` WHERE name = ? LIMIT 1`, [key]);
  if (existing[0]) {
    cacheMap.set(key, existing[0].id);
    return existing[0].id;
  }
  const cols = ['name', ...(extraCols || [])];
  const [result] = await connection.query(
    `INSERT INTO \`${table}\` (${cols.map((c) => `\`${c}\``).join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`,
    [key, ...extraVals]
  );
  cacheMap.set(key, result.insertId);
  return result.insertId;
}

async function ensureInvestmentTypeId(connection, cache, typeName) {
  return ensureNamedId(connection, cache.investmentTypes, 'investment_types', typeName);
}

async function ensurePlatformId(connection, cache, platformName) {
  return ensureNamedId(connection, cache.platforms, 'platforms', platformName);
}

async function ensureSubTypeId(connection, cache, typeName, subTypeName, preferredId = null) {
  const name = String(subTypeName || '').trim();
  if (!name) return null;
  const typeId = await ensureInvestmentTypeId(connection, cache, typeName);
  const key = `${typeId || 0}|${name}`;
  if (cache.subTypes.has(key)) return cache.subTypes.get(key);

  const [existing] = await connection.query(
    `SELECT id FROM investment_sub_types
     WHERE name = ? AND (investment_type_id <=> ?)
     LIMIT 1`,
    [name, typeId]
  );
  if (existing[0]) {
    cache.subTypes.set(key, existing[0].id);
    return existing[0].id;
  }

  if (preferredId != null) {
    const [byId] = await connection.query(
      'SELECT id FROM investment_sub_types WHERE id = ? LIMIT 1',
      [preferredId]
    );
    if (!byId[0]) {
      await connection.query(
        `INSERT INTO investment_sub_types (id, investment_type_id, name, is_listed, created_at)
         VALUES (?, ?, ?, 1, CURRENT_TIMESTAMP)`,
        [preferredId, typeId, name]
      );
      cache.subTypes.set(key, preferredId);
      return preferredId;
    }
  }

  const [result] = await connection.query(
    `INSERT INTO investment_sub_types (investment_type_id, name, is_listed, created_at)
     VALUES (?, ?, 1, CURRENT_TIMESTAMP)`,
    [typeId, name]
  );
  cache.subTypes.set(key, result.insertId);
  return result.insertId;
}

async function ensureInvCategoryId(connection, cache, categoryName) {
  return ensureNamedId(connection, cache.invCategories, 'investment_categories', categoryName);
}

function normalizeSchemeCode(value) {
  if (value == null) return null;
  let text = String(value).trim();
  if (!text || text.toLowerCase() === 'null') return null;
  if (/^\d+\.0+$/.test(text)) text = text.replace(/\.0+$/, '');
  return text;
}

async function findSchemeIdByCode(connection, code) {
  const [rows] = await connection.query(
    'SELECT id FROM mutual_fund_schemes WHERE TRIM(scheme_code) = ? ORDER BY id ASC LIMIT 1',
    [code]
  );
  return rows[0] ? rows[0].id : null;
}

/** Same display name with no scheme code. Does not attach to a different coded plan. */
async function findSchemeIdByName(connection, name) {
  const [rows] = await connection.query(
    `SELECT id FROM mutual_fund_schemes
     WHERE scheme_name = ?
       AND (scheme_code IS NULL OR TRIM(scheme_code) = '')
     ORDER BY id ASC
     LIMIT 1`,
    [name]
  );
  return rows[0] ? rows[0].id : null;
}

/**
 * Reuse mutual_fund_schemes by scheme_code. A code that is already in the
 * table keeps that row — imports must not insert a second entry for it.
 */
async function ensureSchemeId(connection, cache, schemeCode, schemeName) {
  const code = normalizeSchemeCode(schemeCode);
  const name = schemeName != null && String(schemeName).trim() ? String(schemeName).trim() : null;
  if (!code && !name) return null;

  if (code && cache.schemes.has(`c:${code}`)) return cache.schemes.get(`c:${code}`);
  if (!code && name && cache.schemes.has(`n:${name.toLowerCase()}`)) {
    return cache.schemes.get(`n:${name.toLowerCase()}`);
  }

  const remember = (id, cacheName) => {
    if (code) cache.schemes.set(`c:${code}`, id);
    if (cacheName && name) cache.schemes.set(`n:${name.toLowerCase()}`, id);
    return id;
  };

  if (code) {
    const existing = await findSchemeIdByCode(connection, code);
    if (existing) return remember(existing, false);
  } else if (name) {
    const existing = await findSchemeIdByName(connection, name);
    if (existing) return remember(existing, true);
  }

  try {
    const [result] = await connection.query(
      'INSERT INTO mutual_fund_schemes (scheme_code, scheme_name) VALUES (?, ?)',
      [code, name || code]
    );
    return remember(result.insertId, !code);
  } catch (error) {
    if (code && error && (error.code === 'ER_DUP_ENTRY' || /Duplicate entry/i.test(error.message || ''))) {
      const existing = await findSchemeIdByCode(connection, code);
      if (existing) return remember(existing, false);
    }
    throw error;
  }
}

async function insertNormalizedBankAccounts(connection, rows, cache) {
  let n = 0;
  for (const row of rows) {
    const bankId = await ensureBankId(connection, cache, row.bank_name);
    const branchId = await ensureBranchId(connection, cache, bankId, row.branch, row.ifsc);
    await connection.query(
      `INSERT INTO bank_accounts_base
        (id, portfolio_id, bank_id, branch_id, account_name, account_number, account_type,
         currency, opening_balance, notes, is_active, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, COALESCE(?, CURRENT_TIMESTAMP), COALESCE(?, CURRENT_TIMESTAMP))
       ON DUPLICATE KEY UPDATE
         portfolio_id = VALUES(portfolio_id),
         bank_id = VALUES(bank_id),
         branch_id = VALUES(branch_id),
         account_name = VALUES(account_name),
         account_number = VALUES(account_number),
         account_type = VALUES(account_type),
         currency = VALUES(currency),
         opening_balance = VALUES(opening_balance),
         notes = VALUES(notes),
         is_active = VALUES(is_active),
         updated_at = VALUES(updated_at)`,
      [
        row.id,
        row.portfolio_id ?? null,
        bankId,
        branchId,
        row.account_name,
        row.account_number ?? null,
        row.account_type || 'Savings',
        row.currency || 'INR',
        row.opening_balance ?? 0,
        row.notes ?? null,
        row.is_active === 0 || row.is_active === false ? 0 : 1,
        row.created_at ?? null,
        row.updated_at ?? null
      ]
    );
    n += 1;
  }
  return n;
}

async function insertNormalizedBankTransactions(connection, rows, cache) {
  let n = 0;
  for (const row of rows) {
    const categoryId = await ensureCategoryId(connection, cache, row.category);
    await connection.query(
      `INSERT INTO bank_transactions_base
        (id, account_id, txn_date, value_date, narration, ref_no, withdrawal, deposit, balance,
         category_id, category_source, payee, txn_type, fingerprint, raw_bank, tags, notes,
         import_batch_id, linked_transfer_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
               COALESCE(?, CURRENT_TIMESTAMP), COALESCE(?, CURRENT_TIMESTAMP))
       ON DUPLICATE KEY UPDATE
         account_id = VALUES(account_id),
         txn_date = VALUES(txn_date),
         value_date = VALUES(value_date),
         narration = VALUES(narration),
         ref_no = VALUES(ref_no),
         withdrawal = VALUES(withdrawal),
         deposit = VALUES(deposit),
         balance = VALUES(balance),
         category_id = VALUES(category_id),
         category_source = VALUES(category_source),
         payee = VALUES(payee),
         txn_type = VALUES(txn_type),
         fingerprint = VALUES(fingerprint),
         raw_bank = VALUES(raw_bank),
         tags = VALUES(tags),
         notes = VALUES(notes),
         import_batch_id = VALUES(import_batch_id),
         linked_transfer_id = VALUES(linked_transfer_id),
         updated_at = VALUES(updated_at)`,
      [
        row.id,
        row.account_id,
        row.txn_date,
        row.value_date ?? null,
        row.narration ?? null,
        row.ref_no ?? null,
        row.withdrawal ?? 0,
        row.deposit ?? 0,
        row.balance ?? null,
        categoryId,
        row.category_source || 'auto',
        row.payee ?? null,
        row.txn_type ?? null,
        row.fingerprint,
        row.raw_bank ?? null,
        row.tags ?? null,
        row.notes ?? null,
        row.import_batch_id ?? null,
        row.linked_transfer_id ?? null,
        row.created_at ?? null,
        row.updated_at ?? null
      ]
    );
    n += 1;
  }
  return n;
}

async function insertNormalizedBankBudgets(connection, rows, cache) {
  let n = 0;
  for (const row of rows) {
    const categoryId = await ensureCategoryId(connection, cache, row.category);
    if (categoryId == null) continue;
    await connection.query(
      `INSERT INTO bank_budgets_base
        (id, category_id, amount, period_month, account_id, portfolio_id, notes, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, COALESCE(?, CURRENT_TIMESTAMP), COALESCE(?, CURRENT_TIMESTAMP))
       ON DUPLICATE KEY UPDATE
         category_id = VALUES(category_id),
         amount = VALUES(amount),
         period_month = VALUES(period_month),
         account_id = VALUES(account_id),
         portfolio_id = VALUES(portfolio_id),
         notes = VALUES(notes),
         updated_at = VALUES(updated_at)`,
      [
        row.id,
        categoryId,
        row.amount,
        row.period_month ?? null,
        row.account_id ?? null,
        row.portfolio_id ?? null,
        row.notes ?? null,
        row.created_at ?? null,
        row.updated_at ?? null
      ]
    );
    n += 1;
  }
  return n;
}

async function insertNormalizedBankRules(connection, rows, cache) {
  let n = 0;
  for (const row of rows) {
    const categoryId = await ensureCategoryId(connection, cache, row.category);
    if (categoryId == null) continue;
    await connection.query(
      `INSERT INTO bank_category_rules_base
        (id, pattern, match_field, category_id, priority, account_id, portfolio_id, is_active,
         match_type, flow, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, COALESCE(?, CURRENT_TIMESTAMP), COALESCE(?, CURRENT_TIMESTAMP))
       ON DUPLICATE KEY UPDATE
         pattern = VALUES(pattern),
         match_field = VALUES(match_field),
         category_id = VALUES(category_id),
         priority = VALUES(priority),
         account_id = VALUES(account_id),
         portfolio_id = VALUES(portfolio_id),
         is_active = VALUES(is_active),
         match_type = VALUES(match_type),
         flow = VALUES(flow),
         updated_at = VALUES(updated_at)`,
      [
        row.id,
        row.pattern,
        row.match_field || 'narration',
        categoryId,
        row.priority ?? 100,
        row.account_id ?? null,
        row.portfolio_id ?? null,
        row.is_active === 0 || row.is_active === false ? 0 : 1,
        row.match_type ?? null,
        row.flow ?? null,
        row.created_at ?? null,
        row.updated_at ?? null
      ]
    );
    n += 1;
  }
  return n;
}

async function insertNormalizedSubTypeNames(connection, rows, cache) {
  let n = 0;
  for (const row of rows) {
    await ensureSubTypeId(connection, cache, row.investment_type, row.name, row.id);
    n += 1;
  }
  return n;
}

async function insertNormalizedSubTypeCategories(connection, rows, cache) {
  let n = 0;
  for (const row of rows) {
    const categoryId = await ensureInvCategoryId(connection, cache, row.category);
    if (categoryId == null) continue;
    const typeId = await ensureInvestmentTypeId(connection, cache, row.investment_type);
    const subTypeId = row.sub_type_name_id ?? null;
    await connection.query(
      `INSERT INTO investment_category_links
        (id, category_id, investment_type_id, sub_type_id, created_at)
       VALUES (?, ?, ?, ?, COALESCE(?, CURRENT_TIMESTAMP))
       ON DUPLICATE KEY UPDATE
         category_id = VALUES(category_id),
         investment_type_id = VALUES(investment_type_id),
         sub_type_id = VALUES(sub_type_id)`,
      [row.id, categoryId, typeId, subTypeId, row.created_at ?? null]
    );
    n += 1;
  }
  return n;
}

async function insertNormalizedInvestments(connection, rows, cache) {
  let n = 0;
  for (const row of rows) {
    const platformId = await ensurePlatformId(connection, cache, row.website_app_name);
    const typeId = await ensureInvestmentTypeId(connection, cache, row.investment_type);
    const subTypeId = await ensureSubTypeId(connection, cache, row.investment_type, row.sub_type_name);
    const categoryId = await ensureInvCategoryId(connection, cache, row.sub_type_category);
    const schemeId = await ensureSchemeId(
      connection,
      cache,
      row.mutual_fund_scheme_code,
      row.mutual_fund_scheme_name
    );

    await connection.query(
      `INSERT INTO investments_base
        (id, portfolio_id, platform_id, investment_type_id, sub_type_id, category_id, scheme_id,
         amount, units, nav_price, nav_source, profit_loss, avg_buy_price, invested_amount,
         interest_rate, maturity_date, maturity_amount, payout_frequency, compounding, external_ref,
         investment_date, notes, created_at, updated_at, auto_renew)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
               COALESCE(?, CURRENT_TIMESTAMP), COALESCE(?, CURRENT_TIMESTAMP), ?)
       ON DUPLICATE KEY UPDATE
         portfolio_id = VALUES(portfolio_id),
         platform_id = VALUES(platform_id),
         investment_type_id = VALUES(investment_type_id),
         sub_type_id = VALUES(sub_type_id),
         category_id = VALUES(category_id),
         scheme_id = VALUES(scheme_id),
         amount = VALUES(amount),
         units = VALUES(units),
         nav_price = VALUES(nav_price),
         nav_source = VALUES(nav_source),
         profit_loss = VALUES(profit_loss),
         avg_buy_price = VALUES(avg_buy_price),
         invested_amount = VALUES(invested_amount),
         interest_rate = VALUES(interest_rate),
         maturity_date = VALUES(maturity_date),
         maturity_amount = VALUES(maturity_amount),
         payout_frequency = VALUES(payout_frequency),
         compounding = VALUES(compounding),
         external_ref = VALUES(external_ref),
         investment_date = VALUES(investment_date),
         notes = VALUES(notes),
         updated_at = VALUES(updated_at),
         auto_renew = VALUES(auto_renew)`,
      [
        row.id,
        row.portfolio_id ?? null,
        platformId,
        typeId,
        subTypeId,
        categoryId,
        schemeId,
        row.amount ?? 0,
        row.units ?? null,
        row.nav_price ?? null,
        row.nav_source ?? null,
        row.profit_loss ?? null,
        row.avg_buy_price ?? null,
        row.invested_amount ?? null,
        row.interest_rate ?? null,
        row.maturity_date ?? null,
        row.maturity_amount ?? null,
        row.payout_frequency ?? null,
        row.compounding ?? null,
        row.external_ref ?? null,
        row.investment_date,
        row.notes ?? null,
        row.created_at ?? null,
        row.updated_at ?? null,
        row.auto_renew ?? null
      ]
    );
    n += 1;
  }
  return n;
}

async function tryNormalizedInsert(connection, statement, cache, normalizedSchema) {
  if (!normalizedSchema) return null;
  const parsed = parseInsertStatement(statement);
  if (!parsed || !LOGICAL_BASE[parsed.table]) return null;
  if (!(await tableExists(connection, LOGICAL_BASE[parsed.table]))) return null;

  if (parsed.table === 'bank_accounts') {
    return insertNormalizedBankAccounts(connection, parsed.rows, cache);
  }
  if (parsed.table === 'bank_transactions') {
    return insertNormalizedBankTransactions(connection, parsed.rows, cache);
  }
  if (parsed.table === 'bank_budgets') {
    return insertNormalizedBankBudgets(connection, parsed.rows, cache);
  }
  if (parsed.table === 'bank_category_rules') {
    return insertNormalizedBankRules(connection, parsed.rows, cache);
  }
  if (parsed.table === 'sub_type_names') {
    return insertNormalizedSubTypeNames(connection, parsed.rows, cache);
  }
  if (parsed.table === 'sub_type_categories') {
    return insertNormalizedSubTypeCategories(connection, parsed.rows, cache);
  }
  if (parsed.table === 'investments') {
    return insertNormalizedInvestments(connection, parsed.rows, cache);
  }
  return null;
}

async function getTableColumnSet(connection, cache, tableName) {
  if (cache.tableColumns.has(tableName)) return cache.tableColumns.get(tableName);
  const physical = (LOGICAL_BASE[tableName] && await tableExists(connection, LOGICAL_BASE[tableName]))
    ? LOGICAL_BASE[tableName]
    : tableName;
  if (!(await tableExists(connection, physical))) {
    cache.tableColumns.set(tableName, null);
    return null;
  }
  const [rows] = await connection.query(
    `SELECT COLUMN_NAME AS name
     FROM information_schema.columns
     WHERE table_schema = DATABASE() AND table_name = ?`,
    [physical]
  );
  const set = new Set(rows.map((r) => r.name));
  cache.tableColumns.set(tableName, set);
  return set;
}

function escapeSqlLiteral(value) {
  if (value === null || value === undefined) return 'NULL';
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  if (typeof value === 'boolean') return value ? '1' : '0';
  return `'${String(value).replace(/\\/g, '\\\\').replace(/'/g, "''")}'`;
}

/**
 * Drop columns that are not on the target table (e.g. synthetic export `pf_id`
 * from portfolio-scoped SELECTs) so history/txn inserts can succeed.
 */
async function scrubInsertUnknownColumns(connection, statement, cache) {
  const parsed = parseInsertStatement(statement);
  if (!parsed) return statement;
  // Normalized banking/investments inserts are handled separately.
  if (LOGICAL_BASE[parsed.table] && await tableExists(connection, LOGICAL_BASE[parsed.table])) {
    return statement;
  }
  const allowed = await getTableColumnSet(connection, cache, parsed.table);
  if (!allowed) return statement;

  const keepCols = parsed.columns.filter((c) => allowed.has(c));
  if (keepCols.length === parsed.columns.length) return statement;
  if (!keepCols.length) {
    throw new Error(`INSERT into \`${parsed.table}\` has no columns that exist on the target table`);
  }

  const batches = [];
  const batchSize = 100;
  for (let i = 0; i < parsed.rows.length; i += batchSize) {
    const slice = parsed.rows.slice(i, i + batchSize);
    const values = slice.map((row) => {
      const vals = keepCols.map((col) => escapeSqlLiteral(row[col]));
      return `(${vals.join(', ')})`;
    });
    batches.push(
      `INSERT INTO \`${parsed.table}\` (${keepCols.map((c) => `\`${c}\``).join(', ')}) VALUES\n${values.join(',\n')}`
    );
  }
  return batches;
}

async function importDatabaseSql(pool, sqlText, { freshInstall = false } = {}) {
  if (!sqlText || !String(sqlText).trim()) {
    throw new Error('SQL content is empty');
  }

  const cleaned = stripSqlComments(String(sqlText));
  let statements = splitSqlStatements(cleaned);

  if (!freshInstall) {
    statements = filterMergeStatements(statements);
  }

  if (!statements.length) {
    throw new Error('No executable SQL statements found in file');
  }

  await ensureTablesExist();

  const connection = await pool.getConnection();
  const errors = [];
  let executed = 0;
  let skipped = 0;
  const lookupCache = createLookupCache();

  try {
    await connection.query('SET FOREIGN_KEY_CHECKS=0');

    const normalizedSchema = await detectNormalizedSchema(connection);

    if (freshInstall) {
      await clearAllTables(connection);
    }

    for (const statement of statements) {
      const normalized = statement.replace(/\s+/g, ' ').trim();
      if (!normalized) continue;
      // Always ignore session lock statements from dumps
      if (/^LOCK\s+TABLES/i.test(normalized) || /^UNLOCK\s+TABLES/i.test(normalized)) {
        continue;
      }

      try {
        const rewritten = await tryNormalizedInsert(
          connection,
          statement,
          lookupCache,
          normalizedSchema
        );
        if (rewritten != null) {
          executed += 1;
          continue;
        }

        let toRun = statement;
        if (/^INSERT\s+/i.test(normalized)) {
          toRun = await scrubInsertUnknownColumns(connection, statement, lookupCache);
        }
        if (Array.isArray(toRun)) {
          for (const part of toRun) {
            await connection.query(part);
          }
        } else {
          await connection.query(toRun);
        }
        executed++;
      } catch (error) {
        if (!freshInstall && /Duplicate entry/i.test(error.message)) {
          skipped++;
          continue;
        }
        // View-backed tables are non-insertable; try rewrite even if detection missed.
        if (/not insertable-into|doesn't exist|not updatable/i.test(error.message)) {
          try {
            const fallback = await tryNormalizedInsert(connection, statement, lookupCache, true);
            if (fallback != null) {
              executed += 1;
              continue;
            }
          } catch (rewriteErr) {
            errors.push(rewriteErr.message);
            continue;
          }
        }
        // Unknown-column dumps (e.g. pf_id): scrub and retry once.
        if (/Unknown column/i.test(error.message) && /^INSERT\s+/i.test(normalized)) {
          try {
            const scrubbed = await scrubInsertUnknownColumns(connection, statement, lookupCache);
            if (Array.isArray(scrubbed)) {
              for (const part of scrubbed) await connection.query(part);
            } else if (scrubbed !== statement) {
              await connection.query(scrubbed);
            } else {
              throw error;
            }
            executed += 1;
            continue;
          } catch (scrubErr) {
            errors.push(scrubErr.message);
            continue;
          }
        }
        errors.push(error.message);
      }
    }

    await connection.query('UNLOCK TABLES').catch(() => {});
    await connection.query('SET FOREIGN_KEY_CHECKS=1');

    const counts = {};
    for (const table of TABLES) {
      try {
        const physical = await resolveCountTable(connection, table, normalizedSchema);
        if (!physical) {
          counts[table] = 0;
          continue;
        }
        const [[{ total }]] = await connection.query(
          `SELECT COUNT(*) AS total FROM \`${physical}\``
        );
        counts[table] = total;
      } catch (countErr) {
        counts[table] = 0;
        errors.push(`count ${table}: ${countErr.message}`);
      }
    }

    if (errors.length && executed === 0) {
      throw new Error(errors[0]);
    }

    return {
      freshInstall,
      executed,
      skipped,
      errors,
      tableCounts: counts,
      normalizedSchema
    };
  } finally {
    try {
      await connection.query('UNLOCK TABLES');
      await connection.query('SET FOREIGN_KEY_CHECKS=1');
    } catch (_) {
      // ignore cleanup errors
    }
    connection.release();
  }
}

module.exports = {
  clearAllTables,
  importDatabaseSql,
  stripSqlComments,
  splitSqlStatements
};
