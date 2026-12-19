// Read-only production diagnostic for a participant's stored Lapse OAuth grant.
// It deliberately reports only aggregate metadata: never tokens, recording IDs,
// names, descriptions, or private playback URLs.
import process from 'node:process';

import { config } from '../app/config.mjs';
import { field } from '../app/lib/airtable.mjs';
import { decryptSecret } from '../app/lib/crypto.mjs';
import { canAttachLapseTimelapse, getUser, lapsePage } from '../app/lib/store.mjs';

function argument(name) {
  const index = process.argv.indexOf(name);
  return index >= 0 ? String(process.argv[index + 1] || '').trim() : '';
}

const userId = argument('--user-id');
if (!userId) throw new Error('Usage: node scripts/diagnose-lapse.mjs --user-id <Airtable Waypoint Users record ID>');

const user = await getUser(userId);
const token = decryptSecret(config.appSecret, field(user, 'Lapse Token'));
if (!token) throw new Error('This participant has no decryptable stored Lapse authorization. Reconnect Lapse before retrying.');

const statuses = [];
const responseShapes = [];
const timelapses = [];
const seenCursors = new Set();
let cursor = '';
let pages = 0;

do {
  if (++pages > 100) throw new Error('Lapse pagination exceeded 100 pages.');
  const url = new URL(`${config.lapse.apiUrl}/timelapse/myPublishedTimelapses`);
  url.searchParams.set('limit', '100');
  if (cursor) url.searchParams.set('cursor', cursor);
  const response = await fetch(url, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(15_000) });
  statuses.push(response.status);
  const text = await response.text();
  let body;
  try { body = JSON.parse(text); } catch { throw new Error(`Lapse returned HTTP ${response.status} with a non-JSON response.`); }
  const data = body?.data && typeof body.data === 'object' ? body.data : body;
  responseShapes.push({
    topLevelKeys: Object.keys(body || {}).sort(),
    dataKeys: Object.keys(data || {}).sort(),
  });
  if (!response.ok) throw new Error(`Lapse returned HTTP ${response.status}. The response body was intentionally not logged.`);
  const page = lapsePage(body);
  timelapses.push(...page.timelapses);
  cursor = page.nextCursor;
  if (cursor && seenCursors.has(cursor)) throw new Error('Lapse returned a repeated pagination cursor.');
  if (cursor) seenCursors.add(cursor);
} while (cursor);

const unique = [...new Map(timelapses.filter((item) => item?.id).map((item) => [item.id, item])).values()];
const durations = unique.map((item) => Number(item.duration || 0)).filter(Number.isFinite);
const createdAtKinds = Object.fromEntries(unique.reduce((counts, item) => {
  const kind = item.createdAt === null ? 'null' : typeof item.createdAt;
  counts.set(kind, (counts.get(kind) || 0) + 1);
  return counts;
}, new Map()));

console.log(JSON.stringify({
  endpoint: '/api/timelapse/myPublishedTimelapses',
  httpStatuses: statuses,
  grantedAccess: statuses.every((status) => status >= 200 && status < 300),
  pages,
  responseShapes,
  recordingCount: unique.length,
  attachableRecordingCount: unique.filter(canAttachLapseTimelapse).length,
  totalDurationSeconds: durations.reduce((total, duration) => total + Math.max(0, duration), 0),
  recordingsWithNumericDuration: durations.length,
  createdAtKinds,
}, null, 2));
