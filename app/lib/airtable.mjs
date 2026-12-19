import { config } from '../config.mjs';

const apiRoot = 'https://api.airtable.com/v0';

export function airtableReady() {
  return Boolean(config.airtable.token && config.airtable.baseId);
}

function assertReady() {
  if (!airtableReady()) throw new Error('Airtable is not configured. Set AIRTABLE_TOKEN and AIRTABLE_BASE_ID.');
}

function urlFor(table, recordId = '') {
  return `${apiRoot}/${encodeURIComponent(config.airtable.baseId)}/${encodeURIComponent(table)}${recordId ? `/${recordId}` : ''}`;
}

// The schema bootstrapper used in early Waypoint bases created every ordinary
// field as text. Airtable accepts strings for text fields but requires a real
// number for number fields. Sending a numeric string with typecast enabled is
// compatible with both layouts while an administrator converts old columns.
function writeFields(fields) {
  return Object.fromEntries(Object.entries(fields).map(([name, value]) => [name, typeof value === 'number' ? String(value) : value]));
}

async function request(url, options = {}) {
  assertReady();
  const response = await fetch(url, {
    ...options,
    headers: {
      Authorization: `Bearer ${config.airtable.token}`,
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
  });
  if (!response.ok) throw new Error(`Airtable ${response.status}: ${(await response.text()).slice(0, 500)}`);
  return response.status === 204 ? null : response.json();
}

export async function listRecords(table, { filter, maxRecords = 100 } = {}) {
  const records = [];
  let offset;
  do {
    const params = new URLSearchParams({ pageSize: String(Math.min(100, maxRecords - records.length)) });
    if (filter) params.set('filterByFormula', filter);
    if (offset) params.set('offset', offset);
    const page = await request(`${urlFor(table)}?${params}`);
    records.push(...page.records);
    offset = page.offset;
  } while (offset && records.length < maxRecords);
  return records;
}

export async function getRecord(table, recordId) {
  return request(urlFor(table, recordId));
}

export async function createRecord(table, fields) {
  return request(`${urlFor(table)}?typecast=true`, { method: 'POST', body: JSON.stringify({ fields: writeFields(fields) }) });
}

export async function updateRecord(table, recordId, fields) {
  return request(`${urlFor(table, recordId)}?typecast=true`, { method: 'PATCH', body: JSON.stringify({ fields: writeFields(fields) }) });
}

export function field(record, name, fallback = '') {
  const value = record?.fields?.[name];
  return value ?? fallback;
}

export function linked(id) {
  return id ? [id] : [];
}
