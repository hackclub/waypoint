import { config } from '../config.mjs';
import { airtableReady, createRecord, field, getRecord, linked, listRecords, updateRecord } from './airtable.mjs';
import { decryptSecret, encryptSecret } from './crypto.mjs';
import { actingAdmin } from './impersonation.mjs';

const table = (name) => config.airtable.tables[name];
const now = () => new Date().toISOString();
const participantLocks = new Map();
const providerTimeoutMs = 30_000;

export async function withParticipantLock(slackId, work) {
  const previous = participantLocks.get(slackId) || Promise.resolve();
  let release;
  const current = new Promise((resolve) => { release = resolve; });
  const tail = previous.then(() => current);
  participantLocks.set(slackId, tail);
  await previous;
  try { return await work(); } finally {
    release();
    if (participantLocks.get(slackId) === tail) participantLocks.delete(slackId);
  }
}

function stringFormula(fieldName, value) {
  return `{${fieldName}}=${JSON.stringify(String(value))}`;
}

async function findOne(name, fieldName, value) {
  const records = await listRecords(table(name), { filter: stringFormula(fieldName, value), maxRecords: 1 });
  return records[0] || null;
}

export function isConfigured() {
  return airtableReady();
}

export async function getUserBySlack(slackId) {
  return findOne('users', 'Slack ID', slackId);
}

// This deliberately stores only the Slack identity needed to resume
// onboarding. It means the operations funnel includes people who opened
// ROSie but have not authenticated yet.
const pendingOnboarding = new Map();
export function ensureOnboardingUser({ slackId, name = '' }) {
  // The command and the channel welcome can both meet someone new at once. Share
  // the work so they cannot create two records for the same person.
  if (!pendingOnboarding.has(slackId)) {
    pendingOnboarding.set(slackId, findOrCreateOnboardingUser({ slackId, name }).finally(() => pendingOnboarding.delete(slackId)));
  }
  return pendingOnboarding.get(slackId);
}

async function findOrCreateOnboardingUser({ slackId, name }) {
  const existing = await getUserBySlack(slackId);
  if (existing) return existing;
  return createRecord(table('users'), {
    'Slack ID': slackId,
    ...(name && { Name: name }),
    'Joined At': now(),
    'First Seen At': now(),
    'Last Onboarding Activity At': now(),
    'Onboarding Stage': 'NEW',
  });
}

export async function updateOnboarding(userId, stage, extra = {}) {
  return updateRecord(table('users'), userId, {
    'Onboarding Stage': stage,
    'Last Onboarding Activity At': now(),
    ...extra,
  });
}

// This timestamp makes a channel welcome durable across service restarts and
// duplicate Slack event deliveries. It is deliberately separate from product
// onboarding: joining a channel never creates a robot or completes setup.
export async function markWaypointWelcomeSent(userId) {
  return updateRecord(table('users'), userId, { 'Waypoint Welcome Sent At': now() });
}

export async function getUser(userId) {
  return getRecord(table('users'), userId);
}

export async function upsertUserFromSlack({ slackId, name = '', email = '', hackClubId = '', eligibility = undefined, hackatimeToken = undefined, hackatimeUserId = '', lapseToken = undefined }) {
  const existing = await getUserBySlack(slackId);
  const fields = {
    'Slack ID': slackId,
    ...(name && { Name: name }),
    ...(email && { Email: email }),
    ...(hackClubId && { 'Hack Club ID': hackClubId }),
    ...(eligibility !== undefined && { Eligibility: eligibility }),
    ...(hackatimeUserId && { 'Hackatime User ID': String(hackatimeUserId) }),
    ...(hackatimeToken !== undefined && { 'Hackatime Token': encryptSecret(config.appSecret, hackatimeToken) }),
    ...(lapseToken !== undefined && { 'Lapse Token': encryptSecret(config.appSecret, lapseToken) }),
    ...(existing ? {} : { 'Joined At': now(), 'First Seen At': now() }),
  };
  return existing ? updateRecord(table('users'), existing.id, fields) : createRecord(table('users'), fields);
}

