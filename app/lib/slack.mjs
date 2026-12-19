import { config } from '../config.mjs';
import { dialogue, pick, pickDialogue, rosieCopy } from './copy.mjs';
import { emoji, withEmoji } from './emoji.mjs';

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
export const duration = (seconds) => { const minutes = Math.max(0, Math.round(Number(seconds || 0) / 60)); return `${Math.floor(minutes / 60)}h ${minutes % 60}m`; };

export async function slack(method, body) {
  if (!config.slack.botToken) throw new Error('SLACK_BOT_TOKEN is not configured');
  const response = await fetch(`${slackApi}/${method}`, { method: 'POST', headers: { Authorization: `Bearer ${config.slack.botToken}`, 'Content-Type': 'application/json; charset=utf-8' }, body: JSON.stringify(body) });
  const result = await response.json();
  if (!result.ok) throw new Error(`Slack ${method}: ${result.error || response.status}`);
  return result;
}

export function isWaypointChannel(channel) {
  const id = typeof channel === 'object' ? channel?.id : '';
  if (id && (id === config.slack.communityChannelId || config.slack.allowedChannelIds.has(id))) return true;
  if (config.slack.allowedChannelIds.size || config.slack.communityChannelId) return false;
  const name = typeof channel === 'string' ? channel : channel?.name || channel?.channel_name || '';
  return String(name).toLowerCase().includes('waypoint');
}

export function loadingModal(entry = pickDialogue(dialogue.loadingRobot)) {
  return modal({ callback_id: 'wp_loading', title: 'Your Waypoint', blocks: [header('ROSie is looking!'), section(escapeMrkdwn(withEmoji(entry))) ] });
}

export function onboardingModal(state, { connectUrls = {}, guidesUrl = '' } = {}) {
  if (state.stage === 'NEW') {
    const entry = pickDialogue(dialogue.welcome);
    return modal({ callback_id: 'wp_onboarding', title: 'Welcome to Waypoint', blocks: [header('haii!!'), section(withEmoji(entry)), actions([button("Let's build a robot!", 'wp_begin_onboarding', undefined, 'primary'), guidesUrl && linkButton('Build guides', 'wp_open_guides', guidesUrl)])] });
  }
  const screens = {
    NEEDS_AUTH: ['1 of 4', "first, let's meet!", emoji.rosie + " connect your Hack Club account so i know who i'm building with.", 'Connect Hack Club', connectUrls.auth],
    ELIGIBILITY_PENDING: ['1 of 4', "we're checking your access", emoji.explain + ' your Hack Club account is connected. the program team needs to finish this check before you can build.', 'Reconnect Hack Club', connectUrls.auth],
    NEEDS_HACKATIME: ['2 of 4', "let's get your code tracked!", emoji.software + " you don't need to have written any code yet. we'll link your projects later.", 'Connect Hackatime', connectUrls.hackatime],
    NEEDS_LAPSE: ['3 of 4', 'robots need more than code!', emoji.explain + " we'll use Lapse to record your PCB and chassis work.", 'Connect Lapse', connectUrls.lapse],
    NEEDS_PROJECT: ['4 of 4', 'every robot needs a name!', emoji.question + ' what should we call yours?', 'Name my robot', ''],
  };
  const [step, title, body, label, url] = screens[state.stage] || screens.NEEDS_AUTH;
  const action = url ? linkButton(label, `wp_open_${state.stage.toLowerCase()}`, url, 'primary') : button(label, 'wp_create_project', undefined, 'primary');
  const extras = state.stage === 'ELIGIBILITY_PENDING' ? [button('Refresh connection', 'wp_refresh_state')] : [];
  return modal({ callback_id: 'wp_onboarding', title: 'Waypoint setup', blocks: [context([step]), header(title), section(body), actions([action, ...extras])] });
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
  if (Number(fields['PCB Seconds'] || 0) === 0) return 'the PCB is a good next step — its dimensions, mounting points, and connectors guide the rest of the robot.';
  if (Number(fields['Chassis Seconds'] || 0) === 0 && Number(fields['Hackatime Seconds'] || 0) === 0) return 'time to give those electronics a home — or teach them how to do things!';
  return 'keep following the little questions your robot gives you. chassis and software can grow together now.';
}
const cancelBuildConfirm = () => confirm({ title: 'Cancel this build?', text: "Your recorded Hackatime and Lapse work won't be deleted.", confirm: 'Cancel build', deny: 'Keep building' });

