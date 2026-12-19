import test from 'node:test';
import assert from 'node:assert/strict';

import { blockKitPreviews, categoryStartModal, duration, isWaypointChannel, missionControlModal, onboardingBlocks, publicSessionBlocks, sessionModal, startSessionModal, trackingModal, waypointDashboard } from '../lib/slack.mjs';

test('limits ROSie to channels whose names contain waypoint', () => {
  assert.equal(isWaypointChannel('waypoint-general'), true);
  assert.equal(isWaypointChannel({ name: 'robot-WayPoint-help' }), true);
  assert.equal(isWaypointChannel('general'), false);
  assert.equal(isWaypointChannel('directmessage'), false);
  assert.equal(isWaypointChannel(undefined), false);
});

test('requires a private Lapse selection to finish PCB or chassis work', () => {
  const view = sessionModal({
    session: { id: 'recSession', fields: { Focus: 'pcb' } },
    prompt: { label: 'what did you get done?', hint: 'share the good stuff' },
    lapseTimelapses: [{ id: 'lapse-1', name: 'motor driver', createdAt: '2026-12-18T00:00:00.000Z', duration: 600, visibility: 'UNLISTED' }],
  });
  const lapse = view.blocks.find((block) => block.block_id === 'lapse');
  assert.equal(lapse.optional, undefined);
  assert.equal(lapse.element.type, 'external_select');
  assert.equal(JSON.parse(view.private_metadata).sessionId, 'recSession');
});

test('gives every button in an actions block a unique action id', () => {
  const views = [
    onboardingBlocks({ authConnected: false, hackatimeConnected: false, lapseConnected: false, hasProject: false }),
    missionControlModal({ authConnected: false, hackatimeConnected: false, lapseConnected: false, hasProject: false, connectUrls: { auth: 'https://example.com/auth', hackatime: 'https://example.com/hackatime', lapse: 'https://example.com/lapse' } }).blocks,
    startSessionModal().blocks,
    publicSessionBlocks({ slackId: 'U123', robotName: 'Testbot', focus: 'pcb', goal: 'route the motor driver', sessionId: 'rec1' }),
  ];
  for (const blocks of views) {
    for (const block of blocks.filter((block) => block.type === 'actions')) {
      const ids = block.elements.map((element) => element.action_id);
      assert.equal(new Set(ids).size, ids.length);
    }
  }
});

test('uses compact hours and minutes and exposes every redesigned participant screen as a preview', () => {
  assert.equal(duration(5400), '1h 30m');
  for (const name of ['welcome', 'onboardingAuth', 'onboardingHackatime', 'onboardingLapse', 'onboardingRobot', 'missionNew', 'missionReturning', 'missionActive', 'startBuilding', 'publicActive', 'finishPcb', 'finishChassis', 'finishSoftware', 'missingLapse', 'completedPublic', 'progress', 'workHistory', 'settings', 'tracking', 'submission', 'underReview', 'changesRequested']) assert.ok(blockKitPreviews[name], `${name} preview`);
});

test('start building uses visible radio choices and Mission Control has no counters or milestones', () => {
  const focus = startSessionModal().blocks.find((block) => block.block_id === 'focus').element;
  assert.equal(focus.type, 'radio_buttons');
  assert.equal(focus.options.length, 3);
  assert.deepEqual(focus.initial_option, focus.options.find((option) => option.value === 'pcb'));
  const blocks = missionControlModal({ user: { fields: { Name: 'Alex' } }, project: { fields: { 'Project Name': 'Testbot' } } }).blocks;
  const text = JSON.stringify(blocks);
  assert.equal(text.includes('completed scraps'), false);
  assert.equal(text.includes('PCB Status'), false);
  assert.equal(text.includes('last successful sync'), false);
});

test('Hackatime linking uses Slack external selection rather than free text', () => {
  const element = trackingModal({ id: 'recProject', fields: { 'Hackatime Projects': '["firmware"]' } }).blocks.find((block) => block.block_id === 'projects').element;
  assert.equal(element.type, 'multi_external_select');
  assert.equal(element.initial_options[0].value, 'firmware');
});

test('dashboard categories open a category-specific goal form without a second selection', () => {
  const dashboard = waypointDashboard({ user: { fields: { Name: 'Alex' } }, project: { fields: { 'Project Name': 'Testbot' } } });
  assert.ok(JSON.stringify(dashboard.blocks).includes('wp_build_pcb'));
  const view = categoryStartModal('pcb');
  assert.equal(view.blocks.some((block) => block.block_id === 'focus'), false);
  assert.equal(JSON.parse(view.private_metadata).fixedFocus, 'pcb');
});