export async function disconnectProvider(userId, provider) {
  const column = provider === 'hackatime' ? 'Hackatime Token' : provider === 'lapse' ? 'Lapse Token' : provider === 'auth' ? 'Hack Club ID' : '';
  if (!column) throw new Error('Unknown account connection.');
  const fields = {
    [column]: '',
    'Last Onboarding Activity At': now(),
    'Onboarding Stage': provider === 'auth' ? 'NEEDS_AUTH' : provider === 'hackatime' ? 'NEEDS_HACKATIME' : 'NEEDS_LAPSE',
  };
  if (provider === 'auth') {
    fields.Email = '';
    fields.Eligibility = '';
  }
  return updateRecord(table('users'), userId, fields);
}

export async function createProject({ user, name, repoUrl, hackatimeProjects }) {
  const existing = await projectsForUser(user);
  if (existing.length) return existing[0];
  return createRecord(table('projects'), {
    'Project Name': name,
    Participant: linked(user.id),
    'Repo URL': repoUrl || '',
    'Hackatime Projects': hackatimeProjects || '',
    'PCB Status': 'Not started',
    'Chassis Status': 'Not started',
    'Software Status': 'Not started',
    Status: 'Active',
    'Created At': now(),
  });
}

// Formulas see a linked record as its table's primary field, which is Slack ID in
// the documented schema. That lets Airtable find one person's rows instead of
// sending every row for every click. A base with another primary field would find
// nothing, so an empty answer counts only after a search has worked once; until
// then, read the table and match on record IDs.
let participantSearchWorks = false;
async function rowsForParticipant(name, user) {
  const mine = (records) => records.filter((record) => (field(record, 'Participant', []) || []).includes(user.id));
  const slackId = field(user, 'Slack ID');
  if (slackId) {
    const found = mine(await listRecords(table(name), { filter: `FIND(${JSON.stringify(String(slackId))},ARRAYJOIN({Participant}))`, maxRecords: 10_000 }));
    if (found.length) participantSearchWorks = true;
    if (participantSearchWorks) return found;
  }
  return mine(await listRecords(table(name), { maxRecords: 10_000 }));
}

export async function projectsForUser(user) {
  return rowsForParticipant('projects', user);
}

export async function sessionsForUser(user) {
  return rowsForParticipant('sessions', user);
}

export async function getProject(projectId) {
  return getRecord(table('projects'), projectId);
}

export async function updateProject(projectId, { name, description, repoUrl, hackatimeProjects, pcbStatus, chassisStatus, softwareStatus }) {
  return updateRecord(table('projects'), projectId, {
    ...(name !== undefined && { 'Project Name': name }),
    ...(description !== undefined && { 'Robot Description': description }),
    ...(repoUrl !== undefined && { 'Repo URL': repoUrl }),
    ...(hackatimeProjects !== undefined && { 'Hackatime Projects': hackatimeProjects }),
    ...(pcbStatus !== undefined && { 'PCB Status': pcbStatus }),
    ...(chassisStatus !== undefined && { 'Chassis Status': chassisStatus }),
    ...(softwareStatus !== undefined && { 'Software Status': softwareStatus }),
  });
}

export function configuredHackatimeProjects(project) {
  const raw = String(field(project, 'Hackatime Projects') || '').trim();
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((item) => typeof item === 'string' && item.trim()) : [];
  } catch { return raw.split(',').map((name) => name.trim()).filter(Boolean); }
}

// Provider responses have changed shape over time. Keep the compatibility
// boundary here so Slack's external selects and normal provider syncs consume
// one stable representation.
export function normalizeHackatimeProjects(body) {
  const source = Array.isArray(body?.projects)
    ? body.projects
    : Array.isArray(body?.data?.projects)
      ? body.data.projects
      : Array.isArray(body?.data)
        ? body.data
        : [];
  const byName = new Map();
  for (const project of source) {
    const name = typeof project === 'string' ? project : String(project?.name || project?.project || '').trim();
    if (!name) continue;
    byName.set(name, typeof project === 'string' ? { name } : { ...project, name });
  }
  return [...byName.values()].sort((a, b) => Date.parse(b.most_recent_heartbeat || b.last_heartbeat_at || 0) - Date.parse(a.most_recent_heartbeat || a.last_heartbeat_at || 0));
}

