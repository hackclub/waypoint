import { createReadStream, existsSync } from 'node:fs';
import { stat } from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { URL, URLSearchParams } from 'node:url';
import crypto from 'node:crypto';

import { config, integrationStatus } from './config.mjs';
import { sessionCompletionPrompt } from './lib/copy.mjs';
import { readSignedToken, secureEqual, signedToken, verifySlackSignature } from './lib/crypto.mjs';
import { adminPage } from './lib/html.mjs';
import { isWaypointChannel, linkAction, missionControlModal, noticeModal, onboardingBlocks, projectModal, sessionModal, sessionStartedModal, slack, value } from './lib/slack.mjs';
import * as store from './lib/store.mjs';
import { field } from './lib/airtable.mjs';

const staticRoot = path.resolve(process.cwd(), 'website/dist');
const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.woff2': 'font/woff2', '.xml': 'application/xml', '.json': 'application/json' };

function send(response, status, body = '', headers = {}) {
  response.writeHead(status, { 'Cache-Control': 'no-store', ...headers });
  response.end(body);
}

function json(response, status, value) {
  send(response, status, JSON.stringify(value), { 'Content-Type': 'application/json; charset=utf-8' });
}

async function rawBody(request) {
  const chunks = [];
  for await (const chunk of request) {
    chunks.push(chunk);
    if (Buffer.concat(chunks).length > 1_000_000) throw new Error('Request body is too large');
  }
  return Buffer.concat(chunks).toString('utf8');
}

function form(raw) { return Object.fromEntries(new URLSearchParams(raw)); }

function cookie(request, name) {
  const part = (request.headers.cookie || '').split(';').map((item) => item.trim()).find((item) => item.startsWith(`${name}=`));
  return part ? decodeURIComponent(part.slice(name.length + 1)) : '';
}

function cookieHeader(name, value, maxAge = 60 * 60 * 8) {
  return `${name}=${encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge};${config.publicUrl.startsWith('https://') ? ' Secure;' : ''}`;
}

function absolute(pathname) { return new URL(pathname, `${config.publicUrl}/`).toString(); }

function connectedPage(message) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Waypoint connected</title><link rel="stylesheet" href="/fonts.css"><style>html,body{min-height:100%;margin:0;background:#141414;color:#f2e5b7}body{display:grid;place-items:center;font-family:'IBM Plex Mono',ui-monospace,monospace;text-align:center;padding:2rem;box-sizing:border-box}main{max-width:42rem}h1{margin:0 0 1.5rem;color:#f0b323;font-family:'Press Start 2P',monospace;font-size:clamp(1.1rem,3vw,1.75rem);line-height:1.7;text-transform:uppercase}p{margin:0;font-size:1rem;line-height:1.8}</style></head><body><main><h1>Waypoint</h1><p>${message}</p></main></body></html>`;
}

function authUrl(state) {
  const url = new URL(config.auth.authorizationUrl);
  url.search = new URLSearchParams({ client_id: config.auth.clientId, redirect_uri: absolute('/auth/callback'), response_type: 'code', scope: config.auth.scopes, state }).toString();
  return url.toString();
}

function hackatimeUrl(state) {
  const url = new URL('https://hackatime.hackclub.com/oauth/authorize');
  url.search = new URLSearchParams({ client_id: config.hackatime.clientId, redirect_uri: absolute('/hackatime/callback'), response_type: 'code', scope: 'profile read', state }).toString();
  return url.toString();
}

async function oauthToken(url, params) {
  const response = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(params) });
  if (!response.ok) throw new Error(`OAuth token exchange failed (${response.status})`);
  return response.json();
}

function identity(profile) {
  const eligibility = profile.ysws_eligible === true || profile.eligible === true || profile.under_19 === true ? 'Eligible' : 'Pending eligibility check';
  return { hackClubId: String(profile.sub || profile.id || profile.user_id || ''), email: profile.email || '', name: profile.name || profile.preferred_username || '', eligibility };
}