export function missionControlModal(state, { guidesUrl = '', npsUrl = '' } = {}) {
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
export function waypointDashboard(state, { guideUrls = {} } = {}) {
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
    blocks.push(context(['PCB comes first because its interfaces and mounting points guide the chassis and software. build any part whenever it makes sense.']));
    const categories = [['PCB', "Design your robot's electronics.", 'pcb', 'PCB guide'], ['Chassis', 'Give your electronics a home.', 'chassis', 'Chassis guide'], ['Software', 'Build the starter ROS 2 package.', 'software', 'ROS 2 guide']];
    for (const [name, body, focus, guideLabel] of categories) {
      const guide = guideUrls[focus];
      blocks.push(section(`*${name}*\n${body}${guide ? ` · <${guide}|${guideLabel}>` : ''}`, button(`Build ${name}`, `wp_build_${focus}`, undefined, focus === 'pcb' ? 'primary' : undefined)));
    }
  }
  blocks.push(actions([button('My progress', 'wp_status'), button('Settings', 'wp_settings'), overflow('wp_more', [{ text: 'Build guides', value: 'guides' }, { text: 'Ship my robot', value: 'submission' }, { text: 'Feedback', value: 'feedback' }, { text: 'Help', value: 'help' }])]));
  return modal({ callback_id: 'wp_mission_control', title: 'Your Waypoint', blocks });
}

// App Home is a compact launch surface, not a copied modal. It deliberately
// keeps the next action visible while /waypoint remains the full dashboard.
export function appHomeBlocks(state) {
  if (!['READY_TO_BUILD', 'ACTIVE_SESSION'].includes(state.stage)) {
    return [header('ROSie’s Waypoint'), section('Open your private Waypoint setup, or run /waypoint in a Waypoint channel.'), actions([button('Open setup', 'wp_open_home', undefined, 'primary')])];
  }
  const project = state.project?.fields || {};
  const active = state.activeSession?.fields;
  const summary = active ? `Building ${titleCase(active.Focus)}: ${escapeMrkdwn(active.Goal || 'saved build goal')}` : recommendation(state.project);
  const blocks = [header('ROSie’s Waypoint'), section(`*${escapeMrkdwn(project['Project Name'] || 'your robot')}*\n${summary}`), fields([`*total tracked work*\n${duration(project['Tracked Seconds'])}`])];
  blocks.push(active
    ? actions([state.activeSession.permalink && linkButton('Open build thread', 'wp_open_session_thread', state.activeSession.permalink, 'primary'), button('Finish building', 'wp_finish_session', state.activeSession.id)])
    : actions([button('Start building', 'wp_open_start', undefined, 'primary'), button('Progress', 'wp_status'), button('Settings', 'wp_settings')]));
  blocks.push(actions([button('Open Your Waypoint', 'wp_open_home')]), context(['run /waypoint anytime in a Waypoint channel for the same private build flow.']));
  return blocks;
}