export function hackatimeProjectSeconds(body, configuredProjects) {
  const selected = new Set((configuredProjects || []).map((name) => String(name).trim()).filter(Boolean));
  return normalizeHackatimeProjects(body)
    .filter((project) => selected.has(project.name))
    .reduce((total, project) => total + Math.max(0, Number(project.total_seconds) || 0), 0);
}

// Hackatime's project endpoint reports each project's independently capped
// duration. The dashboard instead attributes each gap in the user's complete
// heartbeat timeline to its current heartbeat, then applies the project
// filter. Summing per-project totals can consequently count overlapping work
// twice. Keep this implementation aligned with DashboardData::Snapshots.
export function hackatimeTimelineSeconds(heartbeats, configuredProjects) {
  const selected = new Set((configuredProjects || []).map((name) => String(name).trim()).filter(Boolean));
  const ordered = (Array.isArray(heartbeats) ? heartbeats : [])
    .filter((heartbeat) => Number.isFinite(Number(heartbeat?.time)))
    .sort((left, right) => Number(left.time) - Number(right.time) || String(left.id || '').localeCompare(String(right.id || '')));
  let seconds = 0;
  let lapseSeconds = 0;
  for (let index = 1; index < ordered.length; index += 1) {
    const heartbeat = ordered[index];
    if (!selected.has(String(heartbeat.project || ''))) continue;
    const duration = Math.min(120, Math.max(0, Number(heartbeat.time) - Number(ordered[index - 1].time)));
    // Lapse may mirror a hardware recording into a linked Hackatime project.
    // Hardware evidence is credited only through its completed Lapse session,
    // never as firmware time.
    // Lapse has identified its heartbeats through both source_type and editor
    // metadata over time.  Keep that hardware evidence out of firmware totals.
    const isLapse = [heartbeat.source_type, heartbeat.editor, heartbeat.user_agent]
      .some((value) => String(value || '').toLowerCase().includes('lapse'));
    if (isLapse) {
      lapseSeconds += duration;
      continue;
    }
    seconds += duration;
  }
  return { seconds: Math.round(seconds), lapseSeconds: Math.round(lapseSeconds) };
}

export async function hackatimeHeartbeatsForUser(user) {
  const token = decryptSecret(config.appSecret, field(user, 'Hackatime Token'));
  if (!token) throw new Error('Hackatime is not connected.');
  const url = new URL('https://hackatime.hackclub.com/api/v1/my/heartbeats');
  url.searchParams.set('start_time', '2000-01-01T00:00:00Z');
  url.searchParams.set('end_time', new Date().toISOString());
  return withHeartbeatSlot(async () => {
    const response = await fetch(url, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(60_000) });
    if (!response.ok) throw new Error(`Hackatime ${response.status}`);
    const body = await response.json();
    if (!Array.isArray(body?.heartbeats)) throw new Error('Hackatime returned an unexpected heartbeat response.');
    return body.heartbeats;
  });
}

// A long-time coder's full history is large. Loading only a few at once keeps
// many people finishing builds together from exhausting the container's memory.
const heartbeatQueue = [];
let heartbeatSlots = 3;
async function withHeartbeatSlot(work) {
  if (heartbeatSlots > 0) heartbeatSlots -= 1;
  else await new Promise((resolve) => { heartbeatQueue.push(resolve); });
  try { return await work(); } finally {
    const next = heartbeatQueue.shift();
    if (next) next(); else heartbeatSlots += 1;
  }
}

export function lapsePage(body) {
  if (!body || typeof body !== 'object') throw new Error('Lapse returned an invalid response.');
  if (body.ok === false || body.success === false) throw new Error(`Lapse: ${body.message || body.error || 'request failed'}`);
  const data = body.data && typeof body.data === 'object' ? body.data : body;
  if (!Array.isArray(data.timelapses)) throw new Error('Lapse returned an unexpected response: expected a timelapses array.');
  const nextCursor = data.nextCursor ?? data.next_cursor ?? '';
  if (nextCursor !== '' && typeof nextCursor !== 'string') throw new Error('Lapse returned an unexpected response: invalid nextCursor.');
  return { timelapses: data.timelapses, nextCursor };
}

