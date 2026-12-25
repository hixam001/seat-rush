'use strict';

/**
 * Serves the internal component kit (web/) for review and browser tests.
 * Not part of the API; it only serves static files.
 * Usage: node scripts/ui-kit-server.js   (UI_KIT_PORT, default 4173)
 */
const path = require('node:path');
const express = require('express');

const WEB_ROOT = path.join(__dirname, '..', 'web');

function createKitApp() {
  const app = express();
  app.use(express.static(WEB_ROOT, {
    setHeaders: (res, file) => {
      if (file.endsWith('.mjs')) res.type('text/javascript');
    },
  }));
  app.get('/', (_req, res) => res.redirect('/kit/'));
  return app;
}

if (require.main === module) {
  const port = Number(process.env.UI_KIT_PORT || 4173);
  createKitApp().listen(port, '127.0.0.1', () => {
    process.stdout.write(`Component kit at http://127.0.0.1:${port}/kit/\n`);
  });
}

module.exports = { createKitApp, WEB_ROOT };
