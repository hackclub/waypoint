# Slack app configuration

Create one slash command and one interaction surface:

- `/waypoint` → `https://waypoint.hackclub.com/slack/commands`
- Interactivity & Shortcuts request URL → `https://waypoint.hackclub.com/slack/interactions`
- Event Subscriptions request URL → `https://waypoint.hackclub.com/slack/events`; subscribe to `app_home_opened`.

Set `SLACK_COMMUNITY_CHANNEL_ID` to the channel ID of the real `#waypoint` community channel and invite ROSie to it. Every build session is posted there, even if it starts from App Home or an allowed testing channel. `SLACK_ALLOWED_CHANNEL_IDS` is an optional comma-separated list of command/testing channels. When either variable is set, channel IDs are authoritative; the old name-substring fallback is only for local migration/testing.

Enable the App Home Messages tab. The app publishes the participant's current onboarding stage or private Mission Control there. It never creates a private substitute for a public build session.

Minimum bot scopes: `chat:write`, `commands`, and `users:read` only if you choose to enrich participant names. Add `im:write` only when enabling the optional reminder worker. Add no scopes that are not used. Install the app only after `SLACK_SIGNING_SECRET`, `SLACK_BOT_TOKEN`, `PUBLIC_URL`, `AIRTABLE_*`, and `WAYPOINT_APP_SECRET` are configured.

Slack calls are HMAC-verified against the raw request body and rejected if older than five minutes. The service does not send proactive messages, grants, or fulfillment actions.

When `LAPSE_CLIENT_ID` is configured, the same Home/onboarding surface offers a read-only Lapse connection. Waypoint requests only `timelapse:read` and `user:read`, then retrieves the participant's public or unlisted timelapses associated with their configured Hackatime project name. The Lapse token expires; reconnecting is expected when a later sync says it has expired.
