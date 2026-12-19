import test from 'node:test';
import assert from 'node:assert/strict';

import { isWaypointChannel, missionControlModal, onboardingBlocks, publicSessionBlocks, sessionModal, startSessionModal } from '../lib/slack.mjs';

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
