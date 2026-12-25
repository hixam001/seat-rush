'use strict';

const { defineConfig } = require('@playwright/test');

const PORT = Number(process.env.UI_KIT_PORT || 4173);

module.exports = defineConfig({
  testDir: __dirname,
  testMatch: '*.spec.js',
  use: { baseURL: `http://127.0.0.1:${PORT}` },
  webServer: {
    command: 'node scripts/ui-kit-server.js',
    cwd: require('node:path').join(__dirname, '..'),
    url: `http://127.0.0.1:${PORT}/kit/`,
    reuseExistingServer: !process.env.CI,
  },
});