const workOptions = [['PCB design', 'Design the electronics for your robot.', 'pcb'], ['Chassis design', 'Build the structure around your PCB.', 'chassis'], ['Software', 'Bring your robot to life with ROS 2.', 'software']];
export function startSessionModal({ defaultFocus = 'pcb', goal = '' } = {}) {
  const options = workOptions.map(([text, description, value]) => ({ text: plain(text), description: plain(description, 75), value }));
  const initialOption = options.find((option) => option.value === defaultFocus) || options[0];
  return modal({ callback_id: 'wp_start_session', title: 'Start building', submit: 'Start building', metadata: { defaultFocus: initialOption.value }, blocks: [header('what are we working on today?'), input({ id: 'focus', label: 'work category', element: { type: 'radio_buttons', action_id: 'value', initial_option: initialOption, options } }), input({ id: 'goal', label: "what's the plan?", hint: 'A short meaningful goal. Your goal and written completion update will be public.', element: { type: 'plain_text_input', action_id: 'value', initial_value: goal, max_length: 300 } }), context(['PCB/chassis: record with Lapse and attach it when you finish.\nSoftware: just have Hackatime in your code editor!'])] });
}

export function categoryStartModal(focus, { guideUrl = '' } = {}) {
  const details = {
    pcb: { title: 'PCB', entry: pickDialogue(dialogue.pcb), tracking: 'Record with Lapse, then attach the recording when you finish.', guide: 'PCB guide' },
    chassis: { title: 'Chassis', entry: pickDialogue(dialogue.chassis), tracking: 'Record with Lapse, then attach the recording when you finish.', guide: 'Chassis guide' },
    software: { title: 'Software', entry: pickDialogue(dialogue.software), tracking: 'Keep Hackatime running while you code. Work outside this build session still counts.', guide: 'ROS 2 guide' },
  }[focus] || { title: 'Build', entry: pickDialogue(dialogue.pcb), tracking: '', guide: 'Build guide' };
  return modal({ callback_id: 'wp_start_session', title: `Build ${details.title}`, submit: 'Start building', metadata: { fixedFocus: focus }, blocks: [header(`Build ${details.title}`), section(withEmoji(details.entry)), input({ id: 'goal', label: "what's the plan?", hint: 'A short meaningful goal. Your goal and written completion update will be public.', element: { type: 'plain_text_input', action_id: 'value', max_length: 300 } }), context([details.tracking]), ...(guideUrl ? [actions([linkButton(details.guide, 'wp_open_guide', guideUrl)])] : [])] });
}

export function sessionModal({ session, prompt, initial = {}, error = '' }) {
  const focus = String(session.fields.Focus || 'work').toLowerCase(); const hardware = ['pcb', 'chassis'].includes(focus);
  const evidence = hardware ? [input({ id: 'lapse', label: 'attach the Lapse recording', hint: 'Private for review. Search your published public or unlisted recordings.', element: { type: 'external_select', action_id: 'value', min_query_length: 0, placeholder: plain('Search your Lapse recordings'), ...(initial.lapse && { initial_option: { text: plain(initial.lapseLabel || 'Selected Lapse'), value: initial.lapse } }) } }), context(['Nothing listed? publish your recording in Lapse, then search again.']), actions([linkButton('Open Lapse', 'wp_open_lapse', config.lapseUrl)])] : [input({ id: 'evidence', label: 'private evidence link', hint: 'Optional commit, screenshot, or demo link. It will not be posted publicly.', optional: true, element: { type: 'url_text_input', action_id: 'value', placeholder: plain('https://…'), ...(initial.evidence && { initial_value: initial.evidence }) } })];
  return modal({ callback_id: 'wp_session_finish', title: 'Finish building', submit: 'Save update', metadata: { sessionId: session.id, prompt }, blocks: [header('gimme the scraps!!'), section(`*${titleCase(focus)}*\n*original goal:* ${escapeMrkdwn(session.fields.Goal || 'your saved build goal')}`), ...(error ? [section(`*ROSie got stuck*\n${escapeMrkdwn(error)}`)] : []), input({ id: 'progress', label: prompt.label, hint: `${prompt.hint} This written update will be public.`, element: { type: 'plain_text_input', action_id: 'value', multiline: true, initial_value: initial.progress || '', max_length: 1000 } }), ...evidence] });
}

