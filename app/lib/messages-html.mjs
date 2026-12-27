import { messageHtml, modalStyles } from './block-kit-html.mjs';
import { escapeHtml } from './html.mjs';
import { emptyMessage, maxText } from './rosie-messages.mjs';

const hidden = (name, value) => `<input type="hidden" name="${name}" value="${escapeHtml(value)}">`;
const notice = (html) => `<div class="notice" role="status">${html}</div>`;
const when = (epoch) => `<time data-epoch="${Number(epoch)}">${escapeHtml(new Date(Number(epoch) * 1000).toISOString().replace('T', ' ').slice(0, 16))} UTC</time>`;

const styles = `${modalStyles}
  .composer{display:grid;grid-template-columns:minmax(0,1.2fr) minmax(0,1fr);gap:12px}.composer .form{border:0;box-shadow:none;margin:0;padding:0}
  .toolbar{grid-column:1/-1;display:flex;flex-wrap:wrap;gap:4px}.toolbar .button{min-width:30px;padding:4px 8px}.composer textarea[name=text]{min-height:180px}
  .form details,.form .actions,.form .help{grid-column:1/-1}.form details>summary{cursor:pointer;padding:3px 0}.form details>label{margin-top:8px}.help{margin:0;line-height:1.5}
  .emoji-results{display:flex;flex-wrap:wrap;gap:3px;max-height:190px;overflow:auto;margin-top:6px;padding:6px;background:#fff;box-shadow:var(--sunken)}
  .emoji-results button{display:grid;place-items:center;min-width:34px;height:34px;border:1px solid transparent;background:none;cursor:pointer;font:inherit}.emoji-results button:hover,.emoji-results button:focus-visible{border-color:#000}.emoji-results img{width:24px;height:24px;object-fit:contain}
  .sk-message{padding-top:16px}.scheduled{margin-top:12px}.scheduled td:nth-child(3){white-space:pre-wrap;overflow-wrap:anywhere}
  @media(max-width:980px){.composer{grid-template-columns:1fr}}
`;

// Static: nothing from the page's data is ever written into this script.
const script = `<script>
(() => {
  for (const time of document.querySelectorAll('time[data-epoch]')) time.textContent = new Date(time.dataset.epoch * 1000).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
  const form = document.getElementById('rosie-message');
  const key = 'waypoint-rosie-draft';
  const saved = ['channel', 'text', 'linkLabel1', 'linkUrl1', 'linkLabel2', 'linkUrl2', 'menuLabel', 'blocksJson', 'sendAtLocal'];
  const text = form.elements.text;
  const preview = document.getElementById('rosie-preview');
  const store = (work) => { try { return work(); } catch { return null; } };
  if (form.dataset.clear) store(() => localStorage.removeItem(key));
  else if (!form.dataset.filled) {
    const draft = store(() => JSON.parse(localStorage.getItem(key))) || {};
    for (const name of saved) if (draft[name]) form.elements[name].value = draft[name];
    if (form.elements.channel.selectedIndex < 0) form.elements.channel.value = '';
  }
  let previewRun = 0; let previewTimer;
  const drawPreview = async () => {
    const run = ++previewRun;
    try {
      const response = await fetch('/admin/messages/preview', { method: 'POST', body: new URLSearchParams(new FormData(form)) });
      if (!response.ok) throw new Error();
      const { html } = await response.json();
      if (run === previewRun) preview.innerHTML = html;
    } catch { if (run === previewRun) preview.textContent = 'The preview could not be loaded. Reload the page if this continues.'; }
  };
  const changed = () => {
    store(() => localStorage.setItem(key, JSON.stringify(Object.fromEntries(saved.map((name) => [name, form.elements[name].value])))));
    clearTimeout(previewTimer); previewTimer = setTimeout(drawPreview, 300);
  };
  form.addEventListener('input', (event) => { if (event.target.name) changed(); });
  // Enter in a small field must never send a message.
  form.addEventListener('keydown', (event) => { if (event.key === 'Enter' && event.target.tagName === 'INPUT') event.preventDefault(); });
  const insert = (before, after = '') => {
    const { selectionStart: start, selectionEnd: end } = text;
    const chosen = text.value.slice(start, end);
    text.setRangeText(before + chosen + after, start, end, 'end');
    text.focus();
    if (after) text.setSelectionRange(start + before.length, start + before.length + chosen.length);
    changed();
  };
  form.addEventListener('click', (event) => {
    const tool = event.target.closest('[data-before]'); if (tool) insert(tool.dataset.before, tool.dataset.after);
    const emoji = event.target.closest('[data-emoji]'); if (emoji) insert(':' + emoji.dataset.emoji + ':');
  });
  const search = document.getElementById('emoji-search'); const results = document.getElementById('emoji-results');
  let emojiRun = 0; let emojiTimer;
  const findEmoji = async () => {
    const run = ++emojiRun;
    try {
      const response = await fetch('/admin/messages/emoji?q=' + encodeURIComponent(search.value));
      if (!response.ok) throw new Error();
      const { emoji } = await response.json();
      if (run !== emojiRun) return;
      results.replaceChildren(...emoji.map(({ name, url }) => {
        const choice = document.createElement('button'); choice.type = 'button'; choice.dataset.emoji = name; choice.title = ':' + name + ':';
        if (url) { const image = document.createElement('img'); image.src = url; image.alt = ':' + name + ':'; image.loading = 'lazy'; choice.append(image); } else choice.textContent = ':' + name + ':';
        return choice;
      }));
      if (!emoji.length) results.textContent = 'No custom emoji match.';
    } catch { if (run === emojiRun) results.textContent = 'Emoji could not be loaded.'; }
  };
  document.getElementById('emoji-picker').addEventListener('toggle', (event) => { if (event.target.open && !results.childNodes.length) findEmoji(); });
  search.addEventListener('input', () => { clearTimeout(emojiTimer); emojiTimer = setTimeout(findEmoji, 200); });
  let sending = false;
  window.addEventListener('pageshow', () => { sending = false; });
  form.addEventListener('submit', (event) => {
    if (sending) return event.preventDefault();
    const local = form.elements.sendAtLocal.value;
    form.elements.sendAt.value = local ? Math.floor(new Date(local).getTime() / 1000) : '';
    const now = event.submitter?.value === 'send';
    const pings = /<!(channel|here|everyone|subteam)/.test(text.value + form.elements.blocksJson.value);
    const place = form.elements.channel.selectedOptions[0]?.textContent || 'this channel';
    const warnings = [now && 'Send this to ' + place + ' as ROSie now?', pings && 'It will notify a whole group of people.'].filter(Boolean);
    if (warnings.length && !confirm(warnings.join('\\n\\n'))) return event.preventDefault();
    sending = true;
  });
  drawPreview();
})();
</script>`;

