import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import http from 'node:http';
import net from 'node:net';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { signedToken } from '../lib/crypto.mjs';

const secret = 'website-join-test-secret';
let base;
let app;
let provider;

before(async () => {
  provider = http.createServer((request, response) => {
    response.setHeader('Content-Type', 'application/json');
    if (request.url === '/token') return response.end(JSON.stringify({ access_token: 'test-token' }));
    if (request.url === '/userinfo') return response.end(JSON.stringify({ sub: 'test-identity' }));
    response.writeHead(404).end();
  }).listen(0, '127.0.0.1');
  await once(provider, 'listening');
  const providerBase = `http://127.0.0.1:${provider.address().port}`;
  const probe = net.createServer().listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const port = probe.address().port;
  probe.close();
  await once(probe, 'close');
  base = `http://127.0.0.1:${port}`;
  app = spawn(process.execPath, [fileURLToPath(new URL('../server.mjs', import.meta.url))], {
    env: { ...process.env, PORT: String(port), PUBLIC_URL: base, WAYPOINT_APP_SECRET: secret,
      HACK_CLUB_AUTH_CLIENT_ID: 'client', HACK_CLUB_AUTH_CLIENT_SECRET: 'secret',
      HACK_CLUB_AUTHORIZATION_URL: `${providerBase}/authorize`, HACK_CLUB_TOKEN_URL: `${providerBase}/token`,
      HACK_CLUB_USERINFO_URL: `${providerBase}/userinfo` },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  await Promise.race([once(app.stdout, 'data'), once(app, 'exit').then(() => { throw new Error('server exited before listening'); })]);
});

after(() => { app?.kill(); provider?.close(); });

test('website join uses OAuth and redirects a successfully authenticated account to Waypoint', async () => {
  const join = await fetch(`${base}/join`, { redirect: 'manual' });
  assert.equal(join.status, 302);
  const authorize = new URL(join.headers.get('location'));
  assert.equal(authorize.pathname, '/authorize');
  assert.equal(authorize.searchParams.get('redirect_uri'), `${base}/auth/callback`);
  const callback = new URL(`${base}/auth/callback`);
  callback.searchParams.set('code', 'test-code');
  callback.searchParams.set('state', authorize.searchParams.get('state'));
  const result = await fetch(callback, { redirect: 'manual', headers: { Cookie: join.headers.get('set-cookie').split(';')[0] } });
  assert.equal(result.status, 302);
  assert.equal(result.headers.get('location'), 'https://hackclub.slack.com/app_redirect?channel=C0ASG1GCBA8');
});

test('the callback rejects invalid and unrelated signed states', async () => {
  for (const state of ['invalid', signedToken(secret, { type: 'admin_session', userId: 'user' })]) {
    const result = await fetch(`${base}/auth/callback?code=test&state=${encodeURIComponent(state)}`, { redirect: 'manual' });
    assert.equal(result.status, 400);
  }
});
