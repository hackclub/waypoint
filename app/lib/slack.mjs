import { config } from '../config.mjs';

const slackApi = 'https://slack.com/api';
const limit = (text, max = 3000) => String(text || '').slice(0, max);
export const escapeMrkdwn = (text) => limit(String(text || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/@(channel|here|everyone)/gi, '@\u200b$1'));
const plain = (text, max = 150) => ({ type: 'plain_text', text: limit(text, max), emoji: true });
const markdown = (text) => ({ type: 'mrkdwn', text: limit(text) });
export const header = (text) => ({ type: 'header', text: plain(text) });
export const section = (text, accessory = undefined) => ({ type: 'section', text: markdown(text), ...(accessory && { accessory }) });
export const fields = (items) => ({ type: 'section', fields: items.map((item) => markdown(item)) });
export const context = (items) => ({ type: 'context', elements: items.map((item) => plain(item, 300)) });
export const divider = () => ({ type: 'divider' });
export const button = (text, action_id, value = undefined, style = undefined) => ({ type: 'button', text: plain(text, 75), action_id, ...(value !== undefined && { value: String(value) }), ...(style && { style }) });
export const linkButton = (text, action_id, url) => ({ type: 'button', text: plain(text, 75), action_id, url });
export const actions = (elements) => ({ type: 'actions', elements: elements.slice(0, 5) });
const input = ({ id, label, hint, optional = false, element }) => ({ type: 'input', block_id: id, label: plain(label), ...(hint && { hint: plain(hint, 2000) }), ...(optional && { optional: true }), element });
const modal = ({ callback_id, title, blocks, submit, metadata = {}, close = 'Close' }) => ({ type: 'modal', callback_id, private_metadata: JSON.stringify(metadata), title: plain(title, 24), close: plain(close, 24), ...(submit && { submit: plain(submit, 24) }), blocks });
const hours = (seconds) => `${(Number(seconds || 0) / 3600).toFixed(1)}h`;
const status = (value) => String(value || 'Not started').replace(/^./, (letter) => letter.toUpperCase());

export async function slack(method, body) {
  if (!config.slack.botToken) throw new Error('SLACK_BOT_TOKEN is not configured');
  const response = await fetch(`${slackApi}/${method}`, { method: 'POST', headers: { Authorization: `Bearer ${config.slack.botToken}`, 'Content-Type': 'application/json; charset=utf-8' }, body: JSON.stringify(body) });
  const result = await response.json();
  if (!result.ok) throw new Error(`Slack ${method}: ${result.error || response.status}${result.response_metadata?.messages?.length ? ` (${result.response_metadata.messages.join('; ')})` : ''}`);
  return result;
}

export function isWaypointChannel(channel) {
  const id = typeof channel === 'object' ? channel?.id : '';
  if (id && (id === config.slack.communityChannelId || config.slack.allowedChannelIds.has(id))) return true;
  if (config.slack.allowedChannelIds.size || config.slack.communityChannelId) return false;
  const name = typeof channel === 'string' ? channel : channel?.name || channel?.channel_name || '';
  return String(name).toLowerCase().includes('waypoint');
}

export function loadingModal(message = "one sec, frenn! i'm finding your robot...") {
  return modal({ callback_id: 'wp_loading', title: 'Waypoint', blocks: [header('ROSie is looking!'), section(escapeMrkdwn(message)), context(['this stays private to you'])] });
}

