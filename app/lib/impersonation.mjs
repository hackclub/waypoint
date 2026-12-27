import { AsyncLocalStorage } from 'node:async_hooks';
import crypto from 'node:crypto';

// Lets an administrator use a participant's private menu from the admin
// workspace. The normal Slack handlers run unchanged inside `actAs`; private
// views and messages are kept in this session instead of being sent to Slack,
// so nothing appears on the participant's screen. Public posts and Airtable
// writes are real.
const ttlMs = 30 * 60_000;
const maxSessions = 200;
const sessions = new Map();
const storage = new AsyncLocalStorage();

export const actingAdmin = () => storage.getStore() || null;
export const actAs = (session, work) => storage.run(session, work);

export function startActingSession({ adminId, participantId, slackId }) {
  for (const [id, session] of sessions) if (session.expiresAt < Date.now()) sessions.delete(id);
  while (sessions.size >= maxSessions) sessions.delete(sessions.keys().next().value);
  const session = { id: crypto.randomBytes(24).toString('base64url'), adminId, participantId, slackId, stack: [], notices: [], revision: 0, busy: false, expiresAt: Date.now() + ttlMs };
  sessions.set(session.id, session);
  return session;
}

// A session only ever answers to the administrator who opened it, and only for
// the participant it was opened for.
export function findActingSession(id, { adminId, participantId }) {
  const session = sessions.get(String(id || ''));
  if (!session || session.expiresAt < Date.now() || session.adminId !== adminId || session.participantId !== participantId) return null;
  session.expiresAt = Date.now() + ttlMs;
  return session;
}

export const currentView = (session) => session.stack.at(-1) || null;
export function showView(session, view, { replaceAll = false } = {}) {
  const entry = { id: `admin-${crypto.randomBytes(8).toString('hex')}`, view };
  if (replaceAll) session.stack = [entry]; else session.stack.push(entry);
  return entry;
}

// Returns a Slack-shaped response for private surfaces, or null when the call
// should really go to Slack.
export function capturePrivateSlackCall(method, body) {
  const session = actingAdmin();
  if (!session) return null;
  if (method === 'views.open' || method === 'views.push') return { ok: true, view: { id: showView(session, body.view).id } };
  if (method === 'views.update') {
    const entry = session.stack.find((item) => item.id === body.view_id);
    if (entry) entry.view = body.view;
    return { ok: true, view: { id: body.view_id } };
  }
  if (method === 'chat.postEphemeral') { session.notices.push({ text: body.text, blocks: body.blocks }); return { ok: true }; }
  return null;
}

const listed = (element, wanted) => (element.options || []).find((option) => option.value === wanted);

// Rebuilds Slack's view.state from the submitted form, accepting only options
// that were offered and enforcing the limits Slack's own client enforces.
export function readInputs(view, params, { requireAll = false } = {}) {
  const values = {}; const errors = {};
  for (const block of view.blocks) {
    if (block.type !== 'input') continue;
    const { element } = block; const name = `input:${block.block_id}`;
    let entry; let empty;
    if (element.type.startsWith('multi_')) {
      const chosen = params.getAll(name).map((item) => listed(element, item)).filter(Boolean);
      entry = { type: element.type, selected_options: chosen }; empty = !chosen.length;
    } else if (element.type.endsWith('select')) {
      const chosen = listed(element, params.get(name)) || null;
      entry = { type: element.type, selected_option: chosen }; empty = !chosen;
    } else {
      const text = String(params.get(name) || '').replace(/\r\n/g, '\n').trim();
      entry = { type: element.type, value: text || null }; empty = !text;
      if (element.max_length && text.length > element.max_length) errors[block.block_id] = `Use ${element.max_length} characters or fewer.`;
      if (text && element.type === 'url_text_input' && !(URL.canParse(text) && /^https?:$/.test(new URL(text).protocol))) errors[block.block_id] = 'Enter a full http or https link.';
    }
    if (empty && requireAll && !block.optional) errors[block.block_id] = 'This is required.';
    values[block.block_id] = { [element.action_id]: entry };
  }
  return { values, errors };
}

// Resolves a pressed control against the blocks that were actually shown.
export function pressedAction(blocks, position) {
  const [blockIndex, elementIndex, optionIndex] = String(position).split(':').map(Number);
  const block = blocks?.[blockIndex];
  const element = block?.type === 'actions' ? block.elements[elementIndex] : block?.type === 'section' ? block.accessory : null;
  if (!element || Object.hasOwn(element, 'url')) return null;
  if (element.type === 'button') return { type: 'button', action_id: element.action_id, value: element.value };
  if (element.type === 'overflow') { const option = element.options[optionIndex]; return option ? { type: 'overflow', action_id: element.action_id, selected_option: option } : null; }
  return null;
}