function dashboardToken(userId) { return signedToken(config.appSecret, { type: 'admin', userId }, 60 * 60 * 8); }

async function participant(slackId) {
  const user = await store.getUserBySlack(slackId);
  const projects = user ? await store.projectsForUser(user.id) : [];
  return { user, projects };
}

function blocksFor(user, projects) {
  return onboardingBlocks({ authConnected: Boolean(field(user, 'Hack Club ID')), hackatimeConnected: Boolean(field(user, 'Hackatime Token')), lapseConnected: Boolean(field(user, 'Lapse Token')), hasProject: projects.length > 0, npsUrl: config.npsUrl });
}

function connectionUrl(kind, slackId) {
  const state = signedToken(config.appSecret, { type: kind, slackId, ...(kind === 'lapse' && { codeVerifier: crypto.randomBytes(32).toString('base64url') }) }, 10 * 60);
  return kind === 'auth' ? authUrl(state) : kind === 'hackatime' ? hackatimeUrl(state) : absolute(`/lapse/connect?state=${encodeURIComponent(state)}`);
}

function missionControlFor(user, projects, slackId) {
  return missionControlModal({
    authConnected: Boolean(field(user, 'Hack Club ID')),
    hackatimeConnected: Boolean(field(user, 'Hackatime Token')),
    lapseConnected: Boolean(field(user, 'Lapse Token')),
    hasProject: projects.length > 0,
    npsUrl: config.npsUrl,
    connectUrls: config.appSecret ? { auth: connectionUrl('auth', slackId), hackatime: connectionUrl('hackatime', slackId), lapse: connectionUrl('lapse', slackId) } : {},
  });
}

async function command(payload) {
  if (!isWaypointChannel(payload.channel_name)) {
    return {
      response_type: 'ephemeral',
      text: 'ROSie only works in channels with “waypoint” in the channel name.',
    };
  }
  if (!store.isConfigured()) return { response_type: 'ephemeral', text: 'Waypoint is still being configured. An administrator needs to connect Airtable before participant data can be saved.' };
  try {
    // Slack expects the command response within three seconds. A slow Airtable
    // request must never turn a perfectly valid command into Slack's generic
    // `invalid_command_response` error, so fall back to the universal controls.
    const state = await Promise.race([
      participant(payload.user_id),
      new Promise((resolve) => setTimeout(() => resolve(null), 1_500)),
    ]);
    if (!state) return { response_type: 'ephemeral', text: 'Waypoint mission control', blocks: blocksFor(null, []), view: missionControlFor(null, [], payload.user_id) };
    const { user, projects } = state;
    if (field(user, 'Program Status').startsWith('Banned')) return { response_type: 'ephemeral', text: 'Your Waypoint access is paused because Hackatime marked this account red. Please contact the program team.' };
    // Slash-command responses with Block Kit should retain a plain-text fallback.
    // It also prevents Slack from treating an otherwise valid block response as
    // malformed on clients that cannot render the blocks.
    return { response_type: 'ephemeral', text: 'Waypoint mission control', blocks: blocksFor(user, projects), view: missionControlFor(user, projects, payload.user_id) };
  } catch (error) {
    console.error('Unable to open Waypoint command', error);
    return {
      response_type: 'ephemeral',
      text: 'Waypoint is still being set up. The program team needs to finish its Airtable setup before participant data can be saved.',
    };
  }
}

async function sendEphemeral(channel, user, text, blocks = undefined) {
  if (!channel) return;
  return slack('chat.postEphemeral', { channel, user, text, ...(blocks && { blocks }) });
}

const inModal = (body) => body.view?.type === 'modal';

async function openModal(body, view) {
  return slack(inModal(body) ? 'views.push' : 'views.open', { trigger_id: body.trigger_id, view });
}

async function showNotice(body, { title, text, buttons = [] }) {
  if (inModal(body)) return openModal(body, noticeModal({ title, text, buttons }));
  return sendEphemeral(body.channel?.id, body.user.id, text, buttons.length ? [{ type: 'actions', elements: buttons }] : undefined);
}

