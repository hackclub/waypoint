# Slack configuration

## Website joining

The landing page's **Join #waypoint** link goes to `https://api.waypoint.hackclub.com/join`, which redirects to the dedicated [Hack Club Auth](https://auth.hackclub.com/join/waypoint) Waypoint scenario. It never creates an Airtable participant, robot, or completed onboarding record from this browser flow.

Set `SLACK_COMMUNITY_CHANNEL_ID` to `#waypoint`'s ID and `SLACK_ANNOUNCEMENTS_CHANNEL_ID` to `#waypoint-announcements`' ID. The corresponding Auth scenario must use those same IDs. Set `HACK_CLUB_AUTH_JOIN_URL=https://auth.hackclub.com/join/waypoint` unless Auth is self-hosted.

The Auth scenario is the supported program-specific entry point. It creates multi-channel guests and assigns only `#waypoint` and `#waypoint-announcements`.

Do not add `#slack-welcome-start` or general workspace channels: general Slack onboarding is not a Waypoint prerequisite. After an HQ maintainer merges the Auth PR, they must deploy it and configure the Waypoint Auth application to use the `waypoint` onboarding scenario. The existing Waypoint Auth client retains `https://api.waypoint.hackclub.com/auth/callback` and `openid profile email` for its in-Slack account connection.

## ROSie app

Import the complete [Slack manifest](./SLACK_MANIFEST.yml), then reinstall ROSie. `member_joined_channel` delivers a single private welcome only for human members of the configured `#waypoint`. The durable Airtable `Waypoint Welcome Sent At` marker suppresses duplicate deliveries across retries and restarts.

Create one slash command and one interaction surface:

Event subscriptions must include `app_home_opened`, `member_joined_channel`, `message.channels`, and `message.groups` when testing or running builds in private channels. They require `channels:history`, `channels:read`, `groups:history`, `users:read`, `im:write`, and `reactions:write`. After adding a scope or event subscription, reinstall the Slack app so Slack grants the scope and begins delivery.

- `/waypoint` → `https://api.waypoint.hackclub.com/slack/commands`
- Interactivity & Shortcuts request URL → `https://api.waypoint.hackclub.com/slack/interactions`
- Event Subscriptions request URL → `https://api.waypoint.hackclub.com/slack/events`; subscribe to `app_home_opened`, `message.channels`, and `message.groups` for private testing channels.

Set `SLACK_COMMUNITY_CHANNEL_ID` to the channel ID of the real `#waypoint` community channel and invite ROSie to it. Every build session is posted there, even if it starts from App Home or an allowed testing channel. `SLACK_ALLOWED_CHANNEL_IDS` is an optional comma-separated list of command/testing channels. When either variable is set, channel IDs are authoritative; the old name-substring fallback is only for local migration/testing.

If Slack definitively rejects a post to the main community channel, Waypoint retries `SLACK_FALLBACK_COMMUNITY_CHANNEL`, which defaults to the public `#waypoint-bts-bts` channel. Invite ROSie there too; set a channel ID when one is available. Network failures are intentionally not retried elsewhere because Slack may have accepted the original post. After a build post succeeds, ROSie replies in its thread to invite progress photos and details.

Enable the App Home Messages tab. The app publishes the participant's current onboarding stage or private Mission Control there. It never creates a private substitute for a public build session.

When a participant chooses **Finish building**, ROSie posts and edits one reply in that build's public thread. The participant's next ordinary thread message is the public work update; Waypoint stores only that message after matching its channel and root timestamp to an explicitly initiated completion. Hardware recordings are selected privately through the Attach Lapse modal and never posted to Slack.

Required bot scopes are `chat:write`, `commands`, `channels:history`, `channels:read`, `groups:history`, `reactions:write`, `users:read`, and `im:write`. The latter two identify human members and open their one private welcome DM after a `#waypoint` join. Install the app only after `SLACK_SIGNING_SECRET`, `SLACK_BOT_TOKEN`, `PUBLIC_URL`, `AIRTABLE_*`, and `WAYPOINT_APP_SECRET` are configured.

Slack calls are HMAC-verified against the raw request body and rejected if older than five minutes. The service sends only the one persisted private welcome described above; it does not send grants or fulfillment actions.

External-select suggestions use the same Interactivity URL; no extra Slack endpoint or history scope is needed. The Lapse picker searches all participant-owned published public and unlisted recordings, including recordings beyond the first 100. Waypoint requests only `timelapse:read` and `user:read`. The Lapse token expires; reconnecting is expected when a later sync says it has expired.