// Lapse has returned both numeric timestamps and ISO strings over time. Keep
// the sort deterministic without relying on Date.parse for numeric values.
export function lapseCreatedAtMs(createdAt) {
  if (typeof createdAt === 'number' && Number.isFinite(createdAt)) return createdAt;
  if (typeof createdAt === 'string' && createdAt.trim() && Number.isFinite(Number(createdAt))) return Number(createdAt);
  const parsed = Date.parse(String(createdAt || ''));
  return Number.isFinite(parsed) ? parsed : 0;
}

// Lapse creates the published record before its video is ready. It is still
// valid private evidence at that point: the stable timelapse page will show
// the video once processing finishes. Do not accept a failed or withheld video.
export function canAttachLapseTimelapse(timelapse) {
  return Boolean(timelapse?.id)
    && timelapse.isDraft !== true
    && String(timelapse.visibility || '').toUpperCase() !== 'FAILED_PROCESSING'
    && !timelapse.blocker;
}

export function lapseEvidenceUrl(timelapse) {
  if (timelapse?.playbackUrl) return timelapse.playbackUrl;
  return new URL(`timelapse/${encodeURIComponent(timelapse.id)}`, `${config.lapseUrl}/`).toString();
}

export async function hackatimeProjectsForUser(user) {
  const token = decryptSecret(config.appSecret, field(user, 'Hackatime Token'));
  if (!token) throw new Error('Hackatime is not connected.');
  const response = await fetch('https://hackatime.hackclub.com/api/v1/authenticated/projects?include_archived=true', { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(providerTimeoutMs) });
  if (!response.ok) throw new Error(`Hackatime ${response.status}`);
  return normalizeHackatimeProjects(await response.json());
}

export async function startSession({ user, project, focus, goal, operationId }) {
  return createRecord(table('sessions'), {
    Project: linked(project.id),
    Participant: linked(user.id),
    Focus: focus,
    Goal: goal,
    'Session Status': 'Publishing',
    'Operation ID': operationId,
    'Started At': now(),
    'Tracking Guidance': focus === 'software' ? 'Hackatime tracks all code work in your configured project, including work outside this ROSie session.' : 'Record and publish a Lapse timelapse, then attach it when you finish this session. Do not sync hardware recordings into Hackatime.',
  });
}

export async function markSessionPublished(sessionId, { channelId, messageTs, threadInviteTs = '' }) {
  return updateRecord(table('sessions'), sessionId, { 'Session Status': 'Active', 'Slack Channel ID': channelId, 'Slack Message TS': messageTs, ...(threadInviteTs && { 'Slack Thread Invite TS': threadInviteTs }), 'Publish Error': '' });
}

export async function markSessionPublishFailed(sessionId, error) {
  return updateRecord(table('sessions'), sessionId, { 'Session Status': 'Publish failed', 'Publish Error': String(error).slice(0, 500) });
}

export async function finishSession({ sessionId, progress, evidenceUrl, lapseTimelapseId = '', lapseDurationSeconds = 0, lapseVisibility = '' }) {
  return updateRecord(table('sessions'), sessionId, {
    'Session Status': 'Completed',
    'Finished At': now(),
    Progress: progress,
    'Completion State': 'Completed',
    'Evidence URL': evidenceUrl || '',
    ...(lapseTimelapseId && { 'Lapse Timelapse ID': lapseTimelapseId, 'Lapse Duration Seconds': lapseDurationSeconds, 'Lapse Visibility': lapseVisibility }),
  });
}

export async function updateCompletion(sessionId, fields) {
  return updateRecord(table('sessions'), sessionId, fields);
}

export function completionReadiness(session) {
  const focus = String(field(session, 'Focus')).toLowerCase();
  const hasUpdate = Boolean(field(session, 'Completion Reply TS'));
  const hasLapse = Boolean(field(session, 'Lapse Timelapse ID'));
  if (!hasUpdate) return { ready: false, state: hasLapse ? 'Awaiting update' : isHardwareFocus(focus) ? 'Awaiting update and Lapse' : 'Awaiting update' };
  if (isHardwareFocus(focus) && !hasLapse) return { ready: false, state: 'Awaiting Lapse' };
  return { ready: true, state: 'Saving' };
}