async function openConnectLink(body, kind) {
  if (!config.appSecret) throw new Error('WAYPOINT_APP_SECRET is not configured');
  const ready = kind === 'auth' ? integrationStatus().auth : kind === 'hackatime' ? integrationStatus().hackatime : integrationStatus().lapse;
  if (!ready) throw new Error(`${kind === 'auth' ? 'Hack Club Auth' : 'Hackatime'} is not configured yet.`);
  const name = kind === 'auth' ? 'Hack Club Auth' : kind === 'hackatime' ? 'Hackatime' : 'Lapse';
  const url = connectionUrl(kind, body.user.id);
  return sendEphemeral(body.channel?.id, body.user.id, `Open this secure link to connect ${name}:`, [{ type: 'section', text: { type: 'mrkdwn', text: `Connect ${name} to Waypoint.` }, accessory: { type: 'button', text: { type: 'plain_text', text: 'Connect account' }, url, action_id: 'wp_open_connect' } }]);
}

async function handleAction(body) {
  const action = body.actions?.[0];
  if (!action || !store.isConfigured()) return;
  // Channel-name checks happen when the slash command creates this ephemeral
  // menu. Slack represents private channels inconsistently in interaction
  // payloads (sometimes as "privategroup"), so rechecking here rejects valid
  // actions from Waypoint private channels.
  const { user, projects } = await participant(body.user.id);
  const actionId = action.action_id.startsWith('wp_start_') ? 'wp_start' : action.action_id;
  switch (actionId) {
    case 'wp_connect_auth': return openConnectLink(body, 'auth');
    case 'wp_connect_hackatime': return openConnectLink(body, 'hackatime');
    case 'wp_connect_lapse': return openConnectLink(body, 'lapse');
    case 'wp_create_project':
      if (!user) return showNotice(body, { title: 'Connect Hack Club', text: 'Connect Hack Club first, then create your robot project.' });
      return openModal(body, projectModal());
    case 'wp_start': {
      if (!user || projects.length === 0) return showNotice(body, { title: 'Create your project', text: 'Create your robot project first so this session has somewhere to go.' });
      if ((await store.openSessionsForUser(user.id)).length) return showNotice(body, { title: 'Finish your current session', text: 'you already have a build session open! finish it before starting another one.' });
      const project = projects[0];
      await store.startSession({ user, project, focus: action.value });
      const guide = action.value === 'pcb' ? '/guides/pcb-guide' : action.value === 'chassis' ? '/guides/chassis-guide' : '/guides/ros2-package-guide';
      const tracking = action.value === 'software' ? 'Hackatime tracks your whole configured code project, including README and other work outside this session.' : 'record a Lapse timelapse while you work, then attach it when you finish. It will track this hardware work without being added to Hackatime.';
      if (inModal(body)) return openModal(body, sessionStartedModal({ focus: action.value, tracking, guideUrl: absolute(guide), lapseUrl: config.lapseUrl }));
      return sendEphemeral(body.channel?.id, body.user.id, `Session started for ${action.value}. ${tracking}`, [{ type: 'section', text: { type: 'mrkdwn', text: `*${action.value.toUpperCase()} session started*\n${tracking}` } }, { type: 'actions', elements: [{ type: 'button', text: { type: 'plain_text', text: 'Open relevant guide' }, url: absolute(guide), action_id: 'wp_open_guide' }, { type: 'button', text: { type: 'plain_text', text: 'Open Lapse' }, url: config.lapseUrl, action_id: 'wp_open_lapse' }] }]);
    }
    case 'wp_finish_session': {
      if (!user) return showNotice(body, { title: 'Connect Hack Club', text: 'Connect Hack Club first.' });
      const sessions = await store.openSessionsForUser(user.id);
      if (!sessions.length) return showNotice(body, { title: 'No open sessions', text: 'Start PCB, chassis, or software work when you begin.' });
      const session = sessions.sort((a, b) => Date.parse(field(b, 'Started At')) - Date.parse(field(a, 'Started At')))[0];
      const focus = String(field(session, 'Focus')).toLowerCase();
      const lapseTimelapses = ['pcb', 'chassis'].includes(focus)
        ? (await store.lapseTimelapsesForUser(user)).filter((timelapse) => timelapse.playbackUrl)
        : [];
      if (['pcb', 'chassis'].includes(focus) && !lapseTimelapses.length) return showNotice(body, { title: 'Add a Lapse recording', text: 'finish and publish your Lapse recording first, then come back here to attach it. Unlisted recordings work too.' });
      return openModal(body, sessionModal({ session, lapseTimelapses, prompt: sessionCompletionPrompt() }));
    }
    case 'wp_status': {
      if (!user) return showNotice(body, { title: 'Connect Hack Club', text: 'Connect Hack Club first.' });
      const syncs = await Promise.all(projects.map((project) => store.syncProjectTime(project, user).catch((error) => ({ error: error.message }))));
      const lapseSyncs = await Promise.all(projects.map((project) => store.syncLapseEvidence(project, user).catch((error) => ({ error: error.message }))));
      const updated = await store.projectsForUser(user.id);
      const fulfillment = await Promise.all(updated.map((project) => store.fulfillmentForProject(project.id)));
      const summary = updated.map((project, index) => {
        const feedback = field(project, 'Reviewer Feedback') ? `\n  Reviewer: ${field(project, 'Reviewer Feedback')}` : '';
        const shipping = field(fulfillment[index], 'Shipping State') ? `\n  Fulfillment: ${field(fulfillment[index], 'Shipping State')}` : '';
        return `• *${field(project, 'Project Name')}*: ${Math.round(Number(field(project, 'Tracked Seconds', 0)) / 360) / 10} tracked h, ${Math.round(Number(field(project, 'Eligible Seconds', 0)) / 360) / 10} eligible h, ${Math.round(Number(field(project, 'Approved Seconds', 0)) / 360) / 10} reviewer-approved h, ${Number(field(project, 'Lapse Timelapses', 0))} Lapse recordings${feedback}${shipping}`;
      }).join('\n');
      const warning = syncs.find((result) => result.trust === 'red') ? '\n\n:warning: Hackatime reported red trust. Your Waypoint participation is paused; contact the program team.' : '';
      const timeWarning = syncs.find((result) => result.error) ? '\n\nHackatime hours could not be refreshed. Check the project name and try again.' : '';
      const lapseWarning = lapseSyncs.find((result) => result.error) ? '\n\nLapse evidence could not be refreshed. Reconnect Lapse from /waypoint if its token expired.' : '';
      await store.recordEvent({ type: 'progress_viewed', slackId: body.user.id });
      const text = summary ? `${summary}${warning}${timeWarning}${lapseWarning}` : 'Create a project first.';
      return inModal(body) ? openModal(body, noticeModal({ title: 'My progress', text })) : sendEphemeral(body.channel?.id, body.user.id, text);
    }
    case 'wp_submit':
      await store.recordEvent({ type: 'submission_started', slackId: body.user.id });
      if (!config.filloutUrl) return showNotice(body, { title: 'Submission coming soon', text: 'The official Fillout submission form has not been configured yet. Your project and logs are still saved.' });
      return showNotice(body, { title: 'Submit your robot', text: 'Your final submission is collected in Fillout so it enters the official YSWS review workflow.', buttons: [linkAction('Open official submission form', 'wp_open_submit', config.filloutUrl)] });
    case 'wp_nps':
      await store.recordEvent({ type: 'nps_opened', slackId: body.user.id });
      return config.npsUrl ? showNotice(body, { title: 'Thank you', text: 'Thanks for helping make Waypoint better.', buttons: [linkAction('Open NPS survey', 'wp_open_nps', config.npsUrl)] }) : undefined;
    default: return undefined;
  }
}

