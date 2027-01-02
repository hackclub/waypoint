import { createReadStream, existsSync } from 'node:fs';
import { stat } from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { URL, URLSearchParams } from 'node:url';
import crypto from 'node:crypto';

import { config, integrationStatus } from './config.mjs';
import { dialogue, pickDialogue } from './lib/copy.mjs';
import { hmac, readSignedToken, secureEqual, signedToken, verifySlackSignature } from './lib/crypto.mjs';
import { actingPage } from './lib/block-kit-html.mjs';
import { adminPage, loadFailedPage, loadingPage, participantList } from './lib/html.mjs';
import { messagePreview, messagesPage } from './lib/messages-html.mjs';
import { buildMessage, cancelScheduled, deliver, deliveryError, readSendTime, rosieChannels, scheduledMessages } from './lib/rosie-messages.mjs';
import { emoji } from './lib/emoji.mjs';
import { actAs, actingAdmin, currentView, findActingSession, pressedAction, readInputs, showView, startActingSession } from './lib/impersonation.mjs';
import { accountModal, appHomeBlocks, button, categoryStartModal, emojiImages, escapeMrkdwn, isWaypointChannel, lapseAttachmentModal, linkAction, loadingModal, noticeModal, onboardingModal, progressModal, projectModal, publicSessionBlocks, searchEmoji, selected, sessionStartedModal, settingsModal, slack, slackGet, submissionModal, threadCompletionBlocks, threadCompletionSavedBlocks, threadLoadingBlocks, trackingModal, updateView, value, waypointDashboard, workHistoryModal, workspaceEmoji } from './lib/slack.mjs';
import { learnSlackNames, slackNames } from './lib/slack-names.mjs';
import * as store from './lib/store.mjs';
import { field } from './lib/airtable.mjs';
import { getParticipantState } from './lib/participant-state.mjs';
import { installSafeLogging } from './lib/safe-log.mjs';

installSafeLogging();

// Slack gets its answer before the real work happens. Track that work so a
// deployment can finish it instead of dropping half-saved builds.
const pendingWork = new Set();
function background(work) {
  const tracked = Promise.resolve(work).catch((error) => console.error('Background work failed', error)).finally(() => pendingWork.delete(tracked));
  pendingWork.add(tracked);
}

const staticRoot = path.resolve(process.cwd(), 'website/dist');
const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.woff2': 'font/woff2', '.xml': 'application/xml', '.json': 'application/json' };
// OAuth returns in a browser, while the participant is still looking at Slack.
// Keep a short-lived view reference so the visible private menu can advance
// immediately after a successful account connection.
const openParticipantViews = new Map();
const rememberParticipantView = (slackId, viewId) => { if (!actingAdmin() && slackId && viewId) openParticipantViews.set(slackId, { viewId, expiresAt: Date.now() + 15 * 60_000 }); };
const participantStateCache = new Map();
// A completion modal can make several external-select requests while someone
// types. Fetch the participant's Lapse library and existing claims once, then
// serve those searches from a very short-lived cache.
const lapsePickerCache = new Map();
const lapsePickerCacheTtlMs = 60_000;
async function lapsePickerData(user, { fresh = false } = {}) {
  if (!user?.id) return { timelapses: [], claimed: new Set() };
  const cached = lapsePickerCache.get(user.id);
  if (!fresh && cached?.expiresAt > Date.now()) return cached.promise;
  const promise = Promise.all([
    store.lapseTimelapsesForUser(user),
    store.claimedLapseRecordingIds(),
  ]).then(([timelapses, claimed]) => ({ timelapses, claimed }));
  const entry = { promise, expiresAt: Date.now() + lapsePickerCacheTtlMs };
  lapsePickerCache.set(user.id, entry);
  try {
    const value = await promise;
    console.info('Lapse completion picker prefetched', {
      userId: user.id,
      recordingCount: value.timelapses.length,
      attachableCount: value.timelapses.filter(store.canAttachLapseTimelapse).length,
      claimedCount: value.claimed.size,
    });
    return value;
  } catch (error) {
    if (lapsePickerCache.get(user.id) === entry) lapsePickerCache.delete(user.id);
    throw error;
  }
}
// These hold one entry per participant, so drop expired ones as people leave.
setInterval(() => {
  for (const cache of [openParticipantViews, participantStateCache, lapsePickerCache]) {
    for (const [key, entry] of cache) if (entry.expiresAt < Date.now()) cache.delete(key);
  }
}, 60_000).unref();
function invalidateLapsePickerData(userId) { lapsePickerCache.delete(userId); }
async function getCachedParticipantState(slackId, { fresh = false } = {}) {
  const cached = participantStateCache.get(slackId);
  if (!fresh && cached?.expiresAt > Date.now()) return cached.value;
  const value = await getParticipantState(slackId);
  participantStateCache.set(slackId, { value, expiresAt: Date.now() + 20_000 });
  return value;
}

// Applied to every response. The stricter admin policy is set on its own pages.
const securityHeaders = {
  'Content-Security-Policy': "frame-ancestors 'none'; base-uri 'self'; object-src 'none'",
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  ...(config.publicUrl.startsWith('https://') && { 'Strict-Transport-Security': 'max-age=31536000' }),
};

// Participant text is escaped, but admin pages hold PII: only our own nonce'd
// script may run, and nothing on the page may load from or send to elsewhere.
function sendAdminPage(response, html, { status = 200, ...sources } = {}) {
  const nonce = crypto.randomBytes(16).toString('base64');
  return send(response, status, withNonce(html, nonce), adminHeaders(nonce, sources));
}

const withNonce = (html, nonce) => html.replaceAll('<script>', `<script nonce="${nonce}">`);

