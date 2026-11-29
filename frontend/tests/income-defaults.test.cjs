const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const typescript = require('typescript');

const source = fs.readFileSync(path.join(__dirname, '../src/app/utils/category-rollup.util.ts'), 'utf8');
const compiled = typescript.transpileModule(source, {
  compilerOptions: { module: typescript.ModuleKind.CommonJS, target: typescript.ScriptTarget.ES2020 }
}).outputText;
const helpers = {};
vm.runInNewContext(compiled, { exports: helpers, require: () => ({}) });

const legacyDefaults = [
  'Income_Interest_Bank', 'Income_Interest_Bond', 'Income_Salary_Payroll',
  'Income_Insurance_Payout', 'Income_Other_Credit', 'Income_Peer_UPI', 'Income_Cashback_Card'
];

test('default income excludes ambiguous credits while retaining classified income', () => {
  const result = Array.from(helpers.defaultIncomeCategories([
    ...legacyDefaults, 'Income / Other / Credit', 'Income / Peer / UPI', 'Transfer_Self_Own'
  ]));
  assert.deepEqual(result.sort(), legacyDefaults.filter((category) => !/Income_(Other|Peer)_/.test(category)).sort());
});

test('migrates only an exact legacy default selection', () => {
  const migrated = Array.from(helpers.migrateLegacyIncomeCategories(legacyDefaults, legacyDefaults, legacyDefaults));
  assert.equal(migrated.includes('Income_Other_Credit'), false);
  assert.equal(migrated.includes('Income_Peer_UPI'), false);
  const custom = ['Income_Other_Credit', 'Income_Salary_Payroll'];
  assert.deepEqual(Array.from(helpers.migrateLegacyIncomeCategories(custom, legacyDefaults, legacyDefaults)), custom);
  assert.deepEqual(Array.from(helpers.migrateLegacyIncomeCategories([], legacyDefaults, legacyDefaults)), []);
});

test('identifies ambiguous credit categories without matching salary or interest', () => {
  assert.equal(helpers.isAmbiguousIncomeCategory('Income_Other_Credit'), true);
  assert.equal(helpers.isAmbiguousIncomeCategory('Income / Peer / UPI'), true);
  assert.equal(helpers.isAmbiguousIncomeCategory('Income_Interest_Bank'), false);
  assert.equal(helpers.isAmbiguousIncomeCategory('Income_Salary_Payroll'), false);
});