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
  const page = open({ 'Hackatime Seconds': 0, 'Chassis Seconds': 7200 });
  assert.match(page, /PCB \/ chassis \/ software<\/th>/); assert.match(page, /1\.0h \/ 2\.0h \/ 0\.0h/);
  assert.equal(chosen(open(), 'pcbStatus'), 'In progress'); assert.equal(chosen(open(), 'chassisStatus'), 'Not started'); assert.equal(chosen(open(), 'softwareStatus'), 'Not started');
  assert.equal(chosen(open({ 'PCB Status': 'Complete' }), 'pcbStatus'), 'Complete');
  assert.equal(chosen(open({ 'PCB Seconds': 1799 }), 'pcbStatus'), 'Not started'); assert.equal(chosen(open({ 'PCB Seconds': 1800 }), 'pcbStatus'), 'In progress');
  assert.equal(chosen(open({ 'Hackatime Seconds': 1800 }), 'softwareStatus'), 'In progress');
});
