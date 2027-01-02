import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';

import { mrkdwnHtml } from '../lib/block-kit-html.mjs';
import { signedToken } from '../lib/crypto.mjs';
import { buildMessage, normalizeMrkdwn, readSendTime } from '../lib/rosie-messages.mjs';
import { appSecret, startHarness } from './support/harness.mjs';

let app;
before(async () => { app = await startHarness({ vars: { SLACK_ANNOUNCEMENTS_CHANNEL_ID: 'CNEWS' } }); });
after(async () => { await app?.stop(); });
beforeEach(() => {
  for (const rows of Object.values(app.tables)) rows.clear();
  app.slackCalls.length = 0;
  for (const method of Object.keys(app.slackReplies)) delete app.slackReplies[method];
  app.slackReplies['users.conversations'] = { channels: [{ id: 'CBTS', name: 'waypoint-bts-bts' }] };
});

const cookie = `waypoint_admin=${signedToken(appSecret, { type: 'admin_session', userId: 'recAdmin', email: 'admin@example.com' })}`;
const csrf = () => signedToken(appSecret, { type: 'csrf', userId: 'recAdmin' });
const post = (values, path = '/admin/messages', headers = { Cookie: cookie }) => fetch(`${app.base}${path}`, { method: 'POST', redirect: 'manual', headers, body: new URLSearchParams(values) });
let nextMessage = 0;
const draft = (extra = {}) => ({ csrf: csrf(), messageId: `m${nextMessage++}`, channel: 'CBTS', text: 'the *map* is wrong :rosie-think:', mode: 'send', ...extra });
const calls = (method) => app.slackCalls.filter((call) => call.method === method);
const events = () => [...app.table('Waypoint Events').values()].map((row) => row.fields.Type);

test('typed text keeps Slack markup and escapes everything else', () => {
  assert.equal(normalizeMrkdwn('R&D i <3 you <https://x.test?a=1|*x*> <@U1> <#C1> <!here> &lt;ok'), 'R&amp;D i &lt;3 you <https://x.test?a=1|*x*> <@U1> <#C1> <!here> &lt;ok');
  assert.equal(mrkdwnHtml('hi\n> one\n> two\nend'), 'hi\n<blockquote class="sk-quote">one\ntwo</blockquote>end');
  assert.equal(mrkdwnHtml('```\n*a* <b>\n```'), '<pre class="sk-pre">*a* &lt;b&gt;\n</pre>');
});

test('buttons and pasted blocks are assembled, and bad ones are reported', () => {
  assert.deepEqual(buildMessage({ text: 'hello' }).message, { text: 'hello' });
  const { errors, message } = buildMessage({ text: 'hello', linkLabel1: 'Guide', linkUrl1: 'https://x.test', menuLabel: 'Start', blocksJson: '{"blocks":[{"type":"divider"}]}' });
  assert.deepEqual(errors, []);
  assert.deepEqual(message.blocks.map((block) => block.type), ['section', 'divider', 'actions']);
  assert.deepEqual(message.blocks[2].elements.map((element) => element.action_id), ['rosie_link_1', 'wp_open_home']);
  for (const input of [{}, { text: 'x'.repeat(3001) }, { text: 'a', linkLabel1: 'x', linkUrl1: 'javascript:alert(1)' }, { text: 'a', blocksJson: '{' }, { text: 'a', blocksJson: '[1]' }]) assert.equal(buildMessage(input).errors.length, 1, JSON.stringify(input).slice(0, 60));
});

test('a send time must be exact and within what Slack accepts', () => {
  const now = 1_800_000_000_000; const at = (seconds) => readSendTime({ sendAtLocal: 'x', sendAt: String(now / 1000 + seconds) }, now);
  assert.equal(at(3600).postAt, now / 1000 + 3600);
  for (const result of [at(5), at(121 * 86400), readSendTime({}, now), readSendTime({ sendAtLocal: 'x', sendAt: '' }, now)]) assert.ok(result.error);
});

test('an administrator can send a message once, even on a double click', async () => {
  const values = draft();
  const responses = await Promise.all([post(values), post(values)]);
  for (const response of responses) { assert.equal(response.status, 302); assert.match(response.headers.get('location'), /done=sent&channel=CBTS/); }
  assert.deepEqual(calls('chat.postMessage').map((call) => call.body), [{ channel: 'CBTS', text: 'the *map* is wrong :rosie-think:' }]);
  assert.deepEqual(events(), ['admin_rosie_message_sent']);
});

