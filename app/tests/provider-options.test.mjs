import assert from 'node:assert/strict';
import test from 'node:test';

import { lapsePage, normalizeHackatimeProjects } from '../lib/store.mjs';

test('normalizes current and legacy Hackatime project responses for Slack search', () => {
  const projects = normalizeHackatimeProjects({ data: { projects: [
    { name: 'older', last_heartbeat_at: '2026-12-01T00:00:00Z' },
    { name: 'current', most_recent_heartbeat: '2026-12-18T00:00:00Z' },
    { name: 'current', most_recent_heartbeat: '2026-12-18T00:00:00Z' },
  ] } });
  assert.deepEqual(projects.map((project) => project.name), ['current', 'older']);
  assert.deepEqual(normalizeHackatimeProjects({ projects: ['plain-name'] }), [{ name: 'plain-name' }]);
});

test('accepts the current Lapse success envelope and the legacy response shape', () => {
  assert.deepEqual(lapsePage({ success: true, data: { timelapses: [{ id: 'one' }], nextCursor: 'two' } }), { timelapses: [{ id: 'one' }], nextCursor: 'two' });
  assert.deepEqual(lapsePage({ ok: true, data: { timelapses: [{ id: 'one' }], nextCursor: null } }), { timelapses: [{ id: 'one' }], nextCursor: '' });
  assert.throws(() => lapsePage({ success: false, message: 'expired token' }), /expired token/);
});
