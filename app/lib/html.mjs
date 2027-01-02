// Tracked time before the admin pages call a component started. Participants
// never see this; their own menu has separate rules.
const inProgressSeconds = 30 * 60;

export const escapeHtml = (value = '') => String(value).replace(/[&<>'"]/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' })[character]);

const f = (record) => record?.fields || {};
const first = (record, name, fallback = '') => f(record)[name] ?? fallback;
const linked = (record, name) => f(record)[name] || [];
const hours = (seconds) => `${(Number(seconds || 0) / 3600).toFixed(1)}h`;
const date = (value) => value ? new Date(value).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '—';
const safeUrl = (url) => /^https?:\/\//i.test(String(url || '')) ? escapeHtml(url) : '';
const selected = (value, option) => String(value || '') === option ? ' selected' : '';
const option = (value, options) => `<select name="${escapeHtml(value)}">${options.map((item) => `<option${selected(value.current, item)}>${escapeHtml(item)}</option>`).join('')}</select>`;
const badge = (value = '') => `<span class="badge ${/approved|complete|delivered|connected/i.test(value) ? 'good' : /reject|blocked|paused|failed/i.test(value) ? 'danger' : /pending|review|change|publish/i.test(value) ? 'warn' : ''}">${escapeHtml(value || 'Not started')}</span>`;
const hidden = (csrf) => `<input type="hidden" name="csrf" value="${escapeHtml(csrf)}">`;
const nav = (tab, active, label, count = '') => `<a class="nav-item${active === tab ? ' active' : ''}" href="/admin?tab=${tab}">${label}${count === '' ? '' : `<b>${count}</b>`}</a>`;
const button = (label, tone = '') => `<button class="button ${tone}" type="submit">${escapeHtml(label)}</button>`;

function owner(project, users) {
  const user = users.get(linked(project, 'Participant')[0]);
  return user ? first(user, 'Name', first(user, 'Email', first(user, 'Slack ID', 'Unknown participant'))) : 'Unassigned';
}

// Airtable keeps its own creation time for records saved without the date field.
const joinedAt = (user) => first(user, 'Joined At') || first(user, 'First Seen At') || user.createdTime;
const createdAt = (project) => first(project, 'Created At') || project.createdTime;
const newestFirst = (records, when) => records.slice().sort((a, b) => (Date.parse(when(b)) || 0) - (Date.parse(when(a)) || 0));
// The program lead's own robots are left out of the program total.
const excludedFromTotal = 'logan@hackclub.com';
function totalSeconds(projects, users) {
  return projects.filter((project) => String(first(users.get(linked(project, 'Participant')[0]), 'Email')).trim().toLowerCase() !== excludedFromTotal)
    .reduce((sum, project) => sum + (Number(first(project, 'Tracked Seconds', 0)) || 0), 0);
}

const isSubmitted = (project) => ['submitted', 'ready for review'].includes(String(first(project, 'Status')).toLowerCase());

const eligibilityOf = (user) => String(first(user, 'Eligibility') || 'Not checked');
const onboardingGroups = { new: 'New', progress: 'In progress', complete: 'Complete' };
function onboardingGroup(user) {
  const stage = first(user, 'Onboarding Stage') || (first(user, 'Hack Club ID') ? '' : 'NEW');
  return stage === 'NEW' ? 'new' : stage === 'COMPLETE' ? 'complete' : 'progress';
}

// Everything an administrator might know someone by.
function searchableAbout(user, projects, slackNames) {
  const slackId = first(user, 'Slack ID');
  return [
    ...['Name', 'Email', 'Hack Club ID', 'Hackatime User ID', 'Administrative Notes'].map((name) => first(user, name)),
    slackId, ...(slackNames.get(slackId)?.all || []),
    ...projects.flatMap((project) => [first(project, 'Project Name'), first(project, 'Repo URL')]),
  ].filter(Boolean).map(String);
}

const simplify = (text) => String(text).normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();
const squash = (text) => text.replace(/[^\p{L}\p{N}]/gu, '');
// Every word has to appear somewhere. Accents, capitals, spacing, and
// punctuation are ignored, so "@logan p", "loganp", and "Logan P." all agree.
function matcher(query) {
  const whole = simplify(query).trim();
  const words = whole.split(/\s+/).filter(Boolean);
  return (values) => {
    const plain = values.map(simplify);
    const squashed = plain.map(squash);
    const found = (word) => plain.some((value) => value.includes(word)) || Boolean(squash(word)) && squashed.some((value) => value.includes(squash(word)));
    return words.every(found) || found(whole);
  };
}

// Narrows the rows of one table, matching the search box against data-search.
function filterBar(rows, placeholder) {
  return `<div class="filter" data-filter="${rows}"><input type="search" aria-label="${placeholder}" placeholder="${placeholder}"><output></output></div>`;
}

function empty(title, text) { return `<div class="empty"><strong>${escapeHtml(title)}</strong><span>${escapeHtml(text)}</span></div>`; }

