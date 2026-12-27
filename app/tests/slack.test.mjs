import test from 'node:test';
import assert from 'node:assert/strict';

import { blockKitPreviews, categoryStartModal, duration, isWaypointChannel, lapseAttachmentModal, missionControlModal, onboardingBlocks, progressModal, publicSessionBlocks, settingsModal, startSessionModal, submissionModal, threadCompletionBlocks, threadCompletionSavedBlocks, threadLoadingBlocks, trackingModal, waypointDashboard } from '../lib/slack.mjs';
import { acceptsCompletionReply, completionReadiness } from '../lib/store.mjs';
import { dialogue } from '../lib/copy.mjs';

test('limits ROSie to channels whose names contain waypoint', () => {
  assert.equal(isWaypointChannel('waypoint-general'), true);
  assert.equal(isWaypointChannel({ name: 'robot-WayPoint-help' }), true);
  assert.equal(isWaypointChannel('general'), false);
  assert.equal(isWaypointChannel('directmessage'), false);
  assert.equal(isWaypointChannel(undefined), false);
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
  for (const name of ['newlyOnboarded', 'pcbStarted', 'pcbAndChassisStarted', 'pcbAndFirmwareStarted', 'allStagesStarted', 'activeSession', 'startPcb', 'startChassis', 'firmwareBuildForm', 'completionThreadPcb', 'completionThreadFirmware', 'completionThreadSaving', 'completionThreadSaved', 'attachLapse', 'progressNoWork', 'progressNoLinkedProjects', 'progress', 'submissionPreparation', 'submissionUnavailable', 'submissionUnderReview', 'submissionChangesRequested']) assert.ok(blockKitPreviews[name], `${name} preview`);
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

test('an active modal submits Finish building from its native footer', () => {
  const modal = waypointDashboard({
    user: { fields: { Name: 'Alex' } },
    project: { fields: { 'Project Name': 'Testbot' } },
    activeSession: { id: 'rec1', permalink: 'https://example.com/thread', fields: { Focus: 'pcb', Goal: 'route the motor driver', 'Slack Channel ID': 'C123', 'Slack Message TS': '1.0' } },
    stageProgression: { started: { pcb: true }, available: { pcb: true, chassis: true, software: true }, recommended: 'chassis' },
  });
  assert.equal(modal.submit.text, 'Finish building');
  assert.equal(JSON.stringify(modal.blocks).includes('wp_finish_session'), false);
});

test('Lapse setup and settings offer a sign-out only after a connection attempt', () => {
  const elements = (name) => blockKitPreviews[name].blocks.flatMap((block) => block.elements || []);
  const signOut = (name) => elements(name).find((element) => element.action_id === 'wp_open_lapse_sign_out');
  for (const name of ['onboardingLapseTried', 'accountLapseTried']) { assert.match(signOut(name).url, /lapse/); assert.ok(elements(name).some((element) => element.url === 'https://example.com/lapse')); }
  for (const name of ['onboardingLapse', 'accountLapse', 'onboardingAuth', 'onboardingHackatime', 'onboardingRobot']) assert.equal(signOut(name), undefined);
});

test('hardware flows open Lapse directly at its recording screen', () => {
  const view = categoryStartModal('pcb');
  const recording = view.blocks.flatMap((block) => block.elements || []).find((element) => element.action_id === 'wp_open_lapse');
  assert.equal(recording.text.text, 'Start recording');
  assert.match(recording.url, /\/timelapse\/create$/);
  const rootPost = publicSessionBlocks({ slackId: 'U123', robotName: 'Testbot', focus: 'pcb', goal: 'route the motor driver', sessionId: 'rec1', lapseUrl: recording.url });
  assert.equal(JSON.stringify(rootPost).includes('drop them in the thread'), false);
});

test('public build posts put the robot in the sentence and separate the goal', () => {
  const blocks = publicSessionBlocks({ slackId: 'U123', robotName: 'Testbot', focus: 'chassis', goal: 'shape the frame around the motor mounts', sessionId: 'rec1' });
  assert.match(blocks[0].text.text, /Testbot/);
  assert.equal(blocks[1].type, 'divider');
  assert.equal(blocks[2].text.text, '_shape the frame around the motor mounts_');
  assert.equal(blocks[3].type, 'divider');
});

test('thread completion makes the participant reply primary and keeps Lapse private', () => {
  const blocks = threadCompletionBlocks({ focus: 'pcb', sessionId: 'rec1', question: { emoji: ':rosie-think:', text: 'what did you make?' } });
  assert.match(JSON.stringify(blocks), /Reply to this thread with your update/);
  const attach = blocks.flatMap((block) => block.elements || []).find((element) => element.action_id === 'wp_attach_lapse');
  assert.equal(attach.value, 'rec1');
  const modal = lapseAttachmentModal({ session: { id: 'rec1' }, lapseTimelapses: [{ id: 'tl1', name: 'board assembly', duration: 123, visibility: 'UNLISTED' }] });
  assert.equal(modal.callback_id, 'wp_attach_lapse');
  assert.equal(modal.blocks.filter((block) => block.type === 'input').length, 1);
  assert.match(JSON.stringify(modal.blocks), /Private for review/);
  assert.doesNotMatch(JSON.stringify(modal.blocks), /what did you get done/i);
});

test('hardware completion is order-independent while firmware needs only the thread reply', () => {
  const base = { fields: { Focus: 'pcb' } };
  assert.deepEqual(completionReadiness(base), { ready: false, state: 'Awaiting update and Lapse' });
  assert.deepEqual(completionReadiness({ fields: { Focus: 'pcb', 'Completion Reply TS': '1.1' } }), { ready: false, state: 'Awaiting Lapse' });
  assert.deepEqual(completionReadiness({ fields: { Focus: 'pcb', 'Lapse Timelapse ID': 'tl1' } }), { ready: false, state: 'Awaiting update' });
  assert.deepEqual(completionReadiness({ fields: { Focus: 'pcb', 'Completion Reply TS': '1.1', 'Lapse Timelapse ID': 'tl1' } }), { ready: true, state: 'Saving' });
  assert.deepEqual(completionReadiness({ fields: { Focus: 'software', 'Completion Reply TS': '1.1' } }), { ready: true, state: 'Saving' });
});

test('completion accepts only the initiating owner once in the exact build thread', () => {
  const session = { fields: { 'Session Status': 'Active', 'Completion Prompt TS': '2.1', 'Slack Channel ID': 'C-waypoint', 'Slack Message TS': '1.0' } };
  const scoped = { ownerSlackId: 'U-owner', channelId: 'C-waypoint', threadTs: '1.0' };
  assert.equal(acceptsCompletionReply(session, { ...scoped, slackId: 'U-owner' }), true);
  assert.equal(acceptsCompletionReply(session, { ...scoped, slackId: 'U-other' }), false);
  assert.equal(acceptsCompletionReply(session, { ...scoped, slackId: 'U-owner', threadTs: '8.0' }), false);
  assert.equal(acceptsCompletionReply({ fields: { ...session.fields, 'Completion Reply TS': '3.1' } }, { ...scoped, slackId: 'U-owner' }), false);
  assert.equal(acceptsCompletionReply({ fields: { ...session.fields, 'Session Status': 'Cancelled' } }, { ...scoped, slackId: 'U-owner' }), false);
});

test('slow completion operations render one editable loading state and recoverable tracking result', () => {
  assert.match(JSON.stringify(threadLoadingBlocks({ emoji: ':waypoint-spin:', text: "saving what you've made..." })), /waypoint-spin/);
  assert.match(JSON.stringify(threadCompletionSavedBlocks({ focus: 'software', trackingError: 'provider timeout' })), /could not refresh tracked hours/);
});

test('build form uses the native footer Back control instead of a body back button', () => {
  const view = categoryStartModal('software');
  assert.equal(view.close.text, 'Back');
  assert.equal(JSON.stringify(view.blocks).includes('Back to Your Waypoint'), false);
});

test('submission and return views use one requirements link and footer Back', () => {
  const submission = submissionModal({ filloutUrl: 'https://example.com/submit', guideUrls: { submission: 'https://example.com/submission-requirements' } });
  assert.equal(submission.close.text, 'Close menu');
  assert.equal(submission.submit.text, 'Back');
  assert.match(JSON.stringify(submission.blocks), /Submission Requirements/);
  assert.doesNotMatch(JSON.stringify(submission.blocks), /01 Control PCB|PCB requirements|Chassis requirements|ROS 2 requirements|Back to Your Waypoint/);
  for (const view of [progressModal({ project: { fields: {} } }), settingsModal({ project: { fields: {} }, user: { fields: {} } })]) {
    assert.equal(view.close.text, 'Close menu');
    assert.equal(view.submit.text, 'Back');
    assert.equal(JSON.stringify(view.blocks).includes('Back to Your Waypoint'), false);
  }
  assert.equal(settingsModal({ project: { fields: {} }, user: { fields: {} } }).blocks.some((block) => block.type === 'header' && block.text.text.toLowerCase() === 'settings'), false);
});

test('submission permits building while withholding the official form until verification', () => {
  const view = submissionModal({ filloutUrl: 'https://example.com/submit', verified: false, verificationUrl: 'https://example.com/auth', guideUrls: { submission: 'https://example.com/requirements' } });
  const text = JSON.stringify(view);
  assert.match(text, /Submission Requirements/);
  assert.match(text, /Verify Hack Club account/);
  assert.doesNotMatch(text, /Open submission form/);
});

test('channel welcomes are short, directed to Waypoint, and use approved ROSie emoji', () => {
  assert.ok(dialogue.channelWelcome.length >= 2);
  for (const entry of dialogue.channelWelcome) {
    assert.match(entry.text, /\/waypoint/);
    assert.match(entry.text, /<#CHANNEL>/);
    assert.match(entry.emoji, /^:rosie-/);
  }
});
