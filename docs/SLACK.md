# Slack app configuration

Create one slash command and one interaction surface:

Event subscriptions must include `app_home_opened`, `message.channels`, and `message.groups` when testing or running builds in private channels. They require `channels:history` and `groups:history` respectively; build-completion celebrations require `reactions:write`. After adding a scope or event subscription, reinstall the Slack app so Slack grants the scope and begins delivery.

- `/waypoint` → `https://api.waypoint.hackclub.com/slack/commands`
- Interactivity & Shortcuts request URL → `https://api.waypoint.hackclub.com/slack/interactions`
- Event Subscriptions request URL → `https://api.waypoint.hackclub.com/slack/events`; subscribe to `app_home_opened`, `message.channels`, and `message.groups` for private testing channels.

Set `SLACK_COMMUNITY_CHANNEL_ID` to the channel ID of the real `#waypoint` community channel and invite ROSie to it. Every build session is posted there, even if it starts from App Home or an allowed testing channel. `SLACK_ALLOWED_CHANNEL_IDS` is an optional comma-separated list of command/testing channels. When either variable is set, channel IDs are authoritative; the old name-substring fallback is only for local migration/testing.

If Slack definitively rejects a post to the main community channel, Waypoint retries `SLACK_FALLBACK_COMMUNITY_CHANNEL`, which defaults to the public `#waypoint-bts-bts` channel. Invite ROSie there too; set a channel ID when one is available. Network failures are intentionally not retried elsewhere because Slack may have accepted the original post. After a build post succeeds, ROSie replies in its thread to invite progress photos and details.

Enable the App Home Messages tab. The app publishes the participant's current onboarding stage or private Mission Control there. It never creates a private substitute for a public build session.

When a participant chooses **Finish building**, ROSie posts and edits one reply in that build's public thread. The participant's next ordinary thread message is the public work update; Waypoint stores only that message after matching its channel and root timestamp to an explicitly initiated completion. Hardware recordings are selected privately through the Attach Lapse modal and never posted to Slack.

Minimum bot scopes: `chat:write`, `commands`, `channels:history` for public thread-native completion replies, `groups:history` for private testing channels, and `users:read` only if you choose to enrich participant names. Add `im:write` only when enabling the optional reminder worker. Add no scopes that are not used. Install the app only after `SLACK_SIGNING_SECRET`, `SLACK_BOT_TOKEN`, `PUBLIC_URL`, `AIRTABLE_*`, and `WAYPOINT_APP_SECRET` are configured.

Slack calls are HMAC-verified against the raw request body and rejected if older than five minutes. The service does not send proactive messages, grants, or fulfillment actions.

External-select suggestions use the same Interactivity URL; no extra Slack endpoint or history scope is needed. The Lapse picker searches all participant-owned published public and unlisted recordings, including recordings beyond the first 100. Waypoint requests only `timelapse:read` and `user:read`. The Lapse token expires; reconnecting is expected when a later sync says it has expired.