async function handleView(body) {
  if (!store.isConfigured()) return;
  const callback = body.view?.callback_id;
  const { user } = await participant(body.user.id);
  if (!user) return;
  if (callback === 'wp_project_create') {
    const project = await store.createProject({ user, name: value(body.view.state, 'name', 'value'), repoUrl: value(body.view.state, 'repo', 'value'), hackatimeProjects: value(body.view.state, 'hackatime', 'value') });
    await store.recordEvent({ type: 'project_created', slackId: body.user.id, projectId: project.id });
    const refreshed = await participant(body.user.id);
    if (body.view.root_view_id) await slack('views.update', { view_id: body.view.root_view_id, view: missionControlFor(refreshed.user, refreshed.projects, body.user.id) }).catch((error) => console.error('Unable to refresh Mission Control after project creation', error));
    await publishHome(body.user.id);
  }
  if (callback === 'wp_session_finish') {
    const metadata = JSON.parse(body.view.private_metadata || '{}');
    const session = metadata.sessionId ? await store.getSession(metadata.sessionId) : null;
    if (!session || !(field(session, 'Participant', []) || []).includes(user.id) || field(session, 'Finished At')) throw new Error('This session is no longer available to finish.');
    const projectId = field(session, 'Project', [])[0];
    const project = projectId ? await store.getProject(projectId) : null;
    if (!project) throw new Error('This session no longer has a robot project.');
    const focus = String(field(session, 'Focus')).toLowerCase();
    let evidenceUrl = value(body.view.state, 'evidence', 'value');
    if (['pcb', 'chassis'].includes(focus)) {
      const lapseId = body.view.state.values?.lapse?.value?.selected_option?.value;
      const timelapse = (await store.lapseTimelapsesForUser(user)).find((candidate) => candidate.id === lapseId && candidate.playbackUrl);
      if (!timelapse) throw new Error('Choose one of your available Lapse recordings before finishing this session.');
      evidenceUrl = timelapse.playbackUrl;
    }
    await store.finishSession({ sessionId: session.id, progress: value(body.view.state, 'progress', 'value'), evidenceUrl });
    const sync = await store.syncProjectTime(project, user).catch((error) => ({ error: error.message }));
    await store.syncLapseEvidence(project, user).catch((error) => ({ error: error.message }));
    await store.recordEvent({ type: 'session_logged', slackId: body.user.id, projectId: project.id, metadata: sync.error ? { trackingSyncError: sync.error } : {} });
    const refreshed = await participant(body.user.id);
    if (body.view.root_view_id) await slack('views.update', { view_id: body.view.root_view_id, view: missionControlFor(refreshed.user, refreshed.projects, body.user.id) }).catch((error) => console.error('Unable to refresh Mission Control after session completion', error));
    await publishHome(body.user.id);
  }
}

