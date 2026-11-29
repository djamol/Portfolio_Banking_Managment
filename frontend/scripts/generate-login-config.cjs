const fs = require('node:fs');
const path = require('node:path');
const dotenv = require('dotenv');

const envPath = path.join(__dirname, '../../backend/.env');
const env = fs.existsSync(envPath) ? dotenv.parse(fs.readFileSync(envPath)) : {};
const configured = process.env.API_BACKEND_URLS ?? env.API_BACKEND_URLS ?? '';
const apiBackendUrls = [...new Set(configured.split(',').map((value) => value.trim()).filter((value) => {
  try {
    const url = new URL(value);
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password && !url.search && !url.hash;
  } catch {
    return false;
  }
}).map((value) => value.replace(/\/+$/, '')))];

const outputPath = path.join(__dirname, '../src/assets/login-config.json');
fs.mkdirSync(path.dirname(outputPath), { recursive: true });
fs.writeFileSync(outputPath, JSON.stringify({ apiBackendUrls }) + '\n');