export function onboardingModal(state, { connectUrls = {}, guidesUrl = '' } = {}) {
  const stage = state.stage;
  if (stage === 'NEW') return modal({ callback_id: 'wp_onboarding', title: 'Welcome to Waypoint', blocks: [header('haii frenn!!'), section("i'm ROSie! i'm really bad at finding my way around, so i'm building a robot that can explore for me.\n\nwe'll make a PCB, chassis, and ROS 2 package together. wanna build one?"), actions([button("Let's build a robot!", 'wp_begin_onboarding', undefined, 'primary'), ...(guidesUrl ? [linkButton('Read the guides', 'wp_open_guides', guidesUrl)] : [])]) ] });
  const screens = {
    NEEDS_AUTH: { step: 'step 1 of 4', title: 'first, who are you?', body: 'connect Hack Club so ROSie can identify you and check Waypoint access privately.', button: ['Connect Hack Club', 'wp_open_auth', connectUrls.auth] },
    NEEDS_HACKATIME: { step: 'step 2 of 4', title: "let's keep track of code!", body: 'Hackatime safely records all code work in your configured project - even work outside a ROSie session.', button: ['Connect Hackatime', 'wp_open_hackatime', connectUrls.hackatime] },
    NEEDS_LAPSE: { step: 'step 3 of 4', title: "robots aren't made entirely in code...", body: "Lapse records PCB and chassis work. you'll choose the right recording privately when you turn that work into a scrap.", button: ['Connect Lapse', 'wp_open_lapse_connect', connectUrls.lapse] },
    NEEDS_PROJECT: { step: 'step 4 of 4', title: 'every robot needs a name!', body: 'make one robot project for Waypoint. you can change its details later.', button: ['Create my robot', 'wp_create_project'] },
    NEEDS_TRACKING_SETUP: { step: 'step 4 of 4', title: 'one tiny setup thing!', body: 'add the Hackatime project name that tracks your robot code. ROSie will use the whole project total, not just session time.', button: ['Set up tracking', 'wp_edit_tracking'] },
    ELIGIBILITY_PENDING: { step: 'account check', title: "we're checking your Waypoint access", body: 'your Hack Club account is connected. if this takes a while, please ask the program team for help.', button: ['Reconnect Hack Club', 'wp_open_auth', connectUrls.auth] },
  };
  const screen = screens[stage] || screens.NEEDS_HACKATIME;
  const action = screen.button[2] ? linkButton(...screen.button) : button(screen.button[0], screen.button[1], undefined, 'primary');
  return modal({ callback_id: 'wp_onboarding', title: 'Waypoint setup', blocks: [context([screen.step]), header(screen.title), section(screen.body), actions([action]), actions([button('Refresh connection', 'wp_refresh_state')]) ] });
}

// App Home and older callers use blocks rather than a modal. Keep this small
// compatibility wrapper while sharing the sequential onboarding design.
export function onboardingBlocks({ authConnected, hackatimeConnected, lapseConnected, hasProject }) {
  const stage = !authConnected ? 'NEEDS_AUTH' : !hackatimeConnected ? 'NEEDS_HACKATIME' : !lapseConnected ? 'NEEDS_LAPSE' : !hasProject ? 'NEEDS_PROJECT' : 'NEEDS_TRACKING_SETUP';
  return onboardingModal({ stage }).blocks;
}

export function missionControlModal(state, { guidesUrl = '', npsUrl = '' } = {}) {
  const project = state.project?.fields || {};
  const name = String(state.user?.fields?.Name || 'frenn').split(' ')[0];
  const active = state.activeSession;
  const blocks = [header(`welcome back, ${escapeMrkdwn(name)}!!`), section('ready to make something cool today?'), divider(), section(`*${escapeMrkdwn(project['Project Name'] || 'your robot')}*${project['Robot Description'] ? `\n${escapeMrkdwn(project['Robot Description'])}` : ''}`), fields([`*tracked work*\n${hours(project['Tracked Seconds'])}`, `*completed scraps*\n${state.completedScraps || 0}`, `*Hackatime code*\n${hours(project['Hackatime Seconds'])}`, `*PCB Lapse*\n${hours(project['PCB Seconds'])}`, `*chassis Lapse*\n${hours(project['Chassis Seconds'])}`, `*review*\n${project['Approved Seconds'] ? `${hours(project['Approved Seconds'])} approved` : 'awaiting review'}`]), context([`PCB: ${status(project['PCB Status'])}`, `Chassis: ${status(project['Chassis Status'])}`, `Software: ${status(project['Software Status'])}`]), divider()];
  if (active) {
    const session = active.fields;
    blocks.push(header("you're already building!!"), section(`*${status(session.Focus)}* - ${escapeMrkdwn(session.Goal || 'legacy session with no saved goal')}`), context([`status: ${session['Session Status'] || 'Legacy active session'}`]));
    if (session['Slack Channel ID'] && session['Slack Message TS']) blocks.push(actions([button('Return to session thread', 'wp_open_session_thread', active.id, 'primary'), button('Finish building', 'wp_finish_session', active.id), button('Cancel session', 'wp_cancel_session', active.id, 'danger')]));
    else blocks.push(section('this older session has no public Slack post yet. recover it or cancel it; your saved work will not be deleted.'), actions([button('Recover public session', 'wp_recover_session', active.id, 'primary'), button('Finish legacy session', 'wp_finish_session', active.id), button('Cancel session', 'wp_cancel_session', active.id, 'danger')]));
  } else blocks.push(actions([button('Start building!', 'wp_open_start', undefined, 'primary')]));
  blocks.push(actions([button('My robot', 'wp_my_robot'), button('My scraps', 'wp_my_scraps'), button('My progress', 'wp_status'), button('Settings', 'wp_settings'), ...(guidesUrl ? [linkButton('Guides', 'wp_open_guides', guidesUrl)] : [])]));
  if (state.project) blocks.push(actions([button('Submit robot', 'wp_submit'), ...(npsUrl ? [linkButton('Share feedback', 'wp_open_nps', npsUrl)] : [])]));
  return modal({ callback_id: 'wp_mission_control', title: 'Waypoint', blocks });
}

