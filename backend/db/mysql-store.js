const { getPool } = require('../config/database');
const { resolveWritablePortfolioId, runUnrestricted } = require('../utils/portfolio-scope');
const { resolveWritableTable, completeLookupIds, findDuplicateId } = require('../utils/writable-table');

let columnCache = new Map();
let columnCachePool = null;

/** Columns that actually exist, so a DB whose migration has not run yet still writes. */
async function tableColumns(table) {
  const pool = getPool();
  if (columnCachePool !== pool) {
    columnCache = new Map();
    columnCachePool = pool;
  }
  if (!columnCache.has(table)) {
    const [rows] = await pool.query(`SHOW COLUMNS FROM \`${table}\``);
    columnCache.set(table, new Set(rows.map((row) => row.Field)));
  }
  return columnCache.get(table);
}

async function insertRow(table, values) {
  const pool = getPool();
  const target = await resolveWritableTable(pool, table);
  const prepared = await runUnrestricted(() => completeLookupIds(pool, target, values, true));
  const columns = await tableColumns(target);
  const fields = Object.keys(prepared).filter((field) => columns.has(field) && prepared[field] !== undefined);
  try {
    const [result] = await pool.query(
      `INSERT INTO \`${target}\` (${fields.map((f) => `\`${f}\``).join(', ')})
       VALUES (${fields.map(() => '?').join(', ')})`,
      fields.map((field) => prepared[field])
    );
    return result;
  } catch (error) {
    if (error && error.code === 'ER_DUP_ENTRY') {
      const existingId = await runUnrestricted(() => findDuplicateId(pool, target, prepared, error));
      if (existingId != null) {
        await updateRow(table, prepared, existingId);
        return { insertId: existingId, affectedRows: 1 };
      }
    }
    throw error;
  }
}

async function updateRow(table, values, id) {
  const pool = getPool();
  const target = await resolveWritableTable(pool, table);
  const prepared = await runUnrestricted(() => completeLookupIds(pool, target, values, false));
  const columns = await tableColumns(target);
  const fields = Object.keys(prepared).filter((field) => columns.has(field) && prepared[field] !== undefined);
  if (!fields.length) return;
  await pool.query(
    `UPDATE \`${target}\` SET ${fields.map((f) => `\`${f}\` = ?`).join(', ')} WHERE id = ?`,
    [...fields.map((field) => prepared[field]), id]
  );
}

function investmentRow(data) {
  return {
    website_app_name: data.website_app_name,
    investment_type: data.investment_type,
    sub_type_name: data.sub_type_name || null,
    sub_type_category: data.sub_type_category || null,
    amount: data.amount,
    units: numOrNull(data.units),
    nav_price: numOrNull(data.nav_price),
    nav_source: data.nav_source || null,
    mutual_fund_scheme_code: data.mutual_fund_scheme_code || null,
    mutual_fund_scheme_name: data.mutual_fund_scheme_name || null,
    profit_loss: numOrNull(data.profit_loss),
    avg_buy_price: numOrNull(data.avg_buy_price),
    invested_amount: numOrNull(data.invested_amount),
    interest_rate: numOrNull(data.interest_rate),
    maturity_date: data.maturity_date || null,
    maturity_amount: numOrNull(data.maturity_amount),
    payout_frequency: data.payout_frequency || null,
    compounding: data.compounding || null,
    external_ref: data.external_ref || null,
    investment_date: data.investment_date,
    notes: data.notes || null
  };
}

function historyRow(investmentId, data, changeDate, changeType) {
  return {
    investment_id: investmentId,
    amount: data.amount,
    units: numOrNull(data.units),
    nav_price: numOrNull(data.nav_price),
    invested_amount: numOrNull(data.invested_amount),
    change_date: changeDate,
    change_type: changeType,
    notes: data.notes || null
  };
}

/** Same-day import/update: overwrite the existing history row instead of stacking duplicates. */
async function upsertHistoryForDate(history) {
  const pool = getPool();
  const changeDate = String(history.change_date || '').slice(0, 10);
  const investmentId = Number(history.investment_id);
  const [existing] = await pool.query(
    `SELECT id FROM investment_history
     WHERE investment_id = ? AND change_date = ?
     ORDER BY id DESC`,
    [investmentId, changeDate]
  );

  if (existing.length) {
    const keepId = existing[0].id;
    const dropIds = existing.slice(1).map((row) => row.id);
    if (dropIds.length) {
      await pool.query('DELETE FROM investment_history WHERE id IN (?)', [dropIds]);
    }
    await updateRow('investment_history', {
      amount: history.amount,
      units: history.units,
      nav_price: history.nav_price,
      invested_amount: history.invested_amount,
      change_type: history.change_type,
      notes: history.notes || null,
      ...(history.portfolio_id != null ? { portfolio_id: history.portfolio_id } : {})
    }, keepId);
    return { id: keepId, action: 'updated' };
  }

  const result = await insertRow('investment_history', history);
  return { id: result.insertId, action: 'inserted' };
}

async function listInvestmentColumns() {
  return [...await tableColumns('investments')];
}

async function getAllInvestments() {
  const pool = getPool();
  const [rows] = await pool.query(`
    SELECT * FROM investments
    ORDER BY investment_date DESC, created_at DESC
  `);
  return rows;
}

async function searchInvestments(criteria) {
  const pool = getPool();
  let query = 'SELECT * FROM investments WHERE 1=1';
  const params = [];

  if (criteria.website_app_name) {
    query += ' AND website_app_name = ?';
    params.push(criteria.website_app_name);
  }
  if (criteria.sub_type_name) {
    query += ' AND sub_type_name = ?';
    params.push(criteria.sub_type_name);
  }
  if (criteria.sub_type_category) {
    query += ' AND sub_type_category = ?';
    params.push(criteria.sub_type_category);
  }

  query += ' ORDER BY investment_date DESC, created_at DESC';
  const [rows] = await pool.query(query, params);
  return rows;
}

async function getInvestmentById(id) {
  const pool = getPool();
  const [rows] = await pool.query('SELECT * FROM investments WHERE id = ?', [id]);
  return rows[0] || null;
}

async function createInvestment(data) {
  const row = investmentRow(data);
  row.portfolio_id = resolveWritablePortfolioId(data.portfolio_id);
  const result = await insertRow('investments', row);
  const history = historyRow(result.insertId, data, data.investment_date, 'added');
  history.portfolio_id = row.portfolio_id;
  await insertRow('investment_history', history);
  return getInvestmentById(result.insertId);
}

async function readInvestmentAny(id) {
  const pool = getPool();
  return runUnrestricted(async () => {
    const [rows] = await pool.query('SELECT * FROM investments WHERE id = ?', [id]);
    return rows[0] || null;
  });
}

async function moveInvestmentTree(id, portfolioId) {
  const pool = getPool();
  const tables = ['investment_history', 'investment_transactions', 'mutual_fund_nav_history'];
  for (const table of tables) {
    try {
      await pool.query(`UPDATE \`${table}\` SET portfolio_id = ? WHERE investment_id = ?`, [portfolioId, id]);
    } catch (err) {
      if (err && err.code === 'ER_BAD_FIELD_ERROR') continue;
      throw err;
    }
  }
}

