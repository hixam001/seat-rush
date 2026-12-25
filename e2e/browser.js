'use strict';

/** Browser helper for the UI tests: the e2e stack plus a Chromium page. */
const assert = require('node:assert');
const { chromium } = require('@playwright/test');
const { default: AxeBuilder } = require('@axe-core/playwright');
const { startStack } = require('./harness');

async function startUi() {
  const stack = await startStack();
  let browser;
  try {
    // SEATRUSH_E2E_CHROMIUM points at another Chromium if Playwright's is not installed.
    browser = await chromium.launch({ executablePath: process.env.SEATRUSH_E2E_CHROMIUM || undefined });
  } catch (err) {
    await stack.stop();
    throw err;
  }
  const origin = stack.app.baseUrl.replace('/api/v1', '');
  const contexts = [];

  /** A fresh page (own session). Uncaught page errors fail `noErrors()`. */
  async function page({ width = 1280, base = origin } = {}) {
    const context = await browser.newContext({ baseURL: base, viewport: { width, height: 900 } });
    contexts.push(context);
    const p = await context.newPage();
    p.setDefaultTimeout(10000);
    p.errors = [];
    p.on('pageerror', (err) => p.errors.push(err.message));
    return p;
  }

  async function signedIn(user, options) {
    const p = await page(options);
    await p.goto('/#/sign-in');
    await p.getByLabel('Email').fill(user.email);
    await p.getByLabel('Password').fill('Passw0rd!x');
    await p.getByRole('button', { name: 'Sign in' }).click();
    await p.getByRole('link', { name: 'Account', exact: true }).waitFor();
    return p;
  }

  /** No axe violations, no sideways scrolling, no uncaught errors. */
  async function check(p) {
    const { violations } = await new AxeBuilder({ page: p }).analyze();
    assert.deepStrictEqual(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(' ')}`), []);
    const overflow = await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.ok(overflow <= 0, `page scrolls sideways by ${overflow}px`);
    assert.deepStrictEqual(p.errors, []);
  }

  async function stop() {
    await Promise.allSettled(contexts.map((c) => c.close()));
    await browser.close();
    await stack.stop();
  }

  return { stack, origin, page, signedIn, check, stop };
}

module.exports = { startUi };