// Windows 95 look. The admin CSP blocks every external and data: resource, so
// bevels, arrows, and icons are drawn with CSS alone.
const adminStyles = `
  :root{--face:#c0c0c0;--light:#fff;--soft:#dfdfdf;--shade:#808080;--dark:#000;--ink:#000;--muted:#404040;--title:#000080;--danger:#800000;
    --raised:inset -1px -1px var(--dark),inset 1px 1px var(--light),inset -2px -2px var(--shade),inset 2px 2px var(--soft);
    --pressed:inset 1px 1px var(--dark),inset -1px -1px var(--light),inset 2px 2px var(--shade),inset -2px -2px var(--soft);
    --sunken:inset 1px 1px var(--shade),inset -1px -1px var(--light),inset 2px 2px var(--dark),inset -2px -2px var(--soft);
    font-family:"MS Sans Serif","Microsoft Sans Serif",Tahoma,Geneva,sans-serif;font-size:12px;color:var(--ink);background:#008080}
  *{box-sizing:border-box;border-radius:0}
  body{margin:0;min-width:320px;padding:16px}
  a{color:#0000a0}
  a:focus-visible,button:focus-visible{outline:1px dotted #000;outline-offset:-5px}
  .window{height:calc(100vh - 32px);max-width:1700px;margin:0 auto;padding:4px;background:var(--face);box-shadow:var(--raised);display:flex;flex-direction:column}
  .titlebar{flex:none;display:flex;align-items:center;gap:6px;background:var(--title);color:#fff;padding:3px 3px 3px 5px;font-weight:700}
  .titlebar-text{flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .titlebar-icon{width:14px;height:12px;background:linear-gradient(var(--title) 0 0) 2px 2px/10px 2px no-repeat,#fff;border:1px solid var(--face)}
  .controls{display:flex}.controls i{position:relative;width:18px;height:16px;background:var(--face);box-shadow:var(--raised)}
  .controls i:last-child{margin-left:2px}
  .controls i::before,.controls i::after{content:"";position:absolute}
  .minimize::before{left:4px;bottom:4px;width:7px;height:2px;background:#000}
  .maximize::before{left:4px;top:3px;width:9px;height:8px;border:1px solid #000;border-top-width:2px}
  .close::before,.close::after{left:4px;top:7px;width:10px;height:2px;background:#000;transform:rotate(45deg)}.close::after{transform:rotate(-45deg)}
  .shell{flex:1;min-height:0;display:flex;gap:4px;margin-top:4px}
  .sidebar{flex:none;width:196px;overflow:auto;background:#fff;box-shadow:var(--sunken);padding:6px}
  .nav{display:grid;gap:1px}
  .nav-item{display:flex;justify-content:space-between;gap:8px;padding:5px 7px;text-decoration:none;color:#000;border:1px dotted transparent}
  .nav-item:hover{border-color:var(--shade)}.nav-item.active{background:var(--title);color:#fff;border-color:#ff0}.nav-item b{font-weight:400}
  main{flex:1;min-width:0;overflow:auto;padding:16px;box-shadow:var(--sunken)}
  .statusbar{flex:none;display:flex;gap:3px;margin-top:4px}.statusbar span{flex:1;padding:4px 7px;box-shadow:inset 1px 1px var(--shade),inset -1px -1px var(--light)}
  header{display:flex;justify-content:space-between;gap:16px;align-items:end;margin-bottom:14px}header h1{font-size:20px;margin:2px 0 4px}header p{margin:0;max-width:680px;line-height:1.4}
  .eyebrow{font-size:11px;color:var(--muted)}
  .button{border:0;background:var(--face);color:#000;box-shadow:var(--raised);padding:6px 12px;min-height:25px;font:inherit;cursor:pointer;text-decoration:none;display:inline-flex;align-items:center;justify-content:center;white-space:nowrap}
  .button:active{box-shadow:var(--pressed);padding:7px 11px 5px 13px}
  .button.primary{border:1px solid #000;font-weight:700}.button.danger{color:var(--danger);font-weight:700}
  .form>.button{justify-self:start;align-self:end}
  .stats{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:8px;margin-bottom:12px}
  .stat,.panel,.card{background:var(--face);box-shadow:var(--raised)}
  .stat{padding:10px 12px}.stat small{display:block;font-size:12px}.stat strong{font-size:22px;display:block;margin-top:4px}
  .grid{display:grid;grid-template-columns:1.35fr .85fr;gap:12px}
  .panel,.card{padding:14px;min-width:0}.panel h2,.card h2{margin:0;font-size:14px}.panel h3{font-size:12px;margin:16px 0 8px}
  .panel-head{display:flex;justify-content:space-between;gap:12px;align-items:start;margin-bottom:10px}.panel-head p{margin:0 0 3px}
  .panel.table{padding:2px;overflow:auto;background:#fff;box-shadow:var(--sunken)}
  table{width:100%;border-collapse:collapse;text-align:left;background:#fff}
  th{background:var(--face);box-shadow:var(--raised);font-weight:400;padding:6px 9px;white-space:nowrap}
  td{padding:7px 9px;border-bottom:1px solid var(--soft);vertical-align:top}td b,td small{display:block}td small{color:var(--muted);margin-top:2px}
  .panel:not(.table) table{box-shadow:var(--sunken);border:2px solid transparent}
  .badge{display:inline-block;padding:1px 5px;background:#fff;border:1px solid var(--shade);color:#000;font-size:11px}
  .badge.good{color:#006000}.badge.warn{background:#ffffc0;color:#604000}.badge.danger{color:var(--danger);font-weight:700}
  .cards{display:grid;gap:10px}.card-top{display:flex;justify-content:space-between;align-items:start;gap:10px}.card p{line-height:1.4;margin:6px 0}
  .metrics{display:grid;grid-template-columns:repeat(3,1fr);gap:6px;margin:10px 0}.metrics span{background:#fff;box-shadow:var(--sunken);padding:7px 9px}.metrics b{display:block;font-size:14px}
  .form{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;margin:12px 0;padding-top:12px;border-top:1px solid var(--shade);box-shadow:inset 0 1px var(--light)}
  label{display:grid;align-content:start;gap:4px}label.wide{grid-column:1/-1}
  input,select,textarea{font:inherit;color:#000;background-color:#fff;border:0;box-shadow:var(--sunken);padding:6px 7px;width:100%}
  input:focus-visible,select:focus-visible,textarea:focus-visible{outline:1px dotted #000;outline-offset:1px}
  select{appearance:none;min-height:27px;padding-right:26px;background-repeat:no-repeat;
    background-image:linear-gradient(45deg,transparent 50%,#000 50%),linear-gradient(-45deg,transparent 50%,#000 50%),linear-gradient(var(--light) 0 0),linear-gradient(var(--light) 0 0),linear-gradient(var(--shade) 0 0),linear-gradient(var(--shade) 0 0),linear-gradient(var(--face) 0 0);
    background-size:4px 4px,4px 4px,17px 1px,1px calc(100% - 4px),17px 1px,1px calc(100% - 4px),17px calc(100% - 4px);
    background-position:right 11px center,right 7px center,right 2px top 2px,right 18px top 2px,right 2px bottom 2px,right 2px top 2px,right 2px top 2px}
  textarea{min-height:62px;resize:vertical}
  .actions{display:flex;flex-wrap:wrap;gap:7px;align-items:end}.actions form{display:inline}
  .detail{display:grid;gap:4px;margin-top:20px}.detail dl{display:grid;grid-template-columns:120px 1fr;gap:8px}.detail dt{color:var(--muted)}.detail dd{margin:0;min-width:0;overflow-wrap:anywhere}
  .empty{display:grid;gap:5px;padding:30px;text-align:center;background:#fff;box-shadow:var(--sunken)}
  .notice{background:#ffffe1;border:1px solid #000;padding:8px 10px;margin-bottom:6px;line-height:1.4}
  .filter{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-bottom:10px}.filter input{flex:1 1 220px;max-width:430px}.filter select{width:auto}
  .pager{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin:10px 0}.pager output{margin-right:auto}
  .bone{display:block;max-width:100%;margin:6px 0;background:#a8a8a8;animation:bone 1.2s ease-in-out infinite alternate}.table .bone{margin:0 0 6px;background:var(--soft)}
  .bones{flex:1;min-width:0}@keyframes bone{to{opacity:.45}}@media(prefers-reduced-motion:reduce){.bone{animation:none}}
  ::-webkit-scrollbar{width:16px;height:16px}::-webkit-scrollbar-track{background:var(--soft)}::-webkit-scrollbar-thumb,::-webkit-scrollbar-corner{background:var(--face)}::-webkit-scrollbar-thumb{box-shadow:var(--raised)}
  @media(max-width:980px){body{padding:6px}.window{height:auto;min-height:calc(100vh - 12px)}.shell{flex-direction:column}.sidebar{width:auto}.nav{display:flex;overflow:auto}.nav-item{white-space:nowrap}main{flex:1 0 auto;width:100%}.stats,.grid{grid-template-columns:1fr 1fr}}
  @media(max-width:600px){main{padding:12px 10px}.stats,.grid,.form{grid-template-columns:1fr}header{align-items:start;flex-direction:column}.statusbar{flex-direction:column}}
`;

