import test from 'node:test';
import assert from 'node:assert/strict';

import { isWaypointChannel } from '../lib/slack.mjs';

test('limits ROSie to channels whose names contain waypoint', () => {
  assert.equal(isWaypointChannel('waypoint-general'), true);
  assert.equal(isWaypointChannel({ name: 'robot-WayPoint-help' }), true);
  assert.equal(isWaypointChannel('general'), false);
  assert.equal(isWaypointChannel('directmessage'), false);
  assert.equal(isWaypointChannel(undefined), false);
});
