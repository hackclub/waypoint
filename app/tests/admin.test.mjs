import assert from 'node:assert/strict';
import test from 'node:test';

import { adminPage } from '../lib/html.mjs';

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
  const marks = [...page.matchAll(/data-onboarding="([^"]*)" data-eligibility="([^"]*)"/g)].map(([, ...mark]) => mark);
  assert.deepEqual(marks, [['new', 'Not checked'], ['progress', 'Pending eligibility check'], ['complete', 'Eligible'], ['new', 'Not checked']]);
  for (const value of ['new', 'progress', 'complete', 'Eligible', 'Pending eligibility check', 'Not checked']) assert.match(page, new RegExp(`<option value="${value}">`));
});