const tabLabels = { overview: 'Overview', participants: 'Participants', projects: 'Projects', scraps: 'Scraps', review: 'Review queue', audits: 'Time audits', fulfillment: 'Fulfillment', messages: 'ROSie messages', activity: 'Activity log', settings: 'Settings' };

// `title` is escaped here; `body`, `status`, and `after` are finished HTML.
// With `streamed`, only the part that follows loadingPage() is returned.
export function windowPage({ title, body, status = [], styles = '', after = '', streamed = false }) {
  const start = streamed ? `<style>.window.loading{display:none}${styles}</style>` : pageStart(title, styles);
  return `${start}${windowFrame({ title, body, status })}${after}</body></html>`;
}

function pageStart(title, styles = '') {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${escapeHtml(title)}</title><style>${adminStyles}${styles}</style></head><body>`;
}

function windowFrame({ title, body, status = [], loading = false }) {
  return `<div class="window${loading ? ' loading' : ''}"${loading ? ' aria-busy="true"' : ''}><div class="titlebar"><span class="titlebar-icon" aria-hidden="true"></span><span class="titlebar-text">${escapeHtml(title)}</span><span class="controls" aria-hidden="true"><i class="minimize"></i><i class="maximize"></i><i class="close"></i></span></div><div class="shell">${body}</div><footer class="statusbar">${status.map((item) => `<span>${item}</span>`).join('')}</footer></div>`;
}

// Searches last for the browser tab, so going back from a record returns to the
// same filtered list.
const filterScript = `document.querySelectorAll('[data-filter]').forEach(bar=>{
  const rows=[...document.querySelectorAll(bar.dataset.filter)].filter(row=>row.dataset.search!==undefined);
  const search=bar.querySelector('input'),searchKey='waypoint-search:'+bar.dataset.filter,count=bar.querySelector('output');
  const apply=()=>{
    const text=search.value.trim().toLowerCase();let shown=0;
    rows.forEach(row=>{row.hidden=!row.dataset.search.includes(text);if(!row.hidden)shown+=1;});
    count.textContent='Showing '+shown+' of '+rows.length;
  };
  search.value=sessionStorage.getItem(searchKey)||'';
  search.addEventListener('input',()=>{sessionStorage.setItem(searchKey,search.value);apply();});apply();
});`;

// The server searches and pages participants. This swaps in one page of rows at
// a time; without it, the form and the page links still work as plain requests.
// Other pages link back to the list as it was last left in this tab.
const participantScript = `(()=>{
  const key='waypoint-participants',form=document.querySelector('#participant-filter'),list=document.querySelector('#participant-list');
  if(!form){
    const saved=sessionStorage.getItem(key);
    if(saved)document.querySelectorAll('a[href="/admin?tab=participants"]').forEach(link=>{link.href='/admin'+saved;});
    return;
  }
  sessionStorage.setItem(key,location.search);
  let latest,timer;
  const show=async search=>{
    clearTimeout(timer);latest?.abort();
    const mine=latest=new AbortController();
    try{
      const response=await fetch('/admin/participants/list'+search,{signal:mine.signal});
      if(!response.ok)throw new Error();
      const html=await response.text();
      if(mine!==latest)return;
      list.innerHTML=html;history.replaceState(null,'','/admin'+search);sessionStorage.setItem(key,search);
    }catch{if(mine===latest)location.href='/admin'+search;}
  };
  const chosen=()=>'?'+new URLSearchParams([...new FormData(form)].filter(([,value])=>value.trim()));
  form.addEventListener('input',event=>{clearTimeout(timer);timer=setTimeout(()=>show(chosen()),event.target.type==='search'?250:0);});
  form.addEventListener('submit',event=>{event.preventDefault();show(chosen());});
  list.addEventListener('click',event=>{
    const link=event.target.closest('.pager a');
    if(!link||event.ctrlKey||event.metaKey||event.shiftKey)return;
    event.preventDefault();show(new URL(link.href).search);
  });
})();`;

const statusText = ['Provider time is distinct from eligible and reviewer-approved time.', 'Final Unified YSWS submission remains in Airtable.'];

function frame(active, content, counts = {}) {
  const current = Object.hasOwn(tabLabels, active) ? active : 'overview';
  return {
    title: `Waypoint Admin - ${tabLabels[current]}`,
    body: `<aside class="sidebar"><nav class="nav">${Object.entries(tabLabels).map(([tab, label]) => nav(tab, current, label, counts[tab])).join('')}</nav></aside><main>${content}</main>`,
    status: statusText,
  };
}

function layout({ active, counts, content, styles = '', script = '', streamed = false }) {
  return windowPage({ ...frame(active, content, counts), styles, after: `<script>${filterScript}${participantScript}</script>${script}`, streamed });
}

const bone = (width, height = 12) => `<span class="bone" style="width:${width};height:${height}px"></span>`;

// Sent before Airtable is asked for anything. The document is left open: the
// finished window follows in the same response and hides this one.
export function loadingPage({ tab, detail = false }) {
  const overview = !Object.hasOwn(tabLabels, tab) || tab === 'overview';
  const panels = `<section class="grid">${`<div class="panel">${bone('45%', 14)}${bone('90%').repeat(5)}</div>`.repeat(2)}</section>`;
  const content = `<p class="eyebrow" role="status">Loading…</p><header><div class="bones">${bone('220px', 22)}${bone('380px')}</div></header>${
    detail ? panels
      : overview ? `<section class="stats">${`<article class="stat">${bone('70%')}${bone('40%', 22)}</article>`.repeat(6)}</section>${panels}`
        : `<section class="panel table bones">${bone('100%', 26).repeat(12)}</section>`}`;
  const { title, ...rest } = frame(tab, content);
  return `${pageStart(title)}${windowFrame({ title, ...rest, loading: true })}`;
}

export function loadFailedPage({ tab }) {
  return layout({ active: tab, content: empty('This page could not load.', 'Airtable may be busy. Nothing was changed. Reload the page to try again.'), streamed: true });
}

const backTo = (tab) => `<p><a class="button" href="/admin?tab=${tab}">&larr; Back to ${tabLabels[tab].toLowerCase()}</a></p>`;

function overviewPage(state) {
  const { overview, users, projects, activeSessions, reviewQueue, pendingFulfillment, recovery } = state;
  const funnel = [
    ['Opened ROSie', users.length], ['Hack Club', users.filter((u) => first(u, 'Hack Club ID')).length], ['Eligible', users.filter((u) => first(u, 'Eligibility') === 'Eligible').length], ['Hackatime', users.filter((u) => first(u, 'Hackatime Token')).length], ['Lapse', users.filter((u) => first(u, 'Lapse Token')).length], ['Named robot', projects.length], ['First scrap', new Set(overview.sessions.filter((s) => String(first(s, 'Session Status')).toLowerCase() === 'completed').map((s) => linked(s, 'Participant')[0])).size],
  ];
  return `<header><div><p class="eyebrow">DAILY OPERATIONS</p><h1>Overview</h1><p>Actionable program state, not marketing metrics.</p></div><a class="button primary" href="/admin?tab=review">Open review queue</a></header><section class="stats"><article class="stat"><small>Participants</small><strong>${users.length}</strong></article><article class="stat"><small>Active builders</small><strong>${activeSessions.length}</strong></article><article class="stat"><small>Total Hours</small><strong>${hours(totalSeconds(projects, state.usersById))}</strong></article><article class="stat"><small>Completed scraps</small><strong>${state.completedScraps.length}</strong></article><article class="stat"><small>Review queue</small><strong>${reviewQueue.length}</strong></article><article class="stat"><small>Fulfillment tasks</small><strong>${pendingFulfillment.length}</strong></article></section><section class="grid"><div class="panel"><div class="panel-head"><div><p class="eyebrow">ONBOARDING FUNNEL</p><h2>Where builders are stopping</h2></div><a href="/admin?tab=participants&filter=onboarding">Open participants</a></div><table><tbody>${funnel.map(([label, count]) => `<tr><td><b>${label}</b></td><td>${count}</td></tr>`).join('')}</tbody></table><h3>Needs attention</h3>${recovery.length ? recovery.map((session) => `<div class="notice"><b>${escapeHtml(first(session, 'Session Status') || 'Missing public post')}</b> — ${escapeHtml(first(session, 'Goal') || 'No saved goal')} <a href="/admin?tab=scraps&session=${encodeURIComponent(session.id)}">Inspect</a></div>`).join('') : '<p class="eyebrow">No session publication issues currently recorded.</p>'}</div><aside class="panel"><p class="eyebrow">REVIEW</p><h2>Ready for a human</h2>${reviewQueue.slice(0, 5).map((project) => `<p><b>${escapeHtml(first(project, 'Project Name'))}</b><br><small>${escapeHtml(owner(project, state.usersById))} · ${hours(first(project, 'Tracked Seconds'))} tracked</small></p>`).join('') || '<p class="eyebrow">No submitted projects awaiting review.</p>'}</aside></section>`;
}

export const participantsPerPage = 20;

function projectsByParticipant(projects) {
  const byUser = new Map();
  for (const project of projects) for (const id of linked(project, 'Participant')) byUser.set(id, [...(byUser.get(id) || []), project]);
  return byUser;
}

const isParticipant = (user) => !String(first(user, 'Slack ID')).startsWith('admin:');

// One page of the participant list: the rows, and the links to other pages.
export function participantList({ users, projects, slackNames = new Map(), query = {} }) {
  const people = users.filter(isParticipant);
  const projectsByUser = projectsByParticipant(projects);
  const projectsOf = (user) => projectsByUser.get(user.id) || [];
  const matches = matcher(query.q || '');
  const found = newestFirst(people, joinedAt).filter((user) => (!query.onboarding || onboardingGroup(user) === query.onboarding) && (!query.eligibility || eligibilityOf(user) === query.eligibility) && matches(searchableAbout(user, projectsOf(user), slackNames)));
  const pages = Math.max(1, Math.ceil(found.length / participantsPerPage));
  const page = Math.min(pages, Math.max(1, Math.floor(Number(query.page)) || 1));
  const start = (page - 1) * participantsPerPage;
  const shown = found.slice(start, start + participantsPerPage);
  const kept = Object.entries({ q: query.q, onboarding: query.onboarding, eligibility: query.eligibility }).filter(([, value]) => value);
  const pageLink = (label, to) => to === page || to < 1 || to > pages ? '' : `<a class="button" href="/admin?${escapeHtml(new URLSearchParams([['tab', 'participants'], ...kept, ['page', to]]))}">${label}</a>`;
  const waiting = people.filter((user) => first(user, 'Slack ID') && !slackNames.has(first(user, 'Slack ID'))).length;
  const row = (user) => {
    const email = first(user, 'Email', first(user, 'Slack ID'));
    const slackName = slackNames.get(first(user, 'Slack ID'))?.label;
    return `<tr><td><b>${escapeHtml(first(user, 'Name', email))}</b><small>${escapeHtml(email)}</small>${slackName ? `<small>@${escapeHtml(slackName)}</small>` : ''}</td><td>${date(joinedAt(user))}</td><td>${badge(first(user, 'Onboarding Stage', 'Not started'))}</td><td>${badge(eligibilityOf(user))}</td><td>${first(user, 'Hackatime Token') ? 'H ' : ''}${first(user, 'Lapse Token') ? 'L' : '—'}</td><td>${escapeHtml(first(projectsOf(user)[0], 'Project Name', 'No robot'))}</td><td><a class="button" href="/admin?tab=participants&participant=${encodeURIComponent(user.id)}">Open</a></td></tr>`;
  };
  return `${waiting ? `<p class="notice">Still loading Slack names for ${waiting} ${waiting === 1 ? 'person' : 'people'}. Until that finishes, searching by Slack name may miss someone.</p>` : ''}<section class="panel table"><table><thead><tr><th>Participant</th><th>Joined</th><th>Onboarding</th><th>Eligibility</th><th>Connections</th><th>Robot</th><th></th></tr></thead><tbody id="participant-rows">${shown.map(row).join('') || `<tr><td colspan="7">${people.length ? 'No one matches this search.' : 'No participant records yet.'}</td></tr>`}</tbody></table></section><nav class="pager" aria-label="Participant pages"><output>${found.length ? `Showing ${start + 1}–${start + shown.length} of ${found.length}` : 'Showing 0'}</output>${page > 2 ? pageLink('&laquo; First', 1) : ''}${pageLink('&lsaquo; Previous', page - 1)}<span>Page ${page} of ${pages}</span>${pageLink('Next &rsaquo;', page + 1)}${page < pages - 1 ? pageLink('Last &raquo;', pages) : ''}</nav>`;
}

function participantsPage(state, selectedId = '') {
  const selectedUser = state.users.find((user) => user.id === selectedId);
  if (selectedUser) return participantDetail(state, selectedUser);
  const { query, users, projects, slackNames } = state;
  const choice = (name, label, options) => `<select name="${name}" aria-label="${label}"><option value="">${label}: all</option>${options.map(([value, text]) => `<option value="${escapeHtml(value)}"${selected(query[name], value)}>${escapeHtml(text)}</option>`).join('')}</select>`;
  const placeholder = 'Search name, Slack name, email, ID, robot, or repo';
  const eligibility = [...new Set(users.map(eligibilityOf))].sort().map((value) => [value, value]);
  return `<header><div><p class="eyebrow">PARTICIPANT OPERATIONS</p><h1>Participants</h1><p>Onboarding, connection state, project context, and recovery actions.</p></div></header><form class="filter" id="participant-filter" method="get" action="/admin" autocomplete="off"><input type="hidden" name="tab" value="participants"><input type="search" name="q" value="${escapeHtml(query.q)}" aria-label="${placeholder}" placeholder="${placeholder}">${choice('onboarding', 'Onboarding', Object.entries(onboardingGroups))}${choice('eligibility', 'Eligibility', eligibility)}</form><div id="participant-list">${participantList({ users, projects, slackNames, query })}</div>`;
}

function participantDetail(state, selectedUser) {
  const userProjects = state.projects.filter((p) => linked(p, 'Participant').includes(selectedUser.id)); const userSessions = state.overview.sessions.filter((s) => linked(s, 'Participant').includes(selectedUser.id));
  const u = f(selectedUser); const active = userSessions.filter((s) => ['active', 'publishing', 'publish failed', ''].includes(String(first(s, 'Session Status')).toLowerCase()) && !first(s, 'Finished At') && !first(s, 'Cancelled At'));
  return `${backTo('participants')}<section class="detail"><header><div><p class="eyebrow">PARTICIPANT DETAIL</p><h1>${escapeHtml(u.Name || u.Email || u['Slack ID'])}</h1><p>${escapeHtml(u.Email || u['Slack ID'] || '')}</p></div><a class="button" target="_blank" rel="noreferrer" href="/admin/participants/${encodeURIComponent(selectedUser.id)}/preview">Open ROSie as participant</a></header><div class="grid"><div class="panel"><h2>Program state</h2><dl><dt>Onboarding</dt><dd>${badge(u['Onboarding Stage'])}</dd><dt>Eligibility</dt><dd>${badge(eligibilityOf(selectedUser))}</dd><dt>Program access</dt><dd>${badge(u['Program Status'] || 'Active')}</dd><dt>Hackatime</dt><dd>${u['Hackatime Token'] ? 'Connected' : 'Needs reconnection'}</dd><dt>Lapse</dt><dd>${u['Lapse Token'] ? 'Connected' : 'Needs reconnection'}</dd></dl><form class="form" method="post" action="/admin/participants/${encodeURIComponent(selectedUser.id)}/action">${hidden(state.csrf)}<input type="hidden" name="action" value="note"><label class="wide">Internal notes<textarea name="note">${escapeHtml(u['Administrative Notes'])}</textarea></label>${button('Save notes', 'primary')}</form><div class="actions"><form method="post" action="/admin/participants/${encodeURIComponent(selectedUser.id)}/action">${hidden(state.csrf)}<input type="hidden" name="action" value="pause">${button('Pause participation', 'danger')}</form><form method="post" action="/admin/participants/${encodeURIComponent(selectedUser.id)}/action">${hidden(state.csrf)}<input type="hidden" name="action" value="restore">${button('Restore participation')}</form><form method="post" action="/admin/participants/${encodeURIComponent(selectedUser.id)}/action">${hidden(state.csrf)}<input type="hidden" name="action" value="reset_hackatime">${button('Require Hackatime reconnection')}</form><form method="post" action="/admin/participants/${encodeURIComponent(selectedUser.id)}/action">${hidden(state.csrf)}<input type="hidden" name="action" value="reset_lapse">${button('Require Lapse reconnection')}</form></div></div><aside class="panel"><h2>Robot and sessions</h2>${userProjects.map((p) => `<p><a href="/admin?tab=projects&project=${encodeURIComponent(p.id)}"><b>${escapeHtml(first(p, 'Project Name'))}</b></a><br><small>${hours(first(p, 'Tracked Seconds'))} tracked</small></p>`).join('') || '<p>No robot yet.</p>'}<h3>Open sessions</h3>${active.map((s) => `<p><b>${escapeHtml(first(s, 'Focus'))}</b> — ${escapeHtml(first(s, 'Goal'))}<br><a href="/admin?tab=scraps&session=${encodeURIComponent(s.id)}">Inspect or recover</a></p>`).join('') || '<p>No active sessions.</p>'}</aside></div></section>`;
}

function projectsPage(state, selectedId = '') {
  const project = state.projects.find((item) => item.id === selectedId);
  if (project) return projectDetail(state, project);
  const searchText = (p) => {
    const user = state.usersById.get(linked(p, 'Participant')[0]);
    return [first(p, 'Project Name'), owner(p, state.usersById), ...(user ? searchableAbout(user, [], state.slackNames) : [])].join(' ').toLowerCase();
  };
  const newest = newestFirst(state.projects, createdAt);
  const ordered = [...newest.filter(isSubmitted), ...newest.filter((p) => !isSubmitted(p))];
  const table = `<header><div><p class="eyebrow">ROBOT PROJECTS</p><h1>Projects</h1><p>Edit operational metadata, inspect scraps, refresh measured time, and archive erroneous projects.</p></div></header>${filterBar('#project-rows tr', 'Search robots or participants')}<section class="panel table"><table><thead><tr><th>Robot</th><th>Participant</th><th>Created</th><th>Status</th><th>PCB / chassis / software</th><th>Tracked / eligible / approved</th><th></th></tr></thead><tbody id="project-rows">${ordered.map((p) => `<tr data-search="${escapeHtml(searchText(p))}"><td><b>${escapeHtml(first(p, 'Project Name'))}</b><small>${safeUrl(first(p, 'Repo URL')) ? 'Repository linked' : 'No repository'}</small></td><td>${escapeHtml(owner(p, state.usersById))}</td><td>${date(createdAt(p))}</td><td>${badge(first(p, 'Status', 'Active'))}</td><td>${hours(first(p, 'PCB Seconds'))} / ${hours(first(p, 'Chassis Seconds'))} / ${hours(first(p, 'Hackatime Seconds'))}</td><td>${hours(first(p, 'Tracked Seconds'))} / ${hours(first(p, 'Eligible Seconds'))} / ${hours(first(p, 'Approved Seconds'))}</td><td><a class="button" href="/admin?tab=projects&project=${encodeURIComponent(p.id)}">Open</a></td></tr>`).join('') || '<tr><td colspan="7">No projects yet.</td></tr>'}</tbody></table></section>`;
  return table;
}

function projectDetail(state, project) {
  const sessions = state.overview.sessions.filter((s) => linked(s, 'Project').includes(project.id));
  // New robots are saved as Not started and only an administrator changes that.
  const component = (saved, seconds) => (!saved || saved === 'Not started') && Number(seconds || 0) >= inProgressSeconds ? 'In progress' : saved;
  const p = f(project); return `${backTo('projects')}<section class="detail"><header><div><p class="eyebrow">PROJECT DETAIL</p><h1>${escapeHtml(p['Project Name'])}</h1><p>${escapeHtml(owner(project, state.usersById))}</p></div></header><div class="grid"><div class="panel"><h2>Project management</h2><form class="form" method="post" action="/admin/projects/${encodeURIComponent(project.id)}/edit">${hidden(state.csrf)}<label>Robot name<input name="name" value="${escapeHtml(p['Project Name'])}"></label><label>Repository URL<input name="repoUrl" value="${escapeHtml(p['Repo URL'])}"></label><label>PCB${option(Object.assign(new String('pcbStatus'), { current: component(p['PCB Status'], p['PCB Seconds']) }), ['Not started', 'In progress', 'Complete'])}</label><label>Chassis${option(Object.assign(new String('chassisStatus'), { current: component(p['Chassis Status'], p['Chassis Seconds']) }), ['Not started', 'In progress', 'Complete'])}</label><label>Software${option(Object.assign(new String('softwareStatus'), { current: component(p['Software Status'], p['Hackatime Seconds']) }), ['Not started', 'In progress', 'Complete'])}</label><label>Status${option(Object.assign(new String('status'), { current: p.Status }), ['Active', 'Needs changes', 'Ready for review', 'Submitted', 'Approved', 'Rejected'])}</label>${button('Save project', 'primary')}</form><div class="actions"><form method="post" action="/admin/projects/${encodeURIComponent(project.id)}/refresh">${hidden(state.csrf)}${button('Refresh tracking')}</form><form method="post" action="/admin/projects/${encodeURIComponent(project.id)}/archive">${hidden(state.csrf)}${button('Archive project', 'danger')}</form></div></div><aside class="panel"><h2>Scraps</h2>${sessions.slice().reverse().slice(0, 8).map((s) => `<p><b>${escapeHtml(first(s, 'Focus'))}</b> · ${badge(first(s, 'Session Status'))}<br><small>${escapeHtml(first(s, 'Progress', first(s, 'Goal', 'No written scrap')))}</small></p>`).join('') || '<p>No scraps yet.</p>'}</aside></div></section>`;
}

function scrapsPage(state, selectedId = '') {
  const session = state.overview.sessions.find((item) => item.id === selectedId);
  if (session) return scrapDetail(state, session);
  const projectById = new Map(state.projects.map((p) => [p.id, p]));
  const table = `<header><div><p class="eyebrow">WORK LOGS AND SESSIONS</p><h1>Scraps</h1><p>Completed scraps, active work, recovery-required posts, and private evidence.</p></div></header><section class="panel table"><table><thead><tr><th>Status</th><th>Participant</th><th>Robot</th><th>Category / goal</th><th>Evidence</th><th></th></tr></thead><tbody>${state.overview.sessions.slice().sort((a,b)=>Date.parse(first(b,'Finished At')||first(b,'Started At'))-Date.parse(first(a,'Finished At')||first(a,'Started At'))).map((s) => { const p=projectById.get(linked(s,'Project')[0]); return `<tr><td>${badge(first(s,'Session Status', first(s,'Finished At') ? 'Completed' : 'Active'))}</td><td>${p ? escapeHtml(owner(p,state.usersById)) : '—'}</td><td>${escapeHtml(first(p,'Project Name','—'))}</td><td><b>${escapeHtml(first(s,'Focus'))}</b><small>${escapeHtml(first(s,'Goal'))}</small></td><td>${first(s,'Lapse Timelapse ID') ? 'Private Lapse attached' : safeUrl(first(s,'Evidence URL')) ? 'Private link attached' : '—'}</td><td><a class="button" href="/admin?tab=scraps&session=${encodeURIComponent(s.id)}">Inspect</a></td></tr>`; }).join('') || '<tr><td colspan="6">No sessions yet.</td></tr>'}</tbody></table></section>`;
  return table;
}

function scrapDetail(state, session) {
  const sf = f(session); const active = ['active','publishing','publish failed',''].includes(String(sf['Session Status']).toLowerCase()); const missingPost = active && (!sf['Slack Channel ID'] || !sf['Slack Message TS']); return `${backTo('scraps')}<section class="detail"><header><div><p class="eyebrow">SCRAP DETAIL</p><h1>${escapeHtml(sf.Focus || 'Work session')}</h1><p>${escapeHtml(sf.Goal || '')}</p></div></header><div class="grid"><div class="panel"><h2>Correct work-log metadata</h2><form class="form" method="post" action="/admin/sessions/${encodeURIComponent(session.id)}/edit">${hidden(state.csrf)}<label>Category${option(Object.assign(new String('focus'), { current: sf.Focus }), ['pcb', 'chassis', 'software'])}</label><label>Evidence review${option(Object.assign(new String('evidenceState'), { current: sf['Evidence Review State'] }), ['Unreviewed', 'Valid', 'Invalid', 'Needs replacement'])}</label><label class="wide">Written scrap<textarea name="progress">${escapeHtml(sf.Progress)}</textarea></label>${button('Save correction', 'primary')}</form><div class="actions">${active ? `<form method="post" action="/admin/sessions/${encodeURIComponent(session.id)}/cancel">${hidden(state.csrf)}${button('Cancel active session','danger')}</form>` : ''}${missingPost && String(sf['Session Status']).toLowerCase() !== 'publish failed' ? `<form method="post" action="/admin/sessions/${encodeURIComponent(session.id)}/recover">${hidden(state.csrf)}${button('Publish missing session post')}</form>` : ''}${missingPost && String(sf['Session Status']).toLowerCase() === 'publish failed' ? '<span class="notice">Slack delivery is uncertain. This record is preserved to avoid a duplicate public post; cancel it or resolve it manually.</span>' : ''}</div></div><aside class="panel"><h2>Private evidence</h2><dl><dt>Lapse recording</dt><dd>${escapeHtml(sf['Lapse Timelapse ID'] || 'None')}</dd><dt>Validated duration</dt><dd>${hours(sf['Lapse Duration Seconds'])}</dd><dt>Visibility</dt><dd>${escapeHtml(sf['Lapse Visibility'] || '—')}</dd><dt>Private link</dt><dd>${safeUrl(sf['Evidence URL']) ? `<a href="${safeUrl(sf['Evidence URL'])}" target="_blank" rel="noreferrer">Open evidence</a>` : '—'}</dd></dl></aside></div></section>`;
}

function auditsPage(state) { return `<header><div><p class="eyebrow">TIME AUDITS</p><h1>Measured work</h1><p>Provider measurements remain separate from eligibility and reviewer approval.</p></div></header><section class="panel table"><table><thead><tr><th>Robot</th><th>Participant</th><th>Hackatime</th><th>PCB Lapse</th><th>Chassis Lapse</th><th>Tracked</th><th>Eligible</th><th>Approved</th><th></th></tr></thead><tbody>${state.projects.map((p) => `<tr><td><a href="/admin?tab=projects&project=${encodeURIComponent(p.id)}">${escapeHtml(first(p,'Project Name'))}</a></td><td>${escapeHtml(owner(p,state.usersById))}</td><td>${hours(first(p,'Hackatime Seconds'))}</td><td>${hours(first(p,'PCB Seconds'))}</td><td>${hours(first(p,'Chassis Seconds'))}</td><td>${hours(first(p,'Tracked Seconds'))}</td><td>${hours(first(p,'Eligible Seconds'))}</td><td>${hours(first(p,'Approved Seconds'))}</td><td><form method="post" action="/admin/projects/${encodeURIComponent(p.id)}/refresh">${hidden(state.csrf)}${button('Refresh')}</form></td></tr>`).join('') || '<tr><td colspan="9">No projects yet.</td></tr>'}</tbody></table></section>`; }

function reviewPage(state) { return `<header><div><p class="eyebrow">FINAL REVIEW</p><h1>Review queue</h1><p>Only projects marked submitted, ready for review, or needing changes are shown. Final Unified submission remains manual in Airtable.</p></div></header><section class="cards">${state.reviewQueue.map((p) => { const pf=f(p); return `<article class="card"><div class="card-top"><div><h2>${escapeHtml(pf['Project Name'])}</h2><p>${escapeHtml(owner(p,state.usersById))}</p></div>${badge(pf.Status)}</div><div class="metrics"><span><b>${hours(pf['Tracked Seconds'])}</b>tracked</span><span><b>${hours(pf['Eligible Seconds'])}</b>eligible</span><span><b>${hours(pf['Approved Seconds'])}</b>approved</span></div><form class="form" method="post" action="/admin/projects/${encodeURIComponent(p.id)}/review">${hidden(state.csrf)}<label>Approved hours<input name="approvedHours" type="number" min="0" step="0.25" value="${escapeHtml(Number(pf['Approved Seconds'] || 0) / 3600)}"></label><label>Decision${option(Object.assign(new String('status'), { current: pf.Status }), ['Ready for review', 'Needs changes', 'Approved', 'Rejected'])}</label><label class="wide">Participant feedback<input name="feedback" value="${escapeHtml(pf['Reviewer Feedback'])}"></label><label class="wide">Internal justification<textarea required name="justification">${escapeHtml(pf['Reviewer Justification'])}</textarea></label>${button('Save decision','primary')}</form></article>`; }).join('') || empty('No submitted projects await review.', 'Tracked time alone does not place a project in this queue.')}</section>`; }

function fulfillmentPage(state) { const byProject = new Map(state.projects.map((p) => [p.id, p])); return `<header><div><p class="eyebrow">FULFILLMENT</p><h1>Benefits and shipping</h1><p>Internal status only—no payment or shipment is automatically executed.</p></div></header><section class="cards">${state.overview.fulfillments.map((row) => { const r=f(row); const p=byProject.get(linked(row,'Project')[0]); return `<article class="card"><h2>${escapeHtml(first(p,'Project Name','Unassigned fulfillment'))}</h2><p>${escapeHtml(p ? owner(p,state.usersById) : '')}</p><form class="form" method="post" action="/admin/fulfillments/${encodeURIComponent(row.id)}">${hidden(state.csrf)}<label>Kit${option(Object.assign(new String('kit'), { current: r.Kit }), ['Not requested','Requested','Packed','Shipped','Delivered'])}</label><label>PCB grant${option(Object.assign(new String('pcbGrant'), { current: r['PCB Grant'] }), ['Not requested','Requested','Approved','Sent','Complete','Declined'])}</label><label>Chassis print${option(Object.assign(new String('chassisPrint'), { current: r['Chassis Print'] }), ['Not requested','Requested','Queued','Printing','Shipped','Complete','Declined'])}</label><label>Shipping${option(Object.assign(new String('shippingState'), { current: r['Shipping State'] }), ['Not started','Address needed','Ready to ship','Shipped','Delivered','Blocked'])}</label><label>Tracking number<input name="trackingNumber" value="${escapeHtml(r['Tracking Number'])}"></label><label class="wide">Internal notes<textarea name="notes">${escapeHtml(r.Notes)}</textarea></label>${button('Save fulfillment','primary')}</form></article>`; }).join('') || empty('No fulfillment records yet.', 'Approving a project creates its internal fulfillment record.')}</section>`; }

function activityPage(state) { return `<header><div><p class="eyebrow">AUDIT HISTORY</p><h1>Activity log</h1><p>System, participant, and administrator operations recorded by Waypoint.</p></div></header><section class="panel table"><table><thead><tr><th>When</th><th>Action</th><th>Slack ID</th><th>Project</th><th>Details</th></tr></thead><tbody>${state.overview.events.slice().sort((a,b)=>Date.parse(first(b,'Occurred At'))-Date.parse(first(a,'Occurred At'))).map((event)=>`<tr><td>${date(first(event,'Occurred At'))}</td><td>${escapeHtml(first(event,'Type'))}</td><td>${escapeHtml(first(event,'Slack ID'))}</td><td>${escapeHtml(first(state.projects.find((p)=>p.id===linked(event,'Project')[0]),'Project Name','—'))}</td><td>${escapeHtml(first(event,'Metadata')).slice(0,280)}</td></tr>`).join('') || '<tr><td colspan="5">No activity recorded yet.</td></tr>'}</tbody></table></section>`; }
function settingsPage(state) { return `<header><div><p class="eyebrow">DIAGNOSTICS</p><h1>Settings</h1><p>Environment-managed integrations without exposing credentials.</p></div></header><section class="cards">${Object.entries(state.integrations).map(([name, ready])=>`<article class="card"><h2>${escapeHtml(name)}</h2><p>${ready ? 'Configured. Health is checked during use.' : 'Not fully configured. Check Orchard environment variables.'}</p>${badge(ready ? 'Configured' : 'Needs attention')}</article>`).join('')}<article class="card"><h2>Official submission boundary</h2><p>Internal review happens here; the final Unified YSWS action remains in the exact linked Airtable record.</p></article></section>`; }

// `overview` may hold only users and projects, which is all the participant list
// needs. Counts that depend on the other tables are then left out.
export function adminPage({ overview: loaded, csrf, tab = 'overview', integrations = {}, selectedProject = '', selectedParticipant = '', selectedSession = '', messages = null, slackNames = new Map(), query = {}, streamed = false }) {
  const overview = { sessions: [], fulfillments: [], events: [], ...loaded };
  const users = overview.users.filter(isParticipant); const projects = overview.projects; const usersById = new Map(users.map((user) => [user.id, user])); const completedScraps = overview.sessions.filter((s) => String(first(s, 'Session Status')).toLowerCase() === 'completed'); const activeSessions = overview.sessions.filter((s) => ['active','publishing','publish failed'].includes(String(first(s, 'Session Status')).toLowerCase()) || (!first(s,'Session Status') && !first(s,'Finished At') && !first(s,'Cancelled At'))); const recovery = activeSessions.filter((s) => !first(s,'Slack Channel ID') || !first(s,'Slack Message TS')); const reviewQueue = projects.filter((p) => ['submitted','ready for review','needs changes'].includes(String(first(p,'Status')).toLowerCase())); const pendingFulfillment = overview.fulfillments.filter((row) => !['Delivered','Complete'].includes(String(first(row,'Shipping State')))); const state={overview,slackNames,query,csrf,integrations,users,projects,usersById,completedScraps,activeSessions,recovery,reviewQueue,pendingFulfillment}; const content = messages ? messages.content : tab === 'participants' ? participantsPage(state, selectedParticipant) : tab === 'projects' ? projectsPage(state, selectedProject) : tab === 'scraps' ? scrapsPage(state, selectedSession) : tab === 'audits' ? auditsPage(state) : tab === 'review' ? reviewPage(state) : tab === 'fulfillment' ? fulfillmentPage(state) : tab === 'activity' ? activityPage(state) : tab === 'settings' ? settingsPage(state) : overviewPage(state); return layout({active:tab,counts:{participants:users.length,projects:projects.length,scraps:loaded.sessions&&completedScraps.length,review:reviewQueue.length,fulfillment:loaded.fulfillments&&pendingFulfillment.length},content,styles:messages?.styles,script:messages?.script,streamed});
}
