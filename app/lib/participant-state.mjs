import { field } from './airtable.mjs';
import * as store from './store.mjs';

export async function getParticipantState(slackId) {
  const user = await store.getUserBySlack(slackId);
  if (!user) return { stage: 'NEW', user: null, project: null, activeSession: null, completedScraps: 0 };
  const projects = await store.projectsForUser(user.id);
  const project = projects[0] || null;
  const activeSessions = await store.openSessionsForUser(user.id);
  const activeSession = activeSessions.sort((a, b) => Date.parse(field(b, 'Started At')) - Date.parse(field(a, 'Started At')))[0] || null;
  const completedScraps = project ? (await store.sessionsForProject(project.id)).filter((session) => String(field(session, 'Session Status')).toLowerCase() === 'completed').length : 0;
  const programStatus = String(field(user, 'Program Status'));
  let stage = 'READY_TO_BUILD';
  if (programStatus.startsWith('Banned') || programStatus.startsWith('Paused')) stage = 'BLOCKED';
  // A first Slack interaction deliberately has no account data yet. Keep it
  // distinct from an interrupted/revoked account connection so ROSie can
  // greet the participant once, then resume the exact missing step later.
  else if (!field(user, 'Hack Club ID') && field(user, 'Onboarding Stage') === 'NEW') stage = 'NEW';
  else if (!field(user, 'Hack Club ID')) stage = 'NEEDS_AUTH';
  // Pending is not eligibility. The program team (or the authoritative Auth
  // claim) must resolve it before the participant can begin Waypoint.
  else if (field(user, 'Eligibility') !== 'Eligible') stage = 'ELIGIBILITY_PENDING';
  else if (!field(user, 'Hackatime Token')) stage = 'NEEDS_HACKATIME';
  else if (!field(user, 'Lapse Token')) stage = 'NEEDS_LAPSE';
  else if (!project) stage = 'NEEDS_PROJECT';
  else if (activeSession) stage = 'ACTIVE_SESSION';
  return { stage, user, projects, project, activeSession, completedScraps };
}
