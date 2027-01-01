const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const ts = require('typescript');

const source = fs.readFileSync(path.join(__dirname, '../src/app/utils/api-url.util.ts'), 'utf8');
const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;

function load(platform, origin, stored) {
  const exports = {};
  vm.runInNewContext(code, {
    exports,
    require: () => ({ Capacitor: { getPlatform: () => platform } }),
    window: { location: { origin } },
    localStorage: { getItem: () => stored },
    URL
  });
  return exports;
}

test('Android always targets the deployed backend, including the proxy path', () => {
  const api = load('android', 'https://localhost', 'http://localhost:3000');
  assert.equal(api.defaultApiDomain(), 'https://patilweb.com/api/v2');
  assert.equal(api.getApiBaseUrl(), 'https://patilweb.com/api/v2/api');
});

test('web URL selection remains unchanged', () => {
  const api = load('web', 'http://localhost:4200', 'https://example.com/v2/');
  assert.equal(api.defaultApiDomain(), 'http://localhost:3000');
  assert.equal(api.getApiBaseUrl(), 'https://example.com/v2/api');
});