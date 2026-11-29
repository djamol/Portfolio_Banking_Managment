const assert = require('node:assert/strict');
const test = require('node:test');
const express = require('express');
const configRoutes = require('../routes/config');

test('public config returns only valid, unique backend URLs without credentials', async () => {
  const original = process.env.API_BACKEND_URLS;
  process.env.API_BACKEND_URLS = ' http://localhost:3000/,https://example.com:3001, http://localhost:3000, ftp://example.com, https://user:secret@example.com, not-a-url ';
  const app = express();
  app.use('/api/config', configRoutes);
  const server = await new Promise((resolve) => {
    const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
  });
  try {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/config`);
    const result = await response.json();
    assert.equal(response.status, 200);
    assert.deepEqual(result.data.apiBackendUrls, ['http://localhost:3000', 'https://example.com:3001']);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    if (original === undefined) delete process.env.API_BACKEND_URLS;
    else process.env.API_BACKEND_URLS = original;
  }
});