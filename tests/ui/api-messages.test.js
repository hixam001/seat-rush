'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { ERROR_CODES } = require('../../src/errors/codes');

test('the frontend has a plain-words message for every API error code', async () => {
  const { MESSAGES, ClientError } = await import('../../public/js/api.js');
  for (const code of [...Object.keys(ERROR_CODES), 'NETWORK']) {
    assert.ok(MESSAGES[code] && MESSAGES[code].length > 10, `no message for ${code}`);
  }
  assert.match(new ClientError('VALIDATION_ERROR', 400, 'quantity is too big.').message, /quantity is too big/);
  assert.strictEqual(new ClientError('SOMETHING_NEW', 500).message, MESSAGES.INTERNAL);
});