export function acceptsCompletionReply(session, { slackId, ownerSlackId, channelId, threadTs }) {
  const status = String(field(session, 'Session Status')).toLowerCase();
  return ['active', 'publishing'].includes(status)
    && Boolean(field(session, 'Completion Prompt TS'))
    && !field(session, 'Completion Reply TS')
    && String(ownerSlackId || '') === String(slackId || '')
    && field(session, 'Slack Channel ID') === channelId
    && field(session, 'Slack Message TS') === threadTs;
}

function isHardwareFocus(focus) {
  return focus === 'pcb' || focus === 'chassis';
}

export async function cancelSession(sessionId) {
  return updateRecord(table('sessions'), sessionId, { 'Session Status': 'Cancelled', 'Cancelled At': now() });
}

export async function getSession(sessionId) {
  return getRecord(table('sessions'), sessionId);
}

export async function openSessionsForUser(user) {
  return openSessions(await sessionsForUser(user));
}

export function openSessions(sessions) {
  return sessions.filter((session) => {
    const status = String(field(session, 'Session Status')).toLowerCase();
    const legacyActive = !status && !field(session, 'Finished At') && !field(session, 'Cancelled At');
    return legacyActive || ['publishing', 'active', 'publish failed'].includes(status);
  });
}

export const inProject = (sessions, projectId) => sessions.filter((session) => (field(session, 'Project', []) || []).includes(projectId));

export async function sessionsForProject(projectId, user) {
  return inProject(await sessionsForUser(user), projectId);
}

// This exact Airtable lookup is the only database work done for a thread
// message after its cheap Slack-event guards pass. We never retain unrelated
// channel messages or scan conversation history.
export async function completionSessionForThread(channelId, threadTs) {
  if (!channelId || !threadTs) return null;
  const filter = `AND(${stringFormula('Slack Channel ID', channelId)},${stringFormula('Slack Message TS', threadTs)})`;
  const records = await listRecords(table('sessions'), { filter, maxRecords: 1 });
  return records[0] || null;
}

// Suggestion requests can return a whole Lapse library. Fetch claims once
// rather than making one Airtable request per candidate recording.
export async function claimedLapseRecordingIds() {
  const sessions = await listRecords(table('sessions'), { filter: "{Lapse Timelapse ID}!=''", fields: ['Session Status', 'Lapse Timelapse ID'], maxRecords: 10_000 });
  return new Set(sessions
    .filter((session) => String(field(session, 'Session Status')).toLowerCase() === 'completed')
    .map((session) => String(field(session, 'Lapse Timelapse ID') || ''))
    .filter(Boolean));
}

export async function lapseTimelapsesForUser(user) {
  const token = decryptSecret(config.appSecret, field(user, 'Lapse Token'));
  if (!token) throw new Error('Lapse is not connected.');
  const timelapses = [];
  const seenCursors = new Set();
  let cursor = '';
  do {
    const url = new URL(`${config.lapse.apiUrl}/timelapse/myPublishedTimelapses`);
    url.searchParams.set('limit', '100');
    if (cursor) url.searchParams.set('cursor', cursor);
    const response = await fetch(url, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(providerTimeoutMs) });
    if (!response.ok) throw new Error(`Lapse ${response.status}`);
    const page = lapsePage(await response.json());
    timelapses.push(...page.timelapses);
    cursor = page.nextCursor;
    if (cursor && seenCursors.has(cursor)) throw new Error('Lapse returned a repeated pagination cursor.');
    if (cursor) seenCursors.add(cursor);
  } while (cursor);
  return [...new Map(timelapses.filter((item) => item?.id).map((item) => [item.id, item])).values()]
    .sort((a, b) => lapseCreatedAtMs(b.createdAt) - lapseCreatedAtMs(a.createdAt));
}

export async function hardwareTotals(projectId, user) {
  const sessions = await sessionsForProject(projectId, user);
  const totals = { pcbSeconds: 0, chassisSeconds: 0 };
  for (const session of sessions) {
    if (String(field(session, 'Session Status')).toLowerCase() !== 'completed') continue;
    const seconds = Number(field(session, 'Lapse Duration Seconds', 0));
    if (!Number.isFinite(seconds) || seconds <= 0) continue;
    if (field(session, 'Focus') === 'pcb') totals.pcbSeconds += seconds;
    if (field(session, 'Focus') === 'chassis') totals.chassisSeconds += seconds;
  }
  return totals;
}