export function projectModal(project) {
  const fields = project?.fields || {}; const blocks = [input({ id: 'name', label: 'robot name', element: { type: 'plain_text_input', action_id: 'value', initial_value: fields['Project Name'] || '' } })];
  if (project) blocks.push(input({ id: 'repo', label: 'GitHub repository', hint: 'Optional. Add it whenever you have one.', optional: true, element: { type: 'url_text_input', action_id: 'value', placeholder: plain('https://github.com/you/your-robot'), ...(fields['Repo URL'] && { initial_value: fields['Repo URL'] }) } }));
  return modal({ callback_id: project ? 'wp_project_edit' : 'wp_project_create', title: project ? 'Your robot' : 'Name your robot', submit: project ? 'Save changes' : 'Meet my robot', metadata: project ? { projectId: project.id } : {}, blocks });
}

export function progressModal(state, { refreshed = false, warning = '', recent = [], review = '' } = {}) {
  const project = state.project?.fields || {}; const blocks = [header('your build progress'), fields([`*total tracked*\n${duration(project['Tracked Seconds'])}`, `*software*\n${duration(project['Hackatime Seconds'])}`, `*PCB*\n${duration(project['PCB Seconds'])}`, `*chassis*\n${duration(project['Chassis Seconds'])}`])];
  if (review) blocks.push(section(escapeMrkdwn(review)));
  if (recent.length) { blocks.push(divider(), header('recent work')); for (const row of recent.slice(0, 3)) { const data = row.fields || {}; blocks.push(section(`*${titleCase(data.Focus)}* · ${data['Finished At'] ? new Date(data['Finished At']).toLocaleDateString() : 'saved'}\n${escapeMrkdwn(data.Progress || data.Goal || 'build update saved')}`, row.permalink ? linkButton('Open thread', 'wp_open_session_thread', row.permalink) : undefined)); } }
  if (warning) blocks.push(section(escapeMrkdwn(warning))); if (refreshed) blocks.push(context(['saved tracking data refreshed']));
  blocks.push(actions([button('Refresh progress', 'wp_refresh_progress', undefined, 'primary'), button('Past builds', 'wp_work_history'), button('Back to Your Waypoint', 'wp_back_mission')]));
  return modal({ callback_id: 'wp_progress', title: 'Progress', blocks });
}

export function workHistoryModal(rows, page = 0) {
  const size = 5; const items = rows.slice(page * size, page * size + size); const blocks = [header('work history')];
  if (!items.length) blocks.push(section('no completed build updates yet — start wherever your robot needs you!'));
  for (const row of items) { const data = row.fields || {}; blocks.push(section(`*${titleCase(data.Focus)}* · ${data['Finished At'] ? new Date(data['Finished At']).toLocaleDateString() : 'saved'}\n${escapeMrkdwn(data.Progress || data.Goal || 'build update saved')}`, row.permalink ? linkButton('Open thread', 'wp_open_session_thread', row.permalink) : undefined), context([data['Evidence URL'] || data['Lapse Timelapse ID'] ? 'private evidence attached for review' : 'no private evidence attached'])); }
  const nav = []; if (page > 0) nav.push(button('Previous', 'wp_history_page', String(page - 1))); if ((page + 1) * size < rows.length) nav.push(button('Next', 'wp_history_page', String(page + 1))); nav.push(button('Back to progress', 'wp_status')); blocks.push(actions(nav));
  return modal({ callback_id: 'wp_work_history', title: 'Work history', blocks });
}

