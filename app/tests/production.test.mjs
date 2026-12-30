import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';

import { redact } from '../lib/safe-log.mjs';
import { blockKitPreviews, trackingModal } from '../lib/slack.mjs';
import { signedToken } from '../lib/crypto.mjs';
import { appSecret, startHarness } from './support/harness.mjs';

const USERS = 'Waypoint Users'; const PROJECTS = 'Waypoint Projects'; const SESSIONS = 'Waypoint Sessions';
const owner = 'U0OWNER123';
let app;
before(async () => { app = await startHarness(); });
after(async () => { await app?.stop(); });
beforeEach(() => {
  for (const rows of Object.values(app.tables)) rows.clear();
  for (const method of Object.keys(app.slackReplies)) delete app.slackReplies[method];
  app.slackCalls.length = 0; app.airtablePaths.length = 0; app.airtableRefusals.length = 0; app.airtable.primaryField = 'Slack ID';
  app.seed(USERS, 'recOwner', { 'Slack ID': owner, Name: 'Olive Owner', Email: 'olive@example.com', 'Hack Club ID': 'ident!olive', 'Hackatime Token': 'x', 'Lapse Token': 'x', 'Onboarding Stage': 'COMPLETE' });
  app.seed(PROJECTS, 'recBot', { 'Project Name': 'Olive Bot', Participant: ['recOwner'] });
  app.seed(SESSIONS, 'recBuild', { Participant: ['recOwner'], Project: ['recBot'], Focus: 'pcb', Goal: 'route it', 'Session Status': 'Active', 'Slack Channel ID': 'C1', 'Slack Message TS': '1.1' });
});

const press = (action_id, value, extra = {}) => app.interact({ type: 'block_actions', user: { id: owner }, trigger_id: 't', channel: { id: 'C1' }, actions: [{ type: 'button', action_id, value }], ...extra });
const command = () => app.slackPost('/slack/commands', new URLSearchParams({ channel_id: 'C1', channel_name: 'waypoint', user_id: owner, trigger_id: 't' }).toString());
const eventually = async (ready) => { for (let tries = 0; tries < 60 && !ready(); tries += 1) await new Promise((resolve) => { setTimeout(resolve, 50); }); assert.ok(ready(), ready.toString()); };
const calls = (method) => app.slackCalls.filter((call) => call.method === method);
const lastView = () => JSON.stringify(calls('views.update').at(-1)?.body.view || {});

test('menus open before Airtable is asked for anything, so the Slack trigger cannot expire', async () => {
  let readsBeforeOpening;
  app.slackReplies['views.open'] = () => { readsBeforeOpening ??= app.airtablePaths.filter((entry) => !entry.includes(encodeURIComponent(USERS))).length; return {}; };
  await command();
  await eventually(() => calls('views.update').length);
  assert.equal(readsBeforeOpening, 0); assert.match(lastView(), /Olive Bot/);

  for (const [action, value, expected] of [['wp_open_home', undefined, /Olive Bot/], ['wp_status', undefined, /My progress/], ['wp_attach_lapse', 'recBuild', /Lapse/], ['wp_confirm_cancel', 'recBuild', /Session cancelled/]]) {
    readsBeforeOpening = undefined; app.slackCalls.length = 0; app.airtablePaths.length = 0;
    await press(action, value);
    await eventually(() => expected.test(lastView()));
    assert.equal(readsBeforeOpening, 0, action); assert.equal(calls('views.open').length, 1, action);
  }
});

test('an old cancel button cannot undo a finished build, and an old recover button cannot post twice', async () => {
  const build = app.table(SESSIONS).get('recBuild').fields;
  await press('wp_recover_session', 'recBuild'); assert.equal(calls('chat.postMessage').length, 0);
  build['Session Status'] = 'Completed';
  await press('wp_confirm_cancel', 'recBuild');
  await eventually(() => /already closed/.test(lastView())); assert.equal(build['Session Status'], 'Completed');
});

test('pressing Finish again completes a build whose save was interrupted', async () => {
  const build = app.table(SESSIONS).get('recBuild').fields;
  Object.assign(build, { Progress: 'routed the board', 'Completion Prompt TS': '1.2', 'Completion Reply TS': '1.3', 'Completion State': 'Saving' });
  await press('wp_finish_session', 'recBuild'); assert.equal(build['Session Status'], 'Active');
  Object.assign(build, { 'Lapse Timelapse ID': 'lapse1', 'Lapse Duration Seconds': 600 });
  await press('wp_finish_session', 'recBuild');
  await eventually(() => build['Session Status'] === 'Completed');
  assert.equal(build.Progress, 'routed the board'); assert.equal(build['Lapse Duration Seconds'], 600);
});