async function updateInvestment(id, data) {
  const pool = getPool();
  const [oldInvestment] = await pool.query('SELECT amount, units, nav_price, invested_amount, portfolio_id FROM investments WHERE id = ?', [id]);
  if (!oldInvestment.length) return null;

  const row = investmentRow(data);
  let nextPortfolio = null;
  if (data.portfolio_id != null && data.portfolio_id !== '') {
    nextPortfolio = resolveWritablePortfolioId(data.portfolio_id);
    row.portfolio_id = nextPortfolio;
  }
  await updateRow('investments', row, id);

  const amountChanged = Number(oldInvestment[0].amount) !== Number(data.amount);
  const valuationChanged = ['units', 'nav_price', 'invested_amount'].some(
    (key) => numOrNull(oldInvestment[0][key]) !== numOrNull(data[key])
  );
  if (amountChanged || valuationChanged) {
    let changeDate = data.investment_date || new Date().toISOString().split('T')[0];
    if (!amountChanged) {
      // Never date a same-amount row before the latest snapshot, or past as-of values shift.
      const [latest] = await pool.query(
        'SELECT MAX(change_date) AS d FROM investment_history WHERE investment_id = ?',
        [id]
      );
      const latestDate = latest[0]?.d ? String(latest[0].d).slice(0, 10) : null;
      if (latestDate && latestDate > changeDate) changeDate = latestDate;
    }
    const history = historyRow(id, data, changeDate, 'updated');
    history.portfolio_id = nextPortfolio || oldInvestment[0].portfolio_id || null;
    await upsertHistoryForDate(history);
  }

  if (nextPortfolio != null && Number(nextPortfolio) !== Number(oldInvestment[0].portfolio_id)) {
    await moveInvestmentTree(id, nextPortfolio);
    return readInvestmentAny(id);
  }
  return getInvestmentById(id);
}

