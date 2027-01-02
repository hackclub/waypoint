// Adds everyone in #waypoint to #waypoint-announcements. Run it once: people who
// join #waypoint later are added by the server, and running this again would
// re-add anyone who chose to leave. Without --apply it only counts.
import process from 'node:process';

import { config } from '../app/config.mjs';
import { installSafeLogging } from '../app/lib/safe-log.mjs';
import { slack, slackGet } from '../app/lib/slack.mjs';

installSafeLogging();

const apply = process.argv.includes('--apply');
const { communityChannelId: community, announcementsChannelId: announcements } = config.slack;
if (!community || !announcements || community === announcements) throw new Error('Set SLACK_COMMUNITY_CHANNEL_ID and SLACK_ANNOUNCEMENTS_CHANNEL_ID to two different channels.');
const batchSize = 50;

async function membersOf(channel) {
  const members = new Set();
  let cursor = '';
  do {
    const page = await slackGet('conversations.members', { channel, limit: 200, cursor });
    for (const id of page.members) members.add(id);
    cursor = page.response_metadata?.next_cursor || '';
  } while (cursor);
  return members;
}

async function missing() {
  const [from, to] = await Promise.all([membersOf(community), membersOf(announcements)]);
  return { total: from.size, people: [...from].filter((id) => !to.has(id)) };
}

const { total, people } = await missing();
console.log(`${total} members in the community channel; ${people.length} are not in announcements.`);
if (!apply) console.log('Nothing was changed. Run again with --apply to add them.');
else if (people.length) {
  for (let start = 0; start < people.length; start += batchSize) {
    const batch = people.slice(start, start + batchSize);
    // `force` lets Slack add the rest when it refuses someone in the batch.
    try { await slack('conversations.invite', { channel: announcements, users: batch.join(','), force: true }); } catch (error) { console.error(`People ${start + 1} to ${start + batch.length}: ${error.message}`); }
    console.log(`Processed ${start + batch.length} of ${people.length}.`);
  }
  // Count again instead of trusting each answer: Slack can add part of a batch.
  const after = (await missing()).people.length;
  console.log(after ? `${after} people are still not in announcements. It is safe to run this again now.` : 'Everyone is in announcements.');
  if (after) process.exitCode = 1;
}
