import assert from 'node:assert/strict';
import test from 'node:test';

import { adminPage, participantList } from '../lib/html.mjs';

const user = { id: 'recUser', fields: { Name: 'Alex', 'Slack ID': 'U1', 'Onboarding Stage': 'NEEDS_LAPSE', Eligibility: 'Eligible', 'Hackatime Token': 'encrypted' } };
const project = { id: 'recProject', fields: { 'Project Name': 'Little Explorer', Participant: ['recUser'], Status: 'Ready for review', 'Tracked Seconds': 7200, 'Eligible Seconds': 7200, 'Approved Seconds': 0, 'Hackatime Seconds': 3600, 'PCB Seconds': 1800, 'Chassis Seconds': 1800 } };
const session = { id: 'recSession', fields: { Participant: ['recUser'], Project: ['recProject'], Focus: 'pcb', Goal: 'Route the motor controller', 'Session Status': 'Active' } };
const overview = { users: [user], projects: [project], sessions: [session], submissions: [], fulfillments: [], events: [] };

test('admin exposes operational workspaces and authenticated mutation forms', () => {
  const page = adminPage({ overview, csrf: 'csrf-token', tab: 'participants', selectedParticipant: 'recUser', integrations: { airtable: true } });
  assert.match(page, /Participants/);
  assert.match(page, /Require Hackatime reconnection/);
  assert.match(page, /admin\/participants\/recUser\/action/);
  assert.match(page, /csrf-token/);
});

test('scrap administration provides a safe missing-public-post recovery action', () => {
  const page = adminPage({ overview, csrf: 'csrf-token', tab: 'scraps', selectedSession: 'recSession' });
  assert.match(page, /Publish missing session post/);
  assert.match(page, /admin\/sessions\/recSession\/recover/);
  assert.match(page, /Private evidence/);
});

test('review queue excludes merely tracked projects until submission readiness', () => {
  const active = { ...project, fields: { ...project.fields, Status: 'Active' } };
  const page = adminPage({ overview: { ...overview, projects: [active] }, csrf: 'csrf-token', tab: 'review' });
  assert.match(page, /No submitted projects await review/);
});

test('projects list time as PCB, chassis, software and show started components as in progress', () => {
  const robot = (fields) => ({ ...project, fields: { ...project.fields, 'PCB Seconds': 3600, 'Chassis Seconds': 0, 'Hackatime Seconds': 0, 'PCB Status': 'Not started', 'Chassis Status': 'Not started', 'Software Status': 'Not started', ...fields } });
  const open = (fields) => adminPage({ overview: { ...overview, projects: [robot(fields)] }, csrf: 'x', tab: 'projects', selectedProject: 'recProject' });
  const chosen = (page, name) => page.match(new RegExp(`<select name="${name}">.*?<option selected>([^<]+)`))[1];
  const page = adminPage({ overview: { ...overview, projects: [robot({ 'Chassis Seconds': 7200 })] }, csrf: 'x', tab: 'projects' });
  assert.match(page, /PCB \/ chassis \/ software<\/th>/); assert.match(page, /1\.0h \/ 2\.0h \/ 0\.0h/);
  assert.equal(chosen(open(), 'pcbStatus'), 'In progress'); assert.equal(chosen(open(), 'chassisStatus'), 'Not started'); assert.equal(chosen(open(), 'softwareStatus'), 'Not started');
  assert.equal(chosen(open({ 'PCB Status': 'Complete' }), 'pcbStatus'), 'Complete');
  assert.equal(chosen(open({ 'PCB Seconds': 1799 }), 'pcbStatus'), 'Not started'); assert.equal(chosen(open({ 'PCB Seconds': 1800 }), 'pcbStatus'), 'In progress');
  assert.equal(chosen(open({ 'Hackatime Seconds': 1800 }), 'softwareStatus'), 'In progress');
});

test('opening a record leaves its list out', () => {
  for (const [tab, selection, action] of [['participants', { selectedParticipant: 'recUser' }, 'participants/recUser/action'], ['projects', { selectedProject: 'recProject' }, 'projects/recProject/edit'], ['scraps', { selectedSession: 'recSession' }, 'sessions/recSession/edit']]) {
    const page = adminPage({ overview, csrf: 'x', tab, ...selection });
    assert.ok(page.includes(`action="/admin/${action}"`), tab); assert.doesNotMatch(page, /<tbody/); assert.match(page, new RegExp(`href="/admin\\?tab=${tab}">&larr; Back`));
    assert.match(adminPage({ overview, csrf: 'x', tab }), /<tbody/);
  }
});

test('Total Hours adds tracked time from every robot except the program lead\'s', () => {
  const users = [user, { id: 'recLead', fields: { Name: 'Logan', Email: 'Logan@hackclub.com', 'Slack ID': 'U2' } }, { id: 'recOther', fields: { Name: 'Logan Peterson', Email: 'other@example.com', 'Slack ID': 'U3' } }];
  const robot = (id, participant, seconds) => ({ id, fields: { Participant: [participant], 'Tracked Seconds': seconds } });
  const projects = [robot('rec1', 'recUser', 7200), robot('rec2', 'recLead', 360000), robot('rec3', 'recOther', 5400), robot('rec4', 'recUser', undefined)];
  assert.match(adminPage({ overview: { ...overview, users, projects }, csrf: 'x' }), /<small>Total Hours<\/small><strong>3\.5h</);
});

const rowNames = (page, id) => [...page.match(new RegExp(`<tbody id="${id}">(.*?)</tbody>`, 's'))[1].matchAll(/<tr[^>]*><td><b>([^<]+)/g)].map(([, name]) => name);