async function publishHome(slackId) {
  if (!store.isConfigured() || !integrationStatus().slack) return;
  const { user, projects } = await participant(slackId);
  await slack('views.publish', { user_id: slackId, view: { type: 'home', blocks: blocksFor(user, projects) } });
}

async function handleAuthCallback(url, response) {
  const state = readSignedToken(config.appSecret, url.searchParams.get('state'));
  if (!state || !['auth', 'admin'].includes(state.type) || !url.searchParams.get('code')) return send(response, 400, 'This sign-in link is invalid or expired. Return to Slack and try again.');
  const token = await oauthToken(config.auth.tokenUrl, { grant_type: 'authorization_code', code: url.searchParams.get('code'), redirect_uri: absolute('/auth/callback'), client_id: config.auth.clientId, client_secret: config.auth.clientSecret });
  const profileResponse = await fetch(config.auth.userInfoUrl, { headers: { Authorization: `Bearer ${token.access_token}` } });
  if (!profileResponse.ok) throw new Error(`Hack Club Auth userinfo failed (${profileResponse.status})`);
  const profile = identity(await profileResponse.json());
  if (state.type === 'auth') {
    await store.upsertUserFromSlack({ slackId: state.slackId, ...profile });
    await store.recordEvent({ type: 'hack_club_auth_connected', slackId: state.slackId });
    await publishHome(state.slackId).catch((error) => console.error('Unable to refresh Slack home after Hack Club Auth', error));
    return send(response, 200, connectedPage('Hack Club Auth is connected. You can close this window and return to Slack.'), { 'Content-Type': 'text/html; charset=utf-8' });
  }
  if (!profile.email || !config.admins.has(profile.email.toLowerCase())) return send(response, 403, 'This Hack Club account is not authorized to administer Waypoint.');
  const user = await store.upsertUserFromSlack({ slackId: `admin:${profile.hackClubId}`, ...profile });
  return send(response, 302, '', { Location: state.returnTo || '/admin', 'Set-Cookie': cookieHeader('waypoint_admin', dashboardToken(user.id)) });
}