export async function syncHardwareTracking(project, user) {
  const { pcbSeconds, chassisSeconds } = await hardwareTotals(project.id, user);
  // Callers often sync provider time immediately before this. Read the current
  // Airtable record so this pass cannot write a stale Hackatime total back over
  // the just-refreshed combined total.
  const currentProject = await getProject(project.id);
  const hackatimeSeconds = Number(field(currentProject || project, 'Hackatime Seconds', 0));
  const trackedSeconds = hackatimeSeconds + pcbSeconds + chassisSeconds;
  const eligibleSeconds = field(currentProject || project, 'Hackatime Trust') === 'red' ? 0 : trackedSeconds;
  await updateRecord(table('projects'), project.id, {
    'PCB Seconds': pcbSeconds,
    'Chassis Seconds': chassisSeconds,
    'Tracked Seconds': trackedSeconds,
    'Eligible Seconds': eligibleSeconds,
    'Last Synced At': now(),
  });
  return { synced: true, pcbSeconds, chassisSeconds, trackedSeconds, eligibleSeconds };
}

export async function recordEvent({ type, slackId = '', projectId = '', metadata = {} }) {
  return createRecord(table('events'), {
    Type: type,
    'Slack ID': slackId,
    Project: linked(projectId),
    'Occurred At': now(),
    // Never let work done by an administrator look like the participant's own.
    Metadata: JSON.stringify({ ...metadata, ...(actingAdmin() && { actingAdmin: `admin:${actingAdmin().adminId}` }) }),
  });
}

export async function syncProjectTime(project, user) {
  const token = decryptSecret(config.appSecret, field(user, 'Hackatime Token'));
  const projectNames = configuredHackatimeProjects(project);
  if (!token || projectNames.length === 0) return { synced: false, reason: token ? 'No Hackatime project names saved.' : 'Hackatime is not connected.' };

  // The old /users/my/stats endpoint is a public-user endpoint and does not
  // accept an OAuth "my" identity. Use Hackatime's authenticated project API:
  // it returns each selected project's full total, including work outside a
  // Waypoint session. Waypoint deliberately does not hide earlier linked
  // project work behind a program-date window.
  const timeline = await hackatimeHeartbeatsForUser(user);
  const { seconds: hackatimeSeconds, lapseSeconds } = hackatimeTimelineSeconds(timeline, projectNames);
  let trust = field(user, 'Hackatime Trust') || field(project, 'Hackatime Trust') || 'unknown';
  let hackatimeUserId = field(user, 'Hackatime User ID') || '';
  // Trust is administrative metadata. A temporary failure to read it should
  // never make a participant's otherwise valid project-time refresh fail.
  try {
    const me = await fetch('https://hackatime.hackclub.com/api/v1/authenticated/me', { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(providerTimeoutMs) });
    if (!me.ok) throw new Error(`Hackatime ${me.status}`);
    const profile = await me.json();
    trust = profile.trust_factor?.trust_level || trust;
    hackatimeUserId = String(profile.id || profile.user_id || hackatimeUserId);
  } catch (error) {
    console.warn('Hackatime time refreshed but trust metadata could not be read.', { projectId: project.id, error: error.message });
  }
  // Hackatime is a full configured-project total, never a ROSie-session
  // subtotal. Hardware comes only from IDs attached to completed scraps.
  const { pcbSeconds, chassisSeconds } = await hardwareTotals(project.id, user);
  const trackedSeconds = hackatimeSeconds + pcbSeconds + chassisSeconds;
  const eligibleSeconds = trust === 'red' ? 0 : trackedSeconds;
  await updateRecord(table('projects'), project.id, {
    'Hackatime Seconds': hackatimeSeconds,
    'PCB Seconds': pcbSeconds,
    'Chassis Seconds': chassisSeconds,
    'Tracked Seconds': trackedSeconds,
    'Eligible Seconds': eligibleSeconds,
    'Last Synced At': now(),
    'Hackatime Trust': trust,
  });
  await updateRecord(table('users'), user.id, { 'Hackatime Trust': trust, 'Hackatime User ID': hackatimeUserId });
  if (trust === 'red') {
    await Promise.all([
      updateRecord(table('users'), user.id, { 'Program Status': 'Banned — red Hackatime' }),
      updateRecord(table('projects'), project.id, { Status: 'Blocked — red Hackatime' }),
    ]);
  }
  return { synced: true, trackedSeconds, eligibleSeconds, trust, lapseSeconds };
}