test('a build update sent with a screenshot, or also sent to the channel, finishes the build', async () => {
  const build = app.table(SESSIONS).get('recBuild').fields;
  const reply = (event) => app.slackPost('/slack/events', JSON.stringify({ type: 'event_callback', event: { type: 'message', channel_type: 'channel', channel: 'C1', user: owner, ts: '1.3', thread_ts: '1.1', ...event } }));
  const waiting = { 'Session Status': 'Active', Progress: '', 'Completion Prompt TS': '1.2', 'Completion Reply TS': '', 'Completion State': 'Awaiting update', 'Lapse Timelapse ID': 'lapse1', 'Lapse Duration Seconds': 600 };

  Object.assign(build, waiting);
  for (const ignored of [{ subtype: 'message_changed', text: 'edited' }, { subtype: 'message_deleted', text: 'gone' }, { subtype: 'file_share', text: '' }, { subtype: 'file_share', text: 'from a bot', bot_id: 'B1' }]) await reply(ignored);
  await new Promise((resolve) => { setTimeout(resolve, 150); });
  assert.equal(build['Session Status'], 'Active'); assert.equal(build['Completion Reply TS'], '');

  for (const subtype of ['file_share', 'thread_broadcast']) {
    Object.assign(build, waiting);
    await reply({ subtype, text: 'finished the schematic', ...(subtype === 'file_share' && { files: [{ id: 'F1', mimetype: 'image/png' }] }) });
    await eventually(() => build['Session Status'] === 'Completed');
    assert.equal(build.Progress, 'finished the schematic'); assert.equal(build['Completion Reply TS'], '1.3');
  }
});

test('a menu closed while ROSie works is not an error', async () => {
  app.slackReplies['views.update'] = { ok: false, error: 'not_found' };
  const start = app.log().length;
  await command(); await eventually(() => calls('views.update').length);
  await new Promise((resolve) => { setTimeout(resolve, 100); });
  assert.doesNotMatch(app.log().slice(start), /not_found|Unable/); assert.equal(calls('views.update').length, 1);
});

test('requests refused by the Airtable rate limit are repeated', async () => {
  app.airtableRefusals.push({ status: 429, headers: { 'Retry-After': '0' } }, { status: 503 });
  await command(); await eventually(() => /Olive Bot/.test(lastView()));
});

test('a rate-limited Slack call is repeated', async () => {
  let refused = false;
  app.slackReplies['views.open'] = () => { if (refused) return {}; refused = true; return { status: 429, headers: { 'Retry-After': '0' }, ok: false, error: 'ratelimited' }; };
  await command(); await eventually(() => /Olive Bot/.test(lastView())); assert.equal(calls('views.open').length, 2);
});

test('participant rows are found by search, or by reading the table when search cannot find them', async () => {
  const lists = () => app.airtablePaths.filter((entry) => /^GET .*(Projects|Sessions)$/.test(entry)).length;
  await command(); await eventually(() => /Olive Bot/.test(lastView()));
  assert.equal(lists(), 2);
  // A fresh server on a base whose Users table has another primary field.
  const other = await startHarness();
  try {
    other.airtable.primaryField = 'Name';
    for (const name of [USERS, PROJECTS, SESSIONS]) for (const [id, row] of app.table(name)) other.seed(name, id, row.fields);
    await other.slackPost('/slack/commands', new URLSearchParams({ channel_id: 'C1', channel_name: 'waypoint', user_id: owner, trigger_id: 't' }).toString());
    await eventually(() => other.slackCalls.some((call) => call.method === 'views.update' && JSON.stringify(call.body).includes('Olive Bot')));
  } finally { await other.stop(); }
});

test('clearing a value sends null, which every Airtable field type accepts', async () => {
  app.table(SESSIONS).clear();
  await press('wp_disconnect_provider', 'auth', { view: { id: 'V1', type: 'modal' } });
  const { Email, Eligibility, 'Hack Club ID': hackClubId } = app.table(USERS).get('recOwner').fields;
  assert.deepEqual([Email, Eligibility, hackClubId], [null, null, null]);
});

