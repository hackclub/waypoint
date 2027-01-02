import { slackGet } from './slack.mjs';

// Slack names for the admin pages, where people are often known only by their
// handle. They are looked up one person at a time, because listing the whole
// Hack Club workspace would take far longer, and kept in memory only.
const names = new Map();
const refreshAfterMs = 24 * 60 * 60_000;
// Slack allows roughly 100 lookups a minute, shared with the channel welcome.
const gapMs = 700;
const unknownPerson = ['user_not_found', 'user_not_visible', 'users_not_found'];
let queue = [];
let running = false;

export const slackNames = names;

// Returns at once. Names appear in `slackNames` as Slack answers, in the order
// given, so pass the people most likely to be searched for first.
export function learnSlackNames(slackIds) {
  queue = slackIds.filter((id) => id && !id.startsWith('admin:') && !(names.get(id)?.at > Date.now() - refreshAfterMs));
  if (!running && queue.length) void learn();
}

async function learn() {
  running = true;
  try {
    while (queue.length) {
      const id = queue.shift();
      try {
        const { user = {} } = await slackGet('users.info', { user: id });
        const all = [user.profile?.display_name, user.name, user.profile?.real_name, user.real_name].filter(Boolean);
        names.set(id, { label: all[0] || '', all: [...new Set(all)], at: Date.now() });
      } catch (error) {
        if (!unknownPerson.includes(error.slackError)) throw error;
        names.set(id, { label: '', all: [], at: Date.now() });
      }
      if (queue.length) await new Promise((resolve) => { setTimeout(resolve, gapMs); });
    }
  } catch (error) {
    // The next admin page that opens picks up where this stopped.
    console.error('Unable to load Slack names for the admin pages', error.message);
  } finally { running = false; }
}