async function handleHackatimeCallback(url, response) {
  const state = readSignedToken(config.appSecret, url.searchParams.get('state'));
  if (!state || state.type !== 'hackatime' || !url.searchParams.get('code')) return send(response, 400, 'This Hackatime connection link is invalid or expired.');
  const token = await oauthToken('https://hackatime.hackclub.com/oauth/token', { grant_type: 'authorization_code', code: url.searchParams.get('code'), redirect_uri: absolute('/hackatime/callback'), client_id: config.hackatime.clientId, client_secret: config.hackatime.clientSecret });
  const user = await store.getUserBySlack(state.slackId);
  if (!user) return send(response, 400, 'Connect Hack Club Auth from Slack before connecting Hackatime.');
  await store.upsertUserFromSlack({ slackId: state.slackId, hackatimeToken: token.access_token });
  await store.recordEvent({ type: 'hackatime_connected', slackId: state.slackId });
  await publishHome(state.slackId).catch((error) => console.error('Unable to refresh Slack home after Hackatime', error));
  return send(response, 200, connectedPage('Hackatime is connected. Add your project name in Waypoint if you have not already, then use My progress in Slack to sync safely.'), { 'Content-Type': 'text/html; charset=utf-8' });
}

async function handleLapseConnect(url, response) {
  const state = readSignedToken(config.appSecret, url.searchParams.get('state'));
  if (!state || state.type !== 'lapse' || !state.codeVerifier || !integrationStatus().lapse) return send(response, 400, 'This Lapse connection link is invalid, expired, or not configured.');
  const authorizeUrl = new URL(`${config.lapse.apiUrl}/auth/authorize`);
  authorizeUrl.search = new URLSearchParams({
    client_id: config.lapse.clientId,
    redirect_uri: absolute('/lapse/callback'),
    response_type: 'code',
    scope: 'timelapse:read user:read',
    state: url.searchParams.get('state'),
    code_challenge: crypto.createHash('sha256').update(state.codeVerifier).digest('base64url'),
    code_challenge_method: 'S256',
  }).toString();
  return send(response, 302, '', { Location: authorizeUrl.toString() });
}

async function handleLapseCallback(url, response) {
  const state = readSignedToken(config.appSecret, url.searchParams.get('state'));
  if (!state || state.type !== 'lapse' || !state.codeVerifier || !url.searchParams.get('code')) return send(response, 400, 'Lapse authorization was not completed.');
  const token = await oauthToken(`${config.lapse.apiUrl}/auth/token`, {
    grant_type: 'authorization_code',
    code: url.searchParams.get('code'),
    redirect_uri: absolute('/lapse/callback'),
    client_id: config.lapse.clientId,
    client_secret: config.lapse.clientSecret,
    code_verifier: state.codeVerifier,
  });
  const user = await store.getUserBySlack(state.slackId);
  if (!user) return send(response, 400, 'Connect Hack Club Auth from Slack before connecting Lapse.');
  await store.upsertUserFromSlack({ slackId: state.slackId, lapseToken: token.access_token });
  await store.recordEvent({ type: 'lapse_connected', slackId: state.slackId });
  await publishHome(state.slackId).catch((error) => console.error('Unable to refresh Slack home after Lapse', error));
  return send(response, 200, connectedPage('Lapse is connected. You can close this window and return to Slack.'), { 'Content-Type': 'text/html; charset=utf-8' });
}

