import assert from 'node:assert/strict';
import test from 'node:test';

import { actingPage, modalHtml, mrkdwnHtml } from '../lib/block-kit-html.mjs';
import { pressedAction, readInputs } from '../lib/impersonation.mjs';
import { blockKitPreviews, missionControlModal, noticeModal, onboardingModal } from '../lib/slack.mjs';

const state = (extra = {}) => ({ stage: 'READY_TO_BUILD', user: { fields: { Name: 'Alex' } }, project: { fields: { 'Project Name': 'Explorer & <b>co</b>' } }, ...extra });

test('mrkdwn renders formatting, links, and emoji without double escaping', () => {
  assert.equal(mrkdwnHtml('*Tom &amp; Co* _soon_'), '<b>Tom &amp; Co</b> <i>soon</i>');
  assert.equal(mrkdwnHtml('<https://example.com/a_b_c|the *guide*>'), '<span class="sk-link">the *guide*</span>');
  assert.equal(mrkdwnHtml('`*raw*` 2 * 3 * 4 snake_case_name'), '<code>*raw*</code> 2 * 3 * 4 snake_case_name');
  assert.match(mrkdwnHtml(':dozer: :other:', { dozer: 'https://emoji.slack-edge.com/T/a_b_c.png' }), /<img [^>]*src="https:\/\/emoji\.slack-edge\.com\/T\/a_b_c\.png"[^>]*> :other:/);
  assert.match(mrkdwnHtml(':dozer:', { dozer: '' }), /sk-emoji-missing/);
});

test('mrkdwn keeps hostile text inert', () => {
  for (const text of ['<img src=x onerror=alert(1)>', '&lt;script&gt;alert(1)&lt;/script&gt;', '`<script>alert(1)</script>`', '<javascript:alert(1)|<script>>', '\0' + '0\0']) {
    assert.doesNotMatch(mrkdwnHtml(text), /<(?:img|script|a)\b|undefined/, text);
  }
});

test('every screen the /waypoint menu can open is fully drawn', () => {
  const session = { id: 'recS', permalink: 'https://slack.com/x', fields: { Focus: 'pcb', Goal: 'Route it' } };
  const posted = { ...session, fields: { ...session.fields, 'Slack Channel ID': 'C1', 'Slack Message TS': '1.1' } };
  const views = [
    ...['NEW', 'NEEDS_AUTH', 'NEEDS_HACKATIME', 'NEEDS_LAPSE', 'NEEDS_PROJECT'].map((stage) => onboardingModal({ stage }, { guidesUrl: 'https://example.com' })),
    noticeModal({ title: 'Waypoint access paused', text: 'paused' }),
    ...[undefined, session, posted].map((activeSession) => missionControlModal(state({ activeSession }), { guidesUrl: 'https://example.com', npsUrl: 'https://example.com' })),
  ];
  for (const view of views) assert.doesNotMatch(modalHtml(view), /Preview cannot draw|undefined|\[object/);
  assert.match(modalHtml({ ...views[0], blocks: [{ type: 'video' }] }), /Preview cannot draw: video/);
});

const page = (options) => actingPage({ name: 'Alex', participantId: 'recUser', form: { s: 'session', revision: 0, csrf: 'token' }, ...options });

test('modals drawn without an acting session are inert', () => {
  assert.doesNotMatch(modalHtml(missionControlModal(state())), /<form|<button|<a /);
});

test('the acting page can draw every production screen with working controls', () => {
  let screens = 0;
  for (const [name, preview] of Object.entries(blockKitPreviews)) {
    const view = typeof preview === 'function' ? preview() : preview;
    if (view?.type !== 'modal') continue;
    screens += 1;
    const html = page({ view });
    assert.doesNotMatch(html, /Preview cannot draw|undefined|\[object/, name);
    for (const [, position] of html.matchAll(/value="view:([\d:]+)"/g)) assert.ok(pressedAction(view.blocks, position), `${name} ${position}`);
  }
  assert.ok(screens > 5);
});

test('an acting form cannot submit controls or options that were not offered', () => {
  const blocks = [{ type: 'actions', elements: [{ type: 'button', action_id: 'a', value: '1' }, { type: 'button', action_id: 'b', url: 'https://example.com' }] }, { type: 'section', accessory: { type: 'overflow', action_id: 'c', options: [{ value: 'x' }] } }];
  assert.deepEqual(pressedAction(blocks, '0:0'), { type: 'button', action_id: 'a', value: '1' });
  assert.equal(pressedAction(blocks, '1:0:0').selected_option.value, 'x');
  for (const position of ['0:1', '0:9', '1:0:4', '1:0', '9:0', '-1:0', 'length:0', '__proto__:0', '']) assert.equal(pressedAction(blocks, position), null, position);

  const input = (id, element, optional = false) => ({ type: 'input', block_id: id, optional, element: { action_id: 'value', ...element } });
  const view = { blocks: [input('pick', { type: 'static_select', options: [{ value: 'mine' }] }), input('link', { type: 'url_text_input' }, true), input('goal', { type: 'plain_text_input', max_length: 3 })] };
  const read = (values) => readInputs(view, new URLSearchParams(values), { requireAll: true });
  assert.deepEqual(Object.keys(read({ 'input:pick': 'theirs', 'input:link': 'javascript:alert(1)', 'input:goal': 'long' }).errors).sort(), ['goal', 'link', 'pick']);
  const good = read({ 'input:pick': 'mine', 'input:goal': 'ok' });
  assert.deepEqual(good.errors, {}); assert.equal(good.values.pick.value.selected_option.value, 'mine'); assert.equal(good.values.goal.value.value, 'ok');
});