export async function syncLapseEvidence(project, user) {
  const sessions = await sessionsForProject(project.id, user);
  const completed = sessions.filter((session) => String(field(session, 'Session Status')).toLowerCase() === 'completed' && field(session, 'Lapse Timelapse ID'));
  const urls = [...new Set(completed.map((session) => field(session, 'Evidence URL')).filter(Boolean))];
  await updateRecord(table('projects'), project.id, {
    'Lapse Timelapses': completed.length,
    'Lapse Evidence URLs': urls.join('\n'),
    'Last Lapse Synced At': now(),
  });
  return { synced: true, count: completed.length, urls };
}

// The participant list searches and turns pages against this copy, so each click
// does not read whole tables again. Every other admin page reads fresh and
// replaces it, so a change an administrator just made is never missing.
let people = null;
let loadingPeople = null;
function rememberPeople(loaded) {
  // A slow read that began earlier must not replace a newer one.
  if (!people || loaded.at >= people.at) people = loaded;
  return loaded;
}

export async function listAdminPeople({ maxAgeMs }) {
  if (people && Date.now() - people.at <= maxAgeMs) return people;
  loadingPeople ||= (async () => {
    const at = Date.now();
    const [users, projects] = await Promise.all(['users', 'projects'].map((name) => listRecords(table(name), { maxRecords: 10_000 })));
    return rememberPeople({ users, projects, at });
  })().finally(() => { loadingPeople = null; });
  return loadingPeople;
}

export async function listAdminOverview() {
  const at = Date.now();
  const [users, projects, sessions, fulfillments, events] = await Promise.all([
    listRecords(table('users'), { maxRecords: 10_000 }),
    listRecords(table('projects'), { maxRecords: 10_000 }),
    listRecords(table('sessions'), { maxRecords: 10_000 }),
    listRecords(table('fulfillments'), { maxRecords: 10_000 }),
    // The log grows with every click. The admin pages show recent activity, and
    // Airtable keeps the full history.
    listRecords(table('events'), { maxRecords: 500, sort: 'Occurred At' }),
  ]);
  rememberPeople({ users, projects, at });
  return { users, projects, sessions, fulfillments, events };
}

export async function reviewProject(projectId, { approvedSeconds, feedback, status, reviewerJustification }) {
  const project = await getProject(projectId);
  const eligibleSeconds = Number(field(project, 'Eligible Seconds', 0));
  const approved = Math.max(0, Math.min(Number(approvedSeconds), eligibleSeconds));
  return updateRecord(table('projects'), projectId, {
    Status: status,
    'Approved Seconds': approved,
    'Reviewer Feedback': feedback,
    'Reviewer Justification': reviewerJustification,
    'Reviewed At': now(),
  });
}

export async function createFulfillment(projectId) {
  return createRecord(table('fulfillments'), {
    Project: linked(projectId), Kit: 'Not requested', 'PCB Grant': 'Not requested', 'Chassis Print': 'Not requested', 'Shipping State': 'Not started',
  });
}

export async function ensureFulfillment(projectId) {
  const records = await listRecords(table('fulfillments'), { maxRecords: 10_000 });
  const existing = records.find((record) => (field(record, 'Project', []) || []).includes(projectId));
  return existing || createFulfillment(projectId);
}

export async function fulfillmentForProject(projectId) {
  const records = await listRecords(table('fulfillments'), { maxRecords: 10_000 });
  return records.find((record) => (field(record, 'Project', []) || []).includes(projectId)) || null;
}

export async function updateFulfillment(fulfillmentId, { kit, pcbGrant, chassisPrint, shippingState, trackingNumber, notes }) {
  return updateRecord(table('fulfillments'), fulfillmentId, {
    Kit: kit, 'PCB Grant': pcbGrant, 'Chassis Print': chassisPrint, 'Shipping State': shippingState, 'Tracking Number': trackingNumber, Notes: notes,
  });
}