export function settingsModal(state, { connectUrls = {} } = {}) {
  const project = state.project?.fields || {}; const user = state.user?.fields || {}; const rows = [['Hack Club', Boolean(user['Hack Club ID']), 'auth'], ['Hackatime', Boolean(user['Hackatime Token']), 'hackatime'], ['Lapse', Boolean(user['Lapse Token']), 'lapse']];
  const blocks = [header('settings'), section(`*${escapeMrkdwn(project['Project Name'] || 'Your robot')}*\n${project['Repo URL'] ? 'Repository connected' : 'No GitHub repository yet.'}`, button('Edit robot', 'wp_edit_robot', undefined, 'primary')), divider(), header('connected accounts')];
  for (const [name, connected, key] of rows) {
    const accountOptions = [{ text: connected ? `Reconnect ${name}` : `Connect ${name}`, value: `connect:${key}`, url: connectUrls[key] }];
    if (connected) accountOptions.push({ text: `Disconnect ${name}`, value: `disconnect:${key}` });
    blocks.push(section(`*${name}*\n${connected ? 'Connected' : 'Needs reconnection'}`, overflow('wp_account_menu', accountOptions)));
  }
  blocks.push(divider(), section('*Your robot*\nRename it or add the repository whenever you have one.', button('Rename robot', 'wp_edit_robot')), section('*Hackatime projects*\nLink detected code projects when you start coding.', button('Link Hackatime projects', 'wp_edit_tracking')), actions([button('Back to Your Waypoint', 'wp_back_mission')]));
  return modal({ callback_id: 'wp_settings', title: 'Settings', blocks });
}

export function accountModal({ provider, connected, connectUrl }) {
  const title = provider === 'auth' ? 'Hack Club' : provider === 'hackatime' ? 'Hackatime' : 'Lapse'; const disconnect = confirm({ title: `Disconnect ${title}?`, text: "ROSie will stop syncing this account until you connect it again. Your robot and saved work won't be deleted.", confirm: 'Disconnect', deny: 'Keep connected' });
  return modal({ callback_id: 'wp_account', title, blocks: [header(title), section(connected ? 'Connected to Waypoint.' : 'This account needs to be connected again.'), actions([connectUrl && linkButton(connected ? 'Reconnect' : 'Connect', `wp_connect_${provider}`, connectUrl, 'primary'), connected && button('Disconnect', 'wp_disconnect_provider', provider, 'danger', disconnect)]), actions([button('Back to settings', 'wp_settings')])] });
}

export function trackingModal(project, { empty = false } = {}) {
  const linked = (() => { try { const parsed = JSON.parse(project.fields['Hackatime Projects'] || '[]'); return Array.isArray(parsed) ? parsed : []; } catch { return String(project.fields['Hackatime Projects'] || '').split(',').map((item) => item.trim()).filter(Boolean); } })();
  return modal({ callback_id: 'wp_tracking_edit', title: 'Hackatime projects', submit: 'Save projects', metadata: { projectId: project.id }, blocks: [header('link code projects'), section(empty ? "haven't started coding yet? no worries! once Hackatime detects your first project, come back here and link it." : 'search the projects Hackatime has actually detected. selected projects count from the program start date.'), input({ id: 'projects', label: 'your Hackatime projects', optional: true, element: { type: 'multi_external_select', action_id: 'value', min_query_length: 0, placeholder: plain('Search your detected projects'), ...(linked.length && { initial_options: linked.slice(0, 100).map((name) => ({ text: plain(name, 75), value: name })) }) } }), context(['PCB and chassis work use Lapse, not Hackatime.']), actions([linkButton('Set up Hackatime', 'wp_open_hackatime_setup', 'https://hackatime.hackclub.com/my/wakatime_setup'), button('Back to settings', 'wp_settings')])] });
}