function numOrNull(value) {
  return value != null && value !== '' ? Number(value) : null;
}

async function deleteInvestment(id) {
  const pool = getPool();
  const [investment] = await pool.query('SELECT * FROM investments WHERE id = ?', [id]);
  if (!investment.length) return false;

  await pool.query(
    `INSERT INTO investment_history (investment_id, amount, units, nav_price, invested_amount, change_date, change_type, notes)
     VALUES (?, ?, ?, ?, ?, ?, 'removed', ?)`,
    [
      id,
      investment[0].amount,
      investment[0].units,
      investment[0].nav_price,
      investment[0].invested_amount,
      new Date().toISOString().split('T')[0],
      investment[0].notes || null
    ]
  );

  await pool.query('DELETE FROM investments WHERE id = ?', [id]);
  return true;
}

async function getAllSubTypeNames() {
  const pool = getPool();
  const [rows] = await pool.query('SELECT * FROM sub_type_names ORDER BY investment_type, name ASC');
  return rows;
}

async function getSubTypeNamesByType(investmentType) {
  const pool = getPool();
  const [rows] = await pool.query(
    'SELECT * FROM sub_type_names WHERE investment_type = ? ORDER BY name ASC',
    [investmentType]
  );
  return rows;
}

async function createSubTypeName(data) {
  const pool = getPool();
  const result = await insertRow('sub_type_names', {
    name: data.name,
    investment_type: data.investment_type
  });
  const [rows] = await pool.query('SELECT * FROM sub_type_names WHERE id = ?', [result.insertId]);
  return rows[0];
}

async function deleteSubTypeName(id) {
  const pool = getPool();
  await pool.query('DELETE FROM sub_type_names WHERE id = ?', [id]);
}

async function getCategories(investmentType, subTypeNameId) {
  const pool = getPool();
  let query = `
    SELECT c.*, s.name as sub_type_name
    FROM sub_type_categories c
    LEFT JOIN sub_type_names s ON c.sub_type_name_id = s.id
    WHERE c.investment_type = ?
  `;
  const params = [investmentType];

  if (subTypeNameId && subTypeNameId !== 'null') {
    query += ' AND (c.sub_type_name_id = ? OR c.sub_type_name_id IS NULL)';
    params.push(subTypeNameId);
  }

  query += ' ORDER BY c.category ASC';
  const [rows] = await pool.query(query, params);
  return rows;
}

async function createCategory(data) {
  const pool = getPool();
  const result = await insertRow('sub_type_categories', {
    category: data.category,
    name: data.category,
    sub_type_name_id: data.sub_type_name_id || null,
    investment_type: data.investment_type
  });
  const [rows] = await pool.query(
    'SELECT c.*, s.name as sub_type_name FROM sub_type_categories c LEFT JOIN sub_type_names s ON c.sub_type_name_id = s.id WHERE c.id = ?',
    [result.insertId]
  );
  return rows[0];
}

async function getAllCategories() {
  const pool = getPool();
  const [rows] = await pool.query(
    `SELECT c.*, s.name as sub_type_name
     FROM sub_type_categories c
     LEFT JOIN sub_type_names s ON c.sub_type_name_id = s.id
     ORDER BY c.investment_type, c.category ASC`
  );
  return rows;
}

async function deleteCategory(id) {
  const pool = getPool();
  await pool.query('DELETE FROM sub_type_categories WHERE id = ?', [id]);
}

async function findInvestmentByKey(key) {
  const pool = getPool();
  const [rows] = await pool.query(
    `SELECT id FROM investments
     WHERE website_app_name = ? AND investment_type = ? AND sub_type_name = ? AND sub_type_category = ?
     LIMIT 1`,
    [key.website_app_name, key.investment_type, key.sub_type_name || null, key.sub_type_category || null]
  );
  return rows[0] || null;
}

