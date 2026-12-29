import { spawn } from 'node:child_process';
import { once } from 'node:events';
import http from 'node:http';
import net from 'node:net';
import { fileURLToPath } from 'node:url';

import { hmac } from '../../lib/crypto.mjs';

export const appSecret = 'security-test-app-secret-0123456789abcdef';
export const signingSecret = 'security-test-signing-secret';

const json = (response, value, status = 200) => { response.writeHead(status, { 'Content-Type': 'application/json' }); response.end(JSON.stringify(value)); };

// Runs the real server against in-memory stand-ins for every upstream.
export async function startHarness(env = {}) {
  const tables = {};
  const slackCalls = [];
  // Slack method -> extra response fields, or a function of the request body.
  const slackReplies = {};
  const airtablePaths = [];
  // Refusals Airtable gives before it starts answering normally again.
  const airtableRefusals = [];
  // Lapse API requests turned away with a 429 before reaching Lapse itself.
  const lapse = { refusals: 0, requests: 0 };
  // How Airtable formulas see a linked participant: its table's primary field.
  const airtable = { primaryField: 'Slack ID' };
  // OAuth code -> the profile each provider returns for that account.
  const accounts = {};
  // OAuth codes the server has exchanged. Real providers accept each one once.
  const usedCodes = [];
  let nextId = 1;
  const table = (name) => (tables[name] ||= new Map());
  const seed = (name, id, fields) => { table(name).set(id, { id, fields: { ...fields } }); return id; };

  const mock = http.createServer(async (request, response) => {
    const chunks = []; for await (const chunk of request) chunks.push(chunk);
    const raw = Buffer.concat(chunks).toString('utf8');
    const url = new URL(request.url, 'http://mock');
    const [, host, ...rest] = url.pathname.split('/');
    const path = rest.join('/');
    const token = String(request.headers.authorization || '').replace('Bearer ', '');
    if (host === 'api.airtable.com') {
      airtablePaths.push(`${request.method} /${path}`);
      const refusal = airtableRefusals.shift();
      if (refusal) { response.writeHead(refusal.status, { 'Content-Type': 'application/json', ...refusal.headers }); return response.end(JSON.stringify(refusal.body || {})); }
      const [, , name, id] = rest.map(decodeURIComponent);
      const rows = table(name);
      if (request.method === 'POST') { const row = { id: `recNew${nextId++}`, fields: JSON.parse(raw).fields }; rows.set(row.id, row); return json(response, row); }
      if (id) {
        const row = rows.get(id);
        if (!row) return json(response, { error: 'NOT_FOUND' }, 404);
        if (request.method === 'PATCH') Object.assign(row.fields, JSON.parse(raw).fields);
        return json(response, row);
      }
      const formula = url.searchParams.get('filterByFormula') || '';
      const person = formula.match(/^FIND\(("[^"]*"),ARRAYJOIN\(\{Participant\}\)\)$/)?.[1];
      const linkedTo = (row) => !person || (row.fields.Participant || []).some((userId) => String(table('Waypoint Users').get(userId)?.fields[airtable.primaryField] ?? '').includes(JSON.parse(person)));
      const wanted = [...formula.matchAll(/\{([^{}]+)\}=("(?:[^"\\]|\\.)*")/g)].map(([, key, value]) => [key, JSON.parse(value)]);
      return json(response, { records: [...rows.values()].filter((row) => linkedTo(row) && wanted.every(([key, value]) => String(row.fields[key] ?? '') === value)) });
    }
    if (host === 'slack.com') {
      const call = { method: rest.at(-1), body: raw ? JSON.parse(raw) : Object.fromEntries(url.searchParams) };
      slackCalls.push(call);
      const configured = slackReplies[call.method];
      const { status = 200, headers = {}, ...reply } = (typeof configured === 'function' ? configured(call.body) : configured) || {};
      for (const [name, value] of Object.entries(headers)) response.setHeader(name, value);
      return json(response, { ok: true, ts: `${Date.now() / 1000}`, channel: 'C1', view: { id: 'V1' }, messages: [], ...reply }, status);
    }
    if (host === 'lapse.test') {
      lapse.requests += 1;
      if (lapse.refusals > 0) { lapse.refusals -= 1; response.writeHead(429, { 'Content-Type': 'text/html' }); return response.end('<html>checkpoint</html>'); }
    }
    if (path.endsWith('token')) { const code = new URLSearchParams(raw).get('code'); usedCodes.push(code); return json(response, { access_token: code }); }
    const account = accounts[token] || {};
    if (path === 'oauth/userinfo') return json(response, account.auth || {});
    if (path === 'api/v1/authenticated/me') return json(response, account.hackatime || {});
    if (path === 'api/user/myself') return json(response, { ok: true, data: { user: account.lapse || null } });
    if (path === 'api/v1/authenticated/projects') return json(response, { projects: account.projects || [] });
    return json(response, {}, 404);
  }).listen(0, '127.0.0.1');
  await once(mock, 'listening');

  const probe = net.createServer().listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const { port } = probe.address();
  probe.close();
  await once(probe, 'close');
  const base = `http://127.0.0.1:${port}`;

  let output = '';
  const server = spawn(process.execPath, ['--import', new URL('./route-upstreams.mjs', import.meta.url).href, fileURLToPath(new URL('../../server.mjs', import.meta.url))], {
    cwd: env.cwd,
    env: {
      MOCK_UPSTREAM: `http://127.0.0.1:${mock.address().port}`, PORT: String(port), PUBLIC_URL: base,
      WAYPOINT_APP_SECRET: appSecret, WAYPOINT_ADMIN_EMAILS: 'admin@example.com', WAYPOINT_PROGRAM_START: '2027-01-01', WAYPOINT_PROGRAM_END: '2027-12-31',
      SLACK_SIGNING_SECRET: signingSecret, SLACK_BOT_TOKEN: 'xoxb-test', SLACK_COMMUNITY_CHANNEL_ID: 'C1',
      AIRTABLE_TOKEN: 'test', AIRTABLE_BASE_ID: 'appTest', AIRTABLE_REQUESTS_PER_SECOND: '1000',
      HACK_CLUB_AUTH_CLIENT_ID: 'id', HACK_CLUB_AUTH_CLIENT_SECRET: 'secret',
      HACK_CLUB_AUTHORIZATION_URL: 'https://auth.test/oauth/authorize', HACK_CLUB_TOKEN_URL: 'https://auth.test/oauth/token', HACK_CLUB_USERINFO_URL: 'https://auth.test/oauth/userinfo',
      HACKATIME_CLIENT_ID: 'id', HACKATIME_CLIENT_SECRET: 'secret', LAPSE_CLIENT_ID: 'id', LAPSE_CLIENT_SECRET: 'secret', LAPSE_API_URL: 'https://lapse.test/api',
      ...env.vars,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  server.stdout.on('data', (chunk) => { output += chunk; });
  server.stderr.on('data', (chunk) => { output += chunk; });
  await Promise.race([once(server.stdout, 'data'), once(server, 'exit').then(() => { throw new Error(`server exited: ${output}`); })]);

  // fetch() normalises paths, so hostile request targets go over a raw socket.
  const rawRequest = (target, headers = '') => new Promise((resolve) => {
    const socket = net.connect(port, '127.0.0.1', () => socket.write(`GET ${target} HTTP/1.1\r\nHost: x\r\n${headers}Connection: close\r\n\r\n`));
    let data = ''; socket.on('data', (chunk) => { data += chunk; }); socket.on('close', () => resolve(data)); socket.on('error', () => resolve(data)); socket.setTimeout(3000, () => socket.destroy());
  });
  const alive = async () => { await new Promise((resolve) => setTimeout(resolve, 100)); return server.exitCode === null && (await fetch(`${base}/healthz`).then((r) => r.ok, () => false)); };
  const slackPost = (path, body, { secret = signingSecret, timestamp = Math.floor(Date.now() / 1000) } = {}) => fetch(`${base}${path}`, { method: 'POST', headers: { 'x-slack-request-timestamp': String(timestamp), 'x-slack-signature': `v0=${hmac(secret, `v0:${timestamp}:${body}`)}` }, body });
  const interact = async (payload) => { const response = await slackPost('/slack/interactions', new URLSearchParams({ payload: JSON.stringify(payload) }).toString()); await new Promise((resolve) => setTimeout(resolve, 250)); return response; };
  const stop = async () => { if (server.exitCode === null && server.signalCode === null) { const exited = once(server, 'exit'); server.kill(); await exited; } mock.close(); mock.closeAllConnections(); };
  return { base, server, tables, table, seed, accounts, usedCodes, slackCalls, slackReplies, airtablePaths, airtableRefusals, airtable, lapse, rawRequest, alive, slackPost, interact, stop, log: () => output };
}
