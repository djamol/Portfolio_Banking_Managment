const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const typescript = require('typescript');

const source = fs.readFileSync(path.join(__dirname, '../src/app/components/login/login.component.ts'), 'utf8');
const compiled = typescript.transpileModule(source, {
  compilerOptions: { module: typescript.ModuleKind.CommonJS, target: typescript.ScriptTarget.ES2020, experimentalDecorators: true }
}).outputText;
const exportsObject = {};
const storage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
let android = false;
const modules = {
  '@angular/core': { Component: () => (target) => target },
  '../../utils/api-url.util': {
    defaultApiDomain: () => android ? 'https://patilweb.com/api/v2' : 'http://localhost:3000',
    isAndroidApp: () => android,
    normalizeApiDomain: (url) => url.trim().replace(/\/+$/, '')
  },
  '../../utils/storage-crypto.util': { decryptJson: async () => null, encryptJson: async () => 'encrypted' },
  rxjs: { firstValueFrom: (value) => value }
};
vm.runInNewContext(compiled, { exports: exportsObject, require: (name) => modules[name] || {}, localStorage: storage, setTimeout, clearTimeout });
const LoginComponent = exportsObject.LoginComponent;

function makeComponent(remembered = null, localUrls = [], offline = false) {
  const requests = [];
  const http = {
    get: (url) => {
      requests.push(['get', url]);
      if (url === 'assets/login-config.json') return Promise.resolve({ apiBackendUrls: localUrls });
      if (offline) return Promise.reject(new Error('Backend unavailable'));
      return Promise.resolve({ data: {
        dbType: 'mysql',
        apiBackendUrls: url === 'http://localhost:3000/api/config' ? ['http://backend-one:3000', 'http://backend-two:3000'] : [],
        database: { host: 'configured-db', port: 3306, user: 'app', database: 'portfolio' },
        databasePresets: [{ id: 'docker', label: 'Docker', host: 'other-db', port: 3306 }]
      } });
    },
    post: (url, body) => { requests.push(['post', url, body]); return Promise.resolve({ success: true }); }
  };
  const auth = { loadRememberCredentials: async () => remembered, isAuthenticated: () => false };
  return { component: new LoginComponent(http, { navigate: () => {} }, auth), requests };
}

test('discovers backends and leaves the configured database unchanged', async () => {
  const { component, requests } = makeComponent();
  await component.ngOnInit();
  assert.equal(component.apiDomain, 'http://backend-one:3000');
  assert.equal(component.apiBackendUrls.length, 2);
  assert.equal(component.selectedDbPreset, 'server');
  assert.equal(component.dbHost, 'configured-db');
  await component.applyDatabaseConfig();
  assert.equal(requests.filter(([method]) => method === 'post').length, 0);
  component.selectedDbPreset = 'docker';
  await component.applyDatabaseConfig();
  assert.equal(requests.at(-1)[2].preset, 'docker');
});

test('loads options from bootstrap while preserving a remembered backend', async () => {
  const { component, requests } = makeComponent({ username: 'user', password: 'pass', apiDomain: 'http://backend-two:3000' });
  await component.ngOnInit();
  assert.equal(component.apiDomain, 'http://backend-two:3000');
  assert.equal(component.selectedApiOption, 'http://backend-two:3000');
  assert.deepEqual(requests.map((request) => request[1]), ['assets/login-config.json', 'http://localhost:3000/api/config', 'http://backend-two:3000/api/config']);
});

test('shows local backend options and retains custom entry when backend is offline', async () => {
  const { component } = makeComponent(null, ['http://backend-one:3000', 'http://backend-two:3000'], true);
  await component.ngOnInit();
  assert.equal(component.apiBackendUrls.length, 2);
  assert.equal(component.selectedApiOption, 'http://backend-one:3000');
  component.selectedApiOption = 'custom';
  component.onApiOptionChange();
  assert.equal(component.selectedApiOption, 'custom');
});

test('Android uses the deployed API and does not discover or change the server database', async () => {
  android = true;
  try {
    const { component, requests } = makeComponent({ username: 'user', password: 'pass', apiDomain: 'http://other' }, ['http://other']);
    await component.ngOnInit();
    assert.equal(component.apiDomain, 'https://patilweb.com/api/v2');
    assert.equal(component.rememberMe, false);
    assert.equal(component.selectedDbPreset, 'server');
    assert.deepEqual(requests.map((request) => request[1]), ['https://patilweb.com/api/v2/api/config']);
    await component.applyDatabaseConfig();
    assert.equal(requests.filter(([method]) => method === 'post').length, 0);
  } finally {
    android = false;
  }
});