// Controlled production verification after correcting Airtable tracking types.
// --refresh executes the same idempotent syncs used by the participant UI,
// then reads the persisted values back. It never creates, deletes, or changes
// sessions; it reports no OAuth credentials, recording IDs, or evidence URLs.
import process from 'node:process';

import { field } from '../app/lib/airtable.mjs';
import { getProject, getSession, getUser, syncHardwareTracking, syncLapseEvidence, syncProjectTime } from '../app/lib/store.mjs';

function argument(name) {
  const index = process.argv.indexOf(name);
  return index >= 0 ? String(process.argv[index + 1] || '').trim() : '';
}

const userId = argument('--user-id');
const projectId = argument('--project-id');
const sessionId = argument('--session-id');
const refresh = process.argv.includes('--refresh');
if (!userId || !projectId) throw new Error('Usage: node scripts/verify-tracking.mjs --user-id <user record ID> --project-id <project record ID> [--session-id <session record ID>] [--refresh]');

const user = await getUser(userId);
let project = await getProject(projectId);
if (!project || !(field(project, 'Participant', []) || []).includes(user.id)) throw new Error('The supplied project does not belong to the supplied participant.');

const sync = {};
if (refresh) {
  sync.hackatime = await syncProjectTime(project, user);
  project = await getProject(projectId);
  sync.hardware = await syncHardwareTracking(project, user);
  sync.lapseEvidence = await syncLapseEvidence(project, user);
}

project = await getProject(projectId);
const projectFields = ['Hackatime Seconds', 'PCB Seconds', 'Chassis Seconds', 'Tracked Seconds', 'Eligible Seconds', 'Approved Seconds', 'Lapse Timelapses'];
const numericReadback = Object.fromEntries(projectFields.map((name) => {
  const present = Object.hasOwn(project.fields || {}, name);
  const value = field(project, name, null);
  return [name, { present, valueType: value === null ? 'null' : typeof value, isFiniteNumber: typeof value === 'number' && Number.isFinite(value) }];
}));

let sessionReadback;
if (sessionId) {
  const session = await getSession(sessionId);
  if (!session || !(field(session, 'Participant', []) || []).includes(user.id) || !(field(session, 'Project', []) || []).includes(project.id)) throw new Error('The supplied session does not belong to the supplied participant and project.');
  const value = field(session, 'Lapse Duration Seconds', null);
  sessionReadback = { present: Object.hasOwn(session.fields || {}, 'Lapse Duration Seconds'), valueType: value === null ? 'null' : typeof value, isFiniteNumber: typeof value === 'number' && Number.isFinite(value) };
}

console.log(JSON.stringify({
  refreshed: refresh,
  sync,
  numericReadback,
  ...(sessionId && { lapseDurationSecondsReadback: sessionReadback }),
}, null, 2));