export function sessionStartedModal({ focus, guideUrl, lapseUrl, permalink }) { const guide = focus === 'pcb' ? 'PCB guide' : focus === 'chassis' ? 'Chassis guide' : 'ROS 2 guide'; return modal({ callback_id: 'wp_started', title: 'Building!', blocks: [header("you're all set!"), section(`your *${titleCase(focus)}* build is public now. ${focus === 'software' ? 'keep Hackatime running while you code.' : 'record with Lapse and attach it when you finish.'}`), actions([permalink && linkButton('My build thread', 'wp_open_session_thread', permalink, 'primary'), guideUrl && linkButton(guide, 'wp_open_guide', guideUrl), lapseUrl && linkButton('Open Lapse', 'wp_open_lapse', lapseUrl)]), actions([button('Back to Your Waypoint', 'wp_back_mission')])] }); }
export function completionSavedModal({ tracking = 'saved', permalink = '' } = {}) { return modal({ callback_id: 'wp_completion_saved', title: 'Build saved', blocks: [header('nice work!!'), section(`your written update was posted in the build thread. *Tracking:* ${escapeMrkdwn(tracking)}`), actions([permalink && linkButton('My build thread', 'wp_open_session_thread', permalink, 'primary'), button('Back to Your Waypoint', 'wp_back_mission')])] }); }
export function submissionModal({ filloutUrl = '', feedback = '', status = '' } = {}) { const copy = feedback ? `*review feedback*\n${escapeMrkdwn(feedback)}` : status ? `*${escapeMrkdwn(status)}*\nKeep working or ask the program team if you need help with review.` : 'When your robot meets the published Waypoint requirements, use the official form to declare it ready for review.'; return modal({ callback_id: 'wp_submission', title: 'Ship my robot', blocks: [header('ship my robot'), section(copy), section('Read the current requirements in the Waypoint guides before submitting. Opening the form does not submit your robot.'), actions([filloutUrl && linkButton('Open official submission form', 'wp_open_submit', filloutUrl, 'primary'), button('Back to Your Waypoint', 'wp_back_mission')])] }); }
export function noticeModal({ title, text, buttons = [] }) { return modal({ callback_id: 'wp_notice', title, blocks: [section(text), ...(buttons.length ? [actions(buttons)] : [])] }); }
export const linkAction = linkButton;
export const value = (state, block, action = 'value') => state.values?.[block]?.[action]?.value || '';
export const selected = (state, block, action = 'value') => state.values?.[block]?.[action]?.selected_option?.value || '';

export function publicSessionBlocks({ slackId, robotName, focus, goal, sessionStatus = 'Active', guideUrl, lapseUrl, sessionId }) {
  const completed = sessionStatus === 'Completed'; const cancelled = sessionStatus === 'Cancelled'; const heading = completed ? `<@${slackId}> finished a ${titleCase(focus)} build!` : cancelled ? `<@${slackId}> cancelled this ${titleCase(focus)} build.` : `<@${slackId}> is working on their ${titleCase(focus)}!`;
  const blocks = [section(`*${heading}*\n*${escapeMrkdwn(robotName)}*\n${escapeMrkdwn(goal)}`)];
  if (!completed && !cancelled) blocks.push(context([pick(rosieCopy.threadInvites)]), actions([button('Finish building', 'wp_finish_session', sessionId, 'primary'), guideUrl && linkButton('Open relevant guide', 'wp_open_guide', guideUrl), ['pcb', 'chassis'].includes(String(focus).toLowerCase()) && lapseUrl && linkButton('Open Lapse', 'wp_open_lapse', lapseUrl), button('Cancel build', 'wp_confirm_cancel', sessionId, 'danger', cancelBuildConfirm())]));
  else blocks.push(context([completed ? 'this build update is finished — it does not mark the whole component complete.' : 'the build was cancelled; recorded provider work remains safe.']));
  return blocks;
}

