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

const numericFields = new Set([
  'Hackatime Seconds', 'PCB Seconds', 'Chassis Seconds', 'Tracked Seconds',
  'Eligible Seconds', 'Approved Seconds', 'Lapse Timelapses', 'Lapse Duration Seconds',
]);

// Early Waypoint bases created these columns as single-line text. New bases use
// proper number fields. Preserve numeric values first, then retry just those
// fields as strings if Airtable says an existing column cannot take a number.
// This keeps old participant records working without changing or deleting
// their base schema.
export function legacyTextNumericFields(fields, names = numericFields) {
  return Object.fromEntries(Object.entries(fields).map(([name, value]) => [
    name, names.has(name) && typeof value === 'number' ? String(value) : value,
  ]));
}

function rejectedField(error) {
  const match = String(error.message).match(/Field\s+\\?"([^"]+)\\?"\s+cannot accept/);
  return match?.[1] || '';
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
  return request(`${urlFor(table)}?typecast=true`, { method: 'POST', body: JSON.stringify({ fields }) });
}

export async function updateRecord(table, recordId, fields) {
  const url = `${urlFor(table, recordId)}?typecast=true`;
  let candidate = fields;
  const retried = new Set();
  while (true) {
    try {
      return await request(url, { method: 'PATCH', body: JSON.stringify({ fields: candidate }) });
    } catch (error) {
      const name = rejectedField(error);
      if (!String(error.message).includes('INVALID_VALUE_FOR_COLUMN') || !numericFields.has(name) || typeof fields[name] !== 'number' || retried.has(name)) throw error;
      retried.add(name);
      candidate = legacyTextNumericFields(candidate, new Set([name]));
      console.warn('Airtable rejected a numeric tracking field; retrying that legacy text field.', { table, recordId, field: name });
    }
  }
}

export function field(record, name, fallback = '') {
  const value = record?.fields?.[name];
  return value ?? fallback;
}

export function linked(id) {
  return id ? [id] : [];
}
