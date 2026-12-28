import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, beforeEach, test } from 'node:test';

import { signedToken } from '../lib/crypto.mjs';
import { appSecret, startHarness } from './support/harness.mjs';

const USERS = 'Waypoint Users'; const PROJECTS = 'Waypoint Projects'; const SESSIONS = 'Waypoint Sessions';
let app; let cwd;

before(async () => {
  cwd = mkdtempSync(path.join(tmpdir(), 'waypoint-security-'));
  mkdirSync(path.join(cwd, 'website/dist'), { recursive: true }); mkdirSync(path.join(cwd, 'website/dist-private'));
  writeFileSync(path.join(cwd, 'website/dist/index.html'), 'home'); writeFileSync(path.join(cwd, 'website/dist-private/secret.txt'), 'SIBLING-SECRET');
  app = await startHarness({ cwd });
});
after(async () => { await app?.stop(); rmSync(cwd, { recursive: true, force: true }); });

beforeEach(async () => {
  // Keep one crash from hiding the result of every later test.
  if (app.server.exitCode !== null) { await app.stop(); app = await startHarness({ cwd }); }
  for (const rows of Object.values(app.tables)) rows.clear();
  app.slackCalls.length = 0; app.airtablePaths.length = 0;
  app.seed(USERS, 'recAttacker', { 'Slack ID': 'UATTACKER', Name: 'Mallory', 'Hack Club ID': 'ident!mallory', Email: 'mallory@example.com', 'Onboarding Stage': 'COMPLETE' });
  app.seed(USERS, 'recVictim', { 'Slack ID': 'UVICTIM', Name: 'Vera Victim', 'Hack Club ID': 'ident!vera', Email: 'vera@example.com' });
  app.seed(PROJECTS, 'recVictimBot', { 'Project Name': 'Vera Bot', Participant: ['recVictim'], 'Repo URL': '' });
  app.seed(SESSIONS, 'recVictimSession', { Participant: ['recVictim'], Project: ['recVictimBot'], Focus: 'pcb', Goal: 'secret plan', 'Session Status': 'Active', 'Slack Channel ID': 'C1', 'Slack Message TS': '1.1' });
  // What each provider says about the person who actually completes sign-in.
  app.accounts.victim = {
    auth: { sub: 'ident!vera', email: 'vera@example.com', email_verified: true, name: 'Vera Victim', slack_id: 'UVICTIM' },
    hackatime: { id: 7, slack_id: 'UVICTIM', emails: ['vera@example.com'], trust_factor: { trust_level: 'blue' } },
    lapse: { id: 'l1', slackId: 'UVICTIM', hackatimeId: '7' }, projects: [{ name: 'private-diary' }],
  };
  app.accounts.attacker = {
    auth: { sub: 'ident!mallory', email: 'mallory@example.com', email_verified: true, name: 'Mallory', slack_id: 'UATTACKER' },
    hackatime: { id: 8, slack_id: 'UATTACKER', emails: ['mallory@example.com'] }, lapse: { id: 'l2', slackId: 'UATTACKER', hackatimeId: '8' },
  };
  app.accounts.admin = { auth: { sub: 'ident!admin', email: 'admin@example.com', email_verified: true, name: 'Admin', slack_id: 'UADMIN' } };
});

const link = (type, slackId, extra = {}) => signedToken(appSecret, { type, slackId, ...extra });
const get = (pathname, headers = {}) => fetch(`${app.base}${pathname}`, { redirect: 'manual', headers });
const callback = (provider, state, code, headers) => get(`/${provider}/callback?code=${code}&state=${encodeURIComponent(state)}`, headers);
const user = (id) => app.table(USERS).get(id).fields;
const text = (value) => JSON.stringify(value);

