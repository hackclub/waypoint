import { installSafeLogging } from './lib/safe-log.mjs';
import { config, integrationStatus } from './config.mjs';
import { field } from './lib/airtable.mjs';
import { escapeMrkdwn, slack } from './lib/slack.mjs';
import { isConfigured, markReminder, reminderCandidates } from './lib/store.mjs';

installSafeLogging();

async function deliverReminders() {
  if (!config.reminders.enabled) return console.log('Reminders disabled; no Slack messages sent.');
  if (!isConfigured() || !integrationStatus().slack) throw new Error('Airtable and Slack must be configured before enabling reminders.');
  for (const candidate of await reminderCandidates()) {
    // One unreachable person must not stop everyone else's reminder.
    try {
      const userId = field(candidate.user, 'Slack ID');
      const projects = candidate.projects.map((project) => field(project, 'Project Name')).join(', ');
      const opened = await slack('conversations.open', { users: userId });
      await slack('chat.postMessage', {
        channel: opened.channel.id,
        text: `Your Waypoint robot (${escapeMrkdwn(projects)}) has been quiet for a bit. Use /waypoint when you are ready for the next PCB, chassis, or software step.`,
      });
      await markReminder(candidate.user.id);
    } catch (error) {
      console.error('Unable to deliver a reminder', error);
      process.exitCode = 1;
    }
  }
}

deliverReminders().catch((error) => { console.error(error); process.exitCode = 1; });