function adminUser(request) {
  const session = readSignedToken(config.appSecret, cookie(request, 'waypoint_admin'));
  return session?.type === 'admin' ? session : null;
}

function adminCsrf(userId) { return signedToken(config.appSecret, { type: 'csrf', userId }, 60 * 30); }

async function serveStatic(request, response, pathname) {
  const decoded = decodeURIComponent(pathname);
  const candidate = path.resolve(staticRoot, `.${decoded === '/' ? '/index.html' : decoded}`);
  if (!candidate.startsWith(staticRoot)) return send(response, 403, 'Forbidden');
  let target = candidate;
  if (existsSync(target) && (await stat(target)).isDirectory()) target = path.join(target, 'index.html');
  if (!existsSync(target)) return send(response, 404, 'Not found');
  response.writeHead(200, { 'Content-Type': mime[path.extname(target)] || 'application/octet-stream', 'Cache-Control': target.endsWith('.html') ? 'no-cache' : 'public, max-age=31536000, immutable' });
  createReadStream(target).pipe(response);
}

async function handler(request, response) {
  const url = new URL(request.url, config.publicUrl);
  try {
    if (request.method === 'GET' && url.pathname === '/healthz') return json(response, 200, { ok: true, integrations: integrationStatus(), storage: store.isConfigured() ? 'airtable' : 'unconfigured' });
    if (request.method === 'GET' && url.pathname === '/auth/login') {
      if (!integrationStatus().auth || !config.appSecret) return send(response, 503, 'Hack Club Auth is not configured.');
      return send(response, 302, '', { Location: authUrl(signedToken(config.appSecret, { type: 'admin', returnTo: '/admin' }, 600)) });
    }
    // Await route handlers so their failures stay inside this try/catch. Returning
    // their promise directly lets a rejected callback escape Node's HTTP handler
    // and can terminate the process (for example when a downstream integration is
    // temporarily misconfigured).
    if (request.method === 'GET' && url.pathname === '/auth/callback') return await handleAuthCallback(url, response);
    if (request.method === 'GET' && url.pathname === '/hackatime/callback') return await handleHackatimeCallback(url, response);
    if (request.method === 'GET' && url.pathname === '/lapse/connect') return await handleLapseConnect(url, response);
    if (request.method === 'GET' && url.pathname === '/lapse/callback') return await handleLapseCallback(url, response);
    if (request.method === 'GET' && url.pathname === '/admin') {
      const admin = adminUser(request);
      if (!admin) return send(response, 302, '', { Location: '/auth/login' });
      return send(response, 200, adminPage({
        overview: await store.listAdminOverview(),
        csrf: adminCsrf(admin.userId),
        tab: url.searchParams.get('tab'),
        selectedProject: url.searchParams.get('project'),
        integrations: integrationStatus(),
      }), { 'Content-Type': 'text/html; charset=utf-8' });
    }
    if (request.method === 'POST' && /^\/admin\/projects\/[^/]+\/review$/.test(url.pathname)) {
      const admin = adminUser(request);
      const body = form(await rawBody(request));
      const csrf = readSignedToken(config.appSecret, body.csrf);
      if (!admin || !csrf || csrf.type !== 'csrf' || csrf.userId !== admin.userId) return send(response, 403, 'Forbidden');
      const projectId = decodeURIComponent(url.pathname.split('/')[3]);
      await store.reviewProject(projectId, { approvedSeconds: Number(body.approvedHours) * 3600, feedback: body.feedback, status: body.status, reviewerJustification: body.justification });
      if (body.status === 'Approved') await store.ensureFulfillment(projectId);
      return send(response, 302, '', { Location: '/admin' });
    }
    if (request.method === 'POST' && /^\/admin\/fulfillments\/[^/]+$/.test(url.pathname)) {
      const admin = adminUser(request);
      const body = form(await rawBody(request));
      const csrf = readSignedToken(config.appSecret, body.csrf);
      if (!admin || !csrf || csrf.type !== 'csrf' || csrf.userId !== admin.userId) return send(response, 403, 'Forbidden');
      await store.updateFulfillment(decodeURIComponent(url.pathname.split('/')[3]), body);
      return send(response, 302, '', { Location: '/admin' });
    }
    if (request.method === 'POST' && ['/slack/commands', '/slack/interactions', '/slack/events'].includes(url.pathname)) {
      const raw = await rawBody(request);
      const validSignature = verifySlackSignature({ signingSecret: config.slack.signingSecret, timestamp: request.headers['x-slack-request-timestamp'], signature: request.headers['x-slack-signature'], rawBody: raw });
      if (!validSignature) {
        // Keep the signature and request body private. These small diagnostics
        // distinguish a Slack configuration mismatch from an application error.
        console.warn('Rejected Slack request signature', {
          path: url.pathname,
          signingSecretConfigured: Boolean(config.slack.signingSecret),
          timestampPresent: Boolean(request.headers['x-slack-request-timestamp']),
          signaturePresent: Boolean(request.headers['x-slack-signature']),
          bodyBytes: Buffer.byteLength(raw),
        });
        return send(response, 401, 'Invalid Slack signature');
      }
      if (url.pathname === '/slack/commands') {
        console.info('Accepted Slack slash command');
        const payload = form(raw);
        const menu = await command(payload);
        // Some Slack clients reject rich Block Kit as the direct slash-command
        // response even though they accept the identical payload through the Web
        // API. Acknowledge first, then post the menu through the channel-aware
        // endpoint. This also keeps the command below Slack's three-second limit.
        if (!menu.blocks) return json(response, 200, menu);
        // An empty 200 acknowledges the command without Slack rendering its
        // generic app identity. The following ephemeral message is authored by
        // ROSie and therefore uses its configured display name and icon.
        send(response, 200);
        void slack('views.open', { trigger_id: payload.trigger_id, view: menu.view })
          .catch((error) => {
            console.error('Unable to open Waypoint mission control', error);
            return sendEphemeral(payload.channel_id, payload.user_id, menu.text, menu.blocks);
          })
          .catch((error) => console.error('Unable to post Waypoint command menu', error));
        return;
      }
      if (url.pathname === '/slack/interactions') {
        const body = JSON.parse(form(raw).payload || '{}');
        json(response, 200, {});
        if (body.type === 'block_actions') void handleAction(body).catch(console.error);
        if (body.type === 'view_submission') void handleView(body).catch(console.error);
        return;
      }
      const body = JSON.parse(raw);
      if (body.type === 'url_verification') return json(response, 200, { challenge: body.challenge });
      json(response, 200, {});
      if (body.event?.type === 'app_home_opened') void publishHome(body.event.user).catch(console.error);
      return;
    }
    if (request.method === 'POST' && url.pathname === '/webhooks/fillout') {
      if (!config.filloutWebhookSecret || !secureEqual(request.headers['x-waypoint-webhook-secret'] || '', config.filloutWebhookSecret)) return send(response, 401, 'Unauthorized');
      const event = JSON.parse(await rawBody(request));
      await store.recordEvent({ type: 'fillout_submission_received', metadata: { id: event.submissionId || event.id || '', receivedKeys: Object.keys(event) } });
      return json(response, 202, { ok: true });
    }
    if (request.method === 'GET' || request.method === 'HEAD') return serveStatic(request, response, url.pathname);
    return send(response, 405, 'Method not allowed');
  } catch (error) {
    console.error(error);
    return json(response, 500, { error: 'Internal server error', detail: process.env.NODE_ENV === 'development' ? error.message : undefined });
  }
}

http.createServer(handler).listen(config.port, () => console.log(`Waypoint listening on ${config.port}`));