// --- Account linking: an attacker sends a victim the attacker's own link. ---
test("a victim completing an attacker's Hack Club link does not leak their PII into the attacker's record", async () => {
  const response = await callback('auth', link('auth', 'UATTACKER'), 'victim');
  assert.equal(user('recAttacker').Email, 'mallory@example.com');
  assert.doesNotMatch(text(user('recAttacker')), /vera/i);
  assert.equal(response.status, 403);
});
test("a victim completing an attacker's Hackatime link does not give the attacker their token", async () => {
  const response = await callback('hackatime', link('hackatime', 'UATTACKER'), 'victim');
  assert.equal(user('recAttacker')['Hackatime Token'], undefined);
  assert.equal(response.status, 403);
});
test("a victim completing an attacker's Lapse link does not give the attacker their recordings", async () => {
  const response = await callback('lapse', link('lapse', 'UATTACKER', { nonce: 'n' }), 'victim');
  assert.equal(user('recAttacker')['Lapse Token'], undefined);
  assert.equal(response.status, 403);
});
test('an account with no verifiable Slack identity is refused rather than trusted', async () => {
  app.accounts.unknown = { auth: { sub: 'ident!x', email: 'x@example.com' }, hackatime: { id: 9, slack_id: null, emails: ['x@example.com'] }, lapse: { id: 'l9', slackId: null, hackatimeId: null } };
  for (const provider of ['auth', 'hackatime', 'lapse']) assert.equal((await callback(provider, link(provider, 'UATTACKER', { nonce: 'n' }), 'unknown')).status, 403, provider);
});
test('the owner can still connect all three accounts', async () => {
  assert.equal((await callback('auth', link('auth', 'UATTACKER'), 'attacker')).status, 200);
  assert.equal((await callback('hackatime', link('hackatime', 'UATTACKER'), 'attacker')).status, 200);
  assert.equal((await callback('lapse', link('lapse', 'UATTACKER', { nonce: 'n' }), 'attacker')).status, 200);
  assert.ok(user('recAttacker')['Hackatime Token'].startsWith('v1.')); assert.ok(user('recAttacker')['Lapse Token'].startsWith('v1.'));
});
test('a link preview of a sign-in page does not use up the code or connect anything', async () => {
  // What macOS sends when it draws a preview of the page a sign-in returned to.
  const preview = { 'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_11_1) AppleWebKit/601.2.4 (KHTML, like Gecko) Version/9.0.1 Safari/601.2.4 facebookexternalhit/1.1 Facebot Twitterbot/1.0' };
  const safari = { 'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.0 Safari/605.1.15' };
  for (const provider of ['auth', 'hackatime', 'lapse']) {
    const state = link(provider, 'UATTACKER', { nonce: 'n' });
    app.usedCodes.length = 0; app.airtablePaths.length = 0;
    const previewed = await callback(provider, state, 'attacker', preview);
    assert.equal(previewed.status, 200, provider); assert.doesNotMatch(await previewed.text(), /is connected/, provider);
    assert.deepEqual([app.usedCodes, app.airtablePaths], [[], []], provider);
    const signedIn = await callback(provider, state, 'attacker', safari);
    assert.equal(signedIn.status, 200, provider); assert.match(await signedIn.text(), /is connected/, provider);
    assert.deepEqual(app.usedCodes, ['attacker'], provider);
  }
});
test('accounts without a Slack ID can link through identities already verified for the same person', async () => {
  app.accounts.attacker.hackatime.slack_id = null; app.accounts.attacker.lapse.slackId = null;
  assert.equal((await callback('hackatime', link('hackatime', 'UATTACKER'), 'attacker')).status, 200);
  assert.equal((await callback('lapse', link('lapse', 'UATTACKER', { nonce: 'n' }), 'attacker')).status, 200);
});

