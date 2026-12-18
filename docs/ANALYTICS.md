# Analytics, reporting, NPS, and communications

Waypoint records non-sensitive operational events in `Waypoint Events`: account connections, project creation, session logs, progress views, submission starts, NPS opens, and configured Fillout webhook receipts. This keeps the data needed for daily active users, signup/conversion, total active projects, and review hangtime in the existing program Airtable base without introducing a second analytics vendor.

For Unified Analytics / Metabase, follow the Hack Club Loops-to-warehouse setup with this event table as the source. The handbook documents that flow but does not publish a stable program write API, so this repository intentionally does not guess one. Request the approved Loops mapping, then map event types to the program's agreed event fields. Suggested names are `waypointSignedUpAt`, `waypointProjectCreatedAt`, `waypointSessionLoggedAt`, and `waypointApprovedAt`.

NPS is intentionally configured with `NPS_FORM_URL`, not hard-coded. Clone the official Hack Club NPS Fillout template, connect it with `fillout-ysws-nps.hackclub.com`, verify it lands in Unified YSWS, then set that URL. The Slack home exposes a **Share feedback** button once set. Use the optional daily worker only after the first message wording/cadence is approved; ask for NPS at least every two weeks and review the score and comments on that cadence.