async function upsertImportedInvestment(investment) {
  const existing = await findInvestmentByKey(investment);
  const row = investmentRow(investment);
  row.portfolio_id = resolveWritablePortfolioId(investment.portfolio_id);

  if (existing) {
    await updateRow('investments', {
      amount: investment.amount,
      investment_date: investment.investment_date,
      notes: investment.notes || null,
      updated_at: new Date()
    }, existing.id);
    const history = historyRow(existing.id, investment, investment.investment_date, 'updated');
    history.portfolio_id = row.portfolio_id;
    await upsertHistoryForDate(history);
    return { action: 'updated', id: existing.id };
  }

  const result = await insertRow('investments', row);
  const history = historyRow(result.insertId, investment, investment.investment_date, 'added');
  history.portfolio_id = row.portfolio_id;
  await insertRow('investment_history', history);
  return { action: 'imported', id: result.insertId };
}

const TXN_INFLOW_TYPES = new Set(['dividend', 'interest', 'sell', 'withdrawal', 'transfer_out']);
const TXN_OUTFLOW_TYPES = new Set(['buy', 'fee', 'deposit', 'transfer_in']);
const VALID_TXN_TYPES = new Set([...TXN_INFLOW_TYPES, ...TXN_OUTFLOW_TYPES]);

function normalizeCashflowAmount(txnType, amount) {
  const abs = Math.abs(Number(amount));
  if (!Number.isFinite(abs)) {
    throw new Error('cashflow_amount must be a valid number');
  }
  if (TXN_OUTFLOW_TYPES.has(txnType)) return -abs;
  if (TXN_INFLOW_TYPES.has(txnType)) return abs;
  throw new Error(`Invalid txn_type: ${txnType}`);
}

function parseTxnFilters(filters = {}) {
  const where = ['1=1'];
  const params = [];

  if (filters.investment_id) {
    where.push('t.investment_id = ?');
    params.push(Number(filters.investment_id));
  }
  if (filters.from) {
    where.push('t.txn_date >= ?');
    params.push(filters.from);
  }
  if (filters.to) {
    where.push('t.txn_date <= ?');
    params.push(filters.to);
  }
  if (filters.txn_type) {
    where.push('t.txn_type = ?');
    params.push(filters.txn_type);
  }

  const limit = Math.min(Math.max(Number(filters.limit) || 100, 1), 500);
  const offset = Math.max(Number(filters.offset) || 0, 0);
  return { where: where.join(' AND '), params, limit, offset };
}

async function listTransactions(filters = {}) {
  const pool = getPool();
  const { where, params, limit, offset } = parseTxnFilters(filters);

  const [countRows] = await pool.query(
    `SELECT COUNT(*) AS total FROM investment_transactions t WHERE ${where}`,
    params
  );
  const [sumRows] = await pool.query(
    `SELECT
       COALESCE(SUM(CASE WHEN t.cashflow_amount > 0 THEN t.cashflow_amount ELSE 0 END), 0) AS total_inflow,
       COALESCE(SUM(CASE WHEN t.cashflow_amount < 0 THEN -t.cashflow_amount ELSE 0 END), 0) AS total_outflow,
       COALESCE(SUM(t.cashflow_amount), 0) AS net_cashflow
     FROM investment_transactions t
     WHERE ${where}`,
    params
  );
  const [rows] = await pool.query(
    `SELECT
       t.*,
       i.website_app_name,
       i.investment_type,
       i.sub_type_name,
       i.sub_type_category
     FROM investment_transactions t
     LEFT JOIN investments i ON i.id = t.investment_id
     WHERE ${where}
     ORDER BY t.txn_date DESC, t.id DESC
     LIMIT ? OFFSET ?`,
    [...params, limit, offset]
  );

  const totals = sumRows[0] || { total_inflow: 0, total_outflow: 0, net_cashflow: 0 };
  return {
    rows,
    meta: {
      total: Number(countRows[0]?.total || 0),
      limit,
      offset,
      total_inflow: Number(totals.total_inflow || 0),
      total_outflow: Number(totals.total_outflow || 0),
      net_cashflow: Number(totals.net_cashflow || 0)
    }
  };
}

async function getTransactionById(id) {
  const pool = getPool();
  const [rows] = await pool.query(
    `SELECT
       t.*,
       i.website_app_name,
       i.investment_type,
       i.sub_type_name,
       i.sub_type_category
     FROM investment_transactions t
     LEFT JOIN investments i ON i.id = t.investment_id
     WHERE t.id = ?`,
    [id]
  );
  return rows[0] || null;
}

