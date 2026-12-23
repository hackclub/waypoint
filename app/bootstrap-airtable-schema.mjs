import process from 'node:process';
import { config } from './config.mjs';

const apply = process.argv.includes('--apply');
const apiRoot = 'https://api.airtable.com/v0/meta/bases';

const table = (key, primary, fields, links = []) => ({
  key,
  name: config.airtable.tables[key],
  primary,
  fields,
  links,
});

// Keep this deliberately limited to Waypoint-owned operational tables. The
// standard YSWS submission component and its Unified DB link are never read or
// changed by this bootstrapper.
const schema = [
  table('users', 'Slack ID', ['Hack Club ID', 'Email', 'Name', 'Eligibility', 'Program Status', 'Hackatime Token', 'Hackatime User ID', 'Hackatime Trust', 'Lapse Token', 'Joined At', 'First Seen At', 'Onboarding Stage', 'Last Onboarding Activity At', 'Onboarding Completed At', 'Waypoint Welcome Sent At', 'Administrative Notes', 'Last Reminder At']),
  table('projects', 'Project Name', ['Robot Description', 'Repo URL', 'Hackatime Projects', 'PCB Status', 'Chassis Status', 'Software Status', 'Status', 'Archived At', 'Hackatime Seconds', 'PCB Seconds', 'Chassis Seconds', 'Tracked Seconds', 'Eligible Seconds', 'Approved Seconds', 'Last Synced At', 'Hackatime Trust', 'Lapse Timelapses', 'Lapse Evidence URLs', 'Last Lapse Synced At', 'Reviewer Feedback', 'Reviewer Justification', 'Reviewed At', 'Created At'], [{ name: 'Participant', table: 'users' }]),
  table('sessions', 'Focus', ['Goal', 'Session Status', 'Started At', 'Finished At', 'Cancelled At', 'Progress', 'Evidence URL', 'Evidence Review State', 'Lapse Timelapse ID', 'Lapse Duration Seconds', 'Lapse Visibility', 'Slack Channel ID', 'Slack Message TS', 'Slack Thread Invite TS', 'Slack Completion Message TS', 'Completion State', 'Completion Prompt', 'Completion Prompt TS', 'Completion Reply TS', 'Completion Error', 'Operation ID', 'Publish Error', 'Tracking Guidance'], [{ name: 'Project', table: 'projects' }, { name: 'Participant', table: 'users' }]),
  table('submissions', 'Submission ID', []),
  table('fulfillments', 'Kit', ['PCB Grant', 'Chassis Print', 'Shipping State', 'Tracking Number', 'Notes'], [{ name: 'Project', table: 'projects' }]),
  table('events', 'Type', ['Slack ID', 'Occurred At', 'Metadata'], [{ name: 'Project', table: 'projects' }]),
];

if (!config.airtable.token || !config.airtable.baseId) {
  throw new Error('AIRTABLE_TOKEN and AIRTABLE_BASE_ID are required.');
}

async function request(path, options = {}) {
  const response = await fetch(`${apiRoot}/${encodeURIComponent(config.airtable.baseId)}${path}`, {
    ...options,
    headers: {
      Authorization: `Bearer ${config.airtable.token}`,
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
  });
  if (!response.ok) throw new Error(`Airtable schema API ${response.status}: ${(await response.text()).slice(0, 500)}`);
  return response.status === 204 ? null : response.json();
}

const numberFields = new Set(['Hackatime Seconds', 'PCB Seconds', 'Chassis Seconds', 'Tracked Seconds', 'Eligible Seconds', 'Approved Seconds', 'Lapse Timelapses', 'Lapse Duration Seconds']);
const field = (name) => ({
  name,
  type: numberFields.has(name) ? 'number' : 'singleLineText',
  ...(numberFields.has(name) && { options: { precision: 0 } }),
});
const print = (message) => process.stdout.write(`${message}\n`);

let current = await request('/tables');
const byName = () => new Map(current.tables.map((candidate) => [candidate.name, candidate]));

for (const definition of schema) {
  if (byName().has(definition.name)) continue;
  print(`${apply ? 'Creating' : 'Would create'} table: ${definition.name}`);
  if (!apply) continue;
  await request('/tables', {
    method: 'POST',
    body: JSON.stringify({ name: definition.name, fields: [field(definition.primary), ...definition.fields.map(field)] }),
  });
  current = await request('/tables');
}

const errors = [];
for (const definition of schema) {
  const actual = byName().get(definition.name);
  // A missing table is expected during a dry run: it was already included in
  // the plan above. During --apply, reaching this branch means Airtable did
  // not return the table it was asked to create.
  if (!actual) {
    if (apply) errors.push(`table was not created: ${definition.name}`);
    continue;
  }
  const existing = new Map(actual.fields.map((candidate) => [candidate.name, candidate]));
  for (const name of [definition.primary, ...definition.fields]) {
    const currentField = existing.get(name);
    if (currentField) {
      if (numberFields.has(name) && currentField.type !== 'number') errors.push(`${definition.name}.${name} is ${currentField.type}; it must be a writable number field. Convert it in Airtable's field editor before continuing.`);
      continue;
    }
    print(`${apply ? 'Creating' : 'Would create'} field: ${definition.name}.${name}`);
    if (apply) await request(`/tables/${encodeURIComponent(actual.id)}/fields`, { method: 'POST', body: JSON.stringify(field(name)) });
  }
}

if (apply) current = await request('/tables');
for (const definition of schema) {
  const actual = byName().get(definition.name);
  const existing = new Map(actual?.fields.map((candidate) => [candidate.name, candidate]) || []);
  for (const link of definition.links) {
    const target = schema.find((candidate) => candidate.key === link.table);
    const targetTable = byName().get(target.name);
    const currentField = existing.get(link.name);
    if (currentField?.type === 'multipleRecordLinks') continue;
    if (currentField) {
      errors.push(`${definition.name}.${link.name} exists but is ${currentField.type}; it must be a linked-record field.`);
      continue;
    }
    print(`${apply ? 'Creating' : 'Would create'} linked field: ${definition.name}.${link.name} → ${target.name}`);
    if (apply) await request(`/tables/${encodeURIComponent(actual.id)}/fields`, {
      method: 'POST',
      body: JSON.stringify({ name: link.name, type: 'multipleRecordLinks', options: { linkedTableId: targetTable.id } }),
    });
  }
}

if (errors.length) throw new Error(`Schema bootstrap could not complete:\n- ${errors.join('\n- ')}`);
print(apply ? 'Waypoint Airtable schema is ready.' : 'Dry run only. Re-run with --apply to create the listed Waypoint tables and fields.');
