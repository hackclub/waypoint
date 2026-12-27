import { escapeHtml, windowPage } from './html.mjs';

// Draws the read-only subset of Block Kit that ROSie's /waypoint menu uses, for
// the admin preview. Nothing here is interactive: buttons and links are plain
// spans, so an administrator can never act as the participant by accident.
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
    .replace(/`([^`\n]+)`/g, (_, code) => park(`<code>${escapeHtml(decode(code))}</code>`))
    .replace(/<([^<>|]+)(?:\|([^<>]*))?>/g, (_, target, label) => park(`<span class="sk-link">${escapeHtml(decode(label || target))}</span>`))
    .replace(shortcode, (match, name) => Object.hasOwn(images, name) ? park(emojiHtml(name, images)) : match)))
    .replace(/(^|[^\w*])\*(\S(?:[^*\n]*\S)?)\*(?![\w*])/g, '$1<b>$2</b>')
    .replace(/(^|[^\w_])_(\S(?:[^_\n]*\S)?)_(?![\w_])/g, '$1<i>$2</i>')
    .replace(/(^|[^\w~])~(\S(?:[^~\n]*\S)?)~(?![\w~])/g, '$1<s>$2</s>');
  return restore(html);
}

const textHtml = (text, images) => text?.type === 'mrkdwn' ? mrkdwnHtml(text.text, images) : plainHtml(text?.text, images);
const unsupported = (type) => `<span class="sk-unsupported">Preview cannot draw: ${escapeHtml(type)}</span>`;
const buttonHtml = (text, style, images) => `<span class="sk-button${['primary', 'danger'].includes(style) ? ` sk-${style}` : ''}">${textHtml(text, images)}</span>`;
const elementHtml = (element, images) => element.type === 'button' ? buttonHtml(element.text, element.style, images) : unsupported(element.type);

function blockHtml(block, images) {
  switch (block.type) {
    case 'header': return `<div class="sk-header">${textHtml(block.text, images)}</div>`;
    case 'divider': return '<hr class="sk-divider">';
    case 'context': return `<div class="sk-context">${block.elements.map((item) => `<span>${textHtml(item, images)}</span>`).join('')}</div>`;
    case 'actions': return `<div class="sk-actions">${block.elements.map((element) => elementHtml(element, images)).join('')}</div>`;
    case 'section': return `<div class="sk-section"><div class="sk-text">${block.text ? textHtml(block.text, images) : ''}${block.fields ? `<div class="sk-fields">${block.fields.map((item) => `<div>${textHtml(item, images)}</div>`).join('')}</div>` : ''}</div>${block.accessory ? elementHtml(block.accessory, images) : ''}</div>`;
    default: return `<div>${unsupported(block.type)}</div>`;
  }
}

export function modalHtml(view, images = {}) {
  return `<div class="sk-modal"><div class="sk-title"><span class="sk-app" aria-hidden="true">R</span><b>${textHtml(view.title, images)}</b><span class="sk-x" aria-hidden="true">×</span></div><div class="sk-body">${view.blocks.map((block) => blockHtml(block, images)).join('')}</div><div class="sk-footer">${view.close ? buttonHtml(view.close, '', images) : ''}${view.submit ? buttonHtml(view.submit, 'primary', images) : ''}</div></div>`;
}

export const modalStyles = `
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
  .preview .notice{margin-bottom:12px}
`;

export function previewPage({ view, name, participantId, images = {} }) {
  const missingEmoji = !Object.values(images).some(Boolean);
  return windowPage({
    title: `ROSie preview - ${name}`,
    styles: modalStyles,
    body: `<main class="preview"><header><div><p class="eyebrow">/waypoint</p><h1>${escapeHtml(name)}</h1><p>The menu this participant gets when they run /waypoint now.</p></div><a class="button" href="/admin?tab=participants&participant=${encodeURIComponent(participantId)}">Back to participant</a></header>${missingEmoji ? '<div class="notice">Custom emoji are shown as names because Slack did not return their images. ROSie needs the <b>emoji:read</b> scope.</div>' : ''}<div class="sk-stage">${modalHtml(view, images)}</div><details class="raw"><summary>Block Kit JSON</summary><pre>${escapeHtml(JSON.stringify(view, null, 2))}</pre></details></main>`,
    status: ['Read-only: buttons and links do nothing here.', 'ROSie picks some greetings at random, so wording can vary.'],
  });
}