export async function adminUpdateParticipant(userId, { programStatus, onboardingStage, note } = {}) {
  const user = await getUser(userId);
  if (!user || String(field(user, 'Slack ID')).startsWith('admin:')) throw new Error('Participant not found.');
  const updated = await updateRecord(table('users'), userId, {
    ...(programStatus !== undefined && { 'Program Status': programStatus }),
    ...(onboardingStage !== undefined && { 'Onboarding Stage': onboardingStage, 'Last Onboarding Activity At': now() }),
    ...(note !== undefined && { 'Administrative Notes': note }),
  });
  return updated;
}

export async function adminUpdateProject(projectId, { name, repoUrl, status, pcbStatus, chassisStatus, softwareStatus, archive = false } = {}) {
  const project = await getProject(projectId);
  if (!project) throw new Error('Project not found.');
  return updateRecord(table('projects'), projectId, {
    ...(name !== undefined && { 'Project Name': name }),
    ...(repoUrl !== undefined && { 'Repo URL': repoUrl }),
    ...(status !== undefined && { Status: status }),
    ...(pcbStatus !== undefined && { 'PCB Status': pcbStatus }),
    ...(chassisStatus !== undefined && { 'Chassis Status': chassisStatus }),
    ...(softwareStatus !== undefined && { 'Software Status': softwareStatus }),
    ...(archive && { Status: 'Archived', 'Archived At': now() }),
  });
}

export async function adminCancelSession(sessionId) {
  const session = await getSession(sessionId);
  if (!session) throw new Error('Session not found.');
  const state = String(field(session, 'Session Status')).toLowerCase();
  if (['completed', 'cancelled'].includes(state)) throw new Error('That session is already closed.');
  return cancelSession(sessionId);
}

export async function adminUpdateSession(sessionId, { focus, progress, evidenceState } = {}) {
  const session = await getSession(sessionId);
  if (!session) throw new Error('Session not found.');
  return updateRecord(table('sessions'), sessionId, {
    ...(focus !== undefined && { Focus: focus }),
    ...(progress !== undefined && { Progress: progress }),
    ...(evidenceState !== undefined && { 'Evidence Review State': evidenceState }),
  });
}

export async function adminRefreshProject(projectId) {
  const project = await getProject(projectId);
  if (!project) throw new Error('Project not found.');
  const userId = field(project, 'Participant', [])[0];
  const user = userId ? await getUser(userId) : null;
  if (!user) throw new Error('The project has no participant.');
  const hardware = await syncHardwareTracking(project, user);
  const software = await syncProjectTime(await getProject(projectId), user).catch((error) => ({ synced: false, error: error.message }));
  return { hardware, software };
}

export async function reminderCandidates() {
  const [users, projects, sessions, events] = await Promise.all([
    listRecords(table('users'), { maxRecords: 10_000 }),
    listRecords(table('projects'), { maxRecords: 10_000 }),
    listRecords(table('sessions'), { maxRecords: 10_000 }),
    listRecords(table('events'), { maxRecords: 100_000, fields: ['Slack ID', 'Occurred At'] }),
  ]);
  const cutoff = Date.now() - config.reminders.inactiveDays * 24 * 60 * 60 * 1000;
  const oneDayAgo = Date.now() - 24 * 60 * 60 * 1000;
  return users.flatMap((user) => {
    const slackId = field(user, 'Slack ID');
    const userProjects = projects.filter((project) => (field(project, 'Participant', []) || []).includes(user.id) && field(project, 'Status') === 'Active');
    if (!slackId || slackId.startsWith('admin:') || userProjects.length === 0) return [];
    const activity = [
      ...userProjects.map((project) => field(project, 'Created At')),
      ...sessions.filter((session) => (field(session, 'Participant', []) || []).includes(user.id)).map((session) => field(session, 'Finished At') || field(session, 'Started At')),
      ...events.filter((event) => field(event, 'Slack ID') === slackId).map((event) => field(event, 'Occurred At')),
    ].map((date) => Date.parse(date)).filter(Number.isFinite);
    const latest = Math.max(...activity, 0);
    const lastReminder = Date.parse(field(user, 'Last Reminder At')) || 0;
    return latest < cutoff && lastReminder < oneDayAgo ? [{ user, projects: userProjects }] : [];
  });
}

export async function markReminder(userId) {
  return updateRecord(table('users'), userId, { 'Last Reminder At': now() });
}