test('the channel welcome names #waypoint in its notification text and links it in the message', async () => {
  const member = 'U0NEWBIE12';
  app.slackReplies['users.info'] = { user: { id: member, real_name: 'New Builder' } };
  app.slackReplies['conversations.open'] = { channel: { id: 'D1' } };
  await app.slackPost('/slack/events', JSON.stringify({ type: 'event_callback', event: { type: 'member_joined_channel', channel: 'C1', user: member } }));
  await eventually(() => calls('chat.postMessage').length === 1);
  const { channel, text, blocks } = calls('chat.postMessage')[0].body;
  assert.equal(channel, 'D1');
  assert.match(text, /run \/waypoint in #waypoint and/); assert.doesNotMatch(text, /[<>]/);
  assert.match(blocks[0].text.text, /run \/waypoint in <#C1> and/);
  // The last write, so none of this reaches the next test.
  await eventually(() => app.table('Waypoint Events').size === 1);
});

test('thread replies under messages ROSie did not write are ignored without a lookup', async () => {
  const reply = (parent) => app.slackPost('/slack/events', JSON.stringify({ type: 'event_callback', authorizations: [{ user_id: 'U0ROSIE99', is_bot: true }], event: { type: 'message', channel_type: 'channel', channel: 'C1', user: owner, text: 'hello', ts: '2.0', thread_ts: '1.1', parent_user_id: parent } }));
  await reply('U0SOMEONE1'); await new Promise((resolve) => { setTimeout(resolve, 150); });
  assert.equal(app.airtablePaths.length, 0);
  await reply('U0ROSIE99'); await eventually(() => app.airtablePaths.length > 0);
});

test('admin pages show a skeleton before Airtable answers, and explain a failure', async () => {
  const Cookie = `waypoint_admin=${signedToken(appSecret, { type: 'admin_session', userId: 'recAdmin', email: 'admin@example.com' })}`;
  // A lockout makes Airtable slow, so the first part must arrive without it.
  app.airtableRefusals.push({ status: 429, headers: { 'retry-after': '1' } });
  const response = await fetch(`${app.base}/admin?tab=projects`, { headers: { Cookie } });
  const reader = response.body.getReader(); const decoder = new TextDecoder();
  const started = decoder.decode((await reader.read()).value, { stream: true });
  assert.match(started, /class="window loading"/); assert.doesNotMatch(started, /Olive Bot/);
  let rest = ''; for (let part = await reader.read(); !part.done; part = await reader.read()) rest += decoder.decode(part.value, { stream: true });
  assert.match(rest, /\.window\.loading\{display:none\}/); assert.match(rest, /Olive Bot/); assert.match(rest, /<\/html>$/);
  app.airtableRefusals.push(...Array.from({ length: 5 }, () => ({ status: 403 })));
  const failed = await (await fetch(`${app.base}/admin`, { headers: { Cookie } })).text();
  assert.match(failed, /This page could not load/); assert.match(failed, /<\/html>$/);
});

test('a failing provider shows a readable page', async () => {
  const state = signedToken(appSecret, { type: 'hackatime', slackId: owner });
  app.airtableRefusals.push({ status: 422, body: { error: { type: 'INVALID_MULTIPLE_CHOICE_OPTIONS', message: 'Cannot create "olive secret"' } } });
  const response = await fetch(`${app.base}/hackatime/callback?code=x&state=${encodeURIComponent(state)}`);
  assert.equal(response.status, 502); assert.match(response.headers.get('content-type'), /text\/html/);
  assert.doesNotMatch(app.log(), /olive secret/);
});

test('logs never contain participant identities or credentials', () => {
  assert.doesNotMatch(app.log(), new RegExp(`${owner}|olive@example|Olive Owner`));
  const line = redact(`${owner} olive@example.com Bearer abc.def xoxb-12-ab /cb?code=s3cret&state=st4te UNKNOWN_FIELD_NAME UNAUTHORIZED C0ASG1GCBA8 recBuild`);
  assert.equal(line, '[member] [email] Bearer [secret] [secret] /cb?code=[secret]&state=[secret] UNKNOWN_FIELD_NAME UNAUTHORIZED C0ASG1GCBA8 recBuild');
});

test('preselected Hackatime projects always match an offered option', () => {
  const view = trackingModal({ id: 'recP', fields: { 'Hackatime Projects': '["old","gone"]' } }, { detected: [{ name: 'old', archived: true }, { name: 'new' }] });
  const { element } = view.blocks.find((block) => block.block_id === 'projects');
  assert.deepEqual(element.initial_options, [element.options[0]]);
});

test('no participant menu contains an empty button row, which Slack rejects', () => {
  for (const [name, view] of Object.entries(blockKitPreviews)) for (const block of view.blocks) if (block.type === 'actions') assert.ok(block.elements.length, name);
});
