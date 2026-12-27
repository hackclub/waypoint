import { config } from '../config.mjs';
import { dialogue, pick, pickDialogue, rosieCopy } from './copy.mjs';
import { emoji, withEmoji } from './emoji.mjs';
import { capturePrivateSlackCall } from './impersonation.mjs';

const slackApi = 'https://slack.com/api';
const limit = (text, max = 3000) => String(text || '').slice(0, max);
export const escapeMrkdwn = (text) => limit(String(text || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/@(channel|here|everyone)/gi, '@\u200b$1'));
const plain = (text, max = 150) => ({ type: 'plain_text', text: limit(text, max), emoji: true });
const markdown = (text) => ({ type: 'mrkdwn', text: limit(text) });
export const header = (text) => ({ type: 'header', text: plain(text) });
export const section = (text, accessory) => ({ type: 'section', text: markdown(text), ...(accessory && { accessory }) });
export const fields = (items) => ({ type: 'section', fields: items.map((item) => markdown(item)) });
export const context = (items) => ({ type: 'context', elements: items.map((item) => plain(item, 300)) });
export const divider = () => ({ type: 'divider' });
export const confirm = ({ title, text, confirm: approve, deny, style = 'danger' }) => ({ title: plain(title, 100), text: markdown(text), confirm: plain(approve, 30), deny: plain(deny, 30), style });
export const button = (text, action_id, value, style, confirmation) => ({ type: 'button', text: plain(text, 75), action_id, ...(value !== undefined && { value: String(value) }), ...(style && { style }), ...(confirmation && { confirm: confirmation }) });
export const linkButton = (text, action_id, url, style) => ({ type: 'button', text: plain(text, 75), action_id, url, ...(style && { style }) });
export const overflow = (action_id, options) => ({ type: 'overflow', action_id, options: options.slice(0, 5).map(({ text, value, url }) => ({ text: plain(text, 75), value: String(value), ...(url && { url }) })) });
export const actions = (elements) => ({ type: 'actions', elements: elements.filter(Boolean).slice(0, 5) });
const input = ({ id, label, hint, optional = false, element }) => ({ type: 'input', block_id: id, label: plain(label), ...(hint && { hint: plain(hint, 2000) }), ...(optional && { optional: true }), element });
// The native close control always exits the private menu; in-product buttons
// always say exactly where they navigate back to.
const modal = ({ callback_id, title, blocks, submit, metadata = {}, close = 'Close menu' }) => ({ type: 'modal', callback_id, private_metadata: JSON.stringify(metadata), title: plain(title, 24), close: plain(close, 24), ...(submit && { submit: plain(submit, 24) }), blocks });
const titleCase = (value) => String(value || 'work').replace(/^./, (letter) => letter.toUpperCase());
export const duration = (seconds) => { const minutes = Math.max(0, Math.round(Number(seconds || 0) / 60)); return minutes === 0 ? '0h' : `${Math.floor(minutes / 60)}h ${minutes % 60}m`; };

// `slackError` is present only when Slack itself answered with a refusal.
function slackFailure(method, result, response) {
  return Object.assign(new Error(`Slack ${method}: ${result.error || response.status}`), { slackError: result.error || String(response.status), slackDetails: result.response_metadata?.messages });
}

async function callSlack(method, url, options = {}) {
  if (!config.slack.botToken) throw new Error('SLACK_BOT_TOKEN is not configured');
  for (let attempt = 1; ; attempt += 1) {
    const response = await fetch(url, { ...options, headers: { Authorization: `Bearer ${config.slack.botToken}`, ...options.headers }, signal: AbortSignal.timeout(15_000) });
    const result = await response.json().catch(() => null);
    if (result?.ok) return result;
    // A rate-limited call did nothing, so repeating it cannot post twice.
    if (response.status === 429 && attempt < 3) {
      const seconds = Number(response.headers.get('retry-after') ?? 1);
      await new Promise((resolve) => { setTimeout(resolve, (Number.isFinite(seconds) ? Math.min(seconds, 30) : 1) * 1000); });
      continue;
    }
    // Without a readable answer the call may still have worked, so this must not
    // look like a refusal from Slack.
    if (!result) throw new Error(`No readable answer from Slack for ${method} (HTTP ${response.status})`);
    throw slackFailure(method, result, response);
  }
}

export async function slack(method, body) {
  const captured = capturePrivateSlackCall(method, body);
  if (captured) return captured;
  return callSlack(method, `${slackApi}/${method}`, { method: 'POST', headers: { 'Content-Type': 'application/json; charset=utf-8' }, body: JSON.stringify(body) });
}

// Changes an open menu. People close menus while ROSie is still working, and
// Slack then answers not_found; there is nothing left to update.
export async function updateView(viewId, view) {
  try { return await slack('views.update', { view_id: viewId, view }); } catch (error) {
    if (error.slackError === 'not_found') return null;
    throw error;
  }
}

export async function slackGet(method, params = {}) {
  const url = new URL(`${slackApi}/${method}`);
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== '') url.searchParams.set(key, String(value));
  }
  return callSlack(method, url);
}

// Image URLs for the workspace's custom emoji, used only by the admin pages.
// Waypoint's own names are always present; the URL is '' when Slack cannot supply
// it (for example before the app is reinstalled with emoji:read), so callers can
// show the name.
const emojiHost = 'https://emoji.slack-edge.com';
let emojiCache = { images: null, expires: 0 };
const waypointEmoji = [...new Set(Object.values(emoji).map((code) => code.slice(1, -1)))];
export async function workspaceEmoji() {
  if (emojiCache.images && emojiCache.expires > Date.now()) return emojiCache.images;
  let listed = {};
  let ttl = 60 * 60_000;
  let timer;
  try {
    const timeout = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('Slack emoji.list timed out')), 5000); });
    listed = (await Promise.race([slackGet('emoji.list'), timeout])).emoji || {};
  } catch (error) {
    console.error('Unable to load Slack emoji for the admin preview', error.message);
    ttl = 60_000;
  } finally { clearTimeout(timer); }
  const resolve = (name, depth = 0) => {
    const entry = Object.hasOwn(listed, name) ? String(listed[name]) : '';
    if (entry.startsWith('alias:')) return depth < 5 ? resolve(entry.slice(6), depth + 1) : '';
    return entry.startsWith(`${emojiHost}/`) ? entry : '';
  };
  const images = Object.fromEntries([...waypointEmoji, ...Object.keys(listed)].map((name) => [name, resolve(name)]));
  emojiCache = { images, expires: Date.now() + ttl };
  return images;
}

export async function emojiImages() {
  const images = await workspaceEmoji();
  return Object.fromEntries(waypointEmoji.map((name) => [name, images[name]]));
}