test('messages can be scheduled, listed, and cancelled', async () => {
  const sendAt = Math.floor(Date.now() / 1000) + 7200;
  const response = await post(draft({ mode: 'schedule', sendAtLocal: '2027-01-01T10:00', sendAt }));
  assert.match(response.headers.get('location'), /done=scheduled/);
  assert.equal(calls('chat.scheduleMessage')[0].body.post_at, sendAt);
  assert.equal(calls('chat.postMessage').length, 0);
  app.slackReplies['chat.scheduledMessages.list'] = { scheduled_messages: [{ id: 'Q1', channel_id: 'CBTS', post_at: sendAt, text: '<script>alert(1)</script>' }] };
  const page = await fetch(`${app.base}/admin?tab=messages`, { headers: { Cookie: cookie } }); const html = await page.text();
  assert.match(html, /name="id" value="Q1"/); assert.match(html, /#waypoint-bts-bts/); assert.doesNotMatch(html, /<script>alert/);
  assert.match(page.headers.get('content-security-policy'), /connect-src 'self'/);
  assert.equal((await post({ csrf: csrf(), channel: 'CBTS', id: 'Q1' }, '/admin/messages/cancel')).status, 302);
  assert.deepEqual(calls('chat.deleteScheduledMessage')[0].body, { channel: 'CBTS', scheduled_message_id: 'Q1' });
});

test('nothing is posted without an administrator, a token, a joined channel, or a time', async () => {
  assert.equal((await post(draft(), '/admin/messages', {})).status, 403);
  assert.equal((await post(draft(), '/admin/messages/preview', {})).status, 403);
  assert.equal((await fetch(`${app.base}/admin/messages/emoji`)).status, 403);
  assert.equal((await post({ csrf: '' }, '/admin/messages/cancel')).status, 403);
  const expired = await post(draft({ csrf: '' }));
  assert.equal(expired.status, 403); assert.match(await expired.text(), /the \*map\* is wrong/);
  assert.match(await (await post(draft({ channel: 'COTHER' }))).text(), /Choose a channel ROSie is in/);
  assert.equal((await post(draft({ mode: 'schedule' }))).status, 400);
  assert.equal(calls('chat.postMessage').length + calls('chat.scheduleMessage').length + calls('chat.deleteScheduledMessage').length, 0);
});

test('a refusal from Slack is explained and the text is kept', async () => {
  app.slackReplies['chat.postMessage'] = { ok: false, error: 'invalid_blocks', response_metadata: { messages: ['bad field'] } };
  const html = await (await post(draft())).text();
  assert.match(html, /nothing was posted: invalid_blocks\. bad field/); assert.match(html, /the \*map\* is wrong/);
  assert.deepEqual(events(), []);
});

test('public channels still work before groups:read is granted', async () => {
  app.slackReplies['users.conversations'] = ({ types }) => types.includes('private') ? { ok: false, error: 'missing_scope' } : { channels: [{ id: 'CBTS', name: 'waypoint-bts-bts' }] };
  assert.equal((await post(draft())).status, 302);
});

test('the preview is escaped and survives malformed blocks', async () => {
  const preview = async (values) => (await (await post(values, '/admin/messages/preview')).json()).html;
  const html = await preview({ text: '*hi* <img src=x onerror=alert(1)>' });
  assert.match(html, /<b>hi<\/b>/); assert.doesNotMatch(html, /<img src=x/);
  assert.match(await preview({ blocksJson: '[{"type":"actions"}]' }), /cannot draw/);
});

const command = async (channel_id, channel_name, user_id = 'UNEW', trigger_id = 't') => (await app.slackPost('/slack/commands', new URLSearchParams({ channel_id, channel_name, user_id, trigger_id }).toString())).text();
test('/waypoint works in the community and BTS channels only', async () => {
  assert.equal(await command('C1', 'waypoint'), '');
  assert.equal(await command('CBTS', 'waypoint-bts-bts'), '');
  assert.match(await command('COTHER', 'waypoint-other'), /only works/);
  app.slackReplies['conversations.info'] = ({ channel }) => ({ channel: { name: channel === 'CBTS' ? 'waypoint-bts-bts' : 'secret' } });
  assert.equal(await command('CBTS', 'privategroup'), '');
  assert.match(await command('COTHER', 'privategroup'), /only works/);
});

test('/waypoint adds whoever runs it to both Waypoint channels', async () => {
  // Earlier tests may still have background work, so match on this test's users.
  const eventually = async (ready) => { for (let tries = 0; tries < 50 && !ready(); tries += 1) await new Promise((resolve) => setTimeout(resolve, 50)); };
  const invites = (user) => calls('conversations.invite').filter((call) => call.body.users === user).map((call) => call.body.channel).sort();
  const opened = () => calls('views.open').filter((call) => call.body.trigger_id === 'joining').length;
  // One refused invite must not stop the other, or the menu.
  app.slackReplies['conversations.invite'] = ({ channel }) => channel === 'C1' ? { ok: false, error: 'not_in_channel' } : {};
  assert.equal(await command('CBTS', 'waypoint-bts-bts', 'UJOIN', 'joining'), '');
  await eventually(() => invites('UJOIN').length === 2 && opened());
  assert.deepEqual(invites('UJOIN'), ['C1', 'CNEWS']);
  assert.equal(opened(), 1);

  // Running it in the wrong channel still adds them.
  assert.match(await command('COTHER', 'waypoint-other', 'UELSEWHERE'), /only works/);
  await eventually(() => invites('UELSEWHERE').length === 2);
  assert.deepEqual(invites('UELSEWHERE'), ['C1', 'CNEWS']);
});

test('joining #waypoint also adds the person, but not a bot, to announcements', async () => {
  const join = (user, channel = 'C1') => app.slackPost('/slack/events', JSON.stringify({ type: 'event_callback', event: { type: 'member_joined_channel', channel, user } }));
  app.slackReplies['users.info'] = ({ user }) => ({ user: { id: user, real_name: 'Joiner', is_bot: user === 'UBOT' } });
  app.slackReplies['conversations.open'] = { channel: { id: 'D1' } };
  // A refused invite must not cost them the welcome.
  app.slackReplies['conversations.invite'] = { ok: false, error: 'not_in_channel' };
  await join('UBOT'); await join('UOTHER', 'CNEWS'); await join('UNEWCOMER');
  const saved = () => [...app.table('Waypoint Users').values()].some((row) => row.fields['Slack ID'] === 'UNEWCOMER' && row.fields['Waypoint Welcome Sent At']);
  for (let tries = 0; tries < 50 && !saved(); tries += 1) await new Promise((resolve) => setTimeout(resolve, 50));
  assert.ok(saved());
  const invited = (user) => calls('conversations.invite').filter((call) => call.body.users === user).map((call) => call.body.channel);
  assert.deepEqual([invited('UNEWCOMER'), invited('UBOT'), invited('UOTHER')], [['CNEWS'], [], []]);
});

test('the participant list finds people by Slack name without reading other tables', async () => {
  app.seed('Waypoint Users', 'recHandle', { Name: 'Quiet Person', 'Slack ID': 'UHANDLE', 'Joined At': '2030-01-01T00:00:00Z' });
  app.slackReplies['users.info'] = ({ user }) => user === 'UHANDLE' ? { user: { name: 'qp', profile: { display_name: 'midnight-otter' } } } : { ok: false, error: 'user_not_found' };
  assert.equal((await fetch(`${app.base}/admin/participants/list?q=otter`, { redirect: 'manual' })).status, 403);
  const Cookie = `waypoint_admin=${signedToken(appSecret, { type: 'admin_session', userId: 'recAdmin', email: 'admin@example.com' })}`;
  const open = async (path) => (await fetch(`${app.base}${path}`, { headers: { Cookie } })).text();
  // Any other admin page reads fresh, which the list then reuses.
  await open('/admin?tab=projects');
  const before = app.airtablePaths.length;
  assert.match(await open('/admin?tab=participants'), /id="participant-filter"/);
  assert.ok(app.airtablePaths.slice(before).every((path) => /Users|Projects/.test(path)));
  let list = '';
  for (let tries = 0; tries < 40 && !/Quiet Person/.test(list); tries += 1) { list = await open('/admin/participants/list?q=midnight+otter'); await new Promise((resolve) => setTimeout(resolve, 50)); }
  assert.match(list, /Quiet Person/); assert.match(list, /@midnight-otter/);
});

test('a menu button gives a newcomer a record to continue setup with', async () => {
  await app.interact({ type: 'block_actions', user: { id: 'UFIRST', name: 'first' }, trigger_id: 'newcomer', channel: { id: 'CBTS' }, actions: [{ type: 'button', action_id: 'wp_open_home' }] });
  const opened = () => calls('views.open').filter((call) => call.body.trigger_id === 'newcomer').length;
  const saved = () => [...app.table('Waypoint Users').values()].some((row) => row.fields['Slack ID'] === 'UFIRST');
  for (let tries = 0; tries < 50 && !saved(); tries += 1) await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(opened(), 1);
  assert.ok(saved());
});
