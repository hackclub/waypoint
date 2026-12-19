import test from 'node:test';
import assert from 'node:assert/strict';

import { isWaypointChannel, onboardingBlocks } from '../lib/slack.mjs';

test('limits ROSie to channels whose names contain waypoint', () => {
  assert.equal(isWaypointChannel('waypoint-general'), true);
  assert.equal(isWaypointChannel({ name: 'robot-WayPoint-help' }), true);
  assert.equal(isWaypointChannel('general'), false);
  assert.equal(isWaypointChannel('directmessage'), false);
  assert.equal(isWaypointChannel(undefined), false);
});

test('gives every button in an actions block a unique action id', () => {
  const blocks = onboardingBlocks({ authConnected: false, hackatimeConnected: false, lapseConnected: false, hasProject: false });
  for (const block of blocks.filter((block) => block.type === 'actions')) {
    const ids = block.elements.map((element) => element.action_id);
    assert.equal(new Set(ids).size, ids.length);
  }
});
