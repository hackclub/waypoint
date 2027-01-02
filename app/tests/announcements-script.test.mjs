import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import http from 'node:http';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

test('the announcements script only counts until told to apply, then adds who is missing', async () => {
  const members = { C1: ['U1', 'U2', 'U3'], CNEWS: ['U1'] };
  const invites = [];
  const mock = http.createServer(async (request, response) => {
    const url = new URL(request.url, 'http://mock');
    let raw = ''; for await (const chunk of request) raw += chunk;
    let reply = {};
    if (url.pathname.endsWith('conversations.members')) {
      // One member a page, so reading every page is covered.
      const list = members[url.searchParams.get('channel')]; const at = Number(url.searchParams.get('cursor') || 0);
      reply = { members: list.slice(at, at + 1), response_metadata: { next_cursor: at + 1 < list.length ? String(at + 1) : '' } };
    } else { const body = JSON.parse(raw); invites.push(body); members[body.channel].push(...body.users.split(',')); }
    response.writeHead(200, { 'Content-Type': 'application/json' }); response.end(JSON.stringify({ ok: true, ...reply }));
  }).listen(0, '127.0.0.1');
  await once(mock, 'listening');
  const run = async (...args) => {
    const child = spawn(process.execPath, ['--import', new URL('./support/route-upstreams.mjs', import.meta.url).href, fileURLToPath(new URL('../../scripts/add-to-announcements.mjs', import.meta.url)), ...args], { env: { MOCK_UPSTREAM: `http://127.0.0.1:${mock.address().port}`, SLACK_BOT_TOKEN: 'xoxb-test', SLACK_COMMUNITY_CHANNEL_ID: 'C1', SLACK_ANNOUNCEMENTS_CHANNEL_ID: 'CNEWS' } });
    let output = ''; for (const stream of [child.stdout, child.stderr]) stream.on('data', (chunk) => { output += chunk; });
    const [code] = await once(child, 'close');
    return { code, output };
  };
  try {
    const counted = await run();
    assert.equal(counted.code, 0, counted.output); assert.match(counted.output, /2 are not in announcements/); assert.equal(invites.length, 0);
    const applied = await run('--apply');
    assert.equal(applied.code, 0, applied.output); assert.match(applied.output, /Everyone is in announcements/);
    assert.deepEqual(invites, [{ channel: 'CNEWS', users: 'U2,U3', force: true }]);
  } finally { mock.close(); mock.closeAllConnections(); }
});