export function startSessionModal() {
  return modal({ callback_id: 'wp_start_session', title: "Let's build something", submit: 'Start building', blocks: [header('what are we working on today?'), input({ id: 'focus', label: 'work category', element: { type: 'static_select', action_id: 'value', placeholder: plain('Choose one'), options: [['PCB', 'pcb'], ['Chassis', 'chassis'], ['Software', 'software']].map(([text, value]) => ({ text: plain(text), value })) } }), input({ id: 'goal', label: "what's the plan?", hint: 'A short meaningful goal, like “finish my motor controller schematic”. This will be shared in #waypoint.', element: { type: 'plain_text_input', action_id: 'value', max_length: 300 } }), section('your session goal and completion update will be shared in the Waypoint community. ROSie does not run a timer.'), context(['software uses Hackatime; PCB and chassis use an attached Lapse recording'])] });
}

export function sessionModal({ session, lapseTimelapses = [], prompt }) {
  const focus = String(session.fields.Focus || 'work').toLowerCase();
  const needsLapse = ['pcb', 'chassis'].includes(focus);
  const options = lapseTimelapses.slice(0, 100).map((recording) => ({ text: plain(`${recording.name || 'Untitled Lapse'} - ${new Date(recording.createdAt).toLocaleDateString()} - ${Math.round(Number(recording.duration || 0) / 60)} min - ${String(recording.visibility || 'UNLISTED').toLowerCase()}`, 75), value: recording.id }));
  return modal({ callback_id: 'wp_session_finish', title: 'Finish building', submit: 'Finish session', metadata: { sessionId: session.id, prompt }, blocks: [header('gimme the scraps!!'), section(`*${status(focus)}* - ${escapeMrkdwn(session.fields.Goal || 'legacy session')}`), input({ id: 'progress', label: prompt.label, hint: prompt.hint, element: { type: 'plain_text_input', action_id: 'value', multiline: true, max_length: 1000 } }), ...(needsLapse ? [input({ id: 'lapse', label: 'attach the Lapse recording', hint: 'Private for review. Public and unlisted published recordings appear here.', element: { type: 'static_select', action_id: 'value', placeholder: plain('Choose your recording'), options } })] : [input({ id: 'evidence', label: 'private evidence link', hint: 'Optional commit, screenshot, or demo link. It will not be posted publicly.', optional: true, element: { type: 'plain_text_input', action_id: 'value' } })]) ] });
}