const tools = [['*', '*', '<b>B</b>', 'Bold'], ['_', '_', '<i>I</i>', 'Italic'], ['~', '~', '<s>S</s>', 'Strikethrough'], ['`', '`', 'Code', 'Inline code'], ['```\n', '\n```', 'Code block', 'Code block'], ['\n> ', '', 'Quote', 'Quote'], ['\n• ', '', 'List', 'Bulleted list item'], ['<https://example.com|', '>', 'Link', 'Link']];

export function messagePreview({ errors, blocks }, images) {
  const shown = errors.filter((error) => error !== emptyMessage);
  const problems = shown.length ? notice(shown.map((error) => escapeHtml(error)).join('<br>')) : '';
  if (!blocks.length) return problems || 'Nothing written yet.';
  // Pasted blocks can have any shape; Slack, not this preview, is the judge.
  try { return problems + messageHtml(blocks, images); } catch { return `${problems}${notice('The preview cannot draw these blocks. Slack may still accept them.')}`; }
}

export function messagesPage({ csrf, messageId, channels, privateHidden = false, scheduled, draft = null, errors = [], done = null }) {
  const value = (name) => escapeHtml(draft?.[name] || '');
  const input = (name, label, attributes = '') => `<label>${label}<input name="${name}" value="${value(name)}" ${attributes}></label>`;
  const channelName = (id) => { const channel = channels?.find((item) => item.id === id); return channel ? `#${channel.name}` : id; };
  const doneHtml = !done ? '' : notice(done.kind === 'sent'
    ? `Sent to ${escapeHtml(channelName(done.channel))}.${done.ts ? ` <a href="https://slack.com/archives/${escapeHtml(done.channel)}/p${escapeHtml(done.ts.replace('.', ''))}" target="_blank" rel="noreferrer">Open in Slack</a>` : ''}`
    : done.kind === 'scheduled' ? `Scheduled for ${escapeHtml(channelName(done.channel))}.` : 'Scheduled message cancelled.');
  const problems = [
    ...errors,
    ...(channels ? channels.length ? [] : ['ROSie is not in any channels yet. Invite ROSie to a channel, then reload this page.'] : ['Slack did not return ROSie’s channels, so nothing can be sent right now. Reload to try again.']),
    ...(privateHidden ? ['Private channels are hidden because ROSie is missing the groups:read scope. Reinstall the Slack app from the current manifest to list them.'] : []),
  ].map((text) => notice(escapeHtml(text))).join('');
  const options = (channels || []).map((channel) => `<option value="${escapeHtml(channel.id)}"${draft?.channel === channel.id ? ' selected' : ''}>#${escapeHtml(channel.name)}${channel.isPrivate ? ' (private)' : ''}</option>`).join('');
  const rows = (scheduled || []).map((item) => `<tr><td>${when(item.post_at)}</td><td>${escapeHtml(channelName(item.channel_id))}</td><td>${escapeHtml(item.text || '')}</td><td><form method="post" action="/admin/messages/cancel">${hidden('csrf', csrf)}${hidden('channel', item.channel_id)}${hidden('id', item.id)}<button class="button danger" type="submit">Cancel</button></form></td></tr>`).join('');
  const content = `<header><div><p class="eyebrow">ROSIE</p><h1>Messages</h1><p>Write lore and announcements as ROSie. Your draft is saved in this browser until you send it.</p></div></header>${doneHtml}${problems}
<section class="composer"><div class="panel"><form id="rosie-message" class="form" method="post" action="/admin/messages"${draft ? ' data-filled="1"' : ''}${['sent', 'scheduled'].includes(done?.kind) ? ' data-clear="1"' : ''}>${hidden('csrf', csrf)}${hidden('messageId', messageId)}${hidden('sendAt', '')}
<label class="wide">Channel<select name="channel" required><option value="">Choose a channel</option>${options}</select></label>
<div class="toolbar">${tools.map(([before, after, label, title]) => `<button class="button" type="button" title="${title}" data-before="${escapeHtml(before)}" data-after="${escapeHtml(after)}">${label}</button>`).join('')}</div>
<label class="wide">Message<textarea name="text" maxlength="${maxText}">\n${value('text')}</textarea></label>
<details id="emoji-picker"><summary>Custom emoji</summary><label>Search<input id="emoji-search" autocomplete="off"></label><div class="emoji-results" id="emoji-results"></div></details>
<details><summary>Formatting help</summary><p class="help">*bold* _italic_ ~strike~ \`code\` &gt; quote<br>Link: &lt;https://example.com|label&gt;<br>Mention a person: &lt;@U123&gt;, a channel: &lt;#C123&gt;, everyone in it: &lt;!channel&gt;<br>Standard emoji such as :wave: also work in Slack but show as text in the preview.</p></details>
<details${['linkLabel1', 'linkUrl1', 'linkLabel2', 'linkUrl2', 'menuLabel', 'blocksJson'].some((name) => draft?.[name]) ? ' open' : ''}><summary>Buttons and interactive blocks</summary>${[1, 2].map((number) => input(`linkLabel${number}`, `Link button ${number} label`, 'maxlength="75"') + input(`linkUrl${number}`, `Link button ${number} address`, 'maxlength="3000" placeholder="https://"')).join('')}${input('menuLabel', 'ROSie menu button label (opens the private /waypoint menu for whoever presses it)', 'maxlength="75"')}<label>Block Kit JSON (added below the message)<textarea name="blocksJson" spellcheck="false">\n${value('blocksJson')}</textarea></label><p class="help">Design blocks in Slack’s Block Kit Builder and paste the result. Links work; other custom buttons do nothing unless ROSie already handles their action.</p></details>
<label>Send later at (your local time)<input type="datetime-local" name="sendAtLocal" value="${value('sendAtLocal')}"></label>
<div class="actions"><button class="button" type="submit" name="mode" value="schedule">Schedule</button><button class="button primary" type="submit" name="mode" value="send">Send now</button></div></form></div>
<div class="panel"><div class="panel-head"><h2>Preview</h2></div><div id="rosie-preview" aria-live="polite">Loading preview…</div></div></section>
<section class="panel scheduled"><div class="panel-head"><h2>Scheduled</h2></div>${scheduled ? rows ? `<table><thead><tr><th>When</th><th>Channel</th><th>Message</th><th></th></tr></thead><tbody>${rows}</tbody></table>` : '<p>Nothing is scheduled.</p>' : '<p>Slack did not return the scheduled messages. Reload to try again.</p>'}</section>`;
  return { content, styles, script };
}
