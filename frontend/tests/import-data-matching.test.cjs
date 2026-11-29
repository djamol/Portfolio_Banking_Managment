const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const typescript = require('typescript');

const source = fs.readFileSync(path.join(__dirname, '../src/app/components/import-data/import-data.component.ts'), 'utf8');
const compiled = typescript.transpileModule(source, {
  compilerOptions: { module: typescript.ModuleKind.CommonJS, experimentalDecorators: true }
}).outputText;
const exportsObject = {};
vm.runInNewContext(compiled, {
  exports: exportsObject,
  require: (name) => name === '@angular/core' ? { Component: () => (target) => target } : {},
  console: { log() {}, error() {} },
  setTimeout,
  clearTimeout
});

const schemeName = 'Motilal Oswal Nifty Smallcap 250 Index Fund Direct Growth';
const holding = {
  id: 1, investment_type: 'Mutual Fund', website_app_name: 'Dhan',
  sub_type_name: 'Motilal Oswal', sub_type_category: 'Index Fund',
  mutual_fund_scheme_name: schemeName, mutual_fund_scheme_code: '147623', amount: 27718.05
};
const record = {
  originalSchemeName: schemeName, subTypeName: 'Motilal Oswal',
  subTypeCategory: 'Nifty Smallcap 250 Index Fund', presentValue: 27667.41
};
const observable = (value) => ({ toPromise: async () => value });

function makeComponent(holdings) {
  const calls = { updated: [], created: [], deleted: [] };
  const investmentService = {
    getAll: () => observable(holdings),
    update: (id, value) => { calls.updated.push({ id, value }); return observable(value); },
    create: (value) => { calls.created.push(value); return observable(value); },
    delete: (id) => { calls.deleted.push(id); return observable(null); }
  };
  const categoryService = {
    getCategories: () => observable({ data: [{ category: record.subTypeCategory }] }),
    createSubTypeName: () => observable(null),
    createCategory: () => observable(null)
  };
  const component = new exportsObject.ImportDataComponent(investmentService, categoryService, null, null, null);
  component.platformChoice = 'Dhan';
  component.investmentType = 'Mutual Fund';
  component.portfolioId = 1;
  return { component, calls };
}

test('matches the existing scheme across categories and updates it instead of creating one', async () => {
  const { component, calls } = makeComponent([holding]);
  const imported = { ...record };
  component.parsedData = [imported];
  assert.equal(component.holdingIsInImportFile(holding), true);
  await component.processParsedData([imported]);
  assert.equal(calls.updated.length, 1);
  assert.equal(calls.updated[0].id, holding.id);
  assert.equal(calls.updated[0].value.amount, imported.presentValue);
  assert.equal(calls.created.length, 0);
  assert.equal(calls.deleted.length, 0);
});

test('respects platform, investment type and conflicting scheme codes', () => {
  const { component } = makeComponent([]);
  assert.equal(component.investmentMatchesRecord({ ...holding, website_app_name: 'Other' }, record), false);
  assert.equal(component.investmentMatchesRecord({ ...holding, investment_type: 'ETF' }, record), false);
  assert.equal(component.investmentMatchesRecord(holding, { ...record, mutualFundSchemeCode: '999999' }), false);
  assert.equal(component.investmentMatchesRecord(holding, { ...record, originalSchemeName: 'Other', mutualFundSchemeCode: '147623' }), true);
});

test('does not delete or update ambiguous holdings under different categories', async () => {
  const { component, calls } = makeComponent([holding, { ...holding, id: 2, sub_type_category: record.subTypeCategory }]);
  await assert.rejects(component.processParsedData([{ ...record }]), /Multiple existing holdings match/);
  assert.equal(calls.updated.length, 0);
  assert.equal(calls.created.length, 0);
  assert.equal(calls.deleted.length, 0);
});