export function projectModal(project = undefined) {
  const values = project?.fields || {};
  return modal({ callback_id: project ? 'wp_project_edit' : 'wp_project_create', title: project ? 'Edit your robot' : 'Create your robot', submit: project ? 'Save robot' : 'Create robot', metadata: project ? { projectId: project.id } : {}, blocks: [input({ id: 'name', label: 'robot name', element: { type: 'plain_text_input', action_id: 'value', initial_value: values['Project Name'] || '' } }), input({ id: 'description', label: 'what do you want your robot to do?', optional: true, element: { type: 'plain_text_input', action_id: 'value', multiline: true, initial_value: values['Robot Description'] || '' } }), input({ id: 'repo', label: 'repository URL', optional: true, element: { type: 'plain_text_input', action_id: 'value', initial_value: values['Repo URL'] || '' } }), input({ id: 'hackatime', label: 'Hackatime project name(s)', hint: 'Comma-separated names. This is all code work, including work outside ROSie sessions.', element: { type: 'plain_text_input', action_id: 'value', initial_value: values['Hackatime Projects'] || '' } })] });
}

export function milestonesModal(project) {
  const choice = (field) => ({ type: 'static_select', action_id: 'value', initial_option: { text: plain(status(project.fields[field])), value: project.fields[field] || 'Not started' }, options: ['Not started', 'In progress', 'Complete'].map((value) => ({ text: plain(value), value })) });
  return modal({ callback_id: 'wp_milestones', title: 'Robot progress', submit: 'Save progress', metadata: { projectId: project.id }, blocks: [input({ id: 'pcb', label: 'PCB', element: choice('PCB Status') }), input({ id: 'chassis', label: 'Chassis', element: choice('Chassis Status') }), input({ id: 'software', label: 'Software', element: choice('Software Status') })] });
}

export function noticeModal({ title, text, buttons = [] }) { return modal({ callback_id: 'wp_notice', title, blocks: [section(text), ...(buttons.length ? [actions(buttons)] : [])] }); }
export function sessionStartedModal({ focus, tracking, guideUrl, lapseUrl }) { return noticeModal({ title: 'Session started', text: `*${status(focus)} session started*\n${tracking}`, buttons: [linkButton('Open relevant guide', 'wp_open_guide', guideUrl), ...(lapseUrl ? [linkButton('Open Lapse', 'wp_open_lapse', lapseUrl)] : [])] }); }
export const linkAction = linkButton;
export const value = (state, block, action) => state.values?.[block]?.[action]?.value || '';
export const selected = (state, block, action = 'value') => state.values?.[block]?.[action]?.selected_option?.value || '';

export function publicSessionBlocks({ slackId, robotName, focus, goal, sessionStatus = 'Active', guideUrl, lapseUrl, sessionId }) {
  const done = ['Completed', 'Cancelled'].includes(sessionStatus);
  return [section(`*<@${slackId}> is building something!!*\n*${escapeMrkdwn(robotName)} - ${status(focus)}*\n${escapeMrkdwn(goal)}\n\n${done ? `Session ${sessionStatus.toLowerCase()}` : "show us what you're making in the thread! :3"}`), ...(!done ? [actions([button('Finish building', 'wp_finish_session', sessionId, 'primary'), button('Cancel session', 'wp_cancel_session', sessionId, 'danger'), ...(guideUrl ? [linkButton('Open relevant guide', 'wp_open_guide', guideUrl)] : []), ...(['pcb', 'chassis'].includes(String(focus).toLowerCase()) && lapseUrl ? [linkButton('Open Lapse', 'wp_open_lapse', lapseUrl)] : [])])] : [])];
}

export const blockKitPreviews = {
  onboarding: onboardingModal({ stage: 'NEEDS_HACKATIME' }, { connectUrls: { hackatime: 'https://example.com' } }),
  missionControl: missionControlModal({ user: { fields: { Name: 'Alex' } }, project: { fields: { 'Project Name': 'Little Explorer', 'Tracked Seconds': 7200, 'Hackatime Seconds': 3600, 'PCB Seconds': 1800, 'Chassis Seconds': 1800, 'PCB Status': 'In progress', 'Chassis Status': 'Not started', 'Software Status': 'Not started' } }, completedScraps: 2 }),
  startSession: startSessionModal(),
  finishScrap: sessionModal({ session: { id: 'recExample', fields: { Focus: 'pcb', Goal: 'Design my motor controller' } }, prompt: { label: 'what did you get done?', hint: 'tell ROSie what changed.' }, lapseTimelapses: [{ id: 'lapse-example', name: 'motor controller', createdAt: '2026-01-01T00:00:00Z', duration: 1200, visibility: 'UNLISTED' }] }),
};