// --- Unauthenticated requests. ---
for (const [name, target] of [['empty authority', '//'], ['malformed percent escape', '/%'], ['invalid absolute URL', 'http://[']]) {
  test(`one hostile request cannot stop the service: ${name}`, async () => { await app.rawRequest(target); assert.equal(await app.alive(), true); });
}
test('oversized bodies are refused before signature work', async () => {
  const status = await fetch(`${app.base}/slack/events`, { method: 'POST', body: 'x'.repeat(2_000_000) }).then((response) => response.status, () => 413);
  assert.equal(status, 413); assert.equal(await app.alive(), true);
});
test('static files cannot escape to sibling directories', async () => {
  for (const target of ['/..%2fdist-private%2fsecret.txt', '/..%5cdist-private%5csecret.txt', '/..%2f..%2f..%2fetc%2fpasswd']) assert.doesNotMatch(await app.rawRequest(target), /SIBLING-SECRET|root:/, target);
});
test('public health output does not describe configuration', async () => { assert.deepEqual(await (await get('/healthz')).json(), { ok: true }); });
test('pages carry browser security headers', async () => {
  const response = await get('/');
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff'); assert.match(response.headers.get('content-security-policy') || '', /frame-ancestors 'none'/); assert.ok(response.headers.get('referrer-policy'));
});
test('Slack endpoints reject forged and stale signatures', async () => {
  const body = JSON.stringify({ type: 'url_verification', challenge: 'x' });
  assert.equal((await app.slackPost('/slack/events', body, { secret: 'wrong' })).status, 401);
  assert.equal((await app.slackPost('/slack/events', body, { timestamp: Math.floor(Date.now() / 1000) - 600 })).status, 401);
  assert.equal((await app.slackPost('/slack/events', body)).status, 200);
});

// --- Cross-participant access. ---
test("a participant cannot act on another participant's records with forged identifiers", async () => {
  const before = text([...app.table(SESSIONS).values(), ...app.table(PROJECTS).values()]);
  const action = (action_id, value) => app.interact({ type: 'block_actions', user: { id: 'UATTACKER' }, trigger_id: 't', channel: { id: 'C1' }, actions: [{ action_id, value }] });
  for (const id of ['wp_confirm_cancel', 'wp_finish_session', 'wp_recover_session', 'wp_attach_lapse']) await action(id, 'recVictimSession');
  const view = (callback_id, metadata, values) => app.interact({ type: 'view_submission', user: { id: 'UATTACKER' }, view: { id: 'V1', type: 'modal', callback_id, private_metadata: JSON.stringify(metadata), state: { values } } });
  await view('wp_project_edit', { projectId: 'recVictimBot' }, { name: { value: { value: 'pwned' } }, repo: { value: { value: 'https://evil.example' } } });
  await view('wp_attach_lapse', { sessionId: 'recVictimSession' }, { lapse: { value: { selected_option: { value: 'x' } } } });
  assert.equal(text([...app.table(SESSIONS).values(), ...app.table(PROJECTS).values()]), before);
  assert.doesNotMatch(text(app.slackCalls), /secret plan|vera@example/i);
});
test('a record identifier cannot traverse to another Airtable path', async () => {
  await app.interact({ type: 'block_actions', user: { id: 'UATTACKER' }, trigger_id: 't', channel: { id: 'C1' }, actions: [{ action_id: 'wp_finish_session', value: '../Waypoint%20Users/recVictim' }] });
  assert.equal(app.airtablePaths.some((entry) => entry.endsWith('/recVictim') && entry.includes('Waypoint%20Users')), false);
});
test('a paused participant cannot keep acting through an old menu', async () => {
  Object.assign(user('recVictim'), { 'Program Status': 'Paused by administrator' });
  await app.interact({ type: 'block_actions', user: { id: 'UVICTIM' }, trigger_id: 't', channel: { id: 'C1' }, actions: [{ action_id: 'wp_start', value: 'pcb' }] });
  await app.interact({ type: 'view_submission', user: { id: 'UVICTIM' }, view: { id: 'V1', type: 'modal', callback_id: 'wp_project_edit', private_metadata: '{"projectId":"recVictimBot"}', state: { values: { name: { value: { value: 'renamed' } } } } } });
  assert.equal(app.table(SESSIONS).size, 1); assert.equal(app.table(PROJECTS).get('recVictimBot').fields['Project Name'], 'Vera Bot');
});
test('a robot name cannot broadcast a channel mention', async () => {
  Object.assign(user('recVictim'), { 'Hackatime Token': 'x', 'Lapse Token': 'x' });
  app.table(SESSIONS).clear(); app.table(PROJECTS).get('recVictimBot').fields['Project Name'] = '<!channel> <https://evil.example|free>';
  await app.interact({ type: 'view_submission', user: { id: 'UVICTIM' }, view: { id: 'V1', type: 'modal', callback_id: 'wp_start_session', private_metadata: '{"fixedFocus":"pcb"}', state: { values: { goal: { value: { value: 'a real <!here> goal' } } } } } });
  const posts = app.slackCalls.filter((call) => call.method === 'chat.postMessage');
  assert.ok(posts.length > 0); assert.doesNotMatch(text(posts), /<!channel>|<!here>|<https:\/\/evil/);
});

