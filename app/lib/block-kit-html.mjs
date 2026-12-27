import { escapeHtml, windowPage } from './html.mjs';

// Draws the subset of Block Kit that ROSie's private menu uses. Without `ui` the
// result is inert. With it, controls submit their position in the block list;
// the server looks up what was there, so a page can never invent an action.
const shortcode = /:([a-z0-9_+-]+):/g;

function emojiHtml(name, images) {
  const url = images[name];
  return url
    ? `<img class="sk-emoji" src="${escapeHtml(url)}" alt=":${name}:" title=":${name}:">`
    : `<span class="sk-emoji-missing">:${name}:</span>`;
}

// Only Waypoint's own shortcodes are listed in `images`; other colon-delimited
// text is left exactly as written.
const plainHtml = (text, images) => escapeHtml(text).replace(shortcode, (match, name) => Object.hasOwn(images, name) ? emojiHtml(name, images) : match);

const decode = (text) => text.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

export function mrkdwnHtml(text, images = {}) {
  // Finished HTML is parked behind NUL-delimited tokens so the formatting rules
  // below cannot rewrite the inside of a link, code span, or image URL.
  const parked = [];
  const park = (html) => `\0${parked.push(html) - 1}\0`;
  const restore = (html) => html.replace(/\0(\d+)\0/g, (_, index) => restore(parked[index]));
  const html = escapeHtml(decode(String(text ?? '').replace(/\0/g, '')
    .replace(/```\n?([\s\S]+?)```/g, (_, code) => park(`<pre class="sk-pre">${escapeHtml(decode(code))}</pre>`))
    .replace(/`([^`\n]+)`/g, (_, code) => park(`<code>${escapeHtml(decode(code))}</code>`))
    .replace(/<([^<>|]+)(?:\|([^<>]*))?>/g, (_, target, label) => park(`<span class="sk-link">${escapeHtml(decode(label || target))}</span>`))
    .replace(shortcode, (match, name) => Object.hasOwn(images, name) ? park(emojiHtml(name, images)) : match)))
    .replace(/(^|[^\w*])\*(\S(?:[^*\n]*\S)?)\*(?![\w*])/g, '$1<b>$2</b>')
    .replace(/(^|[^\w_])_(\S(?:[^_\n]*\S)?)_(?![\w_])/g, '$1<i>$2</i>')
    .replace(/(^|[^\w~])~(\S(?:[^~\n]*\S)?)~(?![\w~])/g, '$1<s>$2</s>')
    .replace(/^(?:&gt;[^\n]*(?:\n|$))+/gm, (quote) => `<blockquote class="sk-quote">${quote.replace(/^&gt; ?/gm, '').replace(/\n$/, '')}</blockquote>`);
  return restore(html);
}

const textHtml = (text, images) => text?.type === 'mrkdwn' ? mrkdwnHtml(text.text, images) : plainHtml(text?.text, images);
const unsupported = (type) => `<span class="sk-unsupported">Preview cannot draw: ${escapeHtml(type)}</span>`;
const styleClass = (style) => ['primary', 'danger'].includes(style) ? ` sk-${style}` : '';
const buttonHtml = (text, style, images) => `<span class="sk-button${styleClass(style)}">${textHtml(text, images)}</span>`;
const pressHtml = (text, style, images, press, { submit = false } = {}) => `<button class="sk-button${styleClass(style)}" type="submit" name="press" value="${escapeHtml(press)}"${submit ? '' : ' formnovalidate'}>${textHtml(text, images)}</button>`;

function elementHtml(element, images, ui, position) {
  if (!['button', 'overflow'].includes(element.type)) return unsupported(element.type);
  if (element.type === 'button') {
    if (Object.hasOwn(element, 'url')) {
      if (ui && /^https?:\/\//i.test(element.url)) return `<a class="sk-button${styleClass(element.style)}" href="${escapeHtml(element.url)}" target="_blank" rel="noopener noreferrer">${textHtml(element.text, images)}</a>`;
      return ui ? `<span class="sk-button sk-off" title="Only the participant can use this link">${textHtml(element.text, images)}</span>` : buttonHtml(element.text, element.style, images);
    }
    if (!ui?.press) return buttonHtml(element.text, element.style, images);
    const press = `${ui.press}:${position}`;
    if (!element.confirm) return pressHtml(element.text, element.style, images, press);
    const { title, text, confirm } = element.confirm;
    return `<details class="sk-menu"><summary class="sk-button${styleClass(element.style)}">${textHtml(element.text, images)}</summary><div class="sk-pop"><b>${textHtml(title, images)}</b><div>${textHtml(text, images)}</div>${pressHtml(confirm, 'danger', images, press)}</div></details>`;
  }
  if (!ui?.press) return buttonHtml({ type: 'plain_text', text: '⋯' }, '', images);
  return `<details class="sk-menu"><summary class="sk-button" aria-label="More options">⋯</summary><div class="sk-pop">${element.options.map((option, index) => pressHtml(option.text, '', images, `${ui.press}:${position}:${index}`)).join('')}</div></details>`;
}

function inputHtml(block, images, ui) {
  const { element } = block; const id = escapeHtml(`input:${block.block_id}`);
  const draft = ui?.draft?.[block.block_id]?.[element.action_id]; const error = ui?.errors?.[block.block_id];
  const attributes = `name="${id}"${block.optional ? '' : ' required'}${ui?.press ? '' : ' disabled'}`;
  const placeholder = element.placeholder ? ` placeholder="${escapeHtml(element.placeholder.text)}"` : '';
  let control;
  if (element.type.endsWith('select')) {
    const multiple = element.type.startsWith('multi_');
    const chosen = new Set((draft ? draft.selected_options || [draft.selected_option] : element.initial_options || [element.initial_option]).filter(Boolean).map((option) => option.value));
    const options = (element.options || []).map((option) => `<option value="${escapeHtml(option.value)}"${chosen.has(option.value) ? ' selected' : ''}>${escapeHtml(option.text.text)}</option>`).join('');
    control = `<select ${attributes}${multiple ? ' multiple size="8"' : ''}>${multiple ? '' : `<option value="">${escapeHtml(element.placeholder?.text || 'Choose')}</option>`}${options}</select>`;
  } else if (['plain_text_input', 'url_text_input'].includes(element.type)) {
    const text = escapeHtml(draft ? draft.value || '' : element.initial_value || ''); const limits = element.max_length ? ` maxlength="${Number(element.max_length)}"` : '';
    control = element.multiline ? `<textarea ${attributes}${placeholder}${limits} rows="4">\n${text}</textarea>` : `<input type="${element.type === 'url_text_input' ? 'url' : 'text'}" ${attributes}${placeholder}${limits} value="${text}">`;
  } else control = unsupported(element.type);
  return `<label class="sk-input"><b>${textHtml(block.label, images)}${block.optional ? ' <i>(optional)</i>' : ''}</b>${control}${error ? `<span class="sk-error">${escapeHtml(error)}</span>` : ''}${block.hint ? `<small>${textHtml(block.hint, images)}</small>` : ''}</label>`;
}

function blockHtml(block, images, ui, index) {
  switch (block.type) {
    case 'header': return `<div class="sk-header">${textHtml(block.text, images)}</div>`;
    case 'divider': return '<hr class="sk-divider">';
    case 'context': return `<div class="sk-context">${block.elements.map((item) => `<span>${textHtml(item, images)}</span>`).join('')}</div>`;
    case 'actions': return `<div class="sk-actions">${block.elements.map((element, position) => elementHtml(element, images, ui, `${index}:${position}`)).join('')}</div>`;
    case 'section': return `<div class="sk-section"><div class="sk-text">${block.text ? textHtml(block.text, images) : ''}${block.fields ? `<div class="sk-fields">${block.fields.map((item) => `<div>${textHtml(item, images)}</div>`).join('')}</div>` : ''}</div>${block.accessory ? elementHtml(block.accessory, images, ui, `${index}:0`) : ''}</div>`;
    case 'input': return inputHtml(block, images, ui);
    default: return `<div>${unsupported(block.type)}</div>`;
  }
}

const blocksHtml = (blocks, images, ui) => blocks.map((block, index) => blockHtml(block, images, ui, index)).join('');

export function modalHtml(view, images = {}, ui = null) {
  const close = view.close ? ui?.press ? pressHtml(view.close, '', images, 'close') : buttonHtml(view.close, '', images) : '';
  const submit = view.submit ? ui?.press ? pressHtml(view.submit, 'primary', images, 'submit', { submit: view.submit.text !== 'Back' }) : buttonHtml(view.submit, 'primary', images) : '';
  return `<div class="sk-modal"><div class="sk-title"><span class="sk-app" aria-hidden="true">R</span><b>${textHtml(view.title, images)}</b><span class="sk-x" aria-hidden="true">×</span></div><div class="sk-body">${blocksHtml(view.blocks, images, ui)}</div><div class="sk-footer">${close}${submit}</div></div>`;
}

// A posted message, drawn without working controls.
export const messageHtml = (blocks, images = {}) => `<div class="sk-modal sk-message"><div class="sk-body"><div><b>Rosie</b> <span class="sk-emoji-missing">APP</span></div>${blocksHtml(blocks, images)}</div></div>`;

export const modalStyles = `
  .sk-pre{margin:4px 0;padding:8px;border:1px solid #ddd;border-radius:4px;background:#f8f8f8;font:12px Consolas,monospace;white-space:pre-wrap}.sk-quote{margin:4px 0;padding-left:12px;border-left:4px solid #ddd}
  .sk-stage{display:flex;justify-content:center;align-items:flex-start;padding:28px 12px;background:#6b6b6b;box-shadow:var(--sunken)}
  .sk-modal{width:520px;max-width:100%;background:#fff;color:#1d1c1d;border-radius:8px;box-shadow:0 12px 40px rgba(0,0,0,.35);font:15px/1.467 Lato,"Slack-Lato","Helvetica Neue",Helvetica,Arial,sans-serif}
  .sk-title{display:flex;align-items:center;gap:10px;padding:18px 24px;font-size:20px}.sk-title b{flex:1;font-weight:700}
  .sk-app{width:28px;height:28px;border-radius:6px;background:#465985;color:#fff;font-size:16px;font-weight:700;line-height:28px;text-align:center}.sk-x{color:#616061;font-size:26px;line-height:1}
  .sk-body{padding:0 24px 16px;display:grid;gap:14px}.sk-body>*{min-width:0}
  .sk-header{font-size:18px;font-weight:700;line-height:1.33}
  .sk-divider{width:100%;height:1px;margin:0;border:0;background:#ddd}
  .sk-section{display:flex;gap:16px;align-items:flex-start}.sk-text{flex:1;min-width:0;white-space:pre-wrap;overflow-wrap:anywhere}.sk-text b{font-weight:700}
  .sk-fields{display:grid;grid-template-columns:1fr 1fr;gap:8px 16px}
  .sk-context{display:flex;flex-wrap:wrap;gap:4px 8px;color:#616061;font-size:13px}
  .sk-actions{display:flex;flex-wrap:wrap;gap:8px}
  .sk-button{flex:none;display:inline-flex;align-items:center;height:36px;padding:0 12px;border:1px solid #bbb;border-radius:8px;background:#fff;font-size:15px;font-weight:700;white-space:nowrap;cursor:default}
  .sk-button.sk-primary{background:#007a5a;border-color:#007a5a;color:#fff}.sk-button.sk-danger{background:#e01e5a;border-color:#e01e5a;color:#fff}
  .sk-footer{display:flex;justify-content:flex-end;gap:12px;padding:16px 24px 20px}
  .sk-link{color:#1264a3}.sk-modal code{padding:2px 3px;border:1px solid #ddd;border-radius:3px;background:#f8f8f8;color:#c01343;font:12px Consolas,monospace}
  .sk-emoji{width:22px;height:22px;object-fit:contain;vertical-align:bottom}
  .sk-emoji-missing{padding:1px 4px;border-radius:4px;background:#f0f0f0;color:#616061;font-size:12px}
  .sk-unsupported{padding:4px 6px;border:1px dashed #e01e5a;color:#b0003a;font-size:12px}
  .raw{margin-top:14px}.raw summary{cursor:pointer}.raw pre{margin:8px 0 0;padding:10px;background:#fff;box-shadow:var(--sunken);white-space:pre-wrap;overflow-wrap:anywhere}
  .preview .notice{margin-bottom:12px}.preview .notice .sk-actions,.preview .notice .sk-section{margin-top:6px}.preview .acting{background:#800000;color:#fff}
  button.sk-button{font-family:inherit;color:inherit;cursor:pointer}a.sk-button{color:inherit;text-decoration:none;cursor:pointer}summary.sk-button{list-style:none;cursor:pointer}summary.sk-button::-webkit-details-marker{display:none}
  button.sk-button:hover,a.sk-button:hover,summary.sk-button:hover{filter:brightness(.94)}.sk-modal :focus-visible{outline:2px solid #1264a3;outline-offset:2px}.sk-off{opacity:.5;cursor:not-allowed}.sk-default{display:none}
  .sk-menu{position:relative}.sk-pop{position:absolute;right:0;z-index:2;display:grid;gap:8px;min-width:220px;max-width:300px;margin-top:4px;padding:12px;background:#fff;border:1px solid #bbb;border-radius:8px;box-shadow:0 6px 20px rgba(0,0,0,.25);font-size:14px}.sk-actions .sk-pop{right:auto;left:0}
  .sk-input{gap:6px}.sk-input input,.sk-input select,.sk-input textarea{background:#fff;border:1px solid #868686;border-radius:4px;box-shadow:none;padding:8px 10px;font-size:15px}.sk-input small{color:#616061;font-size:13px}.sk-error{color:#b0003a;font-size:13px}
  .sk-stage form{width:520px;max-width:100%}.sk-stage{flex-wrap:wrap;gap:20px}.sk-thread{padding:18px 24px}.sk-thread .sk-body{padding:0}
`;

// The page an administrator uses to act as a participant. Everything here is
// plain forms, so it works under the admin page's no-inline-script policy.
export function actingPage({ view, nested = false, thread = null, canReply = false, notices = [], errors = {}, draft = null, name, participantId, form, images = {} }) {
  const missingEmoji = !Object.values(images).some(Boolean);
  const participant = encodeURIComponent(participantId);
  // Enter presses a form's first button, so make that the form's own submit.
  const open = (fallback) => `<form method="post" action="/admin/participants/${participant}/preview">${Object.entries(form).map(([key, value]) => `<input type="hidden" name="${escapeHtml(key)}" value="${escapeHtml(value)}">`).join('')}<button class="sk-default" type="submit" name="press" value="${fallback}" tabindex="-1" aria-hidden="true"></button>`;
  const noticeHtml = ({ text, blocks }) => `<div class="notice" role="status">${mrkdwnHtml(text, images)}${blocks ? blocksHtml(blocks, images, {}) : ''}</div>`;
  const closable = nested ? view : { ...view, close: undefined };
  const threadHtml = thread ? `${open('reply')}<div class="sk-modal sk-thread"><div class="sk-body"><div class="sk-header">Build thread</div>${blocksHtml(thread, images, { press: 'thread' })}${canReply ? `<label class="sk-input"><b>Their written update</b><textarea name="reply" rows="4" maxlength="1000"></textarea><small>Saved as their build update. Your text is not posted in Slack.</small></label><div class="sk-actions">${pressHtml({ type: 'plain_text', text: 'Save update' }, 'primary', images, 'reply')}</div>` : ''}</div></div></form>` : '';
  return windowPage({
    title: `Acting as ${name}`,
    styles: modalStyles,
    body: `<main class="preview"><header><div><p class="eyebrow">/waypoint</p><h1>${escapeHtml(name)}</h1><p>The menu this participant gets when they run /waypoint now.</p></div><div class="actions"><a class="button" href="/admin/participants/${participant}/preview">Start over</a><a class="button" href="/admin?tab=participants&participant=${participant}">Back to participant</a></div></header><div class="notice acting"><b>You are acting as this participant.</b> Changes are real: they update their records and can post publicly in Slack in their name. Each action is logged under your account.</div>${notices.map(noticeHtml).join('')}${missingEmoji ? '<div class="notice">Custom emoji are shown as names because Slack did not return their images. ROSie needs the <b>emoji:read</b> scope.</div>' : ''}<div class="sk-stage">${open('submit')}${modalHtml(closable, images, { press: 'view', errors, draft })}</form>${threadHtml}</div><details class="raw"><summary>Block Kit JSON</summary><pre>${escapeHtml(JSON.stringify(view, null, 2))}</pre></details></main>`,
    status: ['The participant cannot see this menu, only its results.', 'ROSie picks some greetings at random, so wording can vary.'],
  });
}
