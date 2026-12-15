const { getDb } = require('../config/mongodb');

function formatSnapshot(row) {
  if (!row) return null;
  const { _id, ...snapshot } = row;
  return {
    ...snapshot,
    id: snapshot.id ?? _id,
    units: Number(snapshot.units),
    nav_price: Number(snapshot.nav_price),
    value: Number(snapshot.value)
  };
}

async function saveSnapshot(snapshot) {
  const collection = getDb().collection('mutual_fund_nav_history');
  await collection.updateOne(
    { investment_id: Number(snapshot.investment_id), snapshot_date: snapshot.snapshot_date },
    { $set: { ...snapshot, investment_id: Number(snapshot.investment_id), updated_at: new Date() } },
    { upsert: true }
  );
  return formatSnapshot(await collection.findOne({
    investment_id: Number(snapshot.investment_id),
    snapshot_date: snapshot.snapshot_date
  }));
}

async function listSnapshots(investmentId, from, to) {
  const filter = { investment_id: Number(investmentId) };
  if (from || to) filter.snapshot_date = {};
  if (from) filter.snapshot_date.$gte = from;
  if (to) filter.snapshot_date.$lte = to;
  return (await getDb().collection('mutual_fund_nav_history')
    .find(filter).sort({ snapshot_date: 1 }).toArray()).map(formatSnapshot);
}

async function listAllSnapshots(from, to) {
  const filter = {};
  if (from || to) filter.snapshot_date = {};
  if (from) filter.snapshot_date.$gte = from;
  if (to) filter.snapshot_date.$lte = to;
  return (await getDb().collection('mutual_fund_nav_history')
    .find(filter).sort({ investment_id: 1, snapshot_date: 1 }).toArray()).map(formatSnapshot);
}

async function listFundValueHistorySnapshots(from, to) {
  const dateFilter = {};
  if (from) dateFilter.$gte = from;
  if (to) dateFilter.$lte = to;
  const investments = await getDb().collection('investments')
    .find({ investment_type: { $in: ['Mutual Fund', 'ETF'] } })
    .project({ id: 1 })
    .toArray();
  const ids = investments.map((row) => Number(row.id)).filter(Number.isFinite);
  if (!ids.length) return [];

  const historyFilter = { investment_id: { $in: ids }, amount: { $gt: 0 } };
  if (from || to) historyFilter.change_date = dateFilter;
  const rows = await getDb().collection('investment_history')
    .find(historyFilter)
    .sort({ investment_id: 1, change_date: 1, id: 1 })
    .toArray();

  return rows.map((row) => {
    const value = Number(row.amount) || 0;
    let units = Number(row.units);
    let nav = Number(row.nav_price);
    const snapshotDate = String(row.change_date || '').slice(0, 10);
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
      snapshot_date: snapshotDate,
      nav_date: snapshotDate,
      units,
      nav_price: nav,
      value,
      source: 'investment_history'
    };
  }).filter((row) => row.snapshot_date && row.nav_price > 0);
}

module.exports = { saveSnapshot, listSnapshots, listAllSnapshots, listFundValueHistorySnapshots };