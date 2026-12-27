import assert from 'node:assert/strict';
import test from 'node:test';

import { modalHtml, mrkdwnHtml, previewPage } from '../lib/block-kit-html.mjs';
import { missionControlModal, noticeModal, onboardingModal } from '../lib/slack.mjs';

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

test('the preview page offers no participant actions', () => {
  const page = previewPage({ view: missionControlModal(state()), name: 'Alex', participantId: 'recUser' });
  assert.match(page, /sk-modal/); assert.match(page, /Block Kit JSON/); assert.doesNotMatch(page, /<form|<button/);
});