// Shows the window and a skeleton at once, then finishes the same response when
// `render` has read Airtable. The status is already sent, so a failure has to
// be explained on the page.
async function streamAdminPage(response, { tab, detail = false, ...sources }, render) {
  const nonce = crypto.randomBytes(16).toString('base64');
  response.writeHead(200, { 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no', ...adminHeaders(nonce, sources) });
  response.write(loadingPage({ tab, detail }));
  let html;
  try { html = await render(); } catch (error) {
    console.error('Unable to load an admin page', error);
    html = loadFailedPage({ tab });
  }
  response.end(withNonce(html, nonce));
}

function adminHeaders(nonce, { imageSource = '', connect = false } = {}) {
  return {
    'Content-Type': 'text/html; charset=utf-8',
    'Content-Security-Policy': `default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}';${imageSource && ` img-src ${imageSource};`}${connect ? " connect-src 'self';" : ''} form-action 'self'; base-uri 'none'; frame-ancestors 'none'`,
  };
}

class RequestError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

function send(response, status, body = '', headers = {}) {
  response.writeHead(status, { 'Cache-Control': 'no-store', ...headers });
  response.end(body);
}

function json(response, status, value) {
  send(response, status, JSON.stringify(value), { 'Content-Type': 'application/json; charset=utf-8' });
}

async function rawBody(request) {
  const chunks = [];
  let bytes = 0;
  for await (const chunk of request) {
    chunks.push(chunk);
    bytes += chunk.length;
    if (bytes > 1_000_000) throw new RequestError(413, 'Request body is too large');
  }
  return Buffer.concat(chunks).toString('utf8');
}

function form(raw) { return Object.fromEntries(new URLSearchParams(raw)); }

function viewErrors(body) {
  const callback = body.view?.callback_id;
  if (callback === 'wp_start_session') {
    const errors = {};
    const metadata = JSON.parse(body.view.private_metadata || '{}');
    const focus = metadata.fixedFocus || selected(body.view.state, 'focus');
    if (!['pcb', 'chassis', 'software'].includes(focus)) errors.focus = 'Choose PCB, Chassis, or Firmware.';
    if (value(body.view.state, 'goal', 'value').trim().length < 4) errors.goal = 'Tell ROSie a short, meaningful plan.';
    return errors;
  }
  if (callback === 'wp_attach_lapse') {
    const errors = {};
    const lapse = selected(body.view.state, 'lapse');
    if (!lapse || lapse === '__no_lapse_recording__') errors.lapse = 'Choose a published Lapse recording.';
    return errors;
  }
  return {};
}

function selectedOptions(state, block, action = 'value') {
  return state.values?.[block]?.[action]?.selected_options?.map((option) => option.value) || [];
}

function cookie(request, name) {
  const part = (request.headers.cookie || '').split(';').map((item) => item.trim()).find((item) => item.startsWith(`${name}=`));
  try { return part ? decodeURIComponent(part.slice(name.length + 1)) : ''; } catch { return ''; }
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

function oauthFailureDetail(payload) {
  try {
    const parsed = JSON.parse(payload);
    return [parsed.error, parsed.error_description, parsed.message]
      .filter((value) => typeof value === 'string' && value.length)
      .join(': ')
      .replace(/[\r\n\t]/g, ' ')
      .slice(0, 240);
  } catch {
    return '';
  }
}

// A 429 means the provider turned the request away without using it, so a
// sign-in code is still good. Try again briefly while the person's page loads.
const refusedRetryMs = [1500, 3000];
async function providerFetch(url, options = {}) {
  for (let attempt = 0; ; attempt += 1) {
    const response = await fetch(url, { ...options, signal: AbortSignal.timeout(15_000) });
    if (response.status !== 429 || attempt >= refusedRetryMs.length) return response;
    const wait = Math.max(refusedRetryMs[attempt], (Number(response.headers.get('retry-after')) || 0) * 1000);
    if (wait > 5000) return response;
    await response.body?.cancel();
    await new Promise((resolve) => setTimeout(resolve, wait));
  }
}

async function oauthToken(provider, url, params) {
  if (!url) throw new Error(`${provider} OAuth token endpoint is not configured.`);
  let response;
  try {
    response = await providerFetch(url, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(params) });
  } catch (error) {
    throw new Error(`${provider} OAuth token request failed: ${error.message}`);
  }
  if (!response.ok) {
    const detail = oauthFailureDetail(await response.text());
    throw Object.assign(new Error(`${provider} OAuth token exchange failed (${response.status})${detail ? `: ${detail}` : ''}`), { status: response.status });
  }
  return response.json();
}

function identity(profile) {
  const eligibility = profile.ysws_eligible === true || profile.eligible === true || profile.under_19 === true ? 'Eligible' : 'Pending eligibility check';
  return { hackClubId: String(profile.sub || profile.id || profile.user_id || ''), email: profile.email || '', name: profile.name || profile.preferred_username || '', eligibility };
}

function dashboardToken(userId, email) { return signedToken(config.appSecret, { type: 'admin_session', userId, email }, 60 * 60 * 8); }

// Browser sign-ins must finish in the browser that started them. The cookie
// holds a random value and the signed state holds the same value.
const loginCookie = 'waypoint_login';
function startBrowserLogin(response, payload) {
  const browser = crypto.randomBytes(24).toString('base64url');
  return send(response, 302, '', { Location: authUrl(signedToken(config.appSecret, { ...payload, browser }, 10 * 60)), 'Set-Cookie': cookieHeader(loginCookie, browser, 10 * 60) });
}

// Connect links are signed for one Slack member, but anyone can be sent a link.
// The provider must confirm that the person who signed in is that same member;
// otherwise their account and personal data would attach to someone else.
function refuseMismatchedAccount(response, provider, reason) {
  console.warn('Refused an account connection for a different or unverifiable Slack member.', { provider, reason });
  return send(response, 403, connectedPage(`This ${provider} account could not be matched to the Slack account that opened the link, so nothing was connected. Run /waypoint in Slack and connect your own account. If it is your account, check that ${provider} is linked to your Hack Club Slack.`), { 'Content-Type': 'text/html; charset=utf-8' });
}

// macOS opens the page a sign-in returns to a second time to draw a link preview.
// Sign-in codes work once, so a preview must never reach the code that uses them.
const linkPreview = /facebookexternalhit|Facebot|Twitterbot|Slackbot|Discordbot/i;
const signInCallbacks = ['/auth/callback', '/hackatime/callback', '/lapse/callback'];

const connectionFailed = (response, provider) => (error) => {
  console.error(`${provider} connection failed`, error);
  if (response.headersSent) return response.destroy();
  const message = error.status === 429
    ? `${provider} is turning Waypoint away right now, so it could not connect. This is not a problem with your account. Wait a few minutes, then run /waypoint in Slack and try again.`
    : `${provider} could not connect just now. Return to Slack and try connecting it again.`;
  return send(response, 502, connectedPage(message), { 'Content-Type': 'text/html; charset=utf-8' });
};

async function providerProfile(provider, url, accessToken) {
  const response = await providerFetch(url, { headers: { Authorization: `Bearer ${accessToken}` } });
  if (!response.ok) throw Object.assign(new Error(`${provider} profile request failed (${response.status})`), { status: response.status });
  return response.json();
}

// The state is visible in the browser, so it carries only a nonce. The PKCE
// verifier is derived from it with the app secret and stays on the server.
const lapseCodeVerifier = (nonce) => hmac(config.appSecret, `lapse-pkce:${nonce}`);

function connectionUrl(kind, slackId) {
  // These links are signed for the participant. An administrator acting as them
  // must never receive one.
  if (actingAdmin()) return '';
  const state = signedToken(config.appSecret, { type: kind, slackId, ...(kind === 'lapse' && { nonce: crypto.randomBytes(32).toString('base64url') }) }, 10 * 60);
  return kind === 'auth' ? authUrl(state) : kind === 'hackatime' ? hackatimeUrl(state) : absolute(`/lapse/connect?state=${encodeURIComponent(state)}`);
}

async function welcomeToWaypoint(event) {
  // Slack may redeliver events. Filter before looking up a member, then lock
  // per participant so the durable marker handles delivery retries/restarts.
  if (!store.isConfigured() || !config.slack.communityChannelId || event?.channel !== config.slack.communityChannelId || !event.user) return;
  const member = await slackGet('users.info', { user: event.user });
  const person = member.user;
  if (!person || person.deleted || person.is_bot || person.is_app_user) return;
  await inviteToChannel(config.slack.announcementsChannelId, event.user);
  await store.withParticipantLock(event.user, async () => {
    const user = await store.ensureOnboardingUser({ slackId: event.user, name: person.real_name || person.profile?.real_name || person.name || '' });
    if (field(user, 'Waypoint Welcome Sent At')) return;
    const opened = await slack('conversations.open', { users: event.user });
    const entry = pickDialogue(dialogue.channelWelcome);
    const message = entry.text.replaceAll('<#CHANNEL>', `<#${config.slack.communityChannelId}>`);
    await slack('chat.postMessage', { channel: opened.channel.id, text: `${entry.emoji} ${entry.text.replaceAll('<#CHANNEL>', '#waypoint')}`, blocks: [{ type: 'section', text: { type: 'mrkdwn', text: `${entry.emoji} ${message}` } }] });
    await store.markWaypointWelcomeSent(user.id);
    await store.recordEvent({ type: 'waypoint_channel_welcome_sent', slackId: event.user });
  });
}

function viewForState(state, slackId) {
  return menuView(state, config.appSecret ? { auth: connectionUrl('auth', slackId), hackatime: connectionUrl('hackatime', slackId), lapse: connectionUrl('lapse', slackId) } : {});
}

// Without connection URLs this is safe to show to someone other than the
// participant: those URLs are signed and would link accounts as them.
function menuView(state, connectUrls = {}) {
  if (state.stage === 'BLOCKED') return noticeModal({ title: 'Waypoint access paused', text: 'your Waypoint access is paused. please contact the program team for help.' });
  if (!['READY_TO_BUILD', 'ACTIVE_SESSION'].includes(state.stage)) return onboardingModal(state, { connectUrls, guidesUrl: config.guidesUrl });
  if (state.activeSession) state.activeSession = { ...state.activeSession, permalink: sessionPermalink(state.activeSession) };
  return waypointDashboard(state, { guideUrls: { pcb: absolute('/guides/pcb-guide'), chassis: absolute('/guides/chassis-guide'), software: absolute('/guides/ros2-package-guide'), all: config.guidesUrl }, npsUrl: config.npsUrl });
}

async function refreshSurface(slackId, viewId = '') {
  const state = await getCachedParticipantState(slackId, { fresh: true });
  const view = viewForState(state, slackId);
  const remembered = actingAdmin() ? null : openParticipantViews.get(slackId);
  const target = viewId || (remembered?.expiresAt > Date.now() ? remembered.viewId : '');
  if (target) {
    if (await updateView(target, view)) rememberParticipantView(slackId, target);
    else openParticipantViews.delete(slackId);
  }
  return { state, view };
}

async function sendEphemeral(channel, user, text, blocks = undefined) {
  if (!channel) return;
  return slack('chat.postEphemeral', { channel, user, text, ...(blocks && { blocks }) });
}

const inModal = (body) => body.view?.type === 'modal';

// Slack's permission to open a menu lasts three seconds, which Airtable can
// easily use up. Open a loading screen first; the next openModal call fills it.
async function openPlaceholder(body) {
  const opened = await slack(inModal(body) ? 'views.push' : 'views.open', { trigger_id: body.trigger_id, view: loadingModal() });
  body.placeholder = { viewId: opened.view.id, filled: false };
}

async function openModal(body, view) {
  if (body.placeholder && !body.placeholder.filled) {
    const { viewId } = body.placeholder;
    body.placeholder.filled = true;
    rememberParticipantView(body.user?.id, viewId);
    await updateView(viewId, view);
    return { view: { id: viewId } };
  }
  const opened = await slack(inModal(body) ? 'views.push' : 'views.open', { trigger_id: body.trigger_id, view });
  rememberParticipantView(body.user?.id, opened.view?.id);
  return opened;
}

async function replaceModal(body, view) {
  if (!inModal(body)) return openModal(body, view);
  rememberParticipantView(body.user?.id, body.view.id);
  return updateView(body.view.id, view);
}

async function showNotice(body, { title, text, buttons = [] }) {
  if (inModal(body) || body.placeholder) return openModal(body, noticeModal({ title, text, buttons }));
  return sendEphemeral(body.channel?.id, body.user.id, text, buttons.length ? [{ type: 'actions', elements: buttons }] : undefined);
}

function guideFor(focus) {
  return focus === 'pcb' ? `${config.guidesUrl.replace(/\/guides\/first-steps\/?$/, '')}/guides/pcb-guide` : focus === 'chassis' ? `${config.guidesUrl.replace(/\/guides\/first-steps\/?$/, '')}/guides/chassis-guide` : `${config.guidesUrl.replace(/\/guides\/first-steps\/?$/, '')}/guides/ros2-package-guide`;
}

function participantGuideUrls() {
  const base = config.guidesUrl.replace(/\/guides\/first-steps\/?$/, '');
  return { pcb: `${base}/guides/pcb-guide`, chassis: `${base}/guides/chassis-guide`, software: `${base}/guides/ros2-package-guide`, submission: `${base}/guides/submission-requirements/` };
}

function participantSubmissionModal(project, user, slackId) {
  const verified = field(user, 'Eligibility') === 'Eligible';
  return submissionModal({
    filloutUrl: config.filloutUrl,
    feedback: field(project, 'Reviewer Feedback'),
    status: field(project, 'Status'),
    guideUrls: participantGuideUrls(),
    verified,
    verificationUrl: !verified && config.appSecret ? connectionUrl('auth', slackId) : '',
  });
}

function stageIsAvailable(state, focus) {
  return ['pcb', 'chassis', 'software'].includes(focus) && Boolean(state.stageProgression?.available?.[focus]);
}

function sessionPermalink(session) {
  const channel = field(session, 'Slack Channel ID');
  const ts = field(session, 'Slack Thread Invite TS') || field(session, 'Slack Message TS');
  return channel && ts ? `https://slack.com/archives/${encodeURIComponent(channel)}/p${String(ts).replace('.', '')}` : '';
}

async function publishSession(session, user, project) {
  const primaryChannel = config.slack.communityChannelId;
  const fallbackChannel = config.slack.fallbackCommunityChannel;
  if (!primaryChannel && !fallbackChannel) throw new Error('No Waypoint community channel is configured. Ask an administrator to set SLACK_COMMUNITY_CHANNEL_ID.');
  const focus = field(session, 'Focus');
  const message = {
    text: `${escapeMrkdwn(field(project, 'Project Name'))} ${focus} build session`,
    blocks: publicSessionBlocks({ slackId: field(user, 'Slack ID'), robotName: field(project, 'Project Name'), focus, goal: field(session, 'Goal'), guideUrl: guideFor(focus), lapseUrl: ['pcb', 'chassis'].includes(focus) ? config.lapseRecordingUrl : '', sessionId: session.id }),
  };
  let posted;
  try {
    posted = await slack('chat.postMessage', { channel: primaryChannel || fallbackChannel, ...message });
  } catch (primaryError) {
    // Only Slack's explicit API error is safe to retry in another channel. A
    // timeout or other transport error may have created the original post.
    const definiteSlackFailure = String(primaryError?.message || '').startsWith('Slack chat.postMessage:');
    if (!primaryChannel || !fallbackChannel || primaryChannel === fallbackChannel || !definiteSlackFailure) throw primaryError;
    console.warn('Main Waypoint channel rejected a session post; trying fallback channel.', { sessionId: session.id, primaryChannel, fallbackChannel, reason: primaryError.message });
    try {
      posted = await slack('chat.postMessage', { channel: fallbackChannel, ...message });
    } catch (fallbackError) {
      throw new Error(`Slack rejected the main and fallback Waypoint channels: ${primaryError.message}; ${fallbackError.message}`);
    }
  }
  // Put the social prompt in the build's actual thread, where photos,
  // discoveries, and questions belong. Its failure must not invalidate an
  // otherwise successful root post.
  let threadInviteTs = '';
  try {
    const invitation = await slack('chat.postMessage', {
      channel: posted.channel,
      thread_ts: posted.ts,
      text: 'Share photos and details as you work in this thread.',
      blocks: [{ type: 'section', text: { type: 'mrkdwn', text: `hey <@${field(user, 'Slack ID')}>! share photos and details as you work! i want to see this robot take shape :dozer-wave:` } }],
    });
    threadInviteTs = invitation.ts || '';
  } catch (error) {
    console.warn('Build session was posted but ROSie could not add its thread invitation.', { sessionId: session.id, channel: posted.channel, messageTs: posted.ts, error: error.message });
  }
  return store.markSessionPublished(session.id, { channelId: posted.channel, messageTs: posted.ts, threadInviteTs });
}

const isHardware = (focus) => ['pcb', 'chassis'].includes(String(focus).toLowerCase());
const completionQuestion = (session) => ({ emoji: ':rosie-think:', text: field(session, 'Completion Prompt') || pickDialogue(dialogue.completion).text });
const activeSessionStatus = (session) => ['active', 'publishing'].includes(String(field(session, 'Session Status')).toLowerCase());

async function completionContext(session) {
  const userId = field(session, 'Participant', [])[0];
  const projectId = field(session, 'Project', [])[0];
  const [user, project] = await Promise.all([userId && store.getUser(userId), projectId && store.getProject(projectId)]);
  return { user, project };
}

async function updateCompletionThread(session, blocks, text = 'Waypoint build completion') {
  const channel = field(session, 'Slack Channel ID');
  const ts = field(session, 'Slack Completion Message TS') || field(session, 'Completion Prompt TS');
  if (!channel || !ts) return;
  await slack('chat.update', { channel, ts, text, blocks });
}

const completionWaitingBlocks = (session, error = '') => threadCompletionBlocks({
  focus: String(field(session, 'Focus')).toLowerCase(),
  sessionId: session.id,
  question: completionQuestion(session),
  hasUpdate: Boolean(field(session, 'Completion Reply TS')),
  hasLapse: Boolean(field(session, 'Lapse Timelapse ID')),
  error,
});

async function renderCompletionWaiting(session, error = '') {
  return updateCompletionThread(session, completionWaitingBlocks(session, error), 'Reply in this thread to finish your Waypoint build.');
}

async function completeThreadSession(sessionId) {
  let session = await store.getSession(sessionId);
  if (!session || !activeSessionStatus(session)) return { completed: false, ignored: true };
  const { user, project } = await completionContext(session);
  if (!user || !project) throw new Error('This session no longer has its participant or robot project.');
  const focus = String(field(session, 'Focus')).toLowerCase();
  const readiness = store.completionReadiness(session);
  if (!readiness.ready) {
    await store.updateCompletion(session.id, { 'Completion State': readiness.state, 'Completion Error': '' });
    session = await store.getSession(session.id);
    await renderCompletionWaiting(session);
    return { completed: false, waiting: true };
  }

  await store.updateCompletion(session.id, { 'Completion State': 'Saving', 'Completion Error': '' });
  session = await store.getSession(session.id);
  await updateCompletionThread(session, threadLoadingBlocks(pickDialogue(dialogue.saving)), 'Saving your Waypoint build update…');
  await store.finishSession({
    sessionId: session.id,
    progress: field(session, 'Progress'),
    evidenceUrl: field(session, 'Evidence URL'),
    lapseTimelapseId: field(session, 'Lapse Timelapse ID'),
    lapseDurationSeconds: Number(field(session, 'Lapse Duration Seconds', 0)),
    lapseVisibility: field(session, 'Lapse Visibility'),
  });

  const [hardware, tracking] = await Promise.all([
    store.syncHardwareTracking(project, user).catch((error) => ({ error: error.message })),
    store.syncProjectTime(project, user).catch((error) => ({ error: error.message })),
  ]);
  const lapse = await store.syncLapseEvidence(project, user).catch((error) => ({ error: error.message }));
  const trackingError = tracking.error || hardware.error || lapse.error || '';
  const finished = await store.getSession(session.id);
  await slack('chat.update', {
    channel: field(finished, 'Slack Channel ID'), ts: field(finished, 'Slack Message TS'), text: 'Waypoint session completed',
    blocks: publicSessionBlocks({ slackId: field(user, 'Slack ID'), robotName: field(project, 'Project Name'), focus, goal: field(finished, 'Goal'), sessionStatus: 'Completed', sessionId: finished.id }),
  });
  await slack('reactions.add', {
    channel: field(finished, 'Slack Channel ID'), timestamp: field(finished, 'Slack Message TS'), name: emoji.completion.slice(1, -1),
  }).catch((error) => console.warn('Unable to celebrate the completed build post.', { sessionId: finished.id, error: error.message }));
  await updateCompletionThread(finished, threadCompletionSavedBlocks({ focus, trackingError }), 'Waypoint build saved');
  await store.recordEvent({ type: 'session_logged', slackId: field(user, 'Slack ID'), projectId: project.id, metadata: { ...(trackingError && { trackingSyncError: trackingError }) } });
  participantStateCache.delete(field(user, 'Slack ID'));
  await publishHome(field(user, 'Slack ID')).catch((error) => console.error('Unable to refresh App Home after thread completion', error));
  return { completed: true, trackingError };
}

async function recoverThreadCompletionReply(session, user) {
  if (field(session, 'Completion Reply TS')) {
    // The update is saved but the build is still open, so a restart or an outage
    // interrupted the rest. Carry on from there; every step is safe to repeat.
    if (!store.completionReadiness(session).ready) return false;
    await completeThreadSession(session.id);
    return true;
  }
  const replies = await slackGet('conversations.replies', {
    channel: field(session, 'Slack Channel ID'),
    ts: field(session, 'Slack Message TS'),
    limit: 100,
  });
  const promptTs = Number(field(session, 'Completion Prompt TS'));
  const reply = (replies.messages || []).find((message) => message.user === field(user, 'Slack ID')
    && !message.bot_id
    && String(message.text || '').trim()
    && Number(message.ts) > promptTs);
  if (!reply) return false;
  const readiness = store.completionReadiness({ ...session, fields: { ...session.fields, 'Completion Reply TS': reply.ts } });
  await store.updateCompletion(session.id, {
    Progress: String(reply.text).trim().slice(0, 1000),
    'Completion Reply TS': reply.ts,
    'Completion State': readiness.state,
    'Completion Error': '',
  });
  await completeThreadSession(session.id);
  return true;
}

async function beginThreadCompletion(body, requestedSessionId) {
  const session = await store.getSession(requestedSessionId);
  const { user } = session ? await completionContext(session) : {};
  if (!session || !user || field(user, 'Slack ID') !== body.user.id || !activeSessionStatus(session)) {
    return showNotice(body, { title: 'That is not your session', text: "only the owner can finish this build." });
  }
  return store.withParticipantLock(body.user.id, async () => {
    const current = await store.getSession(session.id);
    if (!activeSessionStatus(current)) return;
    if (field(current, 'Completion Prompt TS')) {
      try {
        await recoverThreadCompletionReply(current, user);
      } catch (error) {
        console.warn('Could not recover a completion reply from Slack.', { sessionId: current.id, error: error.message });
      }
      return;
    }
    const focus = String(field(current, 'Focus')).toLowerCase();
    const channel = field(current, 'Slack Channel ID');
    const rootTs = field(current, 'Slack Message TS');
    if (!channel || !rootTs) throw new Error('The public build thread is missing. Recover it before finishing this build.');
    const loading = await slack('chat.postMessage', { channel, thread_ts: rootTs, text: 'Preparing your Waypoint build update…', blocks: threadLoadingBlocks({ emoji: emoji.waypointSpin, text: "one sec, i'm getting everything ready..." }) });
    const question = completionQuestion(current);
    await store.updateCompletion(current.id, {
      'Completion State': 'Preparing', 'Completion Prompt': question.text, 'Completion Prompt TS': loading.ts,
      'Slack Completion Message TS': loading.ts, 'Completion Error': '',
    });
    try {
      if (isHardware(focus)) await lapsePickerData(user, { fresh: true });
      const prepared = await store.getSession(current.id);
      await store.updateCompletion(current.id, { 'Completion State': isHardware(focus) ? 'Awaiting update and Lapse' : 'Awaiting update' });
      await renderCompletionWaiting(prepared);
    } catch (error) {
      const prepared = await store.getSession(current.id);
      await store.updateCompletion(current.id, { 'Completion State': 'Awaiting update and Lapse', 'Completion Error': error.message });
      await renderCompletionWaiting(prepared, 'I could not check Lapse yet. You can still write your update, then try Attach Lapse again.');
    }
  });
}

async function openLapseAttachment(body, requestedSessionId) {
  const session = await store.getSession(requestedSessionId);
  const { user } = session ? await completionContext(session) : {};
  if (!session || !user || field(user, 'Slack ID') !== body.user.id || !activeSessionStatus(session) || !isHardware(field(session, 'Focus'))) {
    return showNotice(body, { title: 'Recording not needed', text: 'only the owner of an open PCB or chassis build can attach a recording here.' });
  }
  const opened = await openModal(body, loadingModal({ emoji: ':rosie-think:', text: "lemme find your Lapse recordings..." }));
  try {
    const { timelapses, claimed } = await lapsePickerData(user, { fresh: true });
    const available = timelapses.filter((item) => store.canAttachLapseTimelapse(item) && !claimed.has(String(item.id)));
    await updateView(opened.view.id, lapseAttachmentModal({ session, lapseTimelapses: available }));
  } catch (error) {
    await updateView(opened.view.id, noticeModal({ title: 'Lapse is unavailable', text: 'I could not load your recordings just now. Reconnect Lapse in Settings if this keeps happening.' }));
  }
}

// Slack marks a reply with an attachment, or one also sent to the channel, with
// a subtype. Both are still replies. Edits, deletions, and joins are not.
const replySubtypes = new Set(['file_share', 'thread_broadcast']);

async function handleThreadMessage(event) {
  // Ignore regular conversation immediately. We only inspect a session after a
  // human replies in a Waypoint thread.
  if (!event || (event.subtype && !replySubtypes.has(event.subtype)) || event.bot_id || !event.user || !event.thread_ts || !String(event.text || '').trim()) return;
  // This exact persisted-thread lookup is stricter than a configured channel
  // name or ID. It also supports a fallback channel configured by name, whose
  // incoming event naturally carries a different channel ID.
  const session = await store.completionSessionForThread(event.channel, event.thread_ts);
  if (!session || !activeSessionStatus(session) || !field(session, 'Completion Prompt TS')) return;
  const { user } = await completionContext(session);
  if (!user || !store.acceptsCompletionReply(session, { slackId: event.user, ownerSlackId: field(user, 'Slack ID'), channelId: event.channel, threadTs: event.thread_ts })) return;
  await store.withParticipantLock(event.user, async () => {
    const current = await store.getSession(session.id);
    if (!activeSessionStatus(current) || field(current, 'Completion Reply TS')) return;
    const readiness = store.completionReadiness({ ...current, fields: { ...current.fields, 'Completion Reply TS': event.ts } });
    await store.updateCompletion(current.id, { Progress: String(event.text).trim().slice(0, 1000), 'Completion Reply TS': event.ts, 'Completion State': readiness.state, 'Completion Error': '' });
    await completeThreadSession(current.id);
  });
}

async function openConnectLink(body, kind) {
  if (!config.appSecret) throw new Error('WAYPOINT_APP_SECRET is not configured');
  const ready = kind === 'auth' ? integrationStatus().auth : kind === 'hackatime' ? integrationStatus().hackatime : integrationStatus().lapse;
  if (!ready) throw new Error(`${kind === 'auth' ? 'Hack Club Auth' : 'Hackatime'} is not configured yet.`);
  const name = kind === 'auth' ? 'Hack Club Auth' : kind === 'hackatime' ? 'Hackatime' : 'Lapse';
  const url = connectionUrl(kind, body.user.id);
  return sendEphemeral(body.channel?.id, body.user.id, `Open this secure link to connect ${name}:`, [{ type: 'section', text: { type: 'mrkdwn', text: `Connect ${name} to Waypoint.` }, accessory: { type: 'button', text: { type: 'plain_text', text: 'Connect account' }, url, action_id: 'wp_open_connect' } }]);
}

async function workHistory(project, user) {
  if (!project) return [];
  return (await store.sessionsForProject(project.id, user))
    .filter((session) => String(field(session, 'Session Status')).toLowerCase() === 'completed')
    .sort((a, b) => Date.parse(field(b, 'Finished At') || 0) - Date.parse(field(a, 'Finished At') || 0))
    .map((session) => ({ ...session, permalink: sessionPermalink(session) }));
}

function accountUrls(slackId) {
  return {
    auth: connectionUrl('auth', slackId),
    hackatime: connectionUrl('hackatime', slackId),
    lapse: connectionUrl('lapse', slackId),
  };
}

// Buttons that lead to a new menu. Inside a menu the rest replace it in place,
// which has no time limit.
const opensMenu = /^wp_(?:open_start|build_|attach_lapse)/;
const opensMenuFromPost = /^wp_(?:open_home|confirm_cancel|status|settings|open_submission|work_history|refresh_progress|create_project|begin_onboarding)$/;

async function handleAction(body) {
  const action = body.actions?.[0];
  if (!action || !store.isConfigured()) return;
  if (opensMenu.test(action.action_id) || (!inModal(body) && opensMenuFromPost.test(action.action_id))) await openPlaceholder(body);
  // Channel-name checks happen when the slash command creates this ephemeral
  // menu. Slack represents private channels inconsistently in interaction
  // payloads (sometimes as "privategroup"), so rechecking here rejects valid
  // actions from Waypoint private channels.
  const participantState = await getCachedParticipantState(body.user.id);
  const { user, projects = [], project, activeSession } = participantState;
  const actionId = action.action_id;
  // Menus opened before a pause still have working buttons.
  if (participantState.stage === 'BLOCKED' && !/^wp_(open_home|refresh_state|settings|account_menu|(confirm_)?disconnect)/.test(actionId)) return openModal(body, viewForState(participantState, body.user.id));
  const actionValue = action.selected_option?.value || action.value;
  if (actionId === 'wp_begin_onboarding') {
    await store.updateOnboarding(user.id, 'NEEDS_AUTH');
    return replaceModal(body, onboardingModal({ stage: 'NEEDS_AUTH' }, { connectUrls: { auth: connectionUrl('auth', body.user.id) }, guidesUrl: config.guidesUrl }));
  }
  if (actionId === 'wp_open_home') {
    await openModal(body, viewForState(participantState, body.user.id));
    // A public button can be someone's first contact with ROSie. Save them now,
    // or the first setup step has no record to continue from.
    if (!user) { await store.ensureOnboardingUser({ slackId: body.user.id, name: body.user.name || '' }); participantStateCache.delete(body.user.id); }
    return;
  }
  if (actionId === 'wp_refresh_state') return refreshSurface(body.user.id, inModal(body) ? body.view.id : '');
  if (actionId === 'wp_open_start') {
    if (participantState.stage !== 'READY_TO_BUILD') return showNotice(body, { title: 'Finish setup first', text: 'finish your Waypoint setup before starting a public build session.' });
    const focus = participantState.stageProgression?.recommended || 'pcb';
    return openModal(body, categoryStartModal(focus, { guideUrl: absolute(guideFor(focus)) }));
  }
  if (actionId.startsWith('wp_build_')) {
    const focus = actionId.slice('wp_build_'.length);
    if (participantState.stage !== 'READY_TO_BUILD') return showNotice(body, { title: 'Finish setup first', text: 'finish Waypoint setup before starting a public build.' });
    if (!stageIsAvailable(participantState, focus)) return showNotice(body, { title: 'Start with your PCB', text: 'Start a PCB build first, then come back to build your chassis or firmware.' });
    return openModal(body, categoryStartModal(focus, { guideUrl: absolute(guideFor(focus)) }));
  }
  if (actionId === 'wp_finish_session') return beginThreadCompletion(body, actionValue || activeSession?.id);
  if (actionId === 'wp_attach_lapse') return openLapseAttachment(body, actionValue || activeSession?.id);
  if (actionId === 'wp_recover_session') {
    const session = await store.getSession(action.value);
    if (!session || !(field(session, 'Participant', []) || []).includes(user?.id)) return showNotice(body, { title: 'That is not your session', text: "that's someone else's build session, frenn!" });
    if (String(field(session, 'Session Status')).toLowerCase() === 'publish failed') return showNotice(body, { title: 'Public post needs help', text: 'ROSie could not confirm whether Slack created this session post, so it will not make a possible duplicate. You can finish or cancel this saved session, or ask the program team to recover it.' });
    // An old button must not post a build twice.
    if (field(session, 'Slack Message TS')) return refreshSurface(body.user.id, inModal(body) ? body.view.id : '');
    try {
      await publishSession(session, user, project || await store.getProject(field(session, 'Project', [])[0]));
      return refreshSurface(body.user.id, inModal(body) ? body.view.id : '');
    } catch (error) {
      await store.markSessionPublishFailed(session.id, error.message);
      return showNotice(body, { title: 'Could not recover session', text: 'your session is still saved. try recovery again in a little while, or cancel it.' });
    }
  }
  if (actionId === 'wp_confirm_cancel') {
    const session = await store.getSession(actionValue);
    if (!session || !(field(session, 'Participant', []) || []).includes(user?.id)) return showNotice(body, { title: 'That is not your session', text: "that's someone else's build session, frenn!" });
    // An old button must not undo a finished build and its recorded time.
    if (!store.openSessions([session]).length) return showNotice(body, { title: 'Build already closed', text: 'this build is already finished or cancelled, so nothing changed.' });
    const sessionProject = project || await store.getProject(field(session, 'Project', [])[0]);
    await store.cancelSession(session.id);
    if (field(session, 'Slack Channel ID') && field(session, 'Slack Message TS')) await slack('chat.update', { channel: field(session, 'Slack Channel ID'), ts: field(session, 'Slack Message TS'), text: 'Waypoint session cancelled', blocks: publicSessionBlocks({ slackId: field(user, 'Slack ID'), robotName: field(sessionProject, 'Project Name'), focus: field(session, 'Focus'), goal: field(session, 'Goal'), sessionStatus: 'Cancelled', sessionId: session.id }) });
    if (field(session, 'Completion Prompt TS')) {
      await store.updateCompletion(session.id, { 'Completion State': 'Cancelled', 'Completion Error': '' });
      await updateCompletionThread(session, [{ type: 'section', text: { type: 'mrkdwn', text: 'this build was cancelled. your recorded work is still safe.' } }], 'Waypoint build cancelled').catch((error) => console.error('Unable to close completion prompt after cancellation', error));
    }
    await publishHome(body.user.id);
    return replaceModal(body, noticeModal({ title: 'Session cancelled', text: 'all good; your tracked work and saved robot are still here.', close: 'Close menu', submit: 'Back' }));
  }
  if (actionId === 'wp_back_mission') return refreshSurface(body.user.id, body.view?.id);
  if (actionId === 'wp_edit_robot') return project ? replaceModal(body, projectModal(project)) : undefined;
  if (actionId === 'wp_settings') return replaceModal(body, settingsModal(participantState, { connectUrls: accountUrls(body.user.id) }));
  if (actionId === 'wp_edit_tracking') {
    if (!project) return showNotice(body, { title: 'Name your robot first', text: 'Give your robot a name before linking code projects.' });
    await replaceModal(body, loadingModal({ emoji: ':dozer-matrix:', text: "checking how much code you've been writing..." }));
    const detected = await store.hackatimeProjectsForUser(user);
    console.info('Hackatime project discovery completed', { projectCount: detected.length });
    return updateView(body.view.id, trackingModal(project, { empty: detected.length === 0, detected }));
  }
  // Retired participant milestone and scrap controls intentionally do nothing.
  // Existing records remain available to reviewers in the admin workspace.
  if (actionId === 'wp_milestones' || actionId === 'wp_my_scraps' || actionId === 'wp_scraps_page') return;
  if (actionId === 'wp_work_history' || actionId === 'wp_history_page') return replaceModal(body, workHistoryModal(await workHistory(project, user), actionId === 'wp_history_page' ? Number(actionValue || 0) : 0));
  if (actionId === 'wp_refresh_progress') {
    if (inModal(body)) await replaceModal(body, loadingModal({ emoji: ':dozer-matrix:', text: "checking how much code you've been writing..." }));
    const time = project ? await store.syncProjectTime(project, user).catch((error) => ({ error })) : {};
    const hardware = project ? await store.syncHardwareTracking(project, user).catch((error) => ({ error })) : {};
    if (time.error) console.error('Hackatime progress refresh failed', { projectId: project?.id, userId: user?.id, error: time.error.message });
    if (hardware.error) console.error('Hardware progress refresh failed', { projectId: project?.id, userId: user?.id, error: hardware.error.message });
    const latest = await getParticipantState(body.user.id);
    const warning = time.error
      ? 'Hackatime could not refresh. Reconnect it in Settings if this keeps happening; your last saved total is still shown.'
      : hardware.error
        ? 'Your saved hardware tracking could not refresh just now. Your last saved total is still shown.'
        : time.reason === 'No Hackatime project names saved.'
          ? 'Choose your Hackatime project in Settings to add its firmware time here.'
          : time.reason === 'Hackatime is not connected.'
            ? 'Reconnect Hackatime in Settings to add firmware time here.'
        : '';
    return replaceModal(body, progressModal(latest, { refreshed: !time.error && !hardware.error, warning, recent: await workHistory(latest.project, latest.user), review: field(latest.project, 'Reviewer Feedback') || '' }));
  }
  if (actionId === 'wp_status') return replaceModal(body, progressModal(participantState, { recent: await workHistory(project, user), review: field(project, 'Reviewer Feedback') || '' }));
  if (actionId === 'wp_open_submission') return replaceModal(body, participantSubmissionModal(project, user, body.user.id));
  if (actionId === 'wp_account_menu') {
    const [operation, provider] = String(actionValue || '').split(':');
    if (!['auth', 'hackatime', 'lapse'].includes(provider)) return;
    const connected = provider === 'auth' ? Boolean(field(user, 'Hack Club ID')) : provider === 'hackatime' ? Boolean(field(user, 'Hackatime Token')) : Boolean(field(user, 'Lapse Token'));
    if (operation === 'connect' && provider === 'lapse' && inModal(body)) return replaceModal(body, accountModal({ provider, connected, connectUrl: accountUrls(body.user.id).lapse, tried: true }));
    if (operation === 'disconnect') return replaceModal(body, accountModal({ provider, connected, connectUrl: accountUrls(body.user.id)[provider] }));
    return undefined;
  }
  if (actionId === 'wp_disconnect_provider') {
    if (!['auth', 'hackatime', 'lapse'].includes(actionValue)) return;
    await store.disconnectProvider(user.id, actionValue);
    await store.recordEvent({ type: 'provider_disconnected', slackId: body.user.id, metadata: { provider: actionValue } });
    await publishHome(body.user.id);
    return replaceModal(body, settingsModal(await getParticipantState(body.user.id)));
  }
  if (actionId === 'wp_more') {
    if (actionValue === 'guides') return config.guidesUrl ? showNotice(body, { title: 'Build guides', text: 'The Waypoint guides have the current build requirements.', buttons: [linkAction('Open build guides', 'wp_open_guides', config.guidesUrl)] }) : undefined;
    if (actionValue === 'submission') return replaceModal(body, participantSubmissionModal(project, user, body.user.id));
    if (actionValue === 'feedback') return config.npsUrl ? showNotice(body, { title: 'Feedback', text: 'Thanks for helping make Waypoint better.', buttons: [linkAction('Open feedback survey', 'wp_open_nps', config.npsUrl)] }) : showNotice(body, { title: 'Feedback', text: 'Ask a program team member for feedback or share it in the Waypoint channel.' });
    if (actionValue === 'help') return showNotice(body, { title: 'Need a hand?', text: 'Drop your question in your build thread or the Waypoint channel. Robots can be stubborn sometimes.' });
  }
  if (actionId.startsWith('wp_disconnect_')) return replaceModal(body, noticeModal({ title: 'Disconnect account?', text: "I’ll stop syncing this account until you connect it again. Your robot and saved scraps will not be deleted.", buttons: [button('Keep connected', 'wp_settings'), button('Disconnect', 'wp_confirm_disconnect', action.value, 'danger')] }));
  if (actionId === 'wp_confirm_disconnect') {
    await store.disconnectProvider(user.id, action.value);
    await store.recordEvent({ type: 'provider_disconnected', slackId: body.user.id, metadata: { provider: action.value } });
    await publishHome(body.user.id);
    return replaceModal(body, noticeModal({ title: 'Account disconnected', text: 'I removed Waypoint’s saved authorization. Connect it again from Settings when you are ready.', buttons: [button('Back to settings', 'wp_settings', undefined, 'primary')] }));
  }
  switch (actionId) {
    case 'wp_connect_auth': return openConnectLink(body, 'auth');
    case 'wp_connect_hackatime': return openConnectLink(body, 'hackatime');
    case 'wp_connect_lapse':
      if (inModal(body)) return replaceModal(body, accountModal({ provider: 'lapse', connected: Boolean(field(user, 'Lapse Token')), connectUrl: accountUrls(body.user.id).lapse, tried: true }));
      return openConnectLink(body, 'lapse');
    // The browser is already on its way to Lapse. Leave the way back in Slack; a
    // successful connection replaces this menu with the next step.
    case 'wp_open_needs_lapse':
      if (participantState.stage !== 'NEEDS_LAPSE' || !inModal(body)) return;
      return replaceModal(body, onboardingModal(participantState, { connectUrls: { lapse: connectionUrl('lapse', body.user.id) }, guidesUrl: config.guidesUrl, lapseTried: true }));
    case 'wp_create_project':
      if (participantState.stage !== 'NEEDS_PROJECT') return showNotice(body, { title: 'Finish setup first', text: 'connect Hack Club, Hackatime, and Lapse before naming your robot.' });
      return replaceModal(body, projectModal());
    case 'wp_start': {
      if (!user || projects.length === 0) return showNotice(body, { title: 'Create your project', text: 'Create your robot project first so this session has somewhere to go.' });
      if ((await store.openSessionsForUser(user)).length) return showNotice(body, { title: 'Finish your current session', text: 'you already have a build session open! finish it before starting another one.' });
      const project = projects[0];
      await store.startSession({ user, project, focus: action.value });
      const guide = action.value === 'pcb' ? '/guides/pcb-guide' : action.value === 'chassis' ? '/guides/chassis-guide' : '/guides/ros2-package-guide';
      const focusLabel = action.value === 'software' ? 'Firmware' : action.value === 'pcb' ? 'PCB' : 'Chassis';
      const tracking = action.value === 'software' ? 'Hackatime tracks your whole configured code project, including README and other work outside this session.' : 'record a Lapse timelapse while you work, then attach it when you finish. It will track this hardware work without being added to Hackatime.';
      if (inModal(body)) return openModal(body, sessionStartedModal({ focus: action.value, tracking, guideUrl: absolute(guide), lapseUrl: config.lapseRecordingUrl }));
      return sendEphemeral(body.channel?.id, body.user.id, `Session started for ${focusLabel}. ${tracking}`, [{ type: 'section', text: { type: 'mrkdwn', text: `*${focusLabel} session started*\n${tracking}` } }, { type: 'actions', elements: [{ type: 'button', text: { type: 'plain_text', text: 'Open relevant guide' }, url: absolute(guide), action_id: 'wp_open_guide' }, { type: 'button', text: { type: 'plain_text', text: 'Start recording' }, url: config.lapseRecordingUrl, action_id: 'wp_open_lapse' }] }]);
    }
    case 'wp_status': {
      if (!user) return showNotice(body, { title: 'Connect Hack Club', text: 'Connect Hack Club first.' });
      const syncs = await Promise.all(projects.map((project) => store.syncProjectTime(project, user).catch((error) => ({ error: error.message }))));
      const lapseSyncs = await Promise.all(projects.map((project) => store.syncLapseEvidence(project, user).catch((error) => ({ error: error.message }))));
      const updated = await store.projectsForUser(user);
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
      if (field(user, 'Eligibility') !== 'Eligible') return showNotice(body, { title: 'Verify before submitting', text: 'You can keep building now. Verify your Hack Club account before sending your robot for review.', buttons: [linkAction('Verify Hack Club account', 'wp_verify_submission', connectionUrl('auth', body.user.id), 'primary')] });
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
  const state = await getParticipantState(body.user.id);
  const { user } = state;
  if (!user) return;
  if (state.stage === 'BLOCKED') {
    if (body.view?.id && callback !== 'wp_attach_lapse' && callback !== 'wp_mission_control') await updateView(body.view.id, viewForState(state, body.user.id));
    return;
  }
  if (callback === 'wp_mission_control') {
    const session = state.activeSession;
    if (!session || !activeSessionStatus(session)) return;
    const channel = field(session, 'Slack Channel ID');
    const permalink = sessionPermalink(session);
    if (channel && permalink) {
      await sendEphemeral(channel, body.user.id, 'Your completion prompt is in your build thread.', [
        { type: 'actions', elements: [linkAction('Open build thread', 'wp_open_session_thread', permalink, 'primary')] },
      ]);
    }
    try {
      await beginThreadCompletion(body, session.id);
    } catch (error) {
      console.error('Unable to start modal build completion', { sessionId: session.id, error: error.message });
      if (channel && permalink) await sendEphemeral(channel, body.user.id, 'I could not prepare the finish prompt just now. Open your build thread and try Finish building there.', [
        { type: 'actions', elements: [linkAction('Open build thread', 'wp_open_session_thread', permalink, 'primary')] },
      ]).catch(() => undefined);
    }
    return;
  }
  if (callback === 'wp_attach_lapse') {
    const metadata = JSON.parse(body.view.private_metadata || '{}');
    const session = metadata.sessionId ? await store.getSession(metadata.sessionId) : null;
    if (!session || !(field(session, 'Participant', []) || []).includes(user.id) || !activeSessionStatus(session) || !isHardware(field(session, 'Focus'))) throw new Error('This hardware build is no longer available.');
    const lapseId = selected(body.view.state, 'lapse');
    await store.withParticipantLock(body.user.id, async () => {
      const current = await store.getSession(session.id);
      if (!activeSessionStatus(current)) throw new Error('This build is already closed.');
      const { timelapses, claimed } = await lapsePickerData(user, { fresh: true });
      const timelapse = timelapses.find((item) => item.id === lapseId && store.canAttachLapseTimelapse(item));
      if (!timelapse) throw new Error('Choose one of your available Lapse recordings.');
      if (claimed.has(String(timelapse.id)) && field(current, 'Lapse Timelapse ID') !== timelapse.id) throw new Error('That Lapse recording is already attached to another completed build.');
      await store.updateCompletion(current.id, {
        'Lapse Timelapse ID': timelapse.id,
        'Lapse Duration Seconds': Number(timelapse.duration || 0),
        'Lapse Visibility': String(timelapse.visibility || 'UNLISTED'),
        'Evidence URL': store.lapseEvidenceUrl(timelapse),
        'Completion State': field(current, 'Completion Reply TS') ? 'Saving' : 'Awaiting update',
        'Completion Error': '',
      });
      invalidateLapsePickerData(user.id);
      await completeThreadSession(current.id);
    });
    return;
  }
  if (callback === 'wp_start_session') {
    const metadata = JSON.parse(body.view.private_metadata || '{}');
    const focus = metadata.fixedFocus || selected(body.view.state, 'focus');
    const goal = value(body.view.state, 'goal', 'value').trim();
    if (!['pcb', 'chassis', 'software'].includes(focus) || goal.length < 4) throw new Error('Choose PCB, Chassis, or Firmware and write a short goal before starting.');
    if (state.stage !== 'READY_TO_BUILD' || !state.project) throw new Error('Finish Waypoint setup before starting a build session.');
    return store.withParticipantLock(body.user.id, async () => {
      const current = await getParticipantState(body.user.id);
      if (current.activeSession) throw new Error('You already have an active build session. Finish, recover, or cancel it first.');
      if (!stageIsAvailable(current, focus)) throw new Error('Start a PCB build before starting chassis or firmware work.');
      const session = await store.startSession({ user, project: current.project, focus, goal, operationId: crypto.randomUUID() });
      try {
        await publishSession(session, user, current.project);
      } catch (error) {
        await store.markSessionPublishFailed(session.id, error.message);
      throw new Error('I could not post your build session publicly. Your saved session is waiting safely in Your Waypoint, where you can recover or cancel it.');
      }
      await store.recordEvent({ type: 'session_started', slackId: body.user.id, projectId: current.project.id, metadata: { sessionId: session.id, focus } });
      await publishHome(body.user.id);
    });
  }
  if (callback === 'wp_project_create') {
    if (state.stage !== 'NEEDS_PROJECT') throw new Error('Finish the required account connections before naming your robot.');
    const project = await store.createProject({ user, name: value(body.view.state, 'name', 'value') });
    await store.updateOnboarding(user.id, 'COMPLETE', { 'Onboarding Completed At': new Date().toISOString() });
    await store.recordEvent({ type: 'project_created', slackId: body.user.id, projectId: project.id });
    if (body.view.root_view_id) await refreshSurface(body.user.id, body.view.root_view_id).catch((error) => console.error('Unable to refresh Mission Control after project creation', error));
    await publishHome(body.user.id);
    await refreshSurface(body.user.id, body.view.id);
  }
  if (callback === 'wp_project_edit') {
    const metadata = JSON.parse(body.view.private_metadata || '{}');
    const project = metadata.projectId ? await store.getProject(metadata.projectId) : null;
    if (!project || !(field(project, 'Participant', []) || []).includes(user.id)) throw new Error('That robot is no longer available.');
    await store.updateProject(project.id, { name: value(body.view.state, 'name', 'value'), repoUrl: value(body.view.state, 'repo', 'value') });
    await publishHome(body.user.id);
    await updateView(body.view.id, settingsModal(await getParticipantState(body.user.id), { connectUrls: accountUrls(body.user.id) }));
  }
  if (callback === 'wp_milestones') {
    throw new Error('Manual component milestones are no longer part of Waypoint. Use a build session or the official submission flow.');
  }
  if (callback === 'wp_tracking_edit') {
    const metadata = JSON.parse(body.view.private_metadata || '{}');
    const project = metadata.projectId ? await store.getProject(metadata.projectId) : null;
    if (!project || !(field(project, 'Participant', []) || []).includes(user.id)) throw new Error('That robot is no longer available.');
    const chosen = selectedOptions(body.view.state, 'projects');
    const actual = await store.hackatimeProjectsForUser(user);
    const valid = new Set(actual.map((item) => item.name));
    if (chosen.some((name) => !valid.has(name))) throw new Error('Please choose only projects returned by Hackatime.');
    await store.updateProject(project.id, { hackatimeProjects: JSON.stringify(chosen) });
    await store.syncProjectTime(await store.getProject(project.id), user).catch(() => undefined);
    await store.recordEvent({ type: 'hackatime_projects_updated', slackId: body.user.id, projectId: project.id, metadata: { count: chosen.length } });
    await publishHome(body.user.id);
    await updateView(body.view.id, settingsModal(await getParticipantState(body.user.id), { connectUrls: accountUrls(body.user.id) }));
  }
}

async function publishHome(slackId) {
  if (!store.isConfigured() || !integrationStatus().slack) return;
  const state = await getParticipantState(slackId);
  if (state.activeSession) state.activeSession = { ...state.activeSession, permalink: sessionPermalink(state.activeSession) };
  await slack('views.publish', { user_id: slackId, view: { type: 'home', blocks: appHomeBlocks(state) } });
}

// Options for Slack's searchable selects, also used by the acting page.
async function suggestionOptions(body) {
  const participant = await getParticipantState(body.user.id);
  const query = String(body.value || '').toLowerCase();
  if (body.block_id === 'lapse') {
    const { timelapses: all, claimed } = await lapsePickerData(participant.user);
    const options = [];
    for (const item of all.filter((item) => store.canAttachLapseTimelapse(item) && String(item.name || '').toLowerCase().includes(query)).sort((a, b) => store.lapseCreatedAtMs(b.createdAt) - store.lapseCreatedAtMs(a.createdAt))) {
      if (claimed.has(String(item.id))) continue;
      const processing = item.playbackUrl ? '' : ' · processing';
      options.push({ text: { type: 'plain_text', text: `${item.name || 'Untitled Lapse'} · ${new Date(store.lapseCreatedAtMs(item.createdAt)).toLocaleDateString()} · ${Math.round(Number(item.duration || 0) / 60)}m · ${String(item.visibility || 'UNLISTED').toLowerCase()}${processing}`.slice(0, 75), emoji: true }, value: item.id });
      if (options.length === 100) break;
    }
    if (!options.length) {
      const hasPublished = all.some((item) => store.canAttachLapseTimelapse(item));
      const message = !hasPublished
        ? 'No published Lapse recordings yet; publish one, then search again.'
        : 'No available Lapse recording matches; it may already be used.';
      options.push({ text: { type: 'plain_text', text: message.slice(0, 75), emoji: true }, value: '__no_lapse_recording__' });
    }
    return options;
  }
  const all = participant.user ? await store.hackatimeProjectsForUser(participant.user) : [];
  const options = all.filter((item) => String(item.name).toLowerCase().includes(query)).slice(0, 100).map((item) => ({ text: { type: 'plain_text', text: `${item.name} · ${Math.round(Number(item.total_seconds || 0) / 60)}m${item.archived ? ' · archived' : ''}`.slice(0, 75), emoji: true }, value: item.name }));
  return options;
}

// --- Administrators acting as a participant ---------------------------------

async function showActingHome(session) {
  participantStateCache.delete(session.slackId);
  const state = await getParticipantState(session.slackId);
  showView(session, viewForState(state, session.slackId), { replaceAll: true });
}

// Searchable selects have no browser equivalent, so offer every match up front.
async function loadExternalOptions(session) {
  for (const block of currentView(session)?.view.blocks || []) {
    const element = block.element;
    if (block.type !== 'input' || !element?.type.includes('external')) continue;
    const found = await suggestionOptions({ user: { id: session.slackId }, block_id: block.block_id }).catch((error) => { console.error('Unable to load options for an acting administrator', error.message); session.notices.push({ text: 'I could not load the choices for this form. The account may need to be reconnected.' }); return []; });
    const known = new Set(found.map((option) => option.value));
    element.options = [...found, ...(element.initial_options || []).filter((option) => !known.has(option.value))];
    element.type = element.type.replace('external', 'static');
  }
}

async function actingThread(session) {
  const { activeSession } = await getParticipantState(session.slackId);
  return activeSession && activeSessionStatus(activeSession) && field(activeSession, 'Completion Prompt TS') ? { session: activeSession, blocks: completionWaitingBlocks(activeSession) } : null;
}

async function performActing(session, params) {
  const press = String(params.get('press') || '');
  const entry = currentView(session);
  const body = { user: { id: session.slackId }, trigger_id: 'admin', ...(entry && { view: { ...entry.view, id: entry.id, type: 'modal' } }) };
  const audit = (action) => store.recordEvent({ type: 'admin_acted_as_participant', slackId: `admin:${session.adminId}`, metadata: { participantSlackId: session.slackId, action } });
  session.errors = {}; session.draft = null;

  if (press === 'close') { session.stack.pop(); return; }
  if (press === 'reply') {
    const text = String(params.get('reply') || '').trim();
    const thread = await actingThread(session);
    if (!thread || !text) { session.notices.push({ text: text ? 'That build is no longer waiting for an update.' : 'Write the update first.' }); return; }
    await audit('thread_reply');
    await handleThreadMessage({ user: session.slackId, channel: field(thread.session, 'Slack Channel ID'), thread_ts: field(thread.session, 'Slack Message TS'), text, ts: (Date.now() / 1000).toFixed(6) });
    session.stack = [];
    return;
  }
  if (press.startsWith('thread:')) {
    const action = pressedAction((await actingThread(session))?.blocks, press.slice(7));
    if (!action) return;
    await audit(action.action_id);
    // A thread button is outside any menu, so it opens a new one.
    await handleAction({ user: body.user, trigger_id: body.trigger_id, channel: {}, actions: [action] });
    return;
  }
  if (!entry) return;
  if (press.startsWith('view:')) {
    const action = pressedAction(entry.view.blocks, press.slice(5));
    if (!action) return;
    if (action.action_id === 'wp_account_menu' && String(action.selected_option.value).startsWith('connect:')) { session.notices.push({ text: 'Only the participant can connect an account, from their own Slack.' }); return; }
    await audit(action.selected_option ? `${action.action_id}:${action.selected_option.value}` : action.action_id);
    await handleAction({ ...body, view: { ...body.view, state: { values: readInputs(entry.view, params).values } }, actions: [action] });
    return;
  }
  if (press !== 'submit' || !entry.view.submit) return;
  if (entry.view.submit.text === 'Back') { session.stack = []; return; }
  const { values, errors } = readInputs(entry.view, params, { requireAll: true });
  const submission = { ...body, view: { ...body.view, state: { values } } };
  const problems = { ...(Object.keys(errors).length ? {} : viewErrors(submission)), ...errors };
  if (Object.keys(problems).length) { session.errors = problems; session.draft = values; return; }
  await audit(`submit:${entry.view.callback_id}`);
  await handleView(submission);
  // Slack closes the menu after these; every other form updates in place.
  if (['wp_attach_lapse', 'wp_start_session', 'wp_mission_control'].includes(entry.view.callback_id)) session.stack = [];
}

async function handleActing(request, response, admin, url) {
  const participantId = decodeURIComponent(url.pathname.split('/')[3]);
  const user = await store.getUser(participantId);
  const slackId = field(user, 'Slack ID');
  if (!slackId || String(slackId).startsWith('admin:')) return send(response, 404, 'Participant not found');
  const owner = { adminId: admin.userId, participantId };

  if (request.method === 'POST') {
    const params = new URLSearchParams(await rawBody(request));
    if (!validAdminCsrf(admin, params.get('csrf'))) return send(response, 403, 'Forbidden');
    const back = (id = '') => send(response, 302, '', { Location: `/admin/participants/${encodeURIComponent(participantId)}/preview${id && `?s=${id}`}` });
    const session = findActingSession(params.get('s'), owner);
    if (!session) return back();
    // A double click or a stale tab must not repeat an action on a new screen.
    if (session.busy || params.get('revision') !== String(session.revision)) { session.notices.push({ text: 'That screen was out of date, so nothing was done. This is the current one.' }); return back(session.id); }
    session.busy = true; session.revision += 1;
    try {
      participantStateCache.delete(slackId);
      session.work = actAs(session, () => performActing(session, params));
      await session.work;
    } catch (error) {
      console.error('Administrator action as participant failed', error);
      session.notices.push({ text: `That did not finish: ${escapeMrkdwn(error.message)}` });
    } finally { session.busy = false; participantStateCache.delete(slackId); }
    return back(session.id);
  }

  let session = findActingSession(url.searchParams.get('s'), owner);
  // Never draw a half-finished screen while an earlier click is still working.
  await session?.work?.catch(() => undefined);
  if (!session) {
    session = startActingSession({ ...owner, slackId });
    await store.recordEvent({ type: 'admin_opened_participant_menu', slackId: `admin:${admin.userId}`, metadata: { participantSlackId: slackId } });
  }
  const thread = await actAs(session, async () => {
    if (!currentView(session)) await showActingHome(session);
    await loadExternalOptions(session);
    return actingThread(session);
  });
  const notices = session.notices.splice(0);
  return sendAdminPage(response, actingPage({
    view: currentView(session).view, nested: session.stack.length > 1, thread: thread?.blocks, canReply: Boolean(thread) && !field(thread.session, 'Completion Reply TS'),
    notices, errors: session.errors, draft: session.draft, name: field(user, 'Name') || field(user, 'Email') || slackId, participantId,
    form: { s: session.id, revision: session.revision, csrf: adminCsrf(admin.userId) }, images: await emojiImages(),
  }), { imageSource: 'https://emoji.slack-edge.com' });
}

async function handleAuthCallback(request, url, response) {
  const state = readSignedToken(config.appSecret, url.searchParams.get('state'));
  const startedElsewhere = state && state.type !== 'auth' && !(state.browser && secureEqual(cookie(request, loginCookie), state.browser));
  if (!state || startedElsewhere || !['auth', 'admin_login', 'website_join'].includes(state.type) || !url.searchParams.get('code')) return send(response, 400, 'This sign-in link is invalid or expired. Return to Waypoint and try again.');
  let token;
  try {
    token = await oauthToken('Hack Club Auth', config.auth.tokenUrl, { grant_type: 'authorization_code', code: url.searchParams.get('code'), redirect_uri: absolute('/auth/callback'), client_id: config.auth.clientId, client_secret: config.auth.clientSecret });
  } catch (error) {
    console.error('Hack Club Auth callback token exchange failed', { reason: error.message });
    return send(response, 502, connectedPage('Hack Club Auth could not connect just now. Return to Slack and try connecting it again.'), { 'Content-Type': 'text/html; charset=utf-8' });
  }
  const account = await providerProfile('Hack Club Auth', config.auth.userInfoUrl, token.access_token);
  const profile = identity(account);
  if (state.type === 'website_join') {
    if (!profile.hackClubId) return send(response, 502, 'Hack Club Auth did not return an account. Please try joining Waypoint again.');
    return send(response, 302, '', { Location: 'https://hackclub.slack.com/app_redirect?channel=C0ASG1GCBA8' });
  }
  if (state.type === 'auth') {
    if (!account.slack_id) return refuseMismatchedAccount(response, 'Hack Club Auth', 'No slack_id claim. Confirm the slack_id scope is enabled on the Auth app and in HACK_CLUB_AUTH_SCOPES.');
    if (account.slack_id !== state.slackId) return refuseMismatchedAccount(response, 'Hack Club Auth', 'Different Slack member.');
    const user = await store.upsertUserFromSlack({ slackId: state.slackId, ...profile });
    await store.updateOnboarding(user.id, 'NEEDS_HACKATIME');
    await store.recordEvent({ type: 'hack_club_auth_connected', slackId: state.slackId });
    await publishHome(state.slackId).catch((error) => console.error('Unable to refresh Slack home after Hack Club Auth', error));
    await refreshSurface(state.slackId).catch((error) => console.error('Unable to refresh open Waypoint view after Hack Club Auth', error));
    return send(response, 200, connectedPage('Hack Club Auth is connected. You can close this window and return to Slack.'), { 'Content-Type': 'text/html; charset=utf-8' });
  }
  if (!profile.email || account.email_verified !== true || !config.admins.has(profile.email.toLowerCase())) return send(response, 403, 'This Hack Club account is not authorized to administer Waypoint.');
  const user = await store.upsertUserFromSlack({ slackId: `admin:${profile.hackClubId}`, ...profile });
  return send(response, 302, '', { Location: state.returnTo || '/admin', 'Set-Cookie': cookieHeader('waypoint_admin', dashboardToken(user.id, profile.email.toLowerCase())) });
}

async function handleHackatimeCallback(url, response) {
  const state = readSignedToken(config.appSecret, url.searchParams.get('state'));
  if (!state || state.type !== 'hackatime' || !url.searchParams.get('code')) return send(response, 400, 'This Hackatime connection link is invalid or expired.');
  const token = await oauthToken('Hackatime', 'https://hackatime.hackclub.com/oauth/token', { grant_type: 'authorization_code', code: url.searchParams.get('code'), redirect_uri: absolute('/hackatime/callback'), client_id: config.hackatime.clientId, client_secret: config.hackatime.clientSecret });
  const user = await store.getUserBySlack(state.slackId);
  if (!user) return send(response, 400, 'Connect Hack Club Auth from Slack before connecting Hackatime.');
  const account = await providerProfile('Hackatime', 'https://hackatime.hackclub.com/api/v1/authenticated/me', token.access_token);
  // Hackatime accounts made without Slack can still match on the email address
  // Hack Club Auth already verified for this member.
  const email = String(field(user, 'Email')).toLowerCase();
  const matches = account.slack_id ? account.slack_id === state.slackId : Boolean(email) && (account.emails || []).some((item) => String(item).toLowerCase() === email);
  if (!matches) return refuseMismatchedAccount(response, 'Hackatime', account.slack_id ? 'Different Slack member.' : 'No Slack ID and no matching email.');
  const updated = await store.upsertUserFromSlack({ slackId: state.slackId, hackatimeToken: token.access_token, hackatimeUserId: account.id });
  await store.updateOnboarding(updated.id, 'NEEDS_LAPSE');
  await store.recordEvent({ type: 'hackatime_connected', slackId: state.slackId });
  await publishHome(state.slackId).catch((error) => console.error('Unable to refresh Slack home after Hackatime', error));
  await refreshSurface(state.slackId).catch((error) => console.error('Unable to refresh open Waypoint view after Hackatime', error));
  return send(response, 200, connectedPage('Hackatime is connected. Return to Slack to name your robot or open Your Waypoint. You can link detected code projects later in Settings.'), { 'Content-Type': 'text/html; charset=utf-8' });
}

// Lapse's approval page keeps its own errors, so say how to try again.
const lapseRetryPage = (response) => send(response, 400, connectedPage(`Lapse did not finish connecting. Return to Slack, run /waypoint, and try again. If Lapse keeps showing an error, <a style="color:#f0b323" href="${config.lapseUrl}">open Lapse</a> and sign out first.`), { 'Content-Type': 'text/html; charset=utf-8' });

async function handleLapseConnect(url, response) {
  const state = readSignedToken(config.appSecret, url.searchParams.get('state'));
  if (!integrationStatus().lapse) return send(response, 400, 'Lapse is not configured.');
  if (!state || state.type !== 'lapse' || !state.nonce) return lapseRetryPage(response);
  // Start the time limit when the link is used, not when the menu was drawn, and
  // give every attempt its own verifier. The separate type cannot be exchanged
  // here for another one, so a link cannot be renewed forever.
  const nonce = crypto.randomBytes(32).toString('base64url');
  const attempt = signedToken(config.appSecret, { type: 'lapse_attempt', slackId: state.slackId, nonce }, 10 * 60);
  const authorizeUrl = new URL(`${config.lapse.apiUrl}/auth/authorize`);
  authorizeUrl.search = new URLSearchParams({
    client_id: config.lapse.clientId,
    redirect_uri: absolute('/lapse/callback'),
    response_type: 'code',
    scope: 'timelapse:read user:read',
    state: attempt,
    code_challenge: crypto.createHash('sha256').update(lapseCodeVerifier(nonce)).digest('base64url'),
    code_challenge_method: 'S256',
  }).toString();
  return send(response, 302, '', { Location: authorizeUrl.toString() });
}

async function handleLapseCallback(url, response) {
  const state = readSignedToken(config.appSecret, url.searchParams.get('state'));
  // 'lapse' covers attempts already under way when this version was deployed.
  if (!state || !['lapse_attempt', 'lapse'].includes(state.type) || !state.nonce || !url.searchParams.get('code')) return lapseRetryPage(response);
  const token = await oauthToken('Lapse', `${config.lapse.apiUrl}/auth/token`, {
    grant_type: 'authorization_code',
    code: url.searchParams.get('code'),
    redirect_uri: absolute('/lapse/callback'),
    client_id: config.lapse.clientId,
    client_secret: config.lapse.clientSecret,
    code_verifier: lapseCodeVerifier(state.nonce),
  });
  const user = await store.getUserBySlack(state.slackId);
  if (!user) return send(response, 400, 'Connect Hack Club Auth from Slack before connecting Lapse.');
  const body = await providerProfile('Lapse', `${config.lapse.apiUrl}/user/myself`, token.access_token);
  const account = body?.data?.user || body?.user || {};
  // Lapse accounts without a Slack ID can match on the Hackatime account that
  // was verified for this member in the previous step.
  const hackatimeId = String(field(user, 'Hackatime User ID'));
  const matches = account.slackId ? account.slackId === state.slackId : Boolean(hackatimeId) && String(account.hackatimeId || '') === hackatimeId;
  if (!matches) return refuseMismatchedAccount(response, 'Lapse', account.slackId ? 'Different Slack member.' : 'No Slack ID and no matching Hackatime account.');
  const updated = await store.upsertUserFromSlack({ slackId: state.slackId, lapseToken: token.access_token });
  await store.updateOnboarding(updated.id, (await store.projectsForUser(updated)).length ? 'COMPLETE' : 'NEEDS_PROJECT');
  await store.recordEvent({ type: 'lapse_connected', slackId: state.slackId });
  await publishHome(state.slackId).catch((error) => console.error('Unable to refresh Slack home after Lapse', error));
  await refreshSurface(state.slackId).catch((error) => console.error('Unable to refresh open Waypoint view after Lapse', error));
  return send(response, 200, connectedPage('Lapse is connected. You can close this window and return to Slack.'), { 'Content-Type': 'text/html; charset=utf-8' });
}

function adminUser(request) {
  const session = readSignedToken(config.appSecret, cookie(request, 'waypoint_admin'));
  // Check the list on every request so removing an administrator is immediate.
  return session?.type === 'admin_session' && session.userId && config.admins.has(session.email) ? session : null;
}

function adminCsrf(userId) { return signedToken(config.appSecret, { type: 'csrf', userId }, 60 * 30); }

function validAdminCsrf(admin, token) {
  const csrf = readSignedToken(config.appSecret, token);
  return Boolean(admin?.userId) && csrf?.type === 'csrf' && csrf.userId === admin.userId;
}

// ROSie messages written by administrators. A double click waits for the first
// delivery instead of posting twice.
const deliveries = new Map();
const newMessageId = () => crypto.randomBytes(16).toString('base64url');

const messagesSources = { imageSource: 'https://emoji.slack-edge.com', connect: true };

// Newest people first, since they are the likeliest to be looked up.
function learnNamesOf(users) {
  learnSlackNames(users.slice().sort((a, b) => String(field(b, 'Joined At')).localeCompare(String(field(a, 'Joined At')))).map((user) => field(user, 'Slack ID')));
}

const participantQuery = (params) => Object.fromEntries(['q', 'onboarding', 'eligibility', 'page'].map((name) => [name, (params.get(name) || '').slice(0, 200)]));

async function renderParticipantsPage(admin, query) {
  const overview = await store.listAdminPeople({ maxAgeMs: 30_000 });
  learnNamesOf(overview.users);
  return adminPage({ overview, csrf: adminCsrf(admin.userId), tab: 'participants', slackNames, query, streamed: true });
}

async function renderMessagesPage(admin, { draft, errors, done, streamed } = {}) {
  const unavailable = (what) => (error) => { console.error(`Unable to load ${what}`, error.message); return null; };
  const [overview, listed, scheduled] = await Promise.all([
    store.listAdminOverview(),
    rosieChannels().catch(unavailable('ROSie channels')),
    scheduledMessages().catch(unavailable('scheduled messages')),
  ]);
  const messages = messagesPage({ csrf: adminCsrf(admin.userId), messageId: newMessageId(), channels: listed?.channels, privateHidden: listed?.privateHidden, scheduled, draft, errors, done });
  return adminPage({ overview, tab: 'messages', messages, streamed });
}

async function sendMessagesPage(response, admin, { status, ...page } = {}) {
  return sendAdminPage(response, await renderMessagesPage(admin, page), { ...messagesSources, status });
}

const messagesDone = (kind, { channel = '', ts = '' } = {}) => `/admin?${new URLSearchParams({ tab: 'messages', done: kind, ...(channel && { channel }), ...(ts && { ts }) })}`;

function readMessagesDone(params) {
  const kind = params.get('done'); const channel = params.get('channel') || ''; const ts = params.get('ts') || '';
  if (!['sent', 'scheduled', 'cancelled'].includes(kind) || !/^[A-Z0-9]*$/.test(channel)) return null;
  return { kind, channel, ts: /^\d+\.\d+$/.test(ts) ? ts : '' };
}

async function handleMessageSend(request, response, admin) {
  const draft = form(await rawBody(request));
  const refuse = (errors, status = 400) => sendMessagesPage(response, admin, { draft, errors, status });
  // Writing can outlast the form's token. Nothing is sent, and nothing is lost.
  if (!validAdminCsrf(admin, draft.csrf)) return refuse(['This page had expired, so nothing was sent. Check the message and send it again.'], 403);
  if (!['send', 'schedule'].includes(draft.mode) || !draft.messageId) return refuse(['Choose Send now or Schedule.']);
  const { errors, message } = buildMessage(draft);
  const time = draft.mode === 'schedule' ? readSendTime(draft) : {};
  if (time.error) errors.push(time.error);
  if (errors.length) return refuse(errors);
  const key = `${admin.userId}:${draft.messageId}`;
  if (!deliveries.has(key)) {
    deliveries.set(key, (async () => {
      const listed = await rosieChannels().catch(() => null);
      if (!listed) return { error: 'Slack did not return ROSie’s channels, so nothing was sent. Try again.' };
      if (!listed.channels.some((channel) => channel.id === draft.channel)) return { error: 'Choose a channel ROSie is in.' };
      try {
        const sent = await deliver({ channel: draft.channel, message, postAt: time.postAt });
        // The message is already out, so a logging failure must not look like a failed send.
        await store.recordEvent({ type: `admin_rosie_message_${time.postAt ? 'scheduled' : 'sent'}`, slackId: `admin:${admin.userId}`, metadata: { ...sent, ...(time.postAt && { postAt: time.postAt }), text: message.text.slice(0, 200) } }).catch((error) => console.error('Unable to log a ROSie message', error));
        return { sent };
      } catch (error) {
        console.error('ROSie message was not delivered', error);
        return { error: deliveryError(error) };
      }
    })());
    setTimeout(() => deliveries.delete(key), 60 * 60_000).unref();
  }
  const result = await deliveries.get(key);
  if (result.error) return refuse([result.error]);
  return send(response, 302, '', { Location: messagesDone(time.postAt ? 'scheduled' : 'sent', result.sent) });
}

async function handleMessageCancel(request, response, admin) {
  const body = form(await rawBody(request));
  if (!validAdminCsrf(admin, body.csrf)) return send(response, 403, 'Forbidden');
  try {
    await cancelScheduled(body.channel, body.id);
  } catch (error) {
    console.error('Unable to cancel a scheduled ROSie message', error);
    return sendMessagesPage(response, admin, { errors: ['Slack did not confirm the cancellation. A message due within about a minute can no longer be cancelled. Check the scheduled list below.'], status: 502 });
  }
  await store.recordEvent({ type: 'admin_rosie_message_cancelled', slackId: `admin:${admin.userId}`, metadata: { channel: body.channel, id: body.id } }).catch((error) => console.error('Unable to log a cancelled ROSie message', error));
  return send(response, 302, '', { Location: messagesDone('cancelled') });
}

// A failed invite is logged and never interrupts what the person was doing.
async function inviteToChannel(channel, slackId) {
  if (!channel) return;
  await slack('conversations.invite', { channel, users: slackId }).catch((error) => {
    if (error.slackError !== 'already_in_channel') console.error(`Unable to add a participant to Waypoint channel ${channel}`, error.message);
  });
}

// Running /waypoint anywhere adds that person to the community and announcements
// channels. Each invite stands alone.
async function joinWaypointChannels(slackId) {
  const channels = new Set([config.slack.communityChannelId, config.slack.announcementsChannelId]);
  await Promise.all([...channels].map((channel) => inviteToChannel(channel, slackId)));
}

// Slack hides a private channel's name in slash commands, so ask for it.
async function commandAllowedIn({ id, name }) {
  if (isWaypointChannel({ id, name })) return true;
  if (name !== 'privategroup') return false;
  const info = await slackGet('conversations.info', { channel: id }).catch((error) => { console.warn('Unable to identify a private channel', error.message); return null; });
  return Boolean(info?.channel?.name) && isWaypointChannel({ id, name: info.channel.name });
}

async function serveStatic(request, response, pathname) {
  let decoded;
  try { decoded = decodeURIComponent(pathname); } catch { return send(response, 400, 'Bad request'); }
  const candidate = path.resolve(staticRoot, `.${decoded === '/' ? '/index.html' : decoded}`);
  if (candidate !== staticRoot && !candidate.startsWith(staticRoot + path.sep)) return send(response, 403, 'Forbidden');
  let target = candidate;
  if (existsSync(target) && (await stat(target)).isDirectory()) target = path.join(target, 'index.html');
  if (!existsSync(target)) return send(response, 404, 'Not found');
  response.writeHead(200, { 'Content-Type': mime[path.extname(target)] || 'application/octet-stream', 'Cache-Control': target.endsWith('.html') ? 'no-cache' : 'public, max-age=31536000, immutable' });
  createReadStream(target).on('error', (error) => { console.error('Static file read failed', error); response.destroy(); }).pipe(response);
}

async function handler(request, response) {
  for (const [name, value] of Object.entries(securityHeaders)) response.setHeader(name, value);
  try {
    // Request targets are attacker-controlled and may not parse. Keep this
    // inside the try block: a rejected handler would stop the whole process.
    if (!URL.canParse(request.url, config.publicUrl)) return send(response, 400, 'Bad request');
    const url = new URL(request.url, config.publicUrl);
    if (request.method === 'GET' && url.pathname === '/healthz') return json(response, 200, { ok: true });
    if (request.method === 'GET' && url.pathname === '/auth/login') {
      if (!integrationStatus().auth || !config.appSecret) return send(response, 503, 'Hack Club Auth is not configured.');
      return startBrowserLogin(response, { type: 'admin_login', returnTo: '/admin' });
    }
    if (request.method === 'GET' && url.pathname === '/join') {
      if (!integrationStatus().auth || !config.appSecret) return send(response, 503, 'Waypoint joining is being configured. Please try again shortly.');
      return startBrowserLogin(response, { type: 'website_join' });
    }
    if (request.method === 'GET' && signInCallbacks.includes(url.pathname) && linkPreview.test(request.headers['user-agent'] || '')) return send(response, 200, connectedPage('Finish signing in from your browser.'), { 'Content-Type': 'text/html; charset=utf-8' });
    // Await route handlers so their failures stay inside this try/catch. Returning
    // their promise directly lets a rejected callback escape Node's HTTP handler
    // and can terminate the process (for example when a downstream integration is
    // temporarily misconfigured).
    if (request.method === 'GET' && url.pathname === '/auth/callback') return await handleAuthCallback(request, url, response).catch(connectionFailed(response, 'Hack Club Auth'));
    if (request.method === 'GET' && url.pathname === '/hackatime/callback') return await handleHackatimeCallback(url, response).catch(connectionFailed(response, 'Hackatime'));
    if (request.method === 'GET' && url.pathname === '/lapse/connect') return await handleLapseConnect(url, response);
    if (request.method === 'GET' && url.pathname === '/lapse/callback') return await handleLapseCallback(url, response).catch(connectionFailed(response, 'Lapse'));
    if (request.method === 'GET' && url.pathname === '/admin') {
      const admin = adminUser(request);
      if (!admin) return send(response, 302, '', { Location: '/auth/login' });
      if (url.searchParams.get('tab') === 'messages') return await streamAdminPage(response, { tab: 'messages', ...messagesSources }, () => renderMessagesPage(admin, { done: readMessagesDone(url.searchParams), streamed: true }));
      const detail = ['project', 'participant', 'session'].some((name) => url.searchParams.get(name));
      if (url.searchParams.get('tab') === 'participants' && !detail) return await streamAdminPage(response, { tab: 'participants', connect: true }, () => renderParticipantsPage(admin, participantQuery(url.searchParams)));
      return await streamAdminPage(response, { tab: url.searchParams.get('tab'), detail }, async () => {
        const overview = await store.listAdminOverview();
        learnNamesOf(overview.users);
        return adminPage({
          overview,
          slackNames,
          csrf: adminCsrf(admin.userId),
          tab: url.searchParams.get('tab'),
          selectedProject: url.searchParams.get('project'),
          selectedParticipant: url.searchParams.get('participant'),
          selectedSession: url.searchParams.get('session'),
          integrations: integrationStatus(),
          streamed: true,
        });
      });
    }
    if (request.method === 'GET' && url.pathname === '/admin/participants/list') {
      if (!adminUser(request)) return send(response, 403, 'Forbidden');
      // Typing and turning pages share one reading, so rows do not shift between pages.
      const { users, projects } = await store.listAdminPeople({ maxAgeMs: 5 * 60_000 });
      learnNamesOf(users);
      return send(response, 200, participantList({ users, projects, slackNames, query: participantQuery(url.searchParams) }), { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
    }
    if (request.method === 'GET' && url.pathname === '/admin/messages/emoji') {
      if (!adminUser(request)) return send(response, 403, 'Forbidden');
      return json(response, 200, { emoji: await searchEmoji(url.searchParams.get('q')) });
    }
    if (request.method === 'POST' && ['/admin/messages', '/admin/messages/preview', '/admin/messages/cancel'].includes(url.pathname)) {
      const admin = adminUser(request);
      if (!admin) return send(response, 403, 'Forbidden');
      if (url.pathname === '/admin/messages') return await handleMessageSend(request, response, admin);
      if (url.pathname === '/admin/messages/cancel') return await handleMessageCancel(request, response, admin);
      return json(response, 200, { html: messagePreview(buildMessage(form(await rawBody(request))), await workspaceEmoji()) });
    }
    if (['GET', 'POST'].includes(request.method) && /^\/admin\/participants\/[^/]+\/preview$/.test(url.pathname)) {
      const admin = adminUser(request);
      if (!admin) return send(response, 302, '', { Location: '/auth/login' });
      return await handleActing(request, response, admin, url);
    }
    if (request.method === 'POST' && /^\/admin\/projects\/[^/]+\/review$/.test(url.pathname)) {
      const admin = adminUser(request);
      const body = form(await rawBody(request));
      if (!validAdminCsrf(admin, body.csrf)) return send(response, 403, 'Forbidden');
      const projectId = decodeURIComponent(url.pathname.split('/')[3]);
      await store.reviewProject(projectId, { approvedSeconds: Number(body.approvedHours) * 3600, feedback: body.feedback, status: body.status, reviewerJustification: body.justification });
      if (body.status === 'Approved') await store.ensureFulfillment(projectId);
      await store.recordEvent({ type: 'admin_review_saved', slackId: `admin:${admin.userId}`, projectId, metadata: { status: body.status, approvedSeconds: Number(body.approvedHours) * 3600 } });
      return send(response, 302, '', { Location: '/admin?tab=review' });
    }
    if (request.method === 'POST' && /^\/admin\/fulfillments\/[^/]+$/.test(url.pathname)) {
      const admin = adminUser(request);
      const body = form(await rawBody(request));
      if (!validAdminCsrf(admin, body.csrf)) return send(response, 403, 'Forbidden');
      await store.updateFulfillment(decodeURIComponent(url.pathname.split('/')[3]), body);
      await store.recordEvent({ type: 'admin_fulfillment_updated', slackId: `admin:${admin.userId}`, metadata: { fulfillmentId: decodeURIComponent(url.pathname.split('/')[3]) } });
      return send(response, 302, '', { Location: '/admin?tab=fulfillment' });
    }
    if (request.method === 'POST' && /^\/admin\/participants\/[^/]+\/action$/.test(url.pathname)) {
      const admin = adminUser(request); const body = form(await rawBody(request));
      if (!validAdminCsrf(admin, body.csrf)) return send(response, 403, 'Forbidden');
      const userId = decodeURIComponent(url.pathname.split('/')[3]);
      if (body.action === 'pause') await store.adminUpdateParticipant(userId, { programStatus: 'Paused by administrator' });
      else if (body.action === 'restore') await store.adminUpdateParticipant(userId, { programStatus: '' });
      else if (body.action === 'reset_hackatime') await store.disconnectProvider(userId, 'hackatime');
      else if (body.action === 'reset_lapse') await store.disconnectProvider(userId, 'lapse');
      else if (body.action === 'note') await store.adminUpdateParticipant(userId, { note: body.note || '' });
      else return send(response, 400, 'Unknown participant action');
      const target = await store.getUser(userId);
      await store.recordEvent({ type: `admin_participant_${body.action}`, slackId: `admin:${admin.userId}`, metadata: { participantSlackId: field(target, 'Slack ID') } });
      return send(response, 302, '', { Location: `/admin?tab=participants&participant=${encodeURIComponent(userId)}` });
    }
    if (request.method === 'POST' && /^\/admin\/projects\/[^/]+\/edit$/.test(url.pathname)) {
      const admin = adminUser(request); const body = form(await rawBody(request));
      if (!validAdminCsrf(admin, body.csrf)) return send(response, 403, 'Forbidden');
      const projectId = decodeURIComponent(url.pathname.split('/')[3]);
      await store.adminUpdateProject(projectId, body);
      await store.recordEvent({ type: 'admin_project_updated', slackId: `admin:${admin.userId}`, projectId, metadata: { fields: ['name', 'repoUrl', 'status', 'pcbStatus', 'chassisStatus', 'softwareStatus'] } });
      return send(response, 302, '', { Location: `/admin?tab=projects&project=${encodeURIComponent(projectId)}` });
    }
    if (request.method === 'POST' && /^\/admin\/projects\/[^/]+\/(archive|refresh)$/.test(url.pathname)) {
      const admin = adminUser(request); const body = form(await rawBody(request));
      if (!validAdminCsrf(admin, body.csrf)) return send(response, 403, 'Forbidden');
      const [, projectId, action] = url.pathname.match(/^\/admin\/projects\/([^/]+)\/(archive|refresh)$/) || [];
      const decoded = decodeURIComponent(projectId);
      const result = action === 'archive' ? await store.adminUpdateProject(decoded, { archive: true }) : await store.adminRefreshProject(decoded);
      await store.recordEvent({ type: `admin_project_${action}`, slackId: `admin:${admin.userId}`, projectId: decoded, metadata: action === 'refresh' ? result : {} });
      return send(response, 302, '', { Location: `/admin?tab=projects&project=${encodeURIComponent(decoded)}` });
    }
    if (request.method === 'POST' && /^\/admin\/sessions\/[^/]+\/(edit|cancel|recover)$/.test(url.pathname)) {
      const admin = adminUser(request); const body = form(await rawBody(request));
      if (!validAdminCsrf(admin, body.csrf)) return send(response, 403, 'Forbidden');
      const [, sessionId, action] = url.pathname.match(/^\/admin\/sessions\/([^/]+)\/(edit|cancel|recover)$/) || [];
      const decoded = decodeURIComponent(sessionId);
      if (action === 'edit') {
        const updated = await store.adminUpdateSession(decoded, body);
        const project = await store.getProject(field(updated, 'Project', [])[0]); const participant = await store.getUser(field(updated, 'Participant', [])[0]);
        if (project && participant) await store.syncHardwareTracking(project, participant);
      } else if (action === 'cancel') {
        const session = await store.getSession(decoded); const project = await store.getProject(field(session, 'Project', [])[0]); const participant = await store.getUser(field(session, 'Participant', [])[0]);
        await store.adminCancelSession(decoded);
        if (project && participant && field(session, 'Slack Channel ID') && field(session, 'Slack Message TS')) await slack('chat.update', { channel: field(session, 'Slack Channel ID'), ts: field(session, 'Slack Message TS'), text: 'Waypoint session cancelled', blocks: publicSessionBlocks({ slackId: field(participant, 'Slack ID'), robotName: field(project, 'Project Name'), focus: field(session, 'Focus'), goal: field(session, 'Goal'), sessionStatus: 'Cancelled', sessionId: session.id }) });
      } else {
        const session = await store.getSession(decoded); const project = await store.getProject(field(session, 'Project', [])[0]); const participant = await store.getUser(field(session, 'Participant', [])[0]);
        if (String(field(session, 'Session Status')).toLowerCase() === 'publish failed') throw new Error('Slack delivery was uncertain; do not automatically create a possible duplicate post.');
        await publishSession(session, participant, project);
      }
      await store.recordEvent({ type: `admin_session_${action}`, slackId: `admin:${admin.userId}`, projectId: field(await store.getSession(decoded), 'Project', [])[0], metadata: { sessionId: decoded } });
      return send(response, 302, '', { Location: `/admin?tab=scraps&session=${encodeURIComponent(decoded)}` });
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
        if (!await commandAllowedIn({ id: payload.channel_id, name: payload.channel_name })) {
          background(joinWaypointChannels(payload.user_id));
          return json(response, 200, { response_type: 'ephemeral', text: 'ROSie only works in an allowed Waypoint channel.' });
        }
        if (!store.isConfigured()) {
          background(joinWaypointChannels(payload.user_id));
          return json(response, 200, { response_type: 'ephemeral', text: 'Waypoint is still being configured. An administrator needs to connect Airtable first.' });
        }
        send(response, 200);
        const onboarding = store.ensureOnboardingUser({ slackId: payload.user_id, name: payload.user_name || '' });
        // Joining #waypoint triggers the welcome event, which also ensures a user
        // record, so wait for this one to avoid creating a duplicate.
        const join = () => joinWaypointChannels(payload.user_id);
        background(onboarding.then(join, join));
        // Open the menu before waiting on Airtable: Slack's trigger expires quickly.
        background(slack('views.open', { trigger_id: payload.trigger_id, view: loadingModal() })
          .then(async (opened) => {
            try { await onboarding; await refreshSurface(payload.user_id, opened.view.id); }
            catch (error) { console.error('Unable to load Waypoint', error); await updateView(opened.view.id, noticeModal({ title: 'ROSie got stuck', text: 'i could not load your Waypoint data right now. please try `/waypoint` again in a moment.' })); }
          })
          .catch((error) => {
            console.error('Unable to open Waypoint', error);
            return sendEphemeral(payload.channel_id, payload.user_id, 'ROSie could not open Your Waypoint. Please try `/waypoint` again.');
          }));
        return;
      }
      if (url.pathname === '/slack/interactions') {
        const body = JSON.parse(form(raw).payload || '{}');
        if (body.type === 'block_suggestion') {
          try {
            return json(response, 200, { options: await suggestionOptions(body) });
          } catch (error) {
            console.error('External select suggestion failed', error);
            const label = body.block_id === 'lapse' ? 'Lapse is unavailable. Reconnect it in Settings, then try again.' : 'Hackatime is unavailable. Reconnect it in Settings, then try again.';
            return json(response, 200, { options: [{ text: { type: 'plain_text', text: label.slice(0, 75), emoji: true }, value: '__provider_unavailable__' }] });
          }
        }
        if (body.type === 'view_submission') {
          if (body.view?.submit?.text === 'Back') {
            json(response, 200, { response_action: 'update', view: loadingModal() });
            background(refreshSurface(body.user.id, body.view.id).catch((error) => {
              console.error('Unable to return to Your Waypoint', error);
              return updateView(body.view.id, noticeModal({ title: 'ROSie got stuck', text: 'i could not load your Waypoint data right now. please try `/waypoint` again in a moment.' }));
            }));
            return;
          }
          const errors = viewErrors(body);
          if (Object.keys(errors).length) return json(response, 200, { response_action: 'errors', errors });
          const attachingLapse = body.view?.callback_id === 'wp_attach_lapse';
          const startingSession = body.view?.callback_id === 'wp_start_session';
          const finishingFromModal = body.view?.callback_id === 'wp_mission_control';
          const processing = ['wp_start_session', 'wp_project_create'].includes(body.view?.callback_id);
          const loading = attachingLapse
            ? loadingModal({ emoji: ':rosie-think:', text: "lemme attach that Lapse recording..." })
            : loadingModal({ emoji: ':waypoint-spin:', text: "saving what you've made..." });
          json(response, 200, attachingLapse || startingSession || finishingFromModal ? { response_action: 'clear' } : processing ? { response_action: 'update', view: loading } : {});
          background(handleView(body).catch(async (error) => {
            console.error('Waypoint view submission failed', error);
            if (!body.view?.id) return;
            if (attachingLapse) {
              const metadata = JSON.parse(body.view.private_metadata || '{}');
              const session = metadata.sessionId ? await store.getSession(metadata.sessionId).catch(() => null) : null;
              const owner = session ? (await completionContext(session).catch(() => ({}))).user : null;
              if (session && activeSessionStatus(session) && field(owner, 'Slack ID') === body.user.id) {
                await store.updateCompletion(session.id, { 'Completion Error': error.message }).catch(() => undefined);
                await renderCompletionWaiting(await store.getSession(session.id), 'I could not attach that Lapse recording just now. Try Attach Lapse again.').catch(console.error);
              }
              return;
            }
            if (startingSession) return;
            await updateView(body.view.id, noticeModal({ title: 'ROSie got stuck', text: 'I could not save that just now. Your existing work is safe; try again.' })).catch(console.error);
          }));
          return;
        }
        json(response, 200, {});
        if (body.type === 'block_actions') background(handleAction(body).catch(async (error) => {
          console.error('Waypoint action failed', error);
          const viewId = body.placeholder?.viewId || (inModal(body) && body.view.id);
          if (viewId) await updateView(viewId, noticeModal({ title: 'ROSie got stuck', text: 'I could not do that just now. Please try again, or open Your Waypoint to recover.' }));
        }));
        return;
      }
      const body = JSON.parse(raw);
      if (body.type === 'url_verification') return json(response, 200, { challenge: body.challenge });
      json(response, 200, {});
      const event = body.event;
      if (event?.type === 'app_home_opened' && event.tab !== 'messages') background(publishHome(event.user).catch((error) => console.error('Unable to refresh App Home', error)));
      // ROSie starts every build thread, so replies under anyone else's message
      // need no lookup and are never inspected.
      const bot = body.authorizations?.find((item) => item.is_bot)?.user_id;
      const elsewhere = bot && event?.parent_user_id && event.parent_user_id !== bot;
      if (event?.type === 'message' && ['channel', 'group'].includes(event.channel_type) && !elsewhere) background(handleThreadMessage(event).catch((error) => console.error('Waypoint completion thread message failed', error)));
      if (event?.type === 'member_joined_channel') background(welcomeToWaypoint(event).catch((error) => console.error('Waypoint channel welcome failed', error)));
      return;
    }
    if (request.method === 'POST' && url.pathname === '/webhooks/fillout') {
      if (!config.filloutWebhookSecret || !secureEqual(request.headers['x-waypoint-webhook-secret'] || '', config.filloutWebhookSecret)) return send(response, 401, 'Unauthorized');
      const event = JSON.parse(await rawBody(request));
      await store.recordEvent({ type: 'fillout_submission_received', metadata: { id: event.submissionId || event.id || '', receivedKeys: Object.keys(event) } });
      return json(response, 202, { ok: true });
    }
    if (request.method === 'GET' || request.method === 'HEAD') return await serveStatic(request, response, url.pathname);
    return send(response, 405, 'Method not allowed');
  } catch (error) {
    console.error(error);
    if (response.headersSent) return response.destroy();
    if (error instanceof RequestError) return send(response, error.status, error.message, { Connection: 'close' });
    return json(response, 500, { error: 'Internal server error', detail: process.env.NODE_ENV === 'development' ? error.message : undefined });
  }
}

const server = http.createServer(handler);
// Keep idle connections open longer than the proxy does. Closing first makes the
// proxy send a request down a dead connection, which people see as a random 502.
server.keepAliveTimeout = 75_000;
server.headersTimeout = 80_000;
server.listen(config.port, () => console.log(`Waypoint listening on ${config.port}`));

process.on('unhandledRejection', (error) => console.error('Unhandled rejection', error));

// On a deployment, stop taking requests but finish what people already started.
let stopping = false;
async function shutdown() {
  if (stopping) return;
  stopping = true;
  console.log('Waypoint is stopping');
  setTimeout(() => process.exit(0), 25_000).unref();
  const closed = new Promise((resolve) => { server.close(resolve); });
  // The proxy keeps finished connections open for reuse; keep closing them.
  setInterval(() => server.closeIdleConnections(), 250).unref();
  server.closeIdleConnections();
  await closed;
  while (pendingWork.size) await Promise.all(pendingWork);
  process.exit(0);
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
