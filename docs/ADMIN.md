# Waypoint admin operations

`/admin` is the operational workspace for the Waypoint program. It uses the
same Airtable records as ROSie and does not introduce a second database.
Hack Club Auth plus `WAYPOINT_ADMIN_EMAILS` gates every page and every mutation;
every form includes a short-lived CSRF token.

## Workspaces

| Workspace | What it is for | Working actions |
| --- | --- | --- |
| Overview | Daily state and onboarding funnel | links to participants, review, and missing-public-post sessions |
| Participants | Account/onboarding recovery | save internal notes, pause/restore, require Hackatime or Lapse reconnection, and open ROSie as the participant to use their `/waypoint` menu (see [Acting as a participant](#acting-as-a-participant); custom emoji need the `emoji:read` Slack scope) |
| Projects | Robot administration | edit details and milestones, refresh provider tracking, archive a project |
| Scraps | Session/evidence administration | inspect private evidence, correct category/log metadata, evidence state, cancel active sessions, publish a definitely-missing public post |
| Time audits | Source-separated measurements | inspect and refresh Hackatime, PCB Lapse, chassis Lapse, tracked, eligible, and approved totals |
| Review queue | Human final decisions | approved-hours cap, request changes, approve, reject, reviewer feedback and internal justification |
| Fulfillment | Kit/grant/print/shipping operations | update internal status, tracking number, and notes; never sends grants or shipments automatically |
| ROSie messages | Lore and announcements posted as ROSie | write and preview a message, add buttons, send it now or schedule it, cancel a scheduled message |
| Activity log | Audit trail | views Waypoint Events, including administrator mutations |

### Finding records

- **Projects** lists `Submitted` and `Ready for review` robots first. Both groups are ordered by `Created At`, newest first.
- **Participants** is ordered by `Joined At`, newest first, and can be filtered by onboarding and eligibility. It shows 20 people a page. Filters combine with the search box, and the list stays as you left it for the browser tab.
- The participant search covers name, Slack names, email, Slack and account IDs, internal notes, robot names, and repository links. Every word must match somewhere; capitals, accents, spacing, and punctuation are ignored. The Projects search also finds a robot by its owner's Slack name.
- Slack names are looked up after the first admin page opens following a restart, about 85 people a minute, newest first. The Participants page says so while any are missing.
- Turning pages and searching reuse one reading of Airtable for up to five minutes. Reloading reads it again if it is over 30 seconds old. To load faster, this list skips the Scraps and Fulfillment tables, so the sidebar omits those two counts.
- Onboarding is grouped from the saved `Onboarding Stage`: `NEW` is New, `COMPLETE` is Complete, and every other stage is In progress. A record with no stage is New until Hack Club Auth is connected.
- Eligibility choices are the values present in Airtable. "Not checked" means none has been saved.
- Opening a participant, project, or scrap shows only that record, with a link back to its list.
- **Total Hours** on the Overview adds up `Tracked Seconds` for every project except those owned by the participant with the email `logan@hackclub.com`.

## Safety boundaries

- A project must be explicitly `Submitted`, `Ready for review`, or `Needs changes` to enter the review queue. Tracked time alone is insufficient.
- Hardware and software provider measurements are never overwritten by reviewer approval. `Approved Seconds` is a separate decision.
- A recovery post is only offered when Slack publication is definitely absent. `Publish failed` is treated as uncertain and is deliberately not automatically reposted.
- Cancelling an active session updates its known public Slack post when one exists.
- “Require reconnection” removes Waypoint's local provider authorization while retaining the participant, robot, scraps, reviews, and fulfillment history.
- Archiving preserves project history. Permanent deletion of real participant data is intentionally not implemented.

## Acting as a participant

"Open ROSie as participant" shows a participant's current menu with working buttons and forms, for testing or repairing their account.

- **Changes are real.** They go through the same handlers as Slack, so ownership, stage order, and paused access still apply. Starting, finishing, or cancelling a build updates the public Slack posts in the participant's name.
- **Private screens stay private.** Menus and private messages created this way appear only in the admin page, never on the participant's screen, and the participant's open menu is not replaced.
- **Accounts cannot be connected.** Sign-in links are signed for the participant and are never created here. Disconnecting works.
- **You can see private choices.** Forms list the participant's Lapse recordings and detected Hackatime projects, as their own menu does.
- **Everything is logged.** Each action records `admin_acted_as_participant` in the activity log before it runs. Other events it causes carry `actingAdmin`.
- **Access is limited.** Each session belongs to one administrator and one participant, lives in memory, and ends after 30 idle minutes or a restart. Forms need a CSRF token, and the server only accepts controls that were on the current screen.

A build waiting for its update also shows a Build thread panel. An update saved there completes the build without posting the text in Slack.

## Writing as ROSie

The ROSie messages workspace posts to any channel ROSie has been invited to. It is for lore and announcements, not for replying to participants.

- **Formatting.** Messages use Slack's own markup, including mentions and every workspace emoji. Link buttons and a button that opens the presser's private `/waypoint` menu are built in. Block Kit JSON covers anything else, but a custom button only does something if ROSie already handles its `action_id`.
- **Drafts.** One unsent draft is saved in the browser it was written in. It is not shared between administrators.
- **Scheduling.** Slack stores scheduled messages, so they are sent even if Waypoint restarts. They can be up to 120 days ahead. To change one, cancel it and schedule it again; Slack refuses cancellation in the last minute.
- **Uncertain delivery.** If Slack does not answer, the page says so instead of retrying, because the message may already be posted.
- **Logging.** Sending, scheduling, and cancelling are recorded in the activity log.

Private channels are listed only when ROSie has the `groups:read` scope, and emoji pictures need `emoji:read`.

## Airtable migration

Run the documented additive migration after deployment:

```sh
node app/bootstrap-airtable-schema.mjs --apply
node scripts/check-airtable-schema.mjs
```

The administrative workspaces require `Administrative Notes`, `Archived At`,
and `Evidence Review State`, in addition to the prior session, tracking, and
onboarding fields. See `docs/AIRTABLE.md` for the complete schema.
