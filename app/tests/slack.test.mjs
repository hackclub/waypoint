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
  assert.equal(lapse.element.type, 'static_select');
  assert.equal(lapse.element.options[0].value, 'lapse-1');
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
  assert.equal(duration(0), '0h');
  for (const name of ['newlyOnboarded', 'pcbStarted', 'pcbAndChassisStarted', 'pcbAndFirmwareStarted', 'allStagesStarted', 'activeSession', 'startPcb', 'startChassis', 'firmwareBuildForm', 'progressNoWork', 'progressNoLinkedProjects', 'progress', 'submissionPreparation', 'submissionUnavailable', 'submissionUnderReview', 'submissionChangesRequested']) assert.ok(blockKitPreviews[name], `${name} preview`);
});

test('dashboard conveys progressive availability without milestones or a category picker', () => {
  const form = startSessionModal();
  assert.equal(form.blocks.some((block) => block.block_id === 'focus'), false);
  const blocks = missionControlModal({ user: { fields: { Name: 'Alex' } }, project: { fields: { 'Project Name': 'Testbot' } }, stageProgression: { started: {}, available: { pcb: true, chassis: false, software: false }, recommended: 'pcb' } }).blocks;
  const text = JSON.stringify(blocks);
  assert.equal(text.includes('completed scraps'), false);
  assert.equal(text.includes('PCB Status'), false);
  assert.equal(text.includes('comes first because'), false);
  assert.ok(text.includes('Start PCB'));
  assert.equal(text.includes('Start Chassis'), false);
  assert.ok(text.includes('03 Firmware'));
});

test('Hackatime linking uses Slack external selection rather than free text', () => {
  const element = trackingModal({ id: 'recProject', fields: { 'Hackatime Projects': '["firmware"]' } }).blocks.find((block) => block.block_id === 'projects').element;
  assert.equal(element.type, 'multi_external_select');
  assert.equal(element.initial_options[0].value, 'firmware');
});

test('Hackatime projects already fetched for the modal render as native searchable choices', () => {
  const element = trackingModal({ id: 'recProject', fields: {} }, { detected: [{ name: 'robot-firmware' }, { name: 'old-robot', archived: true }] }).blocks.find((block) => block.block_id === 'projects').element;
  assert.equal(element.type, 'multi_static_select');
  assert.deepEqual(element.options.map((option) => option.value), ['robot-firmware', 'old-robot']);
});

test('dashboard categories open a category-specific goal form without a second selection', () => {
  const dashboard = waypointDashboard({ user: { fields: { Name: 'Alex' } }, project: { fields: { 'Project Name': 'Testbot' } }, stageProgression: { started: { pcb: true }, available: { pcb: true, chassis: true, software: true }, recommended: 'chassis' } });
  assert.ok(JSON.stringify(dashboard.blocks).includes('wp_build_pcb'));
  assert.ok(JSON.stringify(dashboard.blocks).includes('Start Chassis'));
  const view = categoryStartModal('pcb');
  assert.equal(view.blocks.some((block) => block.block_id === 'focus'), false);
  assert.equal(JSON.parse(view.private_metadata).fixedFocus, 'pcb');
});

test('hardware flows open Lapse directly at its recording screen', () => {
  const view = categoryStartModal('pcb');
  const recording = view.blocks.flatMap((block) => block.elements || []).find((element) => element.action_id === 'wp_open_lapse');
  assert.equal(recording.text.text, 'Start recording');
  assert.match(recording.url, /\/timelapse\/create$/);
  const rootPost = publicSessionBlocks({ slackId: 'U123', robotName: 'Testbot', focus: 'pcb', goal: 'route the motor driver', sessionId: 'rec1', lapseUrl: recording.url });
  assert.equal(JSON.stringify(rootPost).includes('drop them in the thread'), false);
});