const exampleState = (overrides = {}) => ({ user: { fields: { Name: 'Alex' } }, project: { fields: { 'Project Name': 'Little Explorer', 'Tracked Seconds': 7200, 'Hackatime Seconds': 3600, 'PCB Seconds': 1800, 'Chassis Seconds': 1800 } }, ...overrides });
const exampleSession = { id: 'recSession', permalink: 'https://slack.com/archives/C1/p1', fields: { Focus: 'pcb', Goal: 'Design the motor controller circuit.', 'Slack Channel ID': 'C1', 'Slack Message TS': '1.0' } };
const examplePrompt = { label: 'what did you get done? did you run into any problems?', hint: 'tell ROSie what changed.' };
export const blockKitPreviews = {
  welcome: onboardingModal({ stage: 'NEW' }), onboardingAuth: onboardingModal({ stage: 'NEEDS_AUTH' }, { connectUrls: { auth: 'https://example.com/auth' } }), onboardingHackatime: onboardingModal({ stage: 'NEEDS_HACKATIME' }, { connectUrls: { hackatime: 'https://example.com/hackatime' } }), onboardingLapse: onboardingModal({ stage: 'NEEDS_LAPSE' }, { connectUrls: { lapse: 'https://example.com/lapse' } }), onboardingRobot: onboardingModal({ stage: 'NEEDS_PROJECT' }),
  missionNew: waypointDashboard(exampleState(), { guideUrls: { pcb: 'https://example.com/pcb', chassis: 'https://example.com/chassis', software: 'https://example.com/software' } }), missionReturning: waypointDashboard(exampleState({ project: { fields: { 'Project Name': 'Little Explorer', 'Tracked Seconds': 7200, 'PCB Seconds': 1200 } } }), { guideUrls: { pcb: 'https://example.com/pcb', chassis: 'https://example.com/chassis', software: 'https://example.com/software' } }), missionActive: waypointDashboard(exampleState({ activeSession: exampleSession })), startBuilding: startSessionModal(), startPcb: categoryStartModal('pcb', { guideUrl: 'https://example.com/pcb' }), startChassis: categoryStartModal('chassis', { guideUrl: 'https://example.com/chassis' }), startSoftware: categoryStartModal('software', { guideUrl: 'https://example.com/software' }),
  publicActive: { type: 'home', blocks: publicSessionBlocks({ slackId: 'U123', robotName: 'Little Explorer', focus: 'pcb', goal: 'Design the motor controller circuit.', sessionId: 'recSession', guideUrl: 'https://example.com/guide', lapseUrl: 'https://lapse.hackclub.com' }) }, finishPcb: sessionModal({ session: exampleSession, prompt: examplePrompt }), finishChassis: sessionModal({ session: { ...exampleSession, fields: { ...exampleSession.fields, Focus: 'chassis' } }, prompt: examplePrompt }), finishSoftware: sessionModal({ session: { ...exampleSession, fields: { ...exampleSession.fields, Focus: 'software' } }, prompt: examplePrompt }), missingLapse: noticeModal({ title: 'Add a Lapse recording', text: 'Finish and publish a Lapse recording, then open Finish building again.' }), completedPublic: { type: 'home', blocks: publicSessionBlocks({ slackId: 'U123', robotName: 'Little Explorer', focus: 'pcb', goal: 'Design the motor controller circuit.', sessionStatus: 'Completed', sessionId: 'recSession' }) },
  progress: progressModal(exampleState(), { recent: [{ ...exampleSession, fields: { ...exampleSession.fields, Progress: 'Finished the motor controller schematic.', 'Finished At': '2026-01-01T00:00:00Z' } }] }), workHistory: workHistoryModal([{ ...exampleSession, fields: { ...exampleSession.fields, Progress: 'Finished the motor controller schematic.', 'Finished At': '2026-01-01T00:00:00Z' } }]), settings: settingsModal(exampleState({ user: { fields: { 'Hack Club ID': '1', 'Hackatime Token': 'token', 'Lapse Token': 'token' } } })), tracking: trackingModal({ id: 'recProject', fields: { 'Hackatime Projects': '["robot-firmware"]' } }), submission: submissionModal({ filloutUrl: 'https://example.com/submit' }), underReview: missionControlModal(exampleState({ project: { fields: { 'Project Name': 'Little Explorer', Status: 'Under review' } } })), changesRequested: missionControlModal(exampleState({ project: { fields: { 'Project Name': 'Little Explorer', Status: 'Changes requested', 'Reviewer Feedback': 'Please include the ROS 2 package.' } } })),
};
