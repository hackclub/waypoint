import { config } from '../config.mjs';

const slackApi = 'https://slack.com/api';

export async function slack(method, body) {
  if (!config.slack.botToken) throw new Error('SLACK_BOT_TOKEN is not configured');
  const response = await fetch(`${slackApi}/${method}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${config.slack.botToken}`, 'Content-Type': 'application/json; charset=utf-8' },
    body: JSON.stringify(body),
  });
  const result = await response.json();
  if (!result.ok) {
    const details = result.response_metadata?.messages?.join('; ') || result.errors?.join('; ');
    throw new Error(`Slack ${method}: ${result.error || response.status}${details ? ` (${details})` : ''}`);
  }
  return result;
}

const button = (text, action_id, value = undefined) => ({ type: 'button', text: { type: 'plain_text', text }, action_id, ...(value ? { value } : {}) });
const linkButton = (text, action_id, url) => ({ type: 'button', text: { type: 'plain_text', text }, action_id, url });

// Slash-command payloads include `channel_name`; interaction payloads provide a
// channel object with `name`. Keep ROSie inside the program's dedicated channels
// without needing an extra Slack API lookup or scope.
export function isWaypointChannel(channel) {
  const name = typeof channel === 'string' ? channel : channel?.name || channel?.channel_name || '';
  return String(name).toLowerCase().includes('waypoint');
}

export function onboardingBlocks({ authConnected, hackatimeConnected, lapseConnected, hasProject, npsUrl }) {
  const actions = [];
  if (!authConnected) actions.push(button('Connect Hack Club', 'wp_connect_auth'));
  if (!hackatimeConnected) actions.push(button('Connect Hackatime', 'wp_connect_hackatime'));
  if (!lapseConnected) actions.push(button('Connect Lapse', 'wp_connect_lapse'));
  if (!hasProject) actions.push(button('Create robot project', 'wp_create_project'));
  return [
    { type: 'header', text: { type: 'plain_text', text: 'Waypoint mission control' } },
    { type: 'section', text: { type: 'mrkdwn', text: hasProject ? 'Pick a part of your robot to work on, or check your progress.' : 'Connect your accounts, create your robot project, then I’ll keep the next step close by.' } },
    ...(actions.length ? [{ type: 'actions', elements: actions }] : []),
    { type: 'actions', elements: [button('Start PCB work', 'wp_start_pcb', 'pcb'), button('Start chassis work', 'wp_start_chassis', 'chassis'), button('Start software work', 'wp_start_software', 'software')] },
    { type: 'actions', elements: [button('My progress', 'wp_status'), button('Finish a session', 'wp_finish_session'), button('Submit robot', 'wp_submit'), ...(npsUrl ? [button('Share feedback', 'wp_nps')] : [])] },
  ];
}

export function missionControlModal({ authConnected, hackatimeConnected, lapseConnected, hasProject, npsUrl, connectUrls = {} }) {
  const setup = [];
  if (!authConnected && connectUrls.auth) setup.push(linkButton('Connect Hack Club', 'wp_open_auth', connectUrls.auth));
  if (!hackatimeConnected && connectUrls.hackatime) setup.push(linkButton('Connect Hackatime', 'wp_open_hackatime', connectUrls.hackatime));
  if (!lapseConnected && connectUrls.lapse) setup.push(linkButton('Connect Lapse', 'wp_open_lapse_connect', connectUrls.lapse));
  if (!hasProject) setup.push(button('Create robot project', 'wp_create_project'));
  return {
    type: 'modal',
    callback_id: 'wp_mission_control',
    title: { type: 'plain_text', text: 'Waypoint' },
    close: { type: 'plain_text', text: 'Close' },
    blocks: [
      { type: 'header', text: { type: 'plain_text', text: 'Waypoint mission control' } },
      { type: 'section', text: { type: 'mrkdwn', text: hasProject ? 'Pick a part of your robot to work on, or check your progress.' : 'Connect your accounts, create your robot project, then I’ll keep the next step close by.' } },
      ...(setup.length ? [{ type: 'actions', elements: setup }] : []),
      { type: 'divider' },
      { type: 'actions', elements: [button('Start PCB work', 'wp_start_pcb', 'pcb'), button('Start chassis work', 'wp_start_chassis', 'chassis'), button('Start software work', 'wp_start_software', 'software')] },
      { type: 'actions', elements: [button('My progress', 'wp_status'), button('Finish a session', 'wp_finish_session'), button('Submit robot', 'wp_submit'), ...(npsUrl ? [button('Share feedback', 'wp_nps')] : []), button('Refresh', 'wp_refresh_mission_control')] },
    ],
  };
}

export function noticeModal({ title, text, buttons = [] }) {
  return {
    type: 'modal',
    callback_id: 'wp_notice',
    title: { type: 'plain_text', text: title.slice(0, 24) },
    close: { type: 'plain_text', text: 'Close' },
    blocks: [
      { type: 'section', text: { type: 'mrkdwn', text: text.slice(0, 2900) } },
      ...(buttons.length ? [{ type: 'actions', elements: buttons }] : []),
    ],
  };
}

export function sessionStartedModal({ focus, tracking, guideUrl, lapseUrl }) {
  return noticeModal({
    title: 'Session started',
    text: `*${focus.toUpperCase()} session started*\n${tracking}`,
    buttons: [linkButton('Open relevant guide', 'wp_open_guide', guideUrl), linkButton('Open Lapse', 'wp_open_lapse', lapseUrl)],
  });
}

export const linkAction = linkButton;

export function projectModal() {
  return {
    type: 'modal', callback_id: 'wp_project_create', title: { type: 'plain_text', text: 'Create your robot' }, submit: { type: 'plain_text', text: 'Create project' },
    blocks: [
      { type: 'input', block_id: 'name', label: { type: 'plain_text', text: 'Robot name' }, element: { type: 'plain_text_input', action_id: 'value' } },
      { type: 'input', optional: true, block_id: 'repo', label: { type: 'plain_text', text: 'Repository URL (if you have one)' }, element: { type: 'plain_text_input', action_id: 'value' } },
      { type: 'input', optional: true, block_id: 'hackatime', label: { type: 'plain_text', text: 'Hackatime project name(s)' }, hint: { type: 'plain_text', text: 'Separate names with commas. We use this to safely filter time.' }, element: { type: 'plain_text_input', action_id: 'value' } },
    ],
  };
}

export function sessionModal(sessions) {
  const options = sessions.map((session) => ({ text: { type: 'plain_text', text: `${session.fields.Focus || 'Work'} session started ${new Date(session.fields['Started At']).toLocaleDateString()}`.slice(0, 75) }, value: session.id }));
  return {
    type: 'modal', callback_id: 'wp_session_finish', title: { type: 'plain_text', text: 'Log progress' }, submit: { type: 'plain_text', text: 'Save log' },
    blocks: [
      { type: 'input', block_id: 'session', label: { type: 'plain_text', text: 'Session' }, element: { type: 'static_select', action_id: 'value', options } },
      { type: 'input', block_id: 'progress', label: { type: 'plain_text', text: 'What changed?' }, element: { type: 'plain_text_input', action_id: 'value', multiline: true } },
      { type: 'input', optional: true, block_id: 'evidence', label: { type: 'plain_text', text: 'Evidence link (optional)' }, hint: { type: 'plain_text', text: 'A Lapse link, commit, photo, or CAD/PCB preview is useful.' }, element: { type: 'plain_text_input', action_id: 'value' } },
    ],
  };
}

export const value = (state, block, action) => state.values?.[block]?.[action]?.value || '';
