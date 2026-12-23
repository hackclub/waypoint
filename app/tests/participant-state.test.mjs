import assert from 'node:assert/strict';
import test from 'node:test';

import { participantStage } from '../lib/participant-state.mjs';

const user = (fields = {}) => ({ id: 'recUser', fields: { 'Hack Club ID': 'hca-1', Eligibility: 'Pending eligibility check', ...fields } });
const project = { id: 'recProject', fields: { 'Project Name': 'Little Explorer' } };

test('unverified participants follow the established tracking setup', () => {
  assert.equal(participantStage({ user: user(), project: null, activeSession: null }), 'NEEDS_HACKATIME');
  assert.equal(participantStage({ user: user({ 'Hackatime Token': 'token' }), project: null, activeSession: null }), 'NEEDS_LAPSE');
  assert.equal(participantStage({ user: user({ 'Hackatime Token': 'token', 'Lapse Token': 'token' }), project: null, activeSession: null }), 'NEEDS_PROJECT');
});

test('eligibility is not a precondition for building once onboarding is complete', () => {
  assert.equal(participantStage({ user: user({ 'Hackatime Token': 'token', 'Lapse Token': 'token' }), project, activeSession: null }), 'READY_TO_BUILD');
});

test('program administrators can still pause participation', () => {
  assert.equal(participantStage({ user: user({ 'Program Status': 'Paused by administrator' }), project, activeSession: null }), 'BLOCKED');
});