// --- Administration. ---
async function adminLogin(account) {
  const start = await get('/auth/login'); const cookie = (start.headers.get('set-cookie') || '').split(';')[0];
  const state = new URL(start.headers.get('location')).searchParams.get('state');
  const done = await callback('auth', state, account, { Cookie: cookie });
  return { done, state, session: (done.headers.getSetCookie().find((item) => item.startsWith('waypoint_admin=')) || '').split(';')[0] };
}
test('administrators can sign in, and others cannot', async () => {
  const { done, session } = await adminLogin('admin');
  assert.equal(done.status, 302); assert.equal((await get('/admin', { Cookie: session })).status, 200);
  const denied = await adminLogin('attacker'); assert.equal(denied.done.status, 403); assert.equal(denied.session, '');
});
test('an unverified admin email is not enough', async () => {
  app.accounts.fake = { auth: { sub: 'ident!f', email: 'admin@example.com', email_verified: false } };
  assert.equal((await adminLogin('fake')).done.status, 403);
});
test('an admin sign-in cannot be completed in a browser that did not start it', async () => {
  const state = new URL((await get('/auth/login')).headers.get('location')).searchParams.get('state');
  assert.equal((await callback('auth', state, 'admin')).status, 400);
});
test('a session stops working when its owner is no longer an administrator', async () => {
  const session = signedToken(appSecret, { type: 'admin_session', userId: 'recOld', email: 'former-admin@example.com' });
  assert.equal((await get('/admin', { Cookie: `waypoint_admin=${session}` })).status, 302);
});
test('participant content is inert in the admin workspace', async () => {
  const xss = '"><img src=x onerror=alert(1)><script>alert(1)</script>';
  Object.assign(user('recVictim'), { Name: xss, Email: xss, Eligibility: xss, 'Onboarding Stage': xss, 'Administrative Notes': xss });
  Object.assign(app.table(PROJECTS).get('recVictimBot').fields, { 'Project Name': xss, 'Repo URL': 'javascript:alert(1)', Status: 'Submitted', 'Reviewer Feedback': xss });
  Object.assign(app.table(SESSIONS).get('recVictimSession').fields, { Goal: xss, Progress: xss, Focus: xss, 'Evidence URL': 'javascript:alert(1)', 'Lapse Timelapse ID': xss, 'Lapse Visibility': xss });
  app.seed('Waypoint Events', 'recEvent', { Type: xss, 'Slack ID': xss, Metadata: xss }); app.seed('Waypoint Fulfillments', 'recFul', { Project: ['recVictimBot'], Notes: xss, 'Tracking Number': xss });
  const { session } = await adminLogin('admin');
  for (const query of ['', '?tab=participants&participant=recVictim', '?tab=projects&project=recVictimBot', '?tab=scraps&session=recVictimSession', '?tab=review', '?tab=audits', '?tab=fulfillment', '?tab=activity', '?tab=%22%3E%3Cimg%20src=x%3E']) {
    const response = await get(`/admin${query}`, { Cookie: session }); const html = await response.text();
    assert.equal(response.status, 200, query); assert.doesNotMatch(html, /<img src=x|<script>alert|href="javascript:/, query);
    assert.match(response.headers.get('content-security-policy') || '', /default-src 'none'/, query);
  }
  const preview = await (await get('/admin/participants/recVictim/preview', { Cookie: session })).text(); assert.doesNotMatch(preview, /<img src=x|<script>alert/);
});
test('the ROSie preview renders the live menu without handing out sign-in links', async () => {
  const { session } = await adminLogin('admin');
  app.seed(USERS, 'recNewcomer', { 'Slack ID': 'UNEWCOMER', Name: 'Newcomer' });
  const response = await get('/admin/participants/recNewcomer/preview', { Cookie: session }); const html = await response.text();
  assert.equal(response.status, 200); assert.match(html, /class="sk-modal"/); assert.doesNotMatch(html, /state=/);
  assert.match(response.headers.get('content-security-policy'), /default-src 'none'.*img-src https:\/\/emoji\.slack-edge\.com;/);
  user('recNewcomer')['Program Status'] = 'Paused by administrator';
  assert.match(await (await get('/admin/participants/recNewcomer/preview', { Cookie: session })).text(), /Waypoint access paused/);
});
test('Lapse sign-in does not reveal its PKCE verifier in the public URL', async () => {
  const state = link('lapse', 'UATTACKER', { nonce: 'public-nonce', codeVerifier: 'the-verifier' });
  const location = new URL((await get(`/lapse/connect?state=${encodeURIComponent(state)}`)).headers.get('location'));
  const { createHash } = await import('node:crypto');
  const payload = JSON.parse(Buffer.from(location.searchParams.get('state').split('.')[0], 'base64url'));
  for (const visible of Object.values(payload)) assert.notEqual(createHash('sha256').update(String(visible)).digest('base64url'), location.searchParams.get('code_challenge'));
});

test('each Lapse click starts its own attempt that completes, and cannot renew the link', async () => {
  const state = link('lapse', 'UATTACKER', { nonce: 'n' });
  const start = async (value) => get(`/lapse/connect?state=${encodeURIComponent(value)}`);
  const attempts = [];
  for (let click = 0; click < 2; click += 1) attempts.push(new URL((await start(state)).headers.get('location')).searchParams);
  assert.notEqual(attempts[0].get('state'), attempts[1].get('state'));
  assert.notEqual(attempts[0].get('code_challenge'), attempts[1].get('code_challenge'));
  assert.equal((await start(attempts[0].get('state'))).status, 400);
  assert.equal((await callback('lapse', attempts[1].get('state'), 'victim')).status, 403);
  assert.equal(user('recAttacker')['Lapse Token'], undefined);
  assert.equal((await callback('lapse', attempts[1].get('state'), 'attacker')).status, 200);
  assert.ok(user('recAttacker')['Lapse Token'].startsWith('v1.'));
});
test('a Lapse attempt nearly out of time gets a full one when clicked, and a dead one explains how to retry', async () => {
  const nearlyOver = signedToken(appSecret, { type: 'lapse', slackId: 'UATTACKER', nonce: 'n' }, 5);
  const attempt = new URL((await get(`/lapse/connect?state=${encodeURIComponent(nearlyOver)}`)).headers.get('location')).searchParams.get('state');
  assert.ok(JSON.parse(Buffer.from(attempt.split('.')[0], 'base64url')).exp > Date.now() / 1000 + 500);
  const expired = signedToken(appSecret, { type: 'lapse', slackId: 'UATTACKER', nonce: 'n' }, -5);
  for (const pathname of [`/lapse/connect?state=${encodeURIComponent(expired)}`, `/lapse/callback?error=upstream_access_denied&state=${encodeURIComponent(attempt)}`]) {
    const response = await get(pathname);
    assert.equal(response.status, 400); assert.match(await response.text(), /run \/waypoint.*sign out first/);
  }
});

test('a Lapse connection survives brief refusals and explains lasting ones', async () => {
  const state = () => link('lapse', 'UATTACKER', { nonce: 'n' });
  Object.assign(app.lapse, { refusals: 1, requests: 0 });
  assert.equal((await callback('lapse', state(), 'attacker')).status, 200);
  assert.equal(app.lapse.requests, 3);
  assert.ok(user('recAttacker')['Lapse Token'].startsWith('v1.'));
  delete user('recAttacker')['Lapse Token'];
  Object.assign(app.lapse, { refusals: 99, requests: 0 });
  const refused = await callback('lapse', state(), 'attacker');
  app.lapse.refusals = 0;
  assert.equal(refused.status, 502); assert.match(await refused.text(), /not a problem with your account/);
  assert.equal(app.lapse.requests, 3); assert.equal(user('recAttacker')['Lapse Token'], undefined);
});
test('Lapse recovery appears once Connect Lapse is pressed, and connecting still moves the menu on', async () => {
  app.seed(USERS, 'recSetup', { 'Slack ID': 'USETUP', Name: 'Sam', 'Hack Club ID': 'ident!sam', Email: 'sam@example.com', 'Hackatime Token': 'x', 'Hackatime User ID': '12', 'Onboarding Stage': 'NEEDS_LAPSE' });
  app.accounts.setup = { lapse: { id: 'l12', slackId: 'USETUP', hackatimeId: '12' } };
  const press = (action_id) => app.interact({ type: 'block_actions', user: { id: 'USETUP' }, trigger_id: 't', view: { id: 'VSETUP', type: 'modal' }, actions: [{ action_id }] });
  const shown = () => text(app.slackCalls.filter((call) => call.method === 'views.update' && call.body.view_id === 'VSETUP').at(-1)?.body.view);
  await press('wp_refresh_state');
  assert.match(shown(), /Connect Lapse/); assert.doesNotMatch(shown(), /wp_open_lapse_sign_out/);
  await press('wp_open_needs_lapse');
  assert.match(shown(), /wp_open_lapse_sign_out/); assert.match(shown(), /lapse\/connect\?state=/);
  assert.equal((await callback('lapse', link('lapse', 'USETUP', { nonce: 'n' }), 'setup')).status, 200);
  assert.match(shown(), /every robot needs a name/); assert.doesNotMatch(shown(), /wp_open_lapse_sign_out/);
});

// --- Administrators acting as a participant. ---
const EVENTS = 'Waypoint Events';
const events = (type) => [...app.table(EVENTS).values()].map((row) => row.fields).filter((row) => row.Type === type);
const privateCalls = () => app.slackCalls.filter((call) => /^views\.(open|push|update)$|postEphemeral/.test(call.method));
async function openActing(session, participant = 'recVictim') {
  const read = async (url) => { const response = await get(url, { Cookie: session }); return { status: response.status, html: await response.text() }; };
  const path = `/admin/participants/${participant}/preview`; const screen = await read(path); let html = screen.html;
  const hidden = (name) => html.match(new RegExp(`name="${name}" value="([^"]*)"`))?.[1] || '';
  const fields = () => ({ s: hidden('s'), revision: hidden('revision'), csrf: hidden('csrf') });
  const send = (values, cookie = session, target = path) => fetch(`${app.base}${target}`, { method: 'POST', redirect: 'manual', headers: { Cookie: cookie, 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(values) });
  return {
    path, fields, send, page: () => html,
    find: (label) => { const matches = [...html.matchAll(/<button class="sk-button[^>]*value="([^"]+)"[^>]*>([^<]*)<\/button>/g)]; const match = matches.find((item) => item[2] === label); assert.ok(match, `${label} not in ${matches.map((item) => item[2])}`); return match[1]; },
    async press(label, values = {}) { const response = await send({ ...fields(), ...values, press: this.find(label) }); assert.equal(response.status, 302); html = (await read(response.headers.get('location'))).html; return html; },
  };
}
const ready = () => { Object.assign(user('recVictim'), { 'Hackatime Token': 'x', 'Lapse Token': 'x', 'Onboarding Stage': 'COMPLETE' }); app.table(SESSIONS).clear(); };

test('an administrator can make real changes through a participant menu, privately and on the record', async () => {
  ready(); const { session } = await adminLogin('admin'); const acting = await openActing(session);
  await acting.press('Settings'); assert.match(acting.page(), /Edit robot/); assert.doesNotMatch(acting.page(), /state=/);
  await acting.press('Edit robot');
  await acting.press('Save changes', { 'input:name': 'Fixed Bot', 'input:repo': 'https://github.com/vera/bot' });
  assert.equal(app.table(PROJECTS).get('recVictimBot').fields['Project Name'], 'Fixed Bot'); assert.match(acting.page(), /Fixed Bot/);
  assert.deepEqual(privateCalls(), []);
  const log = events('admin_acted_as_participant'); assert.equal(log.length, 3);
  for (const entry of log) { assert.match(entry['Slack ID'], /^admin:/); assert.equal(JSON.parse(entry.Metadata).participantSlackId, 'UVICTIM'); }
});
test('acting can start, update, and cancel a build with only its public posts reaching Slack', async () => {
  ready(); const { session } = await adminLogin('admin'); const acting = await openActing(session);
  await acting.press('Start PCB'); await acting.press('Start building', { 'input:goal': 'abc' });
  assert.match(acting.page(), /meaningful plan/); assert.equal(app.table(SESSIONS).size, 0);
  await acting.press('Start building', { 'input:goal': 'route the board' });
  const build = [...app.table(SESSIONS).values()][0].fields; assert.equal(build.Goal, 'route the board');
  assert.ok(app.slackCalls.some((call) => call.method === 'chat.postMessage'));
  assert.match(events('session_started')[0].Metadata, /"actingAdmin":"admin:/);
  await acting.press('Finish building'); assert.match(acting.page(), /Build thread/);
  await acting.press('Save update', { reply: 'finished the private routing' });
  assert.equal(build.Progress, 'finished the private routing'); assert.doesNotMatch(text(app.slackCalls), /private routing/);
  await acting.press('Attach Lapse'); assert.match(acting.page(), /Lapse/);
  await acting.press('Close menu'); await acting.press('Cancel build'); assert.match(build['Session Status'], /cancelled/i);
  assert.deepEqual(privateCalls(), []);
});
test('acting is refused without the right administrator, token, screen, or control', async () => {
  ready(); const { session } = await adminLogin('admin'); const acting = await openActing(session);
  const values = { ...acting.fields(), press: acting.find('Settings') }; const count = () => events('admin_acted_as_participant').length;
  const outsider = signedToken(appSecret, { type: 'admin_session', userId: 'recOther', email: 'attacker@example.com' });
  for (const cookie of ['', `waypoint_admin=${outsider}`]) {
    assert.match((await acting.send(values, cookie)).headers.get('location'), /\/auth\/login/);
    assert.match((await get(`${acting.path}?s=${values.s}`, { Cookie: cookie })).headers.get('location'), /\/auth\/login/);
  }
  assert.equal((await acting.send({ ...values, csrf: 'forged' })).status, 403);
  // Another real administrator cannot take over the first one's session.
  const other = `waypoint_admin=${signedToken(appSecret, { type: 'admin_session', userId: 'recOther', email: 'admin@example.com' })}`;
  assert.equal((await acting.send({ ...values, csrf: signedToken(appSecret, { type: 'csrf', userId: 'recOther' }, 600) }, other)).headers.get('location'), acting.path);
  assert.doesNotMatch(await (await get(`${acting.path}?s=${values.s}`, { Cookie: other })).text(), new RegExp(values.s));
  // Nor can a session be pointed at a different participant.
  assert.equal((await acting.send(values, session, '/admin/participants/recAttacker/preview')).headers.get('location'), '/admin/participants/recAttacker/preview');
  assert.equal(count(), 0);
  await acting.send({ ...values, press: 'view:99:0' }); assert.equal(count(), 0);
  const stale = await acting.send(values); assert.match(await (await get(stale.headers.get('location'), { Cookie: session })).text(), /out of date/); assert.equal(count(), 0);
});
test('acting follows a pause and never exposes sign-in links', async () => {
  const { session } = await adminLogin('admin');
  app.seed(USERS, 'recNewcomer', { 'Slack ID': 'UNEWCOMER', Name: 'Newcomer' });
  const newcomer = await openActing(session, 'recNewcomer');
  assert.match(newcomer.page(), /Connect Hack Club/); assert.doesNotMatch(newcomer.page(), /state=/);
  await newcomer.press('Connect Hack Club'); assert.doesNotMatch(newcomer.page(), /state=/);
  ready(); const acting = await openActing(session); await acting.press('Settings');
  user('recVictim')['Program Status'] = 'Paused by administrator';
  await acting.press('Edit robot'); assert.match(acting.page(), /Waypoint access paused/); assert.equal(app.table(PROJECTS).get('recVictimBot').fields['Project Name'], 'Vera Bot');
});
