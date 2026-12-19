import assert from 'node:assert/strict';
import test from 'node:test';

import { legacyTextNumericFields } from '../lib/airtable.mjs';
import { canAttachLapseTimelapse, hackatimeProjectSeconds, lapseEvidenceUrl, lapsePage, normalizeHackatimeProjects } from '../lib/store.mjs';

test('normalizes current and legacy Hackatime project responses for Slack search', () => {
  const projects = normalizeHackatimeProjects({ data: { projects: [
    { name: 'older', last_heartbeat_at: '2026-12-01T00:00:00Z' },
    { name: 'current', most_recent_heartbeat: '2026-12-18T00:00:00Z' },
    { name: 'current', most_recent_heartbeat: '2026-12-18T00:00:00Z' },
  ] } });
  assert.deepEqual(projects.map((project) => project.name), ['current', 'older']);
  assert.deepEqual(normalizeHackatimeProjects({ projects: ['plain-name'] }), [{ name: 'plain-name' }]);
});

test('counts only linked Hackatime projects from the authenticated project response', () => {
  const body = { projects: [
    { name: 'robot-firmware', total_seconds: 1_800 },
    { name: 'other-project', total_seconds: 99_999 },
    { name: 'robot-docs', total_seconds: '600' },
  ] };
  assert.equal(hackatimeProjectSeconds(body, ['robot-firmware', 'robot-docs']), 2_400);
});

test('accepts the current Lapse success envelope and the legacy response shape', () => {
  assert.deepEqual(lapsePage({ success: true, data: { timelapses: [{ id: 'one' }], nextCursor: 'two' } }), { timelapses: [{ id: 'one' }], nextCursor: 'two' });
  assert.deepEqual(lapsePage({ ok: true, data: { timelapses: [{ id: 'one' }], nextCursor: null } }), { timelapses: [{ id: 'one' }], nextCursor: '' });
  assert.throws(() => lapsePage({ success: false, message: 'expired token' }), /expired token/);
});

test('allows published Lapse evidence while its video is still processing', () => {
  const processing = { id: 'lapse-1', visibility: 'UNLISTED', playbackUrl: null, isDraft: false };
  assert.equal(canAttachLapseTimelapse(processing), true);
  assert.match(lapseEvidenceUrl(processing), /\/timelapse\/lapse-1$/);
  assert.equal(canAttachLapseTimelapse({ id: 'failed', visibility: 'FAILED_PROCESSING' }), false);
  assert.equal(canAttachLapseTimelapse({ id: 'blocked', visibility: 'PUBLIC', blocker: 'held' }), false);
});

test('keeps older text-based tracking columns writable without changing new number fields', () => {
  assert.deepEqual(legacyTextNumericFields({ 'Tracked Seconds': 3_600, 'Hackatime Seconds': 1_200, Name: 'Testbot' }, new Set(['Tracked Seconds'])), {
    'Tracked Seconds': '3600', 'Hackatime Seconds': 1_200, Name: 'Testbot',
  });
});
