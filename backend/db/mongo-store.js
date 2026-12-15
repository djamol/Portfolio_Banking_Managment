const { getDb } = require('../config/mongodb');
const { resolveWritablePortfolioId, runUnrestricted } = require('../utils/portfolio-scope');
const mutualFundNavStore = require('./mutual-fund-nav-store');

const INVESTMENT_TYPES = [
  'FD', 'Stock', 'ETF', 'Bond', 'Mutual Fund', 'Crypto', 'PPF', 'EPF', 'Saving Bank Balance', 'Real Estate'
];

function toDateString(value) {
  if (!value) return null;
  if (value instanceof Date) {
    const y = value.getFullYear();
    const m = String(value.getMonth() + 1).padStart(2, '0');
    const d = String(value.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  const s = String(value).trim();
  if (/^\d{4}-\d{2}-\d{2}T/.test(s)) {
    const parsed = new Date(s);
    if (!Number.isNaN(parsed.getTime())) {
      const y = parsed.getFullYear();
      const m = String(parsed.getMonth() + 1).padStart(2, '0');
      const d = String(parsed.getDate()).padStart(2, '0');
      return `${y}-${m}-${d}`;
    }
  }
  return s.slice(0, 10);
}

function toDateTime(value) {
  if (!value) return null;
  if (value instanceof Date) return value;
  return new Date(value);
}

function formatDoc(doc) {
  if (!doc) return null;
  const { _id, ...rest } = doc;
  return {
    ...rest,
    id: rest.id ?? _id,
    investment_date: toDateString(rest.investment_date),
    change_date: rest.change_date ? toDateString(rest.change_date) : rest.change_date,
    txn_date: rest.txn_date ? toDateString(rest.txn_date) : rest.txn_date,
    amount: rest.amount != null ? Number(rest.amount) : rest.amount,
    units: rest.units != null ? Number(rest.units) : rest.units,
    nav_price: rest.nav_price != null ? Number(rest.nav_price) : rest.nav_price,
    nav_source: rest.nav_source || null,
    mutual_fund_scheme_name: rest.mutual_fund_scheme_name || null,
    profit_loss: rest.profit_loss != null ? Number(rest.profit_loss) : rest.profit_loss,
    avg_buy_price: rest.avg_buy_price != null ? Number(rest.avg_buy_price) : rest.avg_buy_price,
    invested_amount: rest.invested_amount != null ? Number(rest.invested_amount) : rest.invested_amount,
    interest_rate: rest.interest_rate != null ? Number(rest.interest_rate) : null,
    maturity_date: rest.maturity_date ? toDateString(rest.maturity_date) : null,
    maturity_amount: rest.maturity_amount != null ? Number(rest.maturity_amount) : null,
    payout_frequency: rest.payout_frequency || null,
    compounding: rest.compounding || null,
    external_ref: rest.external_ref || null,
    created_at: rest.created_at ? new Date(rest.created_at).toISOString() : rest.created_at,
    updated_at: rest.updated_at ? new Date(rest.updated_at).toISOString() : rest.updated_at
  };
}

async function nextId(collectionName) {
  const db = getDb();
  const result = await db.collection('counters').findOneAndUpdate(
    { _id: collectionName },
    { $inc: { seq: 1 } },
    { upsert: true, returnDocument: 'after' }
  );
  return result.seq;
}

async function syncCounter(collectionName, maxId) {
  if (!maxId) return;
  const db = getDb();
  const current = await db.collection('counters').findOne({ _id: collectionName });
  if (!current || current.seq < maxId) {
    await db.collection('counters').updateOne(
      { _id: collectionName },
      { $set: { seq: maxId } },
      { upsert: true }
    );
  }
}

async function getAllInvestments() {
  const rows = await getDb().collection('investments')
    .find({})
    .sort({ investment_date: -1, created_at: -1 })
    .toArray();
  return rows.map(formatDoc);
}

async function searchInvestments(criteria) {
  const filter = {};
  if (criteria.website_app_name) filter.website_app_name = criteria.website_app_name;
  if (criteria.sub_type_name) filter.sub_type_name = criteria.sub_type_name;
  if (criteria.sub_type_category) filter.sub_type_category = criteria.sub_type_category;

  const rows = await getDb().collection('investments')
    .find(filter)
    .sort({ investment_date: -1, created_at: -1 })
    .toArray();
  return rows.map(formatDoc);
}

async function getInvestmentById(id) {
  const numId = Number(id);
  const doc = await getDb().collection('investments').findOne({ id: numId });
  return formatDoc(doc);
}

async function createInvestment(data) {
  const now = new Date();
  const id = await nextId('investments');
  const doc = {
    id,
    website_app_name: data.website_app_name,
    investment_type: data.investment_type,
    sub_type_name: data.sub_type_name || null,
    sub_type_category: data.sub_type_category || null,
    amount: Number(data.amount),
    units: data.units != null && data.units !== '' ? Number(data.units) : null,
    nav_price: data.nav_price != null && data.nav_price !== '' ? Number(data.nav_price) : null,
    nav_source: data.nav_source || null,
    mutual_fund_scheme_name: data.mutual_fund_scheme_name || null,
    mutual_fund_scheme_code: data.mutual_fund_scheme_code || null,
    profit_loss: data.profit_loss != null && data.profit_loss !== '' ? Number(data.profit_loss) : null,
    avg_buy_price: data.avg_buy_price != null && data.avg_buy_price !== '' ? Number(data.avg_buy_price) : null,
    invested_amount: data.invested_amount != null && data.invested_amount !== '' ? Number(data.invested_amount) : null,
    interest_rate: data.interest_rate != null && data.interest_rate !== '' ? Number(data.interest_rate) : null,
    maturity_date: data.maturity_date ? toDateString(data.maturity_date) : null,
    maturity_amount: data.maturity_amount != null && data.maturity_amount !== '' ? Number(data.maturity_amount) : null,
    payout_frequency: data.payout_frequency || null,
    compounding: data.compounding || null,
    external_ref: data.external_ref || null,
    investment_date: toDateString(data.investment_date),
    notes: data.notes || null,
    portfolio_id: resolveWritablePortfolioId(data.portfolio_id),
    created_at: now,
    updated_at: now
  };

  await getDb().collection('investments').insertOne(doc);
  await addHistory({
    investment_id: id,
    amount: doc.amount,
    units: doc.units,
    nav_price: doc.nav_price,
    invested_amount: doc.invested_amount,
    change_date: doc.investment_date,
    change_type: 'added',
    notes: doc.notes
  });

  return getInvestmentById(id);
}

async function updateInvestment(id, data) {
  const numId = Number(id);
  const existing = await getDb().collection('investments').findOne({ id: numId });
  if (!existing) return null;

  const now = new Date();
  const update = {
    website_app_name: data.website_app_name,
    investment_type: data.investment_type,
    sub_type_name: data.sub_type_name || null,
    sub_type_category: data.sub_type_category || null,
    amount: Number(data.amount),
    units: data.units != null && data.units !== '' ? Number(data.units) : null,
    nav_price: data.nav_price != null && data.nav_price !== '' ? Number(data.nav_price) : null,
    nav_source: data.nav_source || null,
    mutual_fund_scheme_name: data.mutual_fund_scheme_name || null,
    mutual_fund_scheme_code: data.mutual_fund_scheme_code || null,
    profit_loss: data.profit_loss != null && data.profit_loss !== '' ? Number(data.profit_loss) : null,
    avg_buy_price: data.avg_buy_price != null && data.avg_buy_price !== '' ? Number(data.avg_buy_price) : null,
    invested_amount: data.invested_amount != null && data.invested_amount !== '' ? Number(data.invested_amount) : null,
    interest_rate: data.interest_rate != null && data.interest_rate !== '' ? Number(data.interest_rate) : null,
    maturity_date: data.maturity_date ? toDateString(data.maturity_date) : null,
    maturity_amount: data.maturity_amount != null && data.maturity_amount !== '' ? Number(data.maturity_amount) : null,
    payout_frequency: data.payout_frequency || null,
    compounding: data.compounding || null,
    external_ref: data.external_ref || null,
    investment_date: toDateString(data.investment_date),
    notes: data.notes || null,
    updated_at: now
  };
  if (data.portfolio_id != null && data.portfolio_id !== '') {
    update.portfolio_id = resolveWritablePortfolioId(data.portfolio_id);
  }

  await getDb().collection('investments').updateOne({ id: numId }, { $set: update });

  const numOrNull = (v) => (v != null && v !== '' ? Number(v) : null);
  const amountChanged = Number(existing.amount) !== Number(data.amount);
  const valuationChanged = ['units', 'nav_price', 'invested_amount'].some(
    (key) => numOrNull(existing[key]) !== update[key]
  );
  if (amountChanged || valuationChanged) {
    let changeDate = toDateString(data.investment_date) || toDateString(new Date());
    if (!amountChanged) {
      // Never date a same-amount row before the latest snapshot, or past as-of values shift.
      const latest = await getDb().collection('investment_history')
        .find({ investment_id: numId }).sort({ change_date: -1 }).limit(1).next();
      const latestDate = latest ? toDateString(latest.change_date) : null;
      if (latestDate && latestDate > changeDate) changeDate = latestDate;
    }
    await addHistory({
      investment_id: numId,
      amount: Number(data.amount),
      units: update.units,
      nav_price: update.nav_price,
      invested_amount: update.invested_amount,
      change_date: changeDate,
      change_type: 'updated',
      notes: data.notes || null
    });
  }

  if (update.portfolio_id != null && Number(update.portfolio_id) !== Number(existing.portfolio_id)) {
    const db = getDb();
    const moved = { portfolio_id: update.portfolio_id };
    await db.collection('investment_history').updateMany({ investment_id: numId }, { $set: moved });
    await db.collection('investment_transactions').updateMany({ investment_id: numId }, { $set: moved });
    await db.collection('mutual_fund_nav_history').updateMany({ investment_id: numId }, { $set: moved });
    return runUnrestricted(() => getInvestmentById(numId));
  }

  return getInvestmentById(numId);
}

async function deleteInvestment(id) {
  const numId = Number(id);
  const existing = await getDb().collection('investments').findOne({ id: numId });
  if (!existing) return false;

  await addHistory({
    investment_id: numId,
    amount: Number(existing.amount),
    units: existing.units,
    nav_price: existing.nav_price,
    invested_amount: existing.invested_amount,
    change_date: toDateString(new Date()),
    change_type: 'removed',
    notes: existing.notes || null
  });

  await getDb().collection('investments').deleteOne({ id: numId });
  await getDb().collection('investment_history').deleteMany({ investment_id: numId });
  await getDb().collection('investment_transactions').deleteMany({ investment_id: numId });
  return true;
}

async function addHistory(entry) {
  const db = getDb();
  const investmentId = Number(entry.investment_id);
  const changeDate = toDateString(entry.change_date);
  const payload = {
    amount: Number(entry.amount),
    units: entry.units != null ? Number(entry.units) : null,
    nav_price: entry.nav_price != null ? Number(entry.nav_price) : null,
    invested_amount: entry.invested_amount != null ? Number(entry.invested_amount) : null,
    change_type: entry.change_type,
    notes: entry.notes || null
  };

  // Same-day import/update: overwrite existing history instead of stacking duplicates.
  const sameDay = await db.collection('investment_history')
    .find({ investment_id: investmentId, change_date: changeDate })
    .sort({ id: -1 })
    .toArray();

  if (sameDay.length) {
    const keepId = sameDay[0].id;
    const dropIds = sameDay.slice(1).map((row) => row.id);
    if (dropIds.length) {
      await db.collection('investment_history').deleteMany({ id: { $in: dropIds } });
    }
    await db.collection('investment_history').updateOne(
      { id: keepId },
      { $set: { ...payload, change_date: changeDate } }
    );
    return keepId;
  }

  const id = await nextId('investment_history');
  await db.collection('investment_history').insertOne({
    id,
    investment_id: investmentId,
    ...payload,
    change_date: changeDate,
    created_at: new Date()
  });
  return id;
}

async function getAllSubTypeNames() {
  const rows = await getDb().collection('sub_type_names')
    .find({})
    .sort({ investment_type: 1, name: 1 })
    .toArray();
  return rows.map(formatDoc);
}

async function getSubTypeNamesByType(investmentType) {
  const rows = await getDb().collection('sub_type_names')
    .find({ investment_type: investmentType })
    .sort({ name: 1 })
    .toArray();
  return rows.map(formatDoc);
}

async function createSubTypeName(data) {
  const existing = await getDb().collection('sub_type_names').findOne({ name: data.name });
  if (existing) {
    const err = new Error('Sub-type name already exists');
    err.code = 'ER_DUP_ENTRY';
    throw err;
  }

  const id = await nextId('sub_type_names');
  const doc = {
    id,
    name: data.name,
    investment_type: data.investment_type,
    created_at: new Date()
  };
  await getDb().collection('sub_type_names').insertOne(doc);
  return formatDoc(doc);
}

async function deleteSubTypeName(id) {
  await getDb().collection('sub_type_names').deleteOne({ id: Number(id) });
}

async function getCategories(investmentType, subTypeNameId) {
  const filter = { investment_type: investmentType };
  if (subTypeNameId && subTypeNameId !== 'null') {
    filter.$or = [
      { sub_type_name_id: Number(subTypeNameId) },
      { sub_type_name_id: null }
    ];
  }

  const categories = await getDb().collection('sub_type_categories')
    .find(filter)
    .sort({ category: 1 })
    .toArray();

  const subTypeIds = [...new Set(categories.map((c) => c.sub_type_name_id).filter(Boolean))];
  const subTypes = subTypeIds.length
    ? await getDb().collection('sub_type_names').find({ id: { $in: subTypeIds } }).toArray()
    : [];
  const subTypeMap = Object.fromEntries(subTypes.map((s) => [s.id, s.name]));

  return categories.map((c) => formatDoc({
    ...c,
    sub_type_name: c.sub_type_name_id ? subTypeMap[c.sub_type_name_id] || null : null
  }));
}

async function createCategory(data) {
  const filter = {
    category: data.category,
    investment_type: data.investment_type,
    sub_type_name_id: data.sub_type_name_id || null
  };
  const existing = await getDb().collection('sub_type_categories').findOne(filter);
  if (existing) {
    const err = new Error('Category already exists for this sub-type');
    err.code = 'ER_DUP_ENTRY';
    throw err;
  }

  const id = await nextId('sub_type_categories');
  const doc = {
    id,
    category: data.category,
    sub_type_name_id: data.sub_type_name_id || null,
    investment_type: data.investment_type,
    created_at: new Date()
  };
  await getDb().collection('sub_type_categories').insertOne(doc);

  let subTypeName = null;
  if (doc.sub_type_name_id) {
    const subType = await getDb().collection('sub_type_names').findOne({ id: doc.sub_type_name_id });
    subTypeName = subType?.name || null;
  }

  return formatDoc({ ...doc, sub_type_name: subTypeName });
}

async function getAllCategories() {
  const categories = await getDb().collection('sub_type_categories')
    .find({})
    .sort({ investment_type: 1, category: 1 })
    .toArray();

  const subTypeIds = [...new Set(categories.map((c) => c.sub_type_name_id).filter(Boolean))];
  const subTypes = subTypeIds.length
    ? await getDb().collection('sub_type_names').find({ id: { $in: subTypeIds } }).toArray()
    : [];
  const subTypeMap = Object.fromEntries(subTypes.map((s) => [s.id, s.name]));

  return categories.map((c) => formatDoc({
    ...c,
    sub_type_name: c.sub_type_name_id ? subTypeMap[c.sub_type_name_id] || null : null
  }));
}

async function deleteCategory(id) {
  await getDb().collection('sub_type_categories').deleteOne({ id: Number(id) });
}

async function findInvestmentByKey(key) {
  const doc = await getDb().collection('investments').findOne({
    website_app_name: key.website_app_name,
    investment_type: key.investment_type,
    sub_type_name: key.sub_type_name || null,
    sub_type_category: key.sub_type_category || null
  });
  return formatDoc(doc);
}

async function upsertImportedInvestment(investment, isUpdate) {
  const existing = await findInvestmentByKey(investment);
  if (existing) {
    await getDb().collection('investments').updateOne(
      { id: existing.id },
      {
        $set: {
          amount: Number(investment.amount),
          investment_date: toDateString(investment.investment_date),
          notes: investment.notes || null,
          updated_at: new Date()
        }
      }
    );
    await addHistory({
      investment_id: existing.id,
      amount: Number(investment.amount),
      change_date: toDateString(investment.investment_date),
      change_type: 'updated',
      notes: investment.notes || null
    });
    return { action: 'updated', id: existing.id };
  }

  const created = await createInvestment(investment);
  return { action: 'imported', id: created.id };
}

async function getCollectionData(collectionName) {
  const rows = await getDb().collection(collectionName).find({}).toArray();
  return rows.map((doc) => {
    const { _id, ...rest } = doc;
    return rest;
  });
}

async function clearAllCollections() {
  const db = getDb();
  // Child collections first (bank_transactions before bank_accounts)
  const collections = [
    'bank_budgets',
    'bank_category_rules',
    'bank_transactions',
    'investment_transactions',
    'investment_history',
    'investments',
    'sub_type_categories',
    'sub_type_names',
    'bank_accounts'
  ];
  for (const name of collections) {
    await db.collection(name).deleteMany({});
  }
}

async function importCollectionData(collectionName, documents, { freshInstall = false } = {}) {
  if (!documents.length) return { inserted: 0, skipped: 0 };

  const db = getDb();
  let inserted = 0;
  let skipped = 0;

  for (const raw of documents) {
    const doc = { ...raw };
    delete doc._id;
    if (doc.id != null) doc.id = Number(doc.id);

    if (doc.created_at) doc.created_at = toDateTime(doc.created_at);
    if (doc.updated_at) doc.updated_at = toDateTime(doc.updated_at);
    if (doc.investment_date) doc.investment_date = toDateString(doc.investment_date);
    if (doc.change_date) doc.change_date = toDateString(doc.change_date);
    if (doc.txn_date) doc.txn_date = toDateString(doc.txn_date);
    if (doc.value_date) doc.value_date = toDateString(doc.value_date);

    try {
      if (freshInstall) {
        await db.collection(collectionName).insertOne(doc);
        inserted++;
      } else {
        await db.collection(collectionName).updateOne(
          { id: doc.id },
          { $set: doc },
          { upsert: true }
        );
        inserted++;
      }
    } catch (error) {
      if (/duplicate/i.test(error.message)) {
        skipped++;
      } else {
        throw error;
      }
    }
  }

  const maxId = Math.max(...documents.map((d) => Number(d.id) || 0));
  await syncCounter(collectionName, maxId);
  return { inserted, skipped };
}

async function getCollectionCounts() {
  const db = getDb();
  const { COLLECTIONS } = require('../config/mongodb');
  const counts = {};
  for (const name of COLLECTIONS) {
    counts[name] = await db.collection(name).countDocuments();
  }
  return counts;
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

function buildTxnFilter(filters = {}) {
  const filter = {};
  if (filters.investment_id) filter.investment_id = Number(filters.investment_id);
  if (filters.txn_type) filter.txn_type = filters.txn_type;
  if (filters.from || filters.to) {
    filter.txn_date = {};
    if (filters.from) filter.txn_date.$gte = filters.from;
    if (filters.to) filter.txn_date.$lte = filters.to;
  }
  const limit = Math.min(Math.max(Number(filters.limit) || 100, 1), 500);
  const offset = Math.max(Number(filters.offset) || 0, 0);
  return { filter, limit, offset };
}

async function enrichTransaction(doc) {
  if (!doc) return null;
  const formatted = formatDoc(doc);
  const investment = await getInvestmentById(formatted.investment_id);
  return {
    ...formatted,
    cashflow_amount: formatted.cashflow_amount != null ? Number(formatted.cashflow_amount) : formatted.cashflow_amount,
    units: formatted.units != null ? Number(formatted.units) : formatted.units,
    price: formatted.price != null ? Number(formatted.price) : formatted.price,
    website_app_name: investment?.website_app_name || null,
    investment_type: investment?.investment_type || null,
    sub_type_name: investment?.sub_type_name || null,
    sub_type_category: investment?.sub_type_category || null
  };
}

async function listTransactions(filters = {}) {
  const db = getDb();
  const { filter, limit, offset } = buildTxnFilter(filters);
  const col = db.collection('investment_transactions');

  const [total, rows, sumAgg] = await Promise.all([
    col.countDocuments(filter),
    col.find(filter).sort({ txn_date: -1, id: -1 }).skip(offset).limit(limit).toArray(),
    col.aggregate([
      { $match: filter },
      {
        $group: {
          _id: null,
          total_inflow: {
            $sum: { $cond: [{ $gt: ['$cashflow_amount', 0] }, '$cashflow_amount', 0] }
          },
          total_outflow: {
            $sum: { $cond: [{ $lt: ['$cashflow_amount', 0] }, { $abs: '$cashflow_amount' }, 0] }
          },
          net_cashflow: { $sum: '$cashflow_amount' }
        }
      }
    ]).toArray()
  ]);

  const totals = sumAgg[0] || { total_inflow: 0, total_outflow: 0, net_cashflow: 0 };
  const enriched = await Promise.all(rows.map((r) => enrichTransaction(r)));

  return {
    rows: enriched,
    meta: {
      total,
      limit,
      offset,
      total_inflow: Number(totals.total_inflow || 0),
      total_outflow: Number(totals.total_outflow || 0),
      net_cashflow: Number(totals.net_cashflow || 0)
    }
  };
}

async function getTransactionById(id) {
  const doc = await getDb().collection('investment_transactions').findOne({ id: Number(id) });
  return enrichTransaction(doc);
}

async function createTransaction(data) {
  const investmentId = Number(data.investment_id);
  if (!investmentId) throw new Error('investment_id is required');
  if (!data.txn_date) throw new Error('txn_date is required');
  if (!VALID_TXN_TYPES.has(data.txn_type)) {
    throw new Error(`Invalid txn_type: ${data.txn_type}`);
  }

  const investment = await getInvestmentById(investmentId);
  if (!investment) throw new Error('Investment not found');

  const cashflowAmount = normalizeCashflowAmount(data.txn_type, data.cashflow_amount);
  const id = await nextId('investment_transactions');
  const now = new Date();
  const doc = {
    id,
    investment_id: investmentId,
    txn_date: toDateString(data.txn_date),
    txn_type: data.txn_type,
    units: data.units != null && data.units !== '' ? Number(data.units) : null,
    price: data.price != null && data.price !== '' ? Number(data.price) : null,
    cashflow_amount: cashflowAmount,
    notes: data.notes || null,
    created_at: now
  };
  await getDb().collection('investment_transactions').insertOne(doc);
  return getTransactionById(id);
}

async function updateTransaction(id, data) {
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

  await getDb().collection('investment_transactions').updateOne(
    { id: Number(id) },
    {
      $set: {
        investment_id: investmentId,
        txn_date: toDateString(txnDate),
        txn_type: txnType,
        units,
        price,
        cashflow_amount: cashflowAmount,
        notes
      }
    }
  );
  return getTransactionById(id);
}

async function deleteTransaction(id) {
  const result = await getDb().collection('investment_transactions').deleteOne({ id: Number(id) });
  return result.deletedCount > 0;
}

async function syncAmountsFromLatestHistory() {
  const db = getDb();
  const [investments, history] = await Promise.all([
    db.collection('investments').find({}).toArray(),
    db.collection('investment_history').find({}).toArray()
  ]);
  const latest = new Map();
  for (const h of history) {
    const prev = latest.get(h.investment_id);
    const hd = String(h.change_date || '').slice(0, 10);
    if (!prev) {
      latest.set(h.investment_id, h);
      continue;
    }
    const pd = String(prev.change_date || '').slice(0, 10);
    if (hd > pd || (hd === pd && (h.id || 0) > (prev.id || 0))) {
      latest.set(h.investment_id, h);
    }
  }
  let updated = 0;
  for (const inv of investments) {
    const h = latest.get(inv.id);
    if (!h) continue;
    if (Math.abs(Number(inv.amount) - Number(h.amount)) <= 0.009) continue;
    await db.collection('investments').updateOne(
      { id: inv.id },
      { $set: { amount: Number(h.amount), updated_at: new Date() } }
    );
    updated += 1;
  }
  return updated;
}

async function getAllTransactions() {
  const rows = await getDb().collection('investment_transactions')
    .find({}, { projection: { investment_id: 1, txn_date: 1, txn_type: 1, cashflow_amount: 1 } })
    .sort({ txn_date: 1, id: 1 })
    .toArray();
  return rows.map((r) => ({
    investment_id: r.investment_id,
    txn_date: toDateString(r.txn_date),
    txn_type: r.txn_type,
    cashflow_amount: Number(r.cashflow_amount)
  }));
}

/** Update live valuation without touching investment_date or writing history. */
async function setInvestmentValuation(id, { amount, nav_price, nav_source }) {
  const numId = Number(id);
  await getDb().collection('investments').updateOne(
    { id: numId },
    { $set: { amount: Number(amount), nav_price: Number(nav_price), nav_source, updated_at: new Date() } }
  );
  return getInvestmentById(numId);
}

module.exports = {
  INVESTMENT_TYPES,
  formatDoc,
  getAllInvestments,
  // Mongo documents are schemaless, so every field is always writable.
  listInvestmentColumns: async () => null,
  searchInvestments,
  getInvestmentById,
  createInvestment,
  updateInvestment,
  deleteInvestment,
  addHistory,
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
  getCollectionData,
  clearAllCollections,
  importCollectionData,
  getCollectionCounts,
  syncCounter,
  listTransactions,
  getTransactionById,
  createTransaction,
  updateTransaction,
  deleteTransaction,
  syncAmountsFromLatestHistory,
  saveMutualFundNavSnapshot: async (snapshot) => {
    const saved = await mutualFundNavStore.saveSnapshot(snapshot);
    const existing = await getDb().collection('investment_history').findOne({
      investment_id: Number(snapshot.investment_id),
      change_date: snapshot.snapshot_date,
      amount: Number(snapshot.value)
    });
    if (!existing) {
      await addHistory({
        investment_id: Number(snapshot.investment_id),
        amount: Number(snapshot.value),
        change_date: snapshot.snapshot_date,
        change_type: 'updated',
        notes: 'MFAPI NAV snapshot'
      });
    }
    return saved;
  },
  listMutualFundNavSnapshots: mutualFundNavStore.listSnapshots,
  listAllMutualFundNavSnapshots: mutualFundNavStore.listAllSnapshots,
  listFundValueHistorySnapshots: mutualFundNavStore.listFundValueHistorySnapshots,
  getAllTransactions,
  setInvestmentValuation,
  VALID_TXN_TYPES
};
