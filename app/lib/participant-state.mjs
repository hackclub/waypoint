import { field } from './airtable.mjs';
import * as store from './store.mjs';

const focuses = ['pcb', 'chassis', 'software'];

// A stage starts only after Slack has accepted its public build post. Older
// records predate that state machine, so their saved category time is a safe
// backfill signal: it was only written after a real provider sync.
export function stageProgress(project, sessions) {
  const startedAt = Object.fromEntries(focuses.map((focus) => [focus, null]));
  for (const session of sessions) {
    const focus = String(field(session, 'Focus')).toLowerCase();
    const status = String(field(session, 'Session Status')).toLowerCase();
    if (!focuses.includes(focus) || !['active', 'completed'].includes(status)) continue;
    const when = field(session, 'Started At') || field(session, 'Finished At') || '';
    if (!startedAt[focus] || Date.parse(when) > Date.parse(startedAt[focus])) startedAt[focus] = when || new Date(0).toISOString();
  }
  const fields = project?.fields || {};
  const legacy = { pcb: Number(fields['PCB Seconds']) > 0, chassis: Number(fields['Chassis Seconds']) > 0, software: Number(fields['Hackatime Seconds']) > 0 };
  for (const focus of focuses) if (!startedAt[focus] && legacy[focus]) startedAt[focus] = fields['Last Synced At'] || new Date(0).toISOString();
  const started = Object.fromEntries(focuses.map((focus) => [focus, Boolean(startedAt[focus])]));
  // Preserve access to any later category an established participant has
  // legitimately used, even if its pre-progression history has no PCB row.
  const available = { pcb: true, chassis: started.pcb || started.chassis, software: started.pcb || started.software };
  let recommended = 'pcb';
  if (started.pcb && !started.chassis) recommended = 'chassis';
  else if (started.pcb && !started.software) recommended = 'software';
  else if (started.pcb && started.chassis && started.software) {
    recommended = focuses.slice().sort((a, b) => Date.parse(startedAt[b]) - Date.parse(startedAt[a]))[0];
  }
  return { started, available, recommended, startedAt };
}

export function participantStage({ user, project, activeSession }) {
  const programStatus = String(field(user, 'Program Status'));
  let stage = 'READY_TO_BUILD';
  if (programStatus.startsWith('Banned') || programStatus.startsWith('Paused')) stage = 'BLOCKED';
  // A first Slack interaction deliberately has no account data yet. Keep it
  // distinct from an interrupted/revoked account connection so ROSie can
  // greet the participant once, then resume the exact missing step later.
  else if (!field(user, 'Hack Club ID') && field(user, 'Onboarding Stage') === 'NEW') stage = 'NEW';
  else if (!field(user, 'Hack Club ID')) stage = 'NEEDS_AUTH';
  // Eligibility is checked only at final submission. The established account
  // connection sequence still makes tracking reliable before a build starts.
  else if (!field(user, 'Hackatime Token')) stage = 'NEEDS_HACKATIME';
  else if (!field(user, 'Lapse Token')) stage = 'NEEDS_LAPSE';
  else if (!project) stage = 'NEEDS_PROJECT';
  else if (activeSession) stage = 'ACTIVE_SESSION';
  return stage;
}

export async function getParticipantState(slackId) {
  const user = await store.getUserBySlack(slackId);
  if (!user) return { stage: 'NEW', user: null, project: null, activeSession: null };
  const projects = await store.projectsForUser(user);
  const project = projects[0] || null;
  const sessions = await store.sessionsForUser(user);
  const activeSessions = store.openSessions(sessions);
  const activeSession = activeSessions.sort((a, b) => Date.parse(field(b, 'Started At')) - Date.parse(field(a, 'Started At')))[0] || null;
  const stageProgression = project ? stageProgress(project, store.inProject(sessions, project.id)) : { started: {}, available: { pcb: true }, recommended: 'pcb', startedAt: {} };
  const stage = participantStage({ user, project, activeSession });
  return { stage, user, projects, project, activeSession, stageProgression };
}
