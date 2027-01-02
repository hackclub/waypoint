# Slack configuration

## Website joining

The landing page's **Join #waypoint** link goes to `https://api.waypoint.hackclub.com/join`, which starts the existing Hack Club Auth OAuth flow. After successful authorization, Waypoint redirects the browser to `#waypoint` in Slack. The browser flow does not create an Airtable participant, robot, or completed onboarding record.

Set `SLACK_COMMUNITY_CHANNEL_ID` to `#waypoint`'s ID and `SLACK_ANNOUNCEMENTS_CHANNEL_ID` to `#waypoint-announcements`' ID. The corresponding Auth scenario must use those same IDs. The Slack redirect points to Waypoint's production channel ID independently of the bot's testing-channel configuration.

The Auth application must be configured by Hack Club Auth administrators with the `waypoint` onboarding scenario for new accounts. Auth's current scenario uses full Slack membership and its standard tutorial. OAuth authorization and a channel link alone do not guarantee that existing members are invited or that a new member's channel assignment has finished; Slack and Hack Club Auth control provisioning and access.

The existing Waypoint Auth client must retain `https://api.waypoint.hackclub.com/auth/callback` and `openid profile email` for website joining and its in-Slack account connection.

## ROSie app

Import the complete [Slack manifest](./SLACK_MANIFEST.yml), then reinstall ROSie. `member_joined_channel` delivers a single private welcome only for human members of the configured `#waypoint`. The durable Airtable `Waypoint Welcome Sent At` marker suppresses duplicate deliveries across retries and restarts.

Create one slash command and one interaction surface:

Event subscriptions must include `app_home_opened`, `member_joined_channel`, `message.channels`, and `message.groups` when testing or running builds in private channels. They require `channels:history`, `channels:read`, `groups:history`, `groups:read`, `users:read`, `im:write`, and `reactions:write`. After adding a scope or event subscription, reinstall the Slack app so Slack grants the scope and begins delivery.

- `/waypoint` → `https://api.waypoint.hackclub.com/slack/commands`
- Interactivity & Shortcuts request URL → `https://api.waypoint.hackclub.com/slack/interactions`
- Event Subscriptions request URL → `https://api.waypoint.hackclub.com/slack/events`; subscribe to `app_home_opened`, `message.channels`, and `message.groups` for private testing channels.

Anyone who runs `/waypoint`, in any channel, is added to `#waypoint` and `#waypoint-announcements`. Anyone who joins `#waypoint` is also added to `#waypoint-announcements`. This needs `channels:write.invites`, both channel ID variables, and ROSie as a member of both channels. Both must be public; private channels would need `groups:write.invites`. People already in a channel are left alone, and a refused invite is logged without interrupting the menu or the welcome.

People who were in `#waypoint` before that are added by a script, run once with the production Slack variables. The first command only counts; the second adds them and counts again:

```sh
node scripts/add-to-announcements.mjs
node scripts/add-to-announcements.mjs --apply
```

It includes any bots in `#waypoint`. Do not schedule it: it would re-add people who chose to leave announcements.

Set `SLACK_COMMUNITY_CHANNEL_ID` to the channel ID of the real `#waypoint` community channel and invite ROSie to it. Every build session is posted there, even if it starts from App Home or an allowed testing channel. `SLACK_ALLOWED_CHANNEL_IDS` is an optional comma-separated list of command/testing channels. When either variable is set, channel IDs are authoritative; the old name-substring fallback is only for local migration/testing. The channel in `SLACK_FALLBACK_COMMUNITY_CHANNEL` (by name or ID) always accepts `/waypoint` as well, so ROSie works in both `#waypoint` and `#waypoint-bts-bts`. Slack hides private channel names in slash commands; matching a private fallback channel by name needs `groups:read`, while configuring its ID does not.

If Slack definitively rejects a post to the main community channel, Waypoint retries `SLACK_FALLBACK_COMMUNITY_CHANNEL`, which defaults to the public `#waypoint-bts-bts` channel. Invite ROSie there too; set a channel ID when one is available. Network failures are intentionally not retried elsewhere because Slack may have accepted the original post. After a build post succeeds, ROSie replies in its thread to invite progress photos and details.

Enable the App Home Messages tab. The app publishes the participant's current onboarding stage or private Mission Control there. It never creates a private substitute for a public build session.

When a participant chooses **Finish building**, ROSie posts and edits one reply in that build's public thread. The participant's next ordinary thread message is the public work update; Waypoint stores only that message after matching its channel and root timestamp to an explicitly initiated completion. Hardware recordings are selected privately through the Attach Lapse modal and never posted to Slack.

Required bot scopes are `chat:write`, `commands`, `emoji:read`, `channels:history`, `channels:read`, `channels:write.invites`, `groups:history`, `groups:read`, `reactions:write`, `users:read`, and `im:write`. `channels:read` and `groups:read` list the public and private channels ROSie is in for the admin message composer. `channels:write.invites` adds people who run `/waypoint` to the Waypoint channels. `users:read` and `im:write` identify human members and open their one private welcome DM after a `#waypoint` join. Install the app only after `SLACK_SIGNING_SECRET`, `SLACK_BOT_TOKEN`, `PUBLIC_URL`, `AIRTABLE_*`, and `WAYPOINT_APP_SECRET` are configured.

Slack calls are HMAC-verified against the raw request body and rejected if older than five minutes. Apart from messages an administrator writes in the admin workspace, the service sends only the one persisted private welcome described above; it does not send grants or fulfillment actions.

External-select suggestions use the same Interactivity URL; no extra Slack endpoint or history scope is needed. The Lapse picker searches all participant-owned published public and unlisted recordings, including recordings beyond the first 100. Waypoint requests only `timelapse:read` and `user:read`. The Lapse token expires; reconnecting is expected when a later sync says it has expired.