async function createTransaction(data) {
  const pool = getPool();
  const investmentId = Number(data.investment_id);
  if (!investmentId) throw new Error('investment_id is required');
  if (!data.txn_date) throw new Error('txn_date is required');
  if (!VALID_TXN_TYPES.has(data.txn_type)) {
    throw new Error(`Invalid txn_type: ${data.txn_type}`);
  }

  const investment = await getInvestmentById(investmentId);
  if (!investment) throw new Error('Investment not found');

  const cashflowAmount = normalizeCashflowAmount(data.txn_type, data.cashflow_amount);
  const [result] = await pool.query(
    `INSERT INTO investment_transactions
       (investment_id, txn_date, txn_type, units, price, cashflow_amount, notes)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [
      investmentId,
      data.txn_date,
      data.txn_type,
      data.units != null && data.units !== '' ? Number(data.units) : null,
      data.price != null && data.price !== '' ? Number(data.price) : null,
      cashflowAmount,
      data.notes || null
    ]
  );
  return getTransactionById(result.insertId);
}

async function updateTransaction(id, data) {
  const pool = getPool();
  const existing = await getTransactionById(id);
  if (!existing) return null;

  const investmentId = data.investment_id != null ? Number(data.investment_id) : Number(existing.investment_id);
  const txnType = data.txn_type || existing.txn_type;
  const txnDate = data.txn_date || existing.txn_date;
  const amountInput = data.cashflow_amount != null ? data.cashflow_amount : existing.cashflow_amount;

  if (!VALID_TXN_TYPES.has(txnType)) {
    throw new Error(`Invalid txn_type: ${txnType}`);
  }

  const investment = await getInvestmentById(investmentId);
  if (!investment) throw new Error('Investment not found');

  const cashflowAmount = normalizeCashflowAmount(txnType, amountInput);
  const units = data.units !== undefined
    ? (data.units != null && data.units !== '' ? Number(data.units) : null)
    : existing.units;
  const price = data.price !== undefined
    ? (data.price != null && data.price !== '' ? Number(data.price) : null)
    : existing.price;
  const notes = data.notes !== undefined ? (data.notes || null) : existing.notes;

  await pool.query(
    `UPDATE investment_transactions
     SET investment_id = ?, txn_date = ?, txn_type = ?, units = ?, price = ?,
         cashflow_amount = ?, notes = ?
     WHERE id = ?`,
    [investmentId, txnDate, txnType, units, price, cashflowAmount, notes, id]
  );
  return getTransactionById(id);
}

async function deleteTransaction(id) {
  const pool = getPool();
  const [result] = await pool.query('DELETE FROM investment_transactions WHERE id = ?', [id]);
  return result.affectedRows > 0;
}

/**
 * Align investments.amount with the latest investment_history row.
 * Keeps Investments list / CRUD in sync with Summary & Analytics.
 */
async function syncAmountsFromLatestHistory() {
  const pool = getPool();
  const [result] = await pool.query(`
    UPDATE investments i
    INNER JOIN (
      SELECT investment_id, amount
      FROM (
        SELECT
          investment_id,
          amount,
          ROW_NUMBER() OVER (PARTITION BY investment_id ORDER BY change_date DESC, id DESC) AS rn
        FROM investment_history
      ) ranked
      WHERE rn = 1
    ) h ON h.investment_id = i.id
    SET i.amount = h.amount
    WHERE ABS(i.amount - h.amount) > 0.009
      AND NOT (h.amount = 0 AND i.amount <> 0)
  `);
  return result.affectedRows || 0;
}

async function saveMutualFundNavSnapshot(snapshot) {
  const pool = getPool();
  const [result] = await pool.query(
    `INSERT INTO mutual_fund_nav_history
      (investment_id, snapshot_date, nav_date, units, nav_price, value, source)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE
      nav_date = VALUES(nav_date), units = VALUES(units), nav_price = VALUES(nav_price),
      value = VALUES(value), source = VALUES(source)`,
    [snapshot.investment_id, snapshot.snapshot_date, snapshot.nav_date, snapshot.units,
      snapshot.nav_price, snapshot.value, snapshot.source]
  );
  const [rows] = await pool.query(
    'SELECT * FROM mutual_fund_nav_history WHERE investment_id = ? AND snapshot_date = ?',
    [snapshot.investment_id, snapshot.snapshot_date]
  );
  await pool.query(
    `INSERT INTO investment_history (investment_id, amount, change_date, change_type, notes)
     SELECT ?, ?, ?, 'updated', ?
     WHERE NOT EXISTS (
       SELECT 1 FROM investment_history WHERE investment_id = ? AND change_date = ? AND amount = ?
     )`,
    [snapshot.investment_id, snapshot.value, snapshot.snapshot_date, 'MFAPI NAV snapshot',
      snapshot.investment_id, snapshot.snapshot_date, snapshot.value]
  );
  return rows[0] || { ...snapshot, id: result.insertId };
}

async function listMutualFundNavSnapshots(investmentId, from, to) {
  const pool = getPool();
  let sql = 'SELECT * FROM mutual_fund_nav_history WHERE investment_id = ?';
  const params = [investmentId];
  if (from) { sql += ' AND snapshot_date >= ?'; params.push(from); }
  if (to) { sql += ' AND snapshot_date <= ?'; params.push(to); }
  sql += ' ORDER BY snapshot_date ASC';
  const [rows] = await pool.query(sql, params);
  return rows;
}

async function listAllMutualFundNavSnapshots(from, to) {
  const pool = getPool();
  let sql = 'SELECT investment_id, snapshot_date, nav_date, units, nav_price, value, source FROM mutual_fund_nav_history WHERE 1 = 1';
  const params = [];
  if (from) { sql += ' AND snapshot_date >= ?'; params.push(from); }
  if (to) { sql += ' AND snapshot_date <= ?'; params.push(to); }
  sql += ' ORDER BY investment_id ASC, snapshot_date ASC';
  const [rows] = await pool.query(sql, params);
  return rows;
}

/**
 * Value series for MF/ETF fund-analytics when mutual_fund_nav_history is empty
 * or sparse. Prefer rows that still carry units/NAV; otherwise use amount.
 */
async function listFundValueHistorySnapshots(from, to) {
  const pool = getPool();
  let sql = `
    SELECT
      h.investment_id,
      DATE(h.change_date) AS snapshot_date,
      DATE(h.change_date) AS nav_date,
      h.units,
      h.nav_price,
      h.amount AS value,
      'investment_history' AS source
    FROM investment_history h
    INNER JOIN investments i ON i.id = h.investment_id
    WHERE i.investment_type IN ('Mutual Fund', 'ETF')
      AND h.amount IS NOT NULL
      AND h.amount > 0
  `;
  const params = [];
  if (from) { sql += ' AND DATE(h.change_date) >= ?'; params.push(from); }
  if (to) { sql += ' AND DATE(h.change_date) <= ?'; params.push(to); }
  sql += ' ORDER BY h.investment_id ASC, h.change_date ASC, h.id ASC';
  const [rows] = await pool.query(sql, params);
  return rows.map((row) => {
    const value = Number(row.value) || 0;
    let units = Number(row.units);
    let nav = Number(row.nav_price);
    if (!(units > 0) || !(nav > 0)) {
      if (units > 0 && value > 0) nav = value / units;
      else if (nav > 0 && value > 0) units = value / nav;
      else {
        units = 1;
        nav = value;
      }
    }
    return {
      investment_id: Number(row.investment_id),
      snapshot_date: row.snapshot_date,
      nav_date: row.nav_date,
      units,
      nav_price: nav,
      value,
      source: row.source
    };
  });
}

async function getAllTransactions() {
  const pool = getPool();
  const [rows] = await pool.query(
    'SELECT investment_id, txn_date, txn_type, cashflow_amount FROM investment_transactions ORDER BY txn_date ASC, id ASC'
  );
  return rows;
}

/** Update live valuation without touching investment_date or writing history. */
async function setInvestmentValuation(id, { amount, nav_price, nav_source }) {
  const pool = getPool();
  await pool.query(
    'UPDATE investments SET amount = ?, nav_price = ?, nav_source = ? WHERE id = ?',
    [amount, nav_price, nav_source, id]
  );
  return getInvestmentById(id);
}

module.exports = {
  getAllInvestments,
  listInvestmentColumns,
  searchInvestments,
  getInvestmentById,
  createInvestment,
  updateInvestment,
  deleteInvestment,
  getAllSubTypeNames,
  getSubTypeNamesByType,
  createSubTypeName,
  deleteSubTypeName,
  getCategories,
  createCategory,
  getAllCategories,
  deleteCategory,
  findInvestmentByKey,
  upsertImportedInvestment,
  listTransactions,
  getTransactionById,
  createTransaction,
  updateTransaction,
  deleteTransaction,
  syncAmountsFromLatestHistory,
  saveMutualFundNavSnapshot,
  listMutualFundNavSnapshots,
  listAllMutualFundNavSnapshots,
  listFundValueHistorySnapshots,
  getAllTransactions,
  setInvestmentValuation,
  VALID_TXN_TYPES
};
