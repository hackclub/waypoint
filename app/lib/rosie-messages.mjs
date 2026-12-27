import { actions, button, linkButton, section, slack, slackGet } from './slack.mjs';

// Messages an administrator writes and posts as ROSie. Slack holds scheduled
// messages itself, so they survive restarts and need no table of our own.
export const maxText = 3000;
export const emptyMessage = 'Write a message first.';
const maxBlocks = 50;
const minDelaySeconds = 60;
const maxDelaySeconds = 120 * 24 * 60 * 60;

// People type & and < as they would in Slack, but the API needs them escaped
// unless they are part of a real link, mention, or existing entity.
export const normalizeMrkdwn = (text) => String(text || '').replace(/\r\n/g, '\n').trim()
  .replace(/&(?!(?:amp|lt|gt);)/g, '&amp;')
  .replace(/<(?!(?:https?:\/\/|mailto:|tel:|[@#][A-Z0-9]|!)[^<>\n]*>)/g, '&lt;');

function customBlocks(source, errors) {
  if (!String(source || '').trim()) return [];
  try {
    const parsed = JSON.parse(source);
    const blocks = Array.isArray(parsed) ? parsed : parsed?.blocks;
    if (Array.isArray(blocks) && blocks.every((block) => block && typeof block === 'object' && typeof block.type === 'string')) return blocks;
    errors.push('Block Kit JSON must be a list of blocks, or an object with a "blocks" list.');
  } catch (error) {
    errors.push(`Block Kit JSON could not be read: ${error.message}`);
  }
  return [];
}

export function buildMessage(input) {
  const errors = [];
  const text = normalizeMrkdwn(input.text);
  if (text.length > maxText) errors.push(`The message is ${text.length} characters. Slack allows ${maxText}.`);
  const extra = customBlocks(input.blocksJson, errors);
  const buttons = [];
  for (const number of [1, 2]) {
    const label = String(input[`linkLabel${number}`] || '').trim();
    const url = String(input[`linkUrl${number}`] || '').trim();
    if (!label && !url) continue;
    if (!label || !URL.canParse(url) || !/^https?:$/.test(new URL(url).protocol)) errors.push(`Link button ${number} needs a label and a full http or https link.`);
    else buttons.push(linkButton(label, `rosie_link_${number}`, url));
  }
  const menuLabel = String(input.menuLabel || '').trim();
  if (menuLabel) buttons.push(button(menuLabel, 'wp_open_home', undefined, 'primary'));
  if (!text && !extra.length) errors.push(emptyMessage);
  const blocks = [...(text ? [section(text)] : []), ...extra, ...(buttons.length ? [actions(buttons)] : [])];
  if (blocks.length > maxBlocks) errors.push(`Slack allows ${maxBlocks} blocks in one message.`);
  // Plain text stays a plain message, so it looks like anyone else's post.
  return { errors, blocks, message: { text: text || 'A message from ROSie', ...((extra.length || buttons.length) && { blocks }) } };
}

export function readSendTime(input, now = Date.now()) {
  // The browser converts the administrator's local time to an exact instant.
  if (!String(input.sendAtLocal || '').trim()) return { error: 'Choose when to send this message.' };
  const postAt = Number(input.sendAt);
  if (!input.sendAt || !Number.isSafeInteger(postAt)) return { error: 'That send time could not be read. Choose it again.' };
  const delay = postAt - now / 1000;
  if (delay < minDelaySeconds) return { error: 'Choose a time at least a minute from now.' };
  if (delay > maxDelaySeconds) return { error: 'Slack can only schedule messages up to 120 days ahead.' };
  return { postAt };
}

async function memberChannels(types) {
  const channels = [];
  let cursor = '';
  do {
    const page = await slackGet('users.conversations', { types, exclude_archived: true, limit: 200, cursor });
    channels.push(...(page.channels || []));
    cursor = page.response_metadata?.next_cursor || '';
  } while (cursor);
  return channels.map(({ id, name, is_private: isPrivate }) => ({ id, name, isPrivate: Boolean(isPrivate) })).sort((a, b) => a.name.localeCompare(b.name));
}

// Every channel ROSie has been invited to. Private ones need groups:read.
export async function rosieChannels() {
  try {
    return { channels: await memberChannels('public_channel,private_channel'), privateHidden: false };
  } catch (error) {
    if (error.slackError !== 'missing_scope') throw error;
    return { channels: await memberChannels('public_channel'), privateHidden: true };
  }
}

export async function scheduledMessages() {
  const messages = [];
  let cursor = '';
  do {
    const page = await slack('chat.scheduledMessages.list', { limit: 100, ...(cursor && { cursor }) });
    messages.push(...(page.scheduled_messages || []));
    cursor = page.response_metadata?.next_cursor || '';
  } while (cursor);
  return messages.sort((a, b) => a.post_at - b.post_at);
}

export async function deliver({ channel, message, postAt }) {
  if (postAt) {
    await slack('chat.scheduleMessage', { channel, post_at: postAt, ...message });
    return { channel, ts: '' };
  }
  const posted = await slack('chat.postMessage', { channel, ...message });
  return { channel, ts: posted.ts || '' };
}

export const cancelScheduled = (channel, id) => slack('chat.deleteScheduledMessage', { channel, scheduled_message_id: id });

// Only an explicit answer from Slack proves that nothing was posted.
export function deliveryError(error) {
  if (!error.slackError) return 'Slack did not confirm this message, so it may have been posted. Check the channel and the scheduled list before trying again.';
  const details = (error.slackDetails || []).join(' ');
  return `Slack refused this message, so nothing was posted: ${error.slackError}${details ? `. ${details}` : ''}`;
}
