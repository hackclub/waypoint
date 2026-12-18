import assert from 'node:assert/strict';
import test from 'node:test';

import { decryptSecret, encryptSecret, hmac, readSignedToken, signedToken, verifySlackSignature } from '../lib/crypto.mjs';

test('verifies a current Slack request and rejects stale or altered requests', () => {
  const now = 1_700_000_000_000;
  const timestamp = String(now / 1000);
  const rawBody = 'command=%2Fwaypoint&user_id=U123';
  const signature = `v0=${hmac('secret', `v0:${timestamp}:${rawBody}`)}`;
  assert.equal(verifySlackSignature({ signingSecret: 'secret', timestamp, signature, rawBody, now }), true);
  assert.equal(verifySlackSignature({ signingSecret: 'secret', timestamp, signature: `${signature}nope`, rawBody, now }), false);
  assert.equal(verifySlackSignature({ signingSecret: 'secret', timestamp: String(now / 1000 - 301), signature, rawBody, now }), false);
});

test('signed tokens are tamper-proof and expire', () => {
  const token = signedToken('secret', { type: 'test', userId: 'abc' }, 60);
  assert.deepEqual(readSignedToken('secret', token).type, 'test');
  assert.equal(readSignedToken('secret', `${token}x`), null);
});

test('OAuth tokens are encrypted before they reach Airtable', () => {
  const encrypted = encryptSecret('long program secret', 'oauth-access-token');
  assert.notEqual(encrypted, 'oauth-access-token');
  assert.equal(decryptSecret('long program secret', encrypted), 'oauth-access-token');
  assert.equal(decryptSecret('wrong secret', encrypted), null);
});