test('projects list submitted robots first, then everything by newest created', () => {
  const robot = (name, Status, created, extra = {}) => ({ id: `rec${name}`, fields: { 'Project Name': name, Status, ...(created && { 'Created At': created }) }, ...extra });
  const projects = [
    robot('Oldest', 'Active', '2026-12-01T00:00:00Z'), robot('SubmittedOld', 'Submitted', '2026-11-01T00:00:00Z'), robot('Newest', 'Active', '2026-12-20T00:00:00Z'),
    robot('Changes', 'Needs changes', '2026-12-05T00:00:00Z'), robot('ReadyNew', 'Ready for review', '2026-11-02T00:00:00Z'), robot('Undated', 'Active', '', { createdTime: '2026-12-10T00:00:00Z' }),
  ];
  const page = adminPage({ overview: { ...overview, projects }, csrf: 'x', tab: 'projects' });
  assert.deepEqual(rowNames(page, 'project-rows'), ['ReadyNew', 'SubmittedOld', 'Newest', 'Undated', 'Changes', 'Oldest']);
});

test('participants list by newest joined and carry onboarding and eligibility for filtering', () => {
  const person = (Name, joined, fields) => ({ id: `rec${Name}`, fields: { Name, 'Slack ID': Name, 'Joined At': joined, ...fields } });
  const users = [
    person('Old', '2026-12-01T00:00:00Z', { 'Onboarding Stage': 'COMPLETE', Eligibility: 'Eligible' }),
    person('Recent', '2026-12-20T00:00:00Z', { 'Onboarding Stage': 'NEW' }),
    person('Middle', '2026-12-10T00:00:00Z', { 'Onboarding Stage': 'NEEDS_LAPSE', Eligibility: 'Pending eligibility check' }),
    person('Blank', '2026-11-10T00:00:00Z', {}),
  ];
  const page = adminPage({ overview: { ...overview, users }, csrf: 'x', tab: 'participants' });
  assert.deepEqual(rowNames(page, 'participant-rows'), ['Recent', 'Middle', 'Old', 'Blank']);
  for (const value of ['new', 'progress', 'complete', 'Eligible', 'Pending eligibility check', 'Not checked']) assert.match(page, new RegExp(`<option value="${value}">`));
  const only = (query) => rowNames(participantList({ users, projects: [], query }), 'participant-rows');
  assert.deepEqual(only({ onboarding: 'new' }), ['Recent', 'Blank']);
  assert.deepEqual(only({ onboarding: 'new', eligibility: 'Not checked', q: 'blank' }), ['Blank']);
  assert.deepEqual(only({ eligibility: 'Eligible' }), ['Old']);
});

test('participant search matches anything someone is known by', () => {
  const users = [
    { id: 'recA', fields: { Name: 'Zoë Smith-Jones', Email: 'zoe@example.com', 'Slack ID': 'U0AAA111', 'Hack Club ID': 'ident!zz9', 'Joined At': '2026-12-02T00:00:00Z' } },
    { id: 'recB', fields: { Name: 'Bob', 'Slack ID': 'U0BBB222', 'Joined At': '2026-12-01T00:00:00Z' } },
    { id: 'recC', fields: { Name: 'Staff', 'Slack ID': 'admin:zoe' } },
  ];
  const projects = [{ id: 'recP', fields: { 'Project Name': 'Crab Bot', 'Repo URL': 'https://github.com/bobbuilds/crab', Participant: ['recB'] } }];
  const slackNames = new Map([['U0AAA111', { label: 'pixel.fox', all: ['pixel.fox', 'zsj'] }], ['U0BBB222', { label: '', all: [] }]]);
  const found = (q) => rowNames(participantList({ users, projects, slackNames, query: { q } }), 'participant-rows');
  for (const q of ['pixel', '@pixel.fox', 'Pixel Fox', 'pixelfox', 'ZSJ', 'zoe', 'smith zoe', 'smithjones', 'zoe@example.com', '<@U0AAA111>', 'zz9']) assert.deepEqual(found(q), ['Zoë Smith-Jones'], q);
  for (const q of ['crab bot', 'bobbuilds', 'https://github.com/bobbuilds/crab', 'u0bbb222', 'bob crab']) assert.deepEqual(found(q), ['Bob'], q);
  assert.equal(found('').length, 2);
  assert.match(participantList({ users, projects, slackNames, query: { q: 'pixel bob' } }), /No one matches/);
  assert.match(adminPage({ overview: { users, projects }, csrf: 'x', tab: 'projects', slackNames: new Map([['U0BBB222', { all: ['bobby tables'] }]]) }), /data-search="[^"]*bobby tables/);
});

test('participants are paged by 20 and page links keep the search', () => {
  const users = Array.from({ length: 45 }, (_, index) => ({ id: `rec${index}`, fields: { Name: `Person ${index}`, 'Slack ID': `U${index}`, 'Joined At': new Date(Date.UTC(2026, 11, 1, 0, 45 - index)).toISOString() } }));
  const at = (page, q = '') => participantList({ users, projects: [], query: { page, q } });
  const names = (html) => rowNames(html, 'participant-rows');
  assert.deepEqual([names(at('')).length, names(at('2'))[0], names(at('3')).length], [20, 'Person 20', 5]);
  assert.match(at('2', 'person'), /href="\/admin\?tab=participants&amp;q=person&amp;page=3">Next/); assert.match(at('2'), /Showing 21–40 of 45/);
  assert.doesNotMatch(at('1'), /Previous/); assert.doesNotMatch(at('3'), /Next/);
  for (const page of ['99', '-4', 'x', '1e999']) assert.ok(names(at(page)).length, page);
  assert.doesNotMatch(at('1', '"><script>'), /"><script>/);
});
