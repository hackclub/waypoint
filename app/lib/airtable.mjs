import { config } from '../config.mjs';

const apiRoot = 'https://api.airtable.com/v0';

export function airtableReady() {
  return Boolean(config.airtable.token && config.airtable.baseId);
}

function assertReady() {
  if (!airtableReady()) throw new Error('Airtable is not configured. Set AIRTABLE_TOKEN and AIRTABLE_BASE_ID.');
}

// Record IDs can come from URLs and Slack payloads. Anything but a plain ID
// could otherwise address a different table through the same Airtable token.
function urlFor(table, recordId = '') {
  if (recordId && !/^rec[A-Za-z0-9]+$/.test(recordId)) throw new Error('Invalid Airtable record ID.');
  return `${apiRoot}/${encodeURIComponent(config.airtable.baseId)}/${encodeURIComponent(table)}${recordId ? `/${recordId}` : ''}`;
}

const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
const maxAttempts = 3;
const recentStarts = [];
let blockedUntil = 0;

// Queues requests so any one second starts no more than the configured number.
async function takeTurn() {
  do {
    const oldest = recentStarts.length >= config.airtable.requestsPerSecond ? recentStarts.shift() + 1000 : 0;
    const at = Math.max(Date.now(), oldest, blockedUntil);
    recentStarts.push(at);
    if (at > Date.now()) await sleep(at - Date.now());
  } while (blockedUntil > Date.now());
}

// Airtable can quote the rejected value, which may be something a participant
// wrote. Keep the error type, and the message only where it names fields.
async function failure(response, method, table) {
  const { error } = await response.json().catch(() => ({}));
  const type = typeof error === 'string' ? error : error?.type || '';
  const message = ['UNKNOWN_FIELD_NAME', 'INVALID_VALUE_FOR_COLUMN'].includes(type) ? `: ${String(error.message || '').slice(0, 200)}` : '';
  return new Error(`Airtable ${response.status} (${method} ${table})${type && `: ${type}`}${message}`);
}

async function request(table, url, options = {}) {
  assertReady();
  const method = options.method || 'GET';
  for (let attempt = 1; ; attempt += 1) {
    await takeTurn();
    let response;
    try {
      response = await fetch(url, {
        ...options,
        headers: { Authorization: `Bearer ${config.airtable.token}`, 'Content-Type': 'application/json' },
        signal: AbortSignal.timeout(20_000),
      });
    } catch (error) {
      // A write may have been saved before the connection failed. Only reads repeat.
      if (method === 'GET' && attempt < maxAttempts) { await sleep(300 * attempt); continue; }
      throw new Error(`Airtable did not respond (${method} ${table}): ${error.message}`);
    }
    if (response.ok) return response.status === 204 ? null : response.json();
    if (attempt < maxAttempts && response.status === 429) {
      // Nothing was processed, so any request is safe to repeat after the lockout.
      const seconds = Number(response.headers.get('retry-after') ?? 30);
      blockedUntil = Math.max(blockedUntil, Date.now() + (Number.isFinite(seconds) ? Math.min(seconds, 60) : 30) * 1000);
      console.warn('Airtable rate limit reached; waiting before retrying.', { method, table });
    } else if (attempt < maxAttempts && method === 'GET' && response.status >= 500) await sleep(300 * attempt);
    else throw await failure(response, method, table);
    await response.body?.cancel();
  }
}

// Select and date fields reject '' but every field type accepts null as empty.
const cleared = (fields) => Object.fromEntries(Object.entries(fields).map(([name, value]) => [name, value === '' ? null : value]));

export async function listRecords(table, { filter, maxRecords = 100, fields = [], sort } = {}) {
  const records = [];
  let offset;
  do {
    const params = new URLSearchParams({ pageSize: String(Math.min(100, maxRecords - records.length)) });
    if (filter) params.set('filterByFormula', filter);
    for (const name of fields) params.append('fields[]', name);
    if (sort) { params.set('sort[0][field]', sort); params.set('sort[0][direction]', 'desc'); }
    if (offset) params.set('offset', offset);
    const page = await request(table, `${urlFor(table)}?${params}`);
    records.push(...page.records);
    offset = page.offset;
  } while (offset && records.length < maxRecords);
  return records;
}

export async function getRecord(table, recordId) {
  return request(table, urlFor(table, recordId));
}

export async function createRecord(table, fields) {
  return request(table, urlFor(table), { method: 'POST', body: JSON.stringify({ fields: cleared(fields), typecast: true }) });
}

export async function updateRecord(table, recordId, fields) {
  return request(table, urlFor(table, recordId), { method: 'PATCH', body: JSON.stringify({ fields: cleared(fields), typecast: true }) });
}

export function field(record, name, fallback = '') {
  const value = record?.fields?.[name];
  return value ?? fallback;
}

export function linked(id) {
  return id ? [id] : [];
}
