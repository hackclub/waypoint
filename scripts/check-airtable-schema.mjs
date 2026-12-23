import process from 'node:process';

const token = process.env.AIRTABLE_TOKEN;
const baseId = process.env.AIRTABLE_BASE_ID;
if (!token || !baseId) throw new Error('AIRTABLE_TOKEN and AIRTABLE_BASE_ID are required. This check makes no writes.');

const expected = {
  [process.env.AIRTABLE_USERS_TABLE || 'Waypoint Users']: ['Slack ID', 'Hack Club ID', 'Email', 'Name', 'Eligibility', 'Program Status', 'Hackatime Token', 'Hackatime User ID', 'Hackatime Trust', 'Lapse Token', 'Joined At', 'First Seen At', 'Onboarding Stage', 'Last Onboarding Activity At', 'Onboarding Completed At', 'Waypoint Welcome Sent At', 'Administrative Notes', 'Last Reminder At'],
  [process.env.AIRTABLE_PROJECTS_TABLE || 'Waypoint Projects']: ['Project Name', 'Participant', 'Robot Description', 'Repo URL', 'Hackatime Projects', 'PCB Status', 'Chassis Status', 'Software Status', 'Status', 'Archived At', 'Hackatime Seconds', 'PCB Seconds', 'Chassis Seconds', 'Tracked Seconds', 'Eligible Seconds', 'Approved Seconds', 'Last Synced At', 'Hackatime Trust', 'Lapse Timelapses', 'Lapse Evidence URLs', 'Last Lapse Synced At', 'Reviewer Feedback', 'Reviewer Justification', 'Reviewed At', 'Created At'],
  [process.env.AIRTABLE_SESSIONS_TABLE || 'Waypoint Sessions']: ['Project', 'Participant', 'Focus', 'Goal', 'Session Status', 'Started At', 'Finished At', 'Cancelled At', 'Progress', 'Evidence URL', 'Evidence Review State', 'Lapse Timelapse ID', 'Lapse Duration Seconds', 'Lapse Visibility', 'Slack Channel ID', 'Slack Message TS', 'Slack Thread Invite TS', 'Slack Completion Message TS', 'Completion State', 'Completion Prompt', 'Completion Prompt TS', 'Completion Reply TS', 'Completion Error', 'Operation ID', 'Publish Error', 'Tracking Guidance'],
  [process.env.AIRTABLE_SUBMISSIONS_TABLE || 'Waypoint Submissions']: [],
  [process.env.AIRTABLE_FULFILLMENTS_TABLE || 'Waypoint Fulfillments']: ['Project', 'Kit', 'PCB Grant', 'Chassis Print', 'Shipping State', 'Tracking Number', 'Notes'],
  [process.env.AIRTABLE_EVENTS_TABLE || 'Waypoint Events']: ['Type', 'Slack ID', 'Project', 'Occurred At', 'Metadata'],
};
const numberFields = new Set(['Hackatime Seconds', 'PCB Seconds', 'Chassis Seconds', 'Tracked Seconds', 'Eligible Seconds', 'Approved Seconds', 'Lapse Timelapses', 'Lapse Duration Seconds']);

const response = await fetch(`https://api.airtable.com/v0/meta/bases/${baseId}/tables`, { headers: { Authorization: `Bearer ${token}` } });
if (!response.ok) throw new Error(`Airtable metadata API returned ${response.status}: ${(await response.text()).slice(0, 500)}`);
const actual = await response.json();
const missing = [];
for (const [tableName, fields] of Object.entries(expected)) {
  const table = actual.tables.find((candidate) => candidate.name === tableName);
  if (!table) { missing.push(`table: ${tableName}`); continue; }
  for (const name of fields) {
    const actualField = table.fields.find((candidate) => candidate.name === name);
    if (!actualField) missing.push(`${tableName}.${name}`);
    else if (numberFields.has(name) && actualField.type !== 'number') missing.push(`${tableName}.${name} must be a writable number field; found ${actualField.type}`);
  }
}
if (missing.length) {
  console.error('Missing Airtable schema entries:\n' + missing.map((entry) => `- ${entry}`).join('\n'));
  process.exitCode = 1;
} else {
  console.log('Airtable schema is ready. This check made no writes.');
}
