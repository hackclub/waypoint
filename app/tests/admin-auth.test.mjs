import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import net from 'node:net';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { signedToken } from '../lib/crypto.mjs';

const secret = 'test-secret';
let base;
let server;

before(async () => {
  const probe = net.createServer().listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const { port } = probe.address();
  probe.close();
  await once(probe, 'close');
  base = `http://127.0.0.1:${port}`;
  server = spawn(process.execPath, [fileURLToPath(new URL('../server.mjs', import.meta.url))], {
    env: {
      PORT: String(port),
      PUBLIC_URL: base,
      WAYPOINT_APP_SECRET: secret,
      WAYPOINT_ADMIN_EMAILS: 'admin@example.com',
      HACK_CLUB_AUTH_CLIENT_ID: 'client',
      HACK_CLUB_AUTH_CLIENT_SECRET: 'client-secret',
      HACK_CLUB_AUTHORIZATION_URL: 'http://127.0.0.1:1/authorize',
      HACK_CLUB_TOKEN_URL: 'http://127.0.0.1:1/token',
      HACK_CLUB_USERINFO_URL: 'http://127.0.0.1:1/userinfo',
    },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  await Promise.race([
    once(server.stdout, 'data'),
    once(server, 'exit').then(() => { throw new Error('server exited before listening'); }),
  ]);
});

after(() => server?.kill());

const getAdmin = (token) => fetch(`${base}/admin`, { redirect: 'manual', headers: { Cookie: `waypoint_admin=${token}` } });
const postAction = (token, csrf) => fetch(`${base}/admin/participants/recUser/action`, {
  method: 'POST',
  redirect: 'manual',
  headers: { Cookie: `waypoint_admin=${token}` },
  body: new URLSearchParams({ csrf, action: 'invalid' }),
});

async function loginState() {
  const response = await fetch(`${base}/auth/login`, { redirect: 'manual' });
  assert.equal(response.status, 302);
  return { state: new URL(response.headers.get('location')).searchParams.get('state'), cookie: response.headers.get('set-cookie').split(';')[0] };
}

test('the public login state cannot be replayed as an admin session', async () => {
  const { state } = await loginState();
  const response = await getAdmin(state);
  assert.equal(response.status, 302);
  assert.equal(response.headers.get('location'), '/auth/login');
  assert.equal((await postAction(state, signedToken(secret, { type: 'csrf' }))).status, 403);
});

test('admin sessions without a user or with another token type are rejected', async () => {
  const payloads = [{ type: 'admin_session' }, { type: 'admin_session', userId: 'recAdmin' }, { type: 'admin', returnTo: '/admin' }, { type: 'admin', userId: 'recAdmin' }, { type: 'csrf', userId: 'recAdmin' }];
  for (const payload of payloads) {
    const response = await getAdmin(signedToken(secret, payload));
    assert.equal(response.status, 302, JSON.stringify(payload));
    assert.equal(response.headers.get('location'), '/auth/login');
  }
});

test('admin mutations require a CSRF token for the same admin', async () => {
  const session = signedToken(secret, { type: 'admin_session', userId: 'recAdmin', email: 'admin@example.com' });
  assert.equal((await postAction(session, signedToken(secret, { type: 'csrf', userId: 'recAdmin' }))).status, 400);
  for (const csrf of ['', session, signedToken(secret, { type: 'csrf' }), signedToken(secret, { type: 'csrf', userId: 'recOther' })]) {
    assert.equal((await postAction(session, csrf)).status, 403);
  }
});

test('the OAuth callback accepts login state but not a session token', async () => {
  const callback = (state, cookie = '') => fetch(`${base}/auth/callback?code=test&state=${encodeURIComponent(state)}`, { redirect: 'manual', headers: { Cookie: cookie } });
  assert.equal((await callback(signedToken(secret, { type: 'admin_session', userId: 'recAdmin' }))).status, 400);
  const login = await loginState();
  assert.notEqual((await callback(login.state, login.cookie)).status, 400);
});