export async function searchEmoji(query, max = 60) {
  const images = await workspaceEmoji();
  const wanted = String(query || '').toLowerCase().replaceAll(':', '').trim();
  const names = wanted
    ? Object.keys(images).filter((name) => name.includes(wanted)).sort((a, b) => b.startsWith(wanted) - a.startsWith(wanted) || a.localeCompare(b))
    : waypointEmoji;
  return names.slice(0, max).map((name) => ({ name, url: images[name] }));
}

export function isWaypointChannel(channel) {
  const id = typeof channel === 'object' ? channel?.id : '';
  if (id && (id === config.slack.communityChannelId || config.slack.allowedChannelIds.has(id))) return true;
  const name = typeof channel === 'string' ? channel : channel?.name || channel?.channel_name || '';
  // The fallback channel receives builds too, so ROSie must answer there. It is
  // usually configured by name; Slack channel names are unique in a workspace.
  const fallback = config.slack.fallbackCommunityChannel.replace(/^#/, '');
  if (fallback && (id === fallback || name === fallback)) return true;
  if (config.slack.allowedChannelIds.size || config.slack.communityChannelId) return false;
  return String(name).toLowerCase().includes('waypoint');
}

export function loadingModal(entry = pickDialogue(dialogue.loadingRobot)) {
  return modal({ callback_id: 'wp_loading', title: 'Your Waypoint', blocks: [header('ROSie is looking!'), section(escapeMrkdwn(withEmoji(entry))) ] });
}

// Lapse can fail on its own approval page, where Waypoint never hears about it.
// Once someone has tried to connect, offer the way to a clean Lapse sign-in.
const lapseRetryBlocks = (connect) => [
  divider(),
  section(`*did Lapse show an error?*\nopen Lapse, choose Sign out in its settings, then come back and press ${connect}. Lapse will sign you in again.`),
  actions([linkButton('Open Lapse to sign out', 'wp_open_lapse_sign_out', config.lapseUrl)]),
];

export function onboardingModal(state, { connectUrls = {}, guidesUrl = '', lapseTried = false } = {}) {
  if (state.stage === 'NEW') {
    const entry = pickDialogue(dialogue.welcome);
    return modal({ callback_id: 'wp_onboarding', title: 'Welcome to Waypoint', blocks: [header('haii!!'), section(withEmoji(entry)), actions([button("Let's build a robot!", 'wp_begin_onboarding', undefined, 'primary'), guidesUrl && linkButton('Build guides', 'wp_open_guides', guidesUrl)])] });
  }
  const screens = {
    NEEDS_AUTH: ['1 of 4', "first, let's meet!", emoji.rosie + " connect your Hack Club account so i know who i'm building with.", 'Connect Hack Club', connectUrls.auth],
    NEEDS_HACKATIME: ['2 of 4', "let's get your code tracked!", emoji.software + " you don't need to have written any code yet. we'll link your projects later.", 'Connect Hackatime', connectUrls.hackatime],
    NEEDS_LAPSE: ['3 of 4', 'robots need more than code!', emoji.explain + " we'll use Lapse to record your PCB and chassis work.", 'Connect Lapse', connectUrls.lapse],
    NEEDS_PROJECT: ['4 of 4', 'every robot needs a name!', emoji.question + ' what should we call yours?', 'Name my robot', ''],
  };
  const [step, title, body, label, url] = screens[state.stage] || screens.NEEDS_AUTH;
  const action = url ? linkButton(label, `wp_open_${state.stage.toLowerCase()}`, url, 'primary') : button(label, 'wp_create_project', undefined, 'primary');
  return modal({ callback_id: 'wp_onboarding', title: 'Waypoint setup', blocks: [context([step]), header(title), section(body), actions([action]), ...(state.stage === 'NEEDS_LAPSE' && lapseTried ? lapseRetryBlocks('Connect Lapse') : [])] });
}

export function onboardingBlocks({ authConnected, hackatimeConnected, lapseConnected, hasProject }) {
  return onboardingModal({ stage: !authConnected ? 'NEEDS_AUTH' : !hackatimeConnected ? 'NEEDS_HACKATIME' : !lapseConnected ? 'NEEDS_LAPSE' : !hasProject ? 'NEEDS_PROJECT' : 'READY_TO_BUILD' }).blocks;
}

function recommendation(project) {
  const fields = project?.fields || {};
  const review = String(fields.Status || fields['Review Status'] || '').toLowerCase();
  if (review.includes('changes')) return fields['Reviewer Feedback'] ? `*feedback from review*\n${escapeMrkdwn(fields['Reviewer Feedback'])}` : 'there are changes to make before review. keep building and ask if anything is unclear.';
  if (review.includes('review') || review.includes('submitted')) return 'your robot is with the reviewers right now. you can keep refining it if you spot something to improve.';
  if (Number(fields['Tracked Seconds'] || 0) === 0) return "start with the PCB so you've got something to build your chassis and code around.";
  if (Number(fields['PCB Seconds'] || 0) === 0) return 'the PCB is a good next step; its dimensions, mounting points, and connectors guide the rest of the robot.';
  if (Number(fields['Chassis Seconds'] || 0) === 0 && Number(fields['Hackatime Seconds'] || 0) === 0) return 'time to give those electronics a home; or teach them how to do things!';
  return 'keep following the little questions your robot gives you. chassis and firmware can grow together now.';
}
const cancelBuildConfirm = () => confirm({ title: 'Cancel this build?', text: "Your recorded Hackatime and Lapse work won't be deleted.", confirm: 'Cancel build', deny: 'Keep building' });

const focusTitle = (focus) => focus === 'software' ? 'Firmware' : titleCase(focus);
const stageDefinitions = [
  { focus: 'pcb', number: '01', title: 'PCB', description: 'Design the control board.' },
  { focus: 'chassis', number: '02', title: 'Chassis', description: 'Design the body of your robot.' },
  { focus: 'software', number: '03', title: 'Firmware', description: 'Build your starter ROS 2 package.' },
];

function stageProgression(state) {
  return state.stageProgression || { started: {}, available: { pcb: true, chassis: false, software: false }, recommended: 'pcb' };
}

function dashboardGreeting({ firstName, robotName, progression }) {
  if (!progression.started?.pcb) return `haii ${firstName}!! let's give ${robotName} a little brain!`;
  if (!progression.started?.chassis) return `hey ${firstName}! ready to give ${robotName} a body?`;
  if (!progression.started?.software) return `let's bring ${robotName} to life :3`;
  return `hey ${firstName}! what are we making today?`;
}

export function missionControlModal(state, { guidesUrl = '', npsUrl = '' } = {}) {
  return waypointDashboard(state, { guideUrls: { all: guidesUrl }, npsUrl });
  const project = state.project?.fields || {}; const firstName = String(state.user?.fields?.Name || 'builder').trim().split(/\s+/)[0] || 'builder'; const active = state.activeSession;
  const blocks = [header(`hi ${escapeMrkdwn(firstName)}!`), section(escapeMrkdwn(pick(rosieCopy.returning))), divider(), section(`*${escapeMrkdwn(project['Project Name'] || 'your robot')}*`), fields([`*total tracked work*\n${duration(project['Tracked Seconds'])}`]), section(recommendation(state.project)), divider()];
  if (active) {
    const session = active.fields; blocks.push(header("you're building!"), section(`*${titleCase(session.Focus)}*\n${escapeMrkdwn(session.Goal || 'your saved build goal')}`));
    if (session['Slack Channel ID'] && session['Slack Message TS']) blocks.push(actions([active.permalink && linkButton('Open build thread', 'wp_open_session_thread', active.permalink, 'primary'), button('Finish building', 'wp_finish_session', active.id), button('Cancel build', 'wp_confirm_cancel', active.id, 'danger', cancelBuildConfirm())]));
    else blocks.push(section('I could not find the public build post for this session. your work is safe.'), actions([button('Recover public post', 'wp_recover_session', active.id, 'primary'), button('Cancel build', 'wp_confirm_cancel', active.id, 'danger', cancelBuildConfirm())]));
  } else blocks.push(actions([button('Start building', 'wp_open_start', undefined, 'primary')]));
  blocks.push(actions([button('Progress', 'wp_status'), button('Settings', 'wp_settings'), overflow('wp_more', [{ text: 'Build guides', value: 'guides' }, { text: 'Prepare submission', value: 'submission' }, { text: 'Feedback', value: 'feedback' }, { text: 'Help', value: 'help' }])]));
  if (!guidesUrl && !npsUrl) blocks.push(context(['need a hand? ask in the Waypoint channel — ROSie and the community are around.']));
  return modal({ callback_id: 'wp_mission_control', title: 'Waypoint', blocks });
}

// The participant's main surface deliberately exposes the three kinds of
// building directly. Generic category selection is retained for App Home.
export function waypointDashboard(state, options = {}) {
  return redesignedDashboard(state, options);
}

function legacyWaypointDashboard(state, { guideUrls = {} } = {}) {
  const project = state.project?.fields || {};
  const firstName = String(state.user?.fields?.Name || 'builder').trim().split(/\s+/)[0] || 'builder';
  const active = state.activeSession;
  const hello = pickDialogue(dialogue.returning);
  const blocks = [header('Your Waypoint'), section(`hi ${escapeMrkdwn(firstName)}! ${escapeMrkdwn(hello.text)}`), section(`*${escapeMrkdwn(project['Project Name'] || 'your robot')}*\n*Time spent building:* ${duration(project['Tracked Seconds'])}`)];
  if (active) {
    const session = active.fields;
    blocks.push(section(`*Current build: ${titleCase(session.Focus)}*\n${escapeMrkdwn(session.Goal || 'your saved build goal')}`));
    if (session['Slack Channel ID'] && session['Slack Message TS']) blocks.push(actions([active.permalink && linkButton('My build thread', 'wp_open_session_thread', active.permalink, 'primary'), button('Finish building', 'wp_finish_session', active.id), button('Cancel session', 'wp_confirm_cancel', active.id, 'danger', cancelBuildConfirm())]));
    else blocks.push(section(`${emoji.explain} I couldn't find the public build thread, but your work is safe.`), actions([button('Restore build thread', 'wp_recover_session', active.id, 'primary'), button('Cancel session', 'wp_confirm_cancel', active.id, 'danger', cancelBuildConfirm())]));
  } else {
    blocks.push(context(['Choose the part of your robot you want to work on.']));
    const categories = [['PCB', "Design your robot's electronics.", 'pcb', 'PCB guide'], ['Chassis', 'Give your electronics a home.', 'chassis', 'Chassis guide'], ['Firmware', 'Build the starter ROS 2 package.', 'software', 'ROS 2 guide']];
    for (const [name, body, focus, guideLabel] of categories) {
      const guide = guideUrls[focus];
      blocks.push(section(`*${name}*\n${body}${guide ? ` · <${guide}|${guideLabel}>` : ''}`, button(`Build ${name}`, `wp_build_${focus}`, undefined, focus === 'pcb' ? 'primary' : undefined)));
    }
  }
  blocks.push(actions([button('My progress', 'wp_status'), button('Settings', 'wp_settings'), overflow('wp_more', [{ text: 'Build guides', value: 'guides' }, { text: 'Ship my robot', value: 'submission' }, { text: 'Feedback', value: 'feedback' }, { text: 'Help', value: 'help' }])]));
  return modal({ callback_id: 'wp_mission_control', title: 'Your Waypoint', blocks });
}

function redesignedDashboard(state, { guideUrls = {}, npsUrl = '' } = {}) {
  const project = state.project?.fields || {};
  const firstName = String(state.user?.fields?.Name || 'builder').trim().split(/\s+/)[0] || 'builder';
  const active = state.activeSession;
  const progression = stageProgression(state);
  const robotName = escapeMrkdwn(project['Project Name'] || 'your robot');
  const blocks = [
    section(`${emoji.pulse} ${escapeMrkdwn(dashboardGreeting({ firstName, robotName: project['Project Name'] || 'your robot', progression }))}`),
    section(`*${robotName}*  ·  ${duration(project['Tracked Seconds'])} tracked`),
  ];
  if (active) {
    const session = active.fields;
    blocks.push(divider(), section(`*Current ${focusTitle(String(session.Focus).toLowerCase())} build*\n${escapeMrkdwn(session.Goal || 'your saved build goal')}`));
    if (session['Slack Channel ID'] && session['Slack Message TS']) {
      blocks.push(actions([active.permalink && linkButton('Open build thread', 'wp_open_session_thread', active.permalink), button('Cancel build', 'wp_confirm_cancel', active.id, 'danger', cancelBuildConfirm())]));
    } else {
      blocks.push(section(`${emoji.explain} i couldn't find the public build thread, but your work is safe.`), actions([button('Restore build thread', 'wp_recover_session', active.id, 'primary'), button('Cancel build', 'wp_confirm_cancel', active.id, 'danger', cancelBuildConfirm())]));
    }
  } else {
    blocks.push(divider());
    for (const stage of stageDefinitions) {
      const available = Boolean(progression.available?.[stage.focus]);
      if (!available) {
        blocks.push(section(`*${stage.number} ${stage.title}*\n${stage.description}`));
        continue;
      }
      const label = progression.started?.[stage.focus] ? `Continue ${stage.title}` : `Start ${stage.title}`;
      blocks.push(section(`*${stage.number} ${stage.title}*\n${stage.description}`, button(label, `wp_build_${stage.focus}`, undefined, progression.recommended === stage.focus ? 'primary' : undefined)));
    }
  }
  blocks.push(divider(), actions([button('My progress', 'wp_status'), button('Settings', 'wp_settings')]), actions([guideUrls.all && linkButton('Build guides', 'wp_open_guides', guideUrls.all), button('Submit robot', 'wp_open_submission'), npsUrl && linkButton('Share feedback', 'wp_open_nps', npsUrl)]));
  return modal({ callback_id: 'wp_mission_control', title: 'Your Waypoint', submit: active?.fields?.['Slack Channel ID'] && active?.fields?.['Slack Message TS'] ? 'Finish building' : undefined, blocks });
}

// App Home is a compact launch surface, not a copied modal. It deliberately
// keeps the next action visible while /waypoint remains the full dashboard.
export function appHomeBlocks(state) {
  if (!['READY_TO_BUILD', 'ACTIVE_SESSION'].includes(state.stage)) {
    return [header('ROSie’s Waypoint'), section('Open your private Waypoint setup, or run /waypoint in a Waypoint channel.'), actions([button('Open setup', 'wp_open_home', undefined, 'primary')])];
  }
  const project = state.project?.fields || {};
  const active = state.activeSession?.fields;
  const next = stageDefinitions.find((stage) => stage.focus === stageProgression(state).recommended) || stageDefinitions[0];
  const summary = active ? `Building ${focusTitle(String(active.Focus).toLowerCase())}: ${escapeMrkdwn(active.Goal || 'saved build goal')}` : `${next.number} ${next.title} — ${next.description}`;
  const blocks = [header('ROSie’s Waypoint'), section(`*${escapeMrkdwn(project['Project Name'] || 'your robot')}*\n${summary}`), fields([`*total tracked work*\n${duration(project['Tracked Seconds'])}`])];
  blocks.push(active
    ? actions([state.activeSession.permalink && linkButton('Open build thread', 'wp_open_session_thread', state.activeSession.permalink, 'primary'), button('Finish building', 'wp_finish_session', state.activeSession.id), button('Open Your Waypoint', 'wp_open_home')])
    : actions([button('Open Your Waypoint', 'wp_open_home', undefined, 'primary'), button('Progress', 'wp_status')]));
  blocks.push(context(['run /waypoint anytime in a Waypoint channel for the same private build flow.']));
  return blocks;
}

const workOptions = [['PCB design', 'Design the electronics for your robot.', 'pcb'], ['Chassis design', 'Build the structure around your PCB.', 'chassis'], ['Firmware', 'Bring your robot to life with ROS 2.', 'software']];
export function startSessionModal({ defaultFocus = 'pcb', goal = '' } = {}) {
  // Kept as a compatibility export for older callers. Participants never make
  // a redundant category selection here; the dashboard already made it.
  return categoryStartModal(defaultFocus, { goal });
}

function legacyCategoryStartModal(focus, { guideUrl = '' } = {}) {
  const details = {
    pcb: { title: 'PCB', entry: pickDialogue(dialogue.pcb), tracking: 'Record with Lapse, then attach the recording when you finish.', guide: 'PCB guide' },
    chassis: { title: 'Chassis', entry: pickDialogue(dialogue.chassis), tracking: 'Record with Lapse, then attach the recording when you finish.', guide: 'Chassis guide' },
    software: { title: 'Firmware', entry: pickDialogue(dialogue.software), tracking: 'Keep Hackatime running while you code. Work outside this build session still counts.', guide: 'ROS 2 guide' },
  }[focus] || { title: 'Build', entry: pickDialogue(dialogue.pcb), tracking: '', guide: 'Build guide' };
  return modal({ callback_id: 'wp_start_session', title: `Build ${details.title}`, submit: 'Start building', metadata: { fixedFocus: focus }, blocks: [header(`Build ${details.title}`), section(withEmoji(details.entry)), input({ id: 'goal', label: "what's the plan?", hint: 'A short meaningful goal. Your goal and written completion update will be public.', element: { type: 'plain_text_input', action_id: 'value', max_length: 300 } }), context([details.tracking]), ...(guideUrl ? [actions([linkButton(details.guide, 'wp_open_guide', guideUrl)])] : [])] });
}

export function categoryStartModal(focus, { guideUrl = '', goal = '' } = {}) {
  const details = {
    pcb: { title: 'PCB', entry: pickDialogue(dialogue.pcb), placeholder: 'e.g. design the motor driver circuit', tracking: "record your work with Lapse. i'll ask for the recording when you're done.", guide: 'PCB guide' },
    chassis: { title: 'chassis', entry: pickDialogue(dialogue.chassis), placeholder: 'e.g. design the PCB mounting points', tracking: "record your work with Lapse. i'll ask for the recording when you're done.", guide: 'Chassis guide' },
    software: { title: 'firmware', entry: pickDialogue(dialogue.software), placeholder: 'e.g. create the ROS 2 motor control node', tracking: 'keep Hackatime running while you code. all work in your linked projects counts.', guide: 'ROS 2 guide' },
  }[focus] || { title: 'build', entry: pickDialogue(dialogue.pcb), placeholder: 'what would you like to make?', tracking: '', guide: 'Build guide' };
  const title = focus === 'pcb' ? 'Build your PCB' : focus === 'chassis' ? 'Build your chassis' : 'Build your firmware';
  const links = [guideUrl && linkButton(details.guide, 'wp_open_guide', guideUrl)];
  if (['pcb', 'chassis'].includes(focus)) links.unshift(linkButton('Start recording', 'wp_open_lapse', config.lapseRecordingUrl));
  else links.unshift(linkButton('Open Hackatime', 'wp_open_hackatime', 'https://hackatime.hackclub.com'));
  return modal({ callback_id: 'wp_start_session', title, close: 'Back', submit: 'Start building', metadata: { fixedFocus: focus }, blocks: [section(withEmoji(details.entry)), input({ id: 'goal', label: 'what are you working on today?', hint: 'Your goal and finished build update will be shared in #waypoint.', element: { type: 'plain_text_input', action_id: 'value', multiline: true, initial_value: goal, placeholder: plain(details.placeholder), max_length: 300 } }), context([details.tracking]), actions(links)] });
}

export function sessionModal({ session, prompt, initial = {}, error = '', lapseTimelapses = undefined }) {
  const focus = String(session.fields.Focus || 'work').toLowerCase(); const hardware = ['pcb', 'chassis'].includes(focus);
  const cachedLapseOptions = Array.isArray(lapseTimelapses) ? lapseTimelapses.slice(0, 100).map((item) => ({ text: plain(`${item.name || 'Untitled Lapse'} · ${Math.round(Number(item.duration || 0) / 60)}m · ${String(item.visibility || 'UNLISTED').toLowerCase()}`, 75), value: item.id })) : [];
  const lapseElement = cachedLapseOptions.length || Array.isArray(lapseTimelapses)
    ? { type: 'static_select', action_id: 'value', placeholder: plain('Choose your Lapse recording'), options: cachedLapseOptions.length ? cachedLapseOptions : [{ text: plain('No published Lapse recordings yet'), value: '__no_lapse_recording__' }], ...(initial.lapse && { initial_option: { text: plain(initial.lapseLabel || 'Selected Lapse'), value: initial.lapse } }) }
    : { type: 'external_select', action_id: 'value', min_query_length: 0, placeholder: plain('Search your Lapse recordings'), ...(initial.lapse && { initial_option: { text: plain(initial.lapseLabel || 'Selected Lapse'), value: initial.lapse } }) };
  const evidence = hardware ? [input({ id: 'lapse', label: 'attach the Lapse recording', hint: 'Private for review. Published public or unlisted recordings can be chosen while their video finishes processing.', element: lapseElement }), context(['Nothing listed? finish and publish your recording in Lapse, then search again.']), actions([linkButton('Start recording', 'wp_open_lapse', config.lapseRecordingUrl)])] : [input({ id: 'evidence', label: 'private evidence link', hint: 'Optional commit, screenshot, or demo link. It will not be posted publicly.', optional: true, element: { type: 'url_text_input', action_id: 'value', placeholder: plain('https://…'), ...(initial.evidence && { initial_value: initial.evidence }) } })];
  return modal({ callback_id: 'wp_session_finish', title: 'Finish building', submit: 'Save update', metadata: { sessionId: session.id, prompt }, blocks: [header('gimme the scraps!!'), section(`*${focusTitle(focus)}*\n*original goal:* ${escapeMrkdwn(session.fields.Goal || 'your saved build goal')}`), ...(error ? [section(`*ROSie got stuck*\n${escapeMrkdwn(error)}`)] : []), input({ id: 'progress', label: prompt.label, hint: `${prompt.hint} This written update will be public.`, element: { type: 'plain_text_input', action_id: 'value', multiline: true, initial_value: initial.progress || '', max_length: 1000 } }), ...evidence] });
}

// Completion belongs beside the work itself. The participant's normal Slack
// reply is the public update; ROSie only owns this prompt and its later edit.
export function threadCompletionBlocks({ focus, question, sessionId = '', hasUpdate = false, hasLapse = false, error = '' }) {
  const hardware = ['pcb', 'chassis'].includes(String(focus).toLowerCase());
  const blocks = [section(withEmoji(question))];
  if (error) blocks.push(section(`*Couldn't finish saving yet*\n${escapeMrkdwn(error)}`));
  if (hardware) {
    const next = hasUpdate && !hasLapse
      ? 'Your update is saved. Attach your private Lapse recording to finish this build.'
      : hasLapse && !hasUpdate
        ? 'Your Lapse recording is attached privately. Reply to this thread with your update to finish this build.'
        : 'Reply to this thread with your update to finish this build. Attach your Lapse recording privately too; either can come first.';
    blocks.push(context([next]));
    if (!hasLapse) blocks.push(actions([button('Attach Lapse', 'wp_attach_lapse', sessionId, 'primary')]));
  } else {
    blocks.push(context(['Reply to this thread with your update to finish this build. Your full linked Hackatime total will refresh after you reply.']));
  }
  return blocks;
}

export function threadLoadingBlocks(entry) {
  return [section(withEmoji(entry))];
}

export function threadCompletionSavedBlocks({ focus, trackingError = '' }) {
  const status = trackingError
    ? 'your build update is saved. I could not refresh tracked hours just now; try Refresh hours later.'
    : focus === 'software'
      ? 'your build update is saved and your linked Hackatime total is refreshed.'
      : 'your build update and private Lapse evidence are saved.';
  return [section(`${emoji.completion} ${status}`)];
}

export function lapseAttachmentModal({ session, lapseTimelapses = [] }) {
  const options = lapseTimelapses.slice(0, 100).map((item) => ({
    text: plain(`${item.name || 'Untitled Lapse'} · ${Math.round(Number(item.duration || 0) / 60)}m · ${String(item.visibility || 'UNLISTED').toLowerCase()}`, 75),
    value: item.id,
  }));
  return modal({
    callback_id: 'wp_attach_lapse', title: 'Attach Lapse', submit: 'Attach recording', metadata: { sessionId: session.id },
    blocks: [
      input({ id: 'lapse', label: 'Lapse recording', hint: 'Private for review. It will not be posted in this thread.', element: { type: 'static_select', action_id: 'value', placeholder: plain('Choose your Lapse recording'), options: options.length ? options : [{ text: plain('No published Lapse recordings yet'), value: '__no_lapse_recording__' }] } }),
      context(['Published public and unlisted recordings can be used while processing finishes.']),
    ],
  });
}

export function projectModal(project) {
  const fields = project?.fields || {}; const blocks = [input({ id: 'name', label: 'robot name', element: { type: 'plain_text_input', action_id: 'value', initial_value: fields['Project Name'] || '' } })];
  if (project) blocks.push(input({ id: 'repo', label: 'GitHub repository', hint: 'Add it when you create one.', optional: true, element: { type: 'url_text_input', action_id: 'value', placeholder: plain('https://github.com/you/your-robot'), ...(fields['Repo URL'] && { initial_value: fields['Repo URL'] }) } }));
  return modal({ callback_id: project ? 'wp_project_edit' : 'wp_project_create', title: project ? 'Your robot' : 'Name your robot', submit: project ? 'Save changes' : 'Meet my robot', metadata: project ? { projectId: project.id } : {}, blocks });
}

function legacyProgressModal(state, { refreshed = false, warning = '', recent = [], review = '' } = {}) {
  const project = state.project?.fields || {}; const blocks = [header('your build progress'), fields([`*total tracked*\n${duration(project['Tracked Seconds'])}`, `*firmware*\n${duration(project['Hackatime Seconds'])}`, `*PCB*\n${duration(project['PCB Seconds'])}`, `*chassis*\n${duration(project['Chassis Seconds'])}`])];
  if (review) blocks.push(section(escapeMrkdwn(review)));
  if (recent.length) { blocks.push(divider(), header('recent work')); for (const row of recent.slice(0, 3)) { const data = row.fields || {}; blocks.push(section(`*${titleCase(data.Focus)}* · ${data['Finished At'] ? new Date(data['Finished At']).toLocaleDateString() : 'saved'}\n${escapeMrkdwn(data.Progress || data.Goal || 'build update saved')}`, row.permalink ? linkButton('Open thread', 'wp_open_session_thread', row.permalink) : undefined)); } }
  if (warning) blocks.push(section(escapeMrkdwn(warning))); if (refreshed) blocks.push(context(['saved tracking data refreshed']));
  blocks.push(actions([button('Refresh progress', 'wp_refresh_progress', undefined, 'primary'), button('Past builds', 'wp_work_history')]));
  return modal({ callback_id: 'wp_progress', title: 'Progress', close: 'Close menu', submit: 'Back', blocks });
}

export function progressModal(state, { refreshed = false, warning = '', recent = [], review = '' } = {}) {
  const project = state.project?.fields || {};
  const linkedProjects = (() => { try { return JSON.parse(project['Hackatime Projects'] || '[]'); } catch { return String(project['Hackatime Projects'] || '').split(',').filter(Boolean); } })();
  const total = Number(project['Tracked Seconds'] || 0);
  const blocks = [section(`*Total tracked work*\n${duration(total)}`)];
  if (total === 0 && !warning) blocks.push(context(['No recorded work yet. Your first build update will show up here.']));
  blocks.push(divider());
  const rows = [
    ['01 PCB', 'Lapse', project['PCB Seconds']],
    ['02 Chassis', 'Lapse', project['Chassis Seconds']],
    ['03 Firmware', 'Hackatime', project['Hackatime Seconds']],
  ];
  for (const [name, source, seconds] of rows) {
    const accessory = name === '03 Firmware' && linkedProjects.length === 0 ? button('Link projects', 'wp_edit_tracking') : undefined;
    blocks.push(section(`*${name}* · ${source}\n${duration(seconds)}`, accessory));
  }
  if (project['Last Synced At']) blocks.push(context([`Last synced ${new Date(project['Last Synced At']).toLocaleString()}`]));
  if (review) blocks.push(section(`*Review feedback*\n${escapeMrkdwn(review)}`));
  if (warning) blocks.push(section(escapeMrkdwn(warning)));
  if (refreshed) blocks.push(context(['Tracking refreshed.']));
  blocks.push(actions([button('Refresh hours', 'wp_refresh_progress'), button('Past builds', 'wp_work_history')]));
  return modal({ callback_id: 'wp_progress', title: 'My progress', close: 'Close menu', submit: 'Back', blocks });
}

export function workHistoryModal(rows, page = 0) {
  const size = 5; const items = rows.slice(page * size, page * size + size); const blocks = [header('work history')];
  if (!items.length) blocks.push(section('no completed build updates yet; start wherever your robot needs you!'));
  for (const row of items) { const data = row.fields || {}; blocks.push(section(`*${titleCase(data.Focus)}* · ${data['Finished At'] ? new Date(data['Finished At']).toLocaleDateString() : 'saved'}\n${escapeMrkdwn(data.Progress || data.Goal || 'build update saved')}`, row.permalink ? linkButton('Open thread', 'wp_open_session_thread', row.permalink) : undefined), context([data['Evidence URL'] || data['Lapse Timelapse ID'] ? 'private evidence attached for review' : 'no private evidence attached'])); }
  const nav = []; if (page > 0) nav.push(button('Previous', 'wp_history_page', String(page - 1))); if ((page + 1) * size < rows.length) nav.push(button('Next', 'wp_history_page', String(page + 1))); nav.push(button('Back to progress', 'wp_status')); blocks.push(actions(nav));
  return modal({ callback_id: 'wp_work_history', title: 'Work history', blocks });
}

export function settingsModal(state, { connectUrls = {} } = {}) {
  const project = state.project?.fields || {}; const user = state.user?.fields || {}; const rows = [['Hack Club', Boolean(user['Hack Club ID']), 'auth'], ['Hackatime', Boolean(user['Hackatime Token']), 'hackatime'], ['Lapse', Boolean(user['Lapse Token']), 'lapse']];
  const blocks = [section(`*${escapeMrkdwn(project['Project Name'] || 'Your robot')}*\n${project['Repo URL'] ? 'Repository connected' : 'No GitHub repository yet.'}`, button('Edit robot', 'wp_edit_robot', undefined, 'primary')), divider(), header('connected accounts')];
  for (const [name, connected, key] of rows) {
    const accountOptions = [{ text: connected ? `Reconnect ${name}` : `Connect ${name}`, value: `connect:${key}`, url: connectUrls[key] }];
    if (connected) accountOptions.push({ text: `Disconnect ${name}`, value: `disconnect:${key}` });
    blocks.push(section(`*${name}*\n${connected ? 'Connected' : 'Needs reconnection'}`, overflow('wp_account_menu', accountOptions)));
  }
  blocks.push(divider(), section('*Your robot*\nRename it or add the repository whenever you have one.', button('Rename robot', 'wp_edit_robot')), section('*Hackatime projects*\nLink detected code projects when you start coding.', button('Link Hackatime projects', 'wp_edit_tracking')));
  return modal({ callback_id: 'wp_settings', title: 'Settings', close: 'Close menu', submit: 'Back', blocks });
}

export function accountModal({ provider, connected, connectUrl, tried = false }) {
  const title = provider === 'auth' ? 'Hack Club' : provider === 'hackatime' ? 'Hackatime' : 'Lapse'; const disconnect = confirm({ title: `Disconnect ${title}?`, text: "ROSie will stop syncing this account until you connect it again. Your robot and saved work won't be deleted.", confirm: 'Disconnect', deny: 'Keep connected' });
  return modal({ callback_id: 'wp_account', title, blocks: [header(title), section(connected ? 'Connected to Waypoint.' : 'This account needs to be connected again.'), actions([connectUrl && linkButton(connected ? 'Reconnect' : 'Connect', `wp_connect_${provider}`, connectUrl, 'primary'), connected && button('Disconnect', 'wp_disconnect_provider', provider, 'danger', disconnect)]), ...(provider === 'lapse' && tried ? lapseRetryBlocks(connected ? 'Reconnect' : 'Connect') : []), actions([button('Back to settings', 'wp_settings')])] });
}

export function trackingModal(project, { empty = false, detected = [] } = {}) {
  const linked = (() => { try { const parsed = JSON.parse(project.fields['Hackatime Projects'] || '[]'); return Array.isArray(parsed) ? parsed : []; } catch { return String(project.fields['Hackatime Projects'] || '').split(',').map((item) => item.trim()).filter(Boolean); } })();
  const choices = detected.slice(0, 100).map((project) => ({ text: plain(`${project.name}${project.archived ? ' · archived' : ''}`, 75), value: project.name }));
  // Slack rejects the whole menu unless each preselected option is identical to
  // one on offer, so archived labels must match and vanished projects drop out.
  const preselected = choices.filter((choice) => linked.includes(choice.value));
  // Slack's static multi-select has its own typeahead and avoids a second
  // interactivity round-trip for nearly every participant. Keep external
  // search for accounts with more than Slack's 100-option static limit.
  const element = detected.length > 0 && detected.length <= 100
    ? { type: 'multi_static_select', action_id: 'value', placeholder: plain('Choose detected projects'), options: choices, ...(preselected.length && { initial_options: preselected }) }
    : { type: 'multi_external_select', action_id: 'value', min_query_length: 0, placeholder: plain('Search your detected projects'), ...(linked.length && { initial_options: linked.slice(0, 100).map((name) => ({ text: plain(name, 75), value: name })) }) };
  return modal({ callback_id: 'wp_tracking_edit', title: 'Hackatime projects', submit: 'Save projects', metadata: { projectId: project.id }, blocks: [header('link code projects'), section(empty ? "haven't started coding yet? no worries! once Hackatime detects your first project, come back here and link it." : 'choose the projects Hackatime has detected. all time in the selected projects counts.'), input({ id: 'projects', label: 'your Hackatime projects', optional: true, element }), context(['PCB and chassis work use Lapse, not Hackatime.']), actions([linkButton('Set up Hackatime', 'wp_open_hackatime_setup', 'https://hackatime.hackclub.com/my/wakatime_setup'), button('Back to settings', 'wp_settings')])] });
}

export function sessionStartedModal({ permalink }) {
  return modal({
    callback_id: 'wp_started', title: 'Building!', close: 'Close menu', submit: 'Back',
    blocks: [
      section("your build thread is ready. head over there to share what you're making."),
      actions([permalink && linkButton('Open build thread', 'wp_open_session_thread', permalink, 'primary')]),
    ],
  });
}
export function completionSavedModal({ tracking = 'saved', permalink = '' } = {}) { return modal({ callback_id: 'wp_completion_saved', title: 'Build saved', close: 'Close menu', submit: 'Back', blocks: [header('nice work!!'), section(`your written update was posted in the build thread. *Tracking:* ${escapeMrkdwn(tracking)}`), actions([permalink && linkButton('My build thread', 'wp_open_session_thread', permalink, 'primary')])] }); }
export function submissionModal({ filloutUrl = '', feedback = '', status = '', guideUrls = {}, verified = true, verificationUrl = '' } = {}) {
  const normalized = String(status).toLowerCase();
  const blocks = [];
  if (feedback || normalized.includes('changes')) {
    blocks.push(section(`*Changes requested*\n${escapeMrkdwn(feedback || 'Keep building, then submit again when you are ready.')}`));
  } else if (normalized.includes('review') || normalized.includes('submitted')) {
    blocks.push(section('*Under review*\nThe program team is checking your robot. You can keep refining it while you wait.'));
  } else {
    blocks.push(section('*Prepare your robot for review*'));
    if (!verified) blocks.push(context(['Verify your Hack Club account before sending your robot for review. You can keep building in the meantime.']));
    else if (filloutUrl) blocks.push(context(['When you are ready, the official form tells the program team to review your robot.']));
    else blocks.push(context(['Final submissions are not open yet. I\'ll make an announcement when they are ready!']));
  }
  if (guideUrls.submission) blocks.push(actions([linkButton('Submission Requirements', 'wp_open_submission_requirements', guideUrls.submission)]));
  if (!verified && verificationUrl) blocks.push(actions([linkButton('Verify Hack Club account', 'wp_verify_submission', verificationUrl, 'primary')]));
  else if (filloutUrl) blocks.push(actions([linkButton('Open submission form', 'wp_open_submit', filloutUrl, 'primary')]));
  return modal({ callback_id: 'wp_submission', title: 'Submit robot', close: 'Close menu', submit: 'Back', blocks });
}
export function noticeModal({ title, text, buttons = [], close = 'Close menu', submit }) { return modal({ callback_id: 'wp_notice', title, close, submit, blocks: [section(text), ...(buttons.length ? [actions(buttons)] : [])] }); }
export const linkAction = linkButton;
export const value = (state, block, action = 'value') => state.values?.[block]?.[action]?.value || '';
export const selected = (state, block, action = 'value') => state.values?.[block]?.[action]?.selected_option?.value || '';

export function publicSessionBlocks({ slackId, robotName, focus, goal, sessionStatus = 'Active', guideUrl, lapseUrl, sessionId }) {
  const completed = sessionStatus === 'Completed'; const cancelled = sessionStatus === 'Cancelled'; const robot = escapeMrkdwn(robotName || 'their robot'); const stage = focusTitle(focus);
  const heading = completed ? `<@${slackId}> finished *${robot}*'s ${stage} build!` : cancelled ? `<@${slackId}> cancelled *${robot}*'s ${stage} build.` : `<@${slackId}> is working on *${robot}*'s ${stage}!`;
  const blocks = [section(heading), divider(), section(`_${escapeMrkdwn(goal || 'your saved build goal')}_`), divider()];
  if (!completed && !cancelled) blocks.push(actions([button('Finish building', 'wp_finish_session', sessionId, 'primary'), guideUrl && linkButton('Open relevant guide', 'wp_open_guide', guideUrl), ['pcb', 'chassis'].includes(String(focus).toLowerCase()) && lapseUrl && linkButton('Start recording', 'wp_open_lapse', lapseUrl), button('Cancel build', 'wp_confirm_cancel', sessionId, 'danger', cancelBuildConfirm())]));
  else blocks.push(context([completed ? 'this build update is finished!' : 'the build was cancelled; you\'r time is still safe.']));
  return blocks;
}

const exampleState = (overrides = {}) => ({ user: { fields: { Name: 'Alex' } }, project: { fields: { 'Project Name': 'Little Explorer', 'Tracked Seconds': 7200, 'Hackatime Seconds': 3600, 'PCB Seconds': 1800, 'Chassis Seconds': 1800 } }, ...overrides });
const exampleSession = { id: 'recSession', permalink: 'https://slack.com/archives/C1/p1', fields: { Focus: 'pcb', Goal: 'Design the motor controller circuit.', 'Slack Channel ID': 'C1', 'Slack Message TS': '1.0' } };
const examplePrompt = { label: 'what did you get done? did you run into any problems?', hint: 'tell ROSie what changed.' };
const stageState = (started = {}, recommended = 'pcb') => ({ started, available: { pcb: true, chassis: Boolean(started.pcb || started.chassis), software: Boolean(started.pcb || started.software) }, recommended });
const previewGuides = { pcb: 'https://example.com/pcb', chassis: 'https://example.com/chassis', software: 'https://example.com/firmware', submission: 'https://example.com/submission-requirements', all: 'https://example.com/guides' };
export const blockKitPreviews = {
  welcome: onboardingModal({ stage: 'NEW' }), onboardingAuth: onboardingModal({ stage: 'NEEDS_AUTH' }, { connectUrls: { auth: 'https://example.com/auth' } }), onboardingHackatime: onboardingModal({ stage: 'NEEDS_HACKATIME' }, { connectUrls: { hackatime: 'https://example.com/hackatime' } }), onboardingLapse: onboardingModal({ stage: 'NEEDS_LAPSE' }, { connectUrls: { lapse: 'https://example.com/lapse' } }), onboardingRobot: onboardingModal({ stage: 'NEEDS_PROJECT' }), onboardingLapseTried: onboardingModal({ stage: 'NEEDS_LAPSE' }, { connectUrls: { lapse: 'https://example.com/lapse' }, lapseTried: true }), accountLapse: accountModal({ provider: 'lapse', connected: true, connectUrl: 'https://example.com/lapse' }), accountLapseTried: accountModal({ provider: 'lapse', connected: true, connectUrl: 'https://example.com/lapse', tried: true }),
  missionNew: waypointDashboard(exampleState(), { guideUrls: { pcb: 'https://example.com/pcb', chassis: 'https://example.com/chassis', software: 'https://example.com/software' } }), missionReturning: waypointDashboard(exampleState({ project: { fields: { 'Project Name': 'Little Explorer', 'Tracked Seconds': 7200, 'PCB Seconds': 1200 } } }), { guideUrls: { pcb: 'https://example.com/pcb', chassis: 'https://example.com/chassis', software: 'https://example.com/software' } }), missionActive: waypointDashboard(exampleState({ activeSession: exampleSession })), startBuilding: startSessionModal(), startPcb: categoryStartModal('pcb', { guideUrl: 'https://example.com/pcb' }), startChassis: categoryStartModal('chassis', { guideUrl: 'https://example.com/chassis' }), startSoftware: categoryStartModal('software', { guideUrl: 'https://example.com/software' }),
  publicActive: { type: 'home', blocks: publicSessionBlocks({ slackId: 'U123', robotName: 'Little Explorer', focus: 'pcb', goal: 'Design the motor controller circuit.', sessionId: 'recSession', guideUrl: 'https://example.com/guide', lapseUrl: 'https://lapse.hackclub.com' }) }, completionThreadPcb: { type: 'message', blocks: threadCompletionBlocks({ focus: 'pcb', sessionId: 'recSession', question: dialogue.completion[0] }) }, completionThreadFirmware: { type: 'message', blocks: threadCompletionBlocks({ focus: 'software', sessionId: 'recSession', question: dialogue.completion[1] }) }, completionThreadSaving: { type: 'message', blocks: threadLoadingBlocks(dialogue.saving[0]) }, completionThreadSaved: { type: 'message', blocks: threadCompletionSavedBlocks({ focus: 'pcb' }) }, attachLapse: lapseAttachmentModal({ session: exampleSession, lapseTimelapses: [{ id: 'lapse-1', name: 'motor driver', duration: 600, visibility: 'UNLISTED' }] }), completedPublic: { type: 'home', blocks: publicSessionBlocks({ slackId: 'U123', robotName: 'Little Explorer', focus: 'pcb', goal: 'Design the motor controller circuit.', sessionStatus: 'Completed', sessionId: 'recSession' }) },
  progress: progressModal(exampleState(), { recent: [{ ...exampleSession, fields: { ...exampleSession.fields, Progress: 'Finished the motor controller schematic.', 'Finished At': '2026-01-01T00:00:00Z' } }] }), workHistory: workHistoryModal([{ ...exampleSession, fields: { ...exampleSession.fields, Progress: 'Finished the motor controller schematic.', 'Finished At': '2026-01-01T00:00:00Z' } }]), settings: settingsModal(exampleState({ user: { fields: { 'Hack Club ID': '1', 'Hackatime Token': 'token', 'Lapse Token': 'token' } } })), tracking: trackingModal({ id: 'recProject', fields: { 'Hackatime Projects': '["robot-firmware"]' } }), submission: submissionModal({ filloutUrl: 'https://example.com/submit', guideUrls: previewGuides }), underReview: missionControlModal(exampleState({ project: { fields: { 'Project Name': 'Little Explorer', Status: 'Under review' } } })), changesRequested: missionControlModal(exampleState({ project: { fields: { 'Project Name': 'Little Explorer', Status: 'Changes requested', 'Reviewer Feedback': 'Please include the ROS 2 package.' } } })),
  newlyOnboarded: waypointDashboard(exampleState({ stageProgression: stageState() }), { guideUrls: previewGuides }),
  pcbStarted: waypointDashboard(exampleState({ stageProgression: stageState({ pcb: true }, 'chassis') }), { guideUrls: previewGuides }),
  pcbAndChassisStarted: waypointDashboard(exampleState({ stageProgression: stageState({ pcb: true, chassis: true }, 'software') }), { guideUrls: previewGuides }),
  pcbAndFirmwareStarted: waypointDashboard(exampleState({ stageProgression: stageState({ pcb: true, software: true }, 'chassis') }), { guideUrls: previewGuides }),
  allStagesStarted: waypointDashboard(exampleState({ stageProgression: stageState({ pcb: true, chassis: true, software: true }, 'software') }), { guideUrls: previewGuides }),
  activeSession: waypointDashboard(exampleState({ activeSession: exampleSession, stageProgression: stageState({ pcb: true }, 'chassis') }), { guideUrls: previewGuides }),
  firmwareBuildForm: categoryStartModal('software', { guideUrl: previewGuides.software }),
  progressNoWork: progressModal(exampleState({ project: { fields: { 'Project Name': 'Little Explorer' } } })),
  progressNoLinkedProjects: progressModal(exampleState({ project: { fields: { 'Project Name': 'Little Explorer', 'Tracked Seconds': 3600, 'PCB Seconds': 3600 } } })),
  submissionPreparation: submissionModal({ filloutUrl: 'https://example.com/submit', guideUrls: previewGuides }),
  submissionUnavailable: submissionModal({ guideUrls: previewGuides }),
  submissionUnderReview: submissionModal({ status: 'Under review', guideUrls: previewGuides }),
  submissionChangesRequested: submissionModal({ status: 'Needs changes', feedback: 'Please include your ROS 2 package.', guideUrls: previewGuides }),
};
