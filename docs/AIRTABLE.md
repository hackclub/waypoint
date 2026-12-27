# Airtable operational schema

Waypoint deliberately uses the existing program Airtable base rather than introducing a second database. The standard linked YSWS submission table remains the authority for final submissions and the **Automation - Submit to Unified YSWS** action. This service adds six operational tables in that same base; it never calls the Unified DB directly.

Create the following tables exactly (or provide their names via the `AIRTABLE_*_TABLE` variables). `Participant` and `Project` should be linked-record fields pointing to the tables named below. Keep `Slack ID` as the primary field of `Waypoint Users`: it lets ROSie find one participant's rows without reading whole tables. All URLs can be URL fields; all timestamps can be date/time fields; numeric seconds are number fields.

| Table | Fields |
| --- | --- |
| `Waypoint Users` | Slack ID, Hack Club ID, Email, Name, Eligibility, Program Status, Hackatime Token, Hackatime User ID, Hackatime Trust, Lapse Token, Joined At, First Seen At, Onboarding Stage, Last Onboarding Activity At, Onboarding Completed At, Waypoint Welcome Sent At, Administrative Notes, Last Reminder At |
| `Waypoint Projects` | Project Name, Participant, Robot Description, Repo URL, Hackatime Projects, PCB Status, Chassis Status, Software Status, Status, Archived At, Hackatime Seconds, PCB Seconds, Chassis Seconds, Tracked Seconds, Eligible Seconds, Approved Seconds, Last Synced At, Hackatime Trust, Lapse Timelapses, Lapse Evidence URLs, Last Lapse Synced At, Reviewer Feedback, Reviewer Justification, Reviewed At, Created At |
| `Waypoint Sessions` | Project, Participant, Focus, Goal, Session Status, Started At, Finished At, Cancelled At, Progress, Evidence URL, Evidence Review State, Lapse Timelapse ID, Lapse Duration Seconds, Lapse Visibility, Slack Channel ID, Slack Message TS, Slack Completion Message TS, Operation ID, Publish Error, Tracking Guidance |
| `Waypoint Submissions` | Optional internal mirror for Fillout notification data. It is not the standard YSWS submission table. |
| `Waypoint Fulfillments` | Project, Kit, PCB Grant, Chassis Print, Shipping State, Tracking Number, Notes |
| `Waypoint Events` | Type, Slack ID, Project, Occurred At, Metadata |

For an empty base, you can bootstrap only these Waypoint-owned tables from the deployed container with `node app/bootstrap-airtable-schema.mjs --apply`. First run it without `--apply` to see its plan. It requires `schema.bases:read` and `schema.bases:write` in addition to record read/write; it never deletes or changes an existing field and never touches the official YSWS submission component or Unified DB tables. Then run `node scripts/check-airtable-schema.mjs` with the environment loaded. The checker uses Airtable's schema read endpoint and makes no changes. The service AES-GCM encrypts Hackatime and Lapse OAuth tokens before writing them to Airtable, using `WAYPOINT_APP_SECRET`; do not rotate that secret without a token re-connection plan. An Airtable base is the persistent store here, so this schema check is the deployment migration gate rather than a SQL migration.

## Correcting an existing tracking-field type

The public Airtable metadata API cannot convert an existing field type. If the bootstrapper or checker reports a text, formula, lookup, or other non-number tracking field, correct it in the Airtable UI before deploying tracking writes:

1. In **Waypoint Projects**, open each of `Hackatime Seconds`, `PCB Seconds`, `Chassis Seconds`, `Tracked Seconds`, `Eligible Seconds`, `Approved Seconds`, and `Lapse Timelapses`.
2. In **Waypoint Sessions**, open `Lapse Duration Seconds`.
3. For each field, choose **Edit field** → **Number**, set decimal places to `0`, and save. Do not create a replacement field, rename the existing field, or delete any records; converting the existing field preserves its field identity and dependent views, formulas, and automations.
4. Confirm the existing values are numeric, then run `node scripts/check-airtable-schema.mjs`. It must pass before Waypoint resumes provider writes.

If Airtable shows a dependency that prevents conversion, preserve the existing field and its dependencies, create a Number replacement in the UI, update those dependencies there, then rename only after confirming the exact Waypoint field name is on the Number field. Do not use the public metadata API to attempt the conversion.

After the checker passes in the production container, use the participant's existing Waypoint user and project record IDs to verify real provider writes and their Airtable read-back without exposing OAuth tokens or recording URLs:

```bash
node scripts/diagnose-lapse.mjs --user-id <user-record-id>
node scripts/verify-tracking.mjs --user-id <user-record-id> --project-id <project-record-id> --session-id <completed-hardware-session-record-id> --refresh
```

The first command directly calls the stored Lapse authorization and reports only HTTP statuses, response keys, counts, timestamp types, and aggregate durations. The second runs the normal idempotent tracking sync, then reports persisted value types for every tracking field. A missing `Approved Seconds` value is expected until a reviewer sets it; its Number type is enforced by the schema checker.

Keep the official YSWS Project Submissions component and its linked Unified DB configuration untouched. Configure Fillout to write the final submission to that standard component. Reviewers verify the project there and use its existing automation to submit it to Unified YSWS.

## Additive session migration

Before deploying the public-session redesign, add the new fields above. Use Number fields for `Hackatime Seconds`, `PCB Seconds`, `Chassis Seconds`, and `Lapse Duration Seconds`; use single-line text for Slack IDs/timestamps, operation IDs, recording IDs, and status; use long text for `Goal`, `Progress`, and `Publish Error`.

No existing records are deleted or rewritten. Old sessions without `Session Status` or Slack references are treated as legacy active sessions and surfaced privately to their owner with **Recover public post**, **Finish building**, or **Cancel session** controls.

## Onboarding migration

Add the five user fields `First Seen At`, `Onboarding Stage`, `Last Onboarding Activity At`, `Onboarding Completed At`, and `Waypoint Welcome Sent At`. They allow Waypoint to retain only a Slack identity when someone opens ROSie for the first time, resume setup after they close Slack, and send at most one private `#waypoint` welcome across restarts and Slack retries. They do not create a second participant record or store OAuth credentials outside the existing encrypted provider-token fields. Add `Administrative Notes`, `Archived At`, and `Evidence Review State` for the administrative workspaces; these are internal-only values and are never posted to Slack.

`Hackatime Projects` is now JSON text containing the selected, provider-returned project names (for example `["robot-firmware","robot-bringup"]`). Existing comma-separated values remain readable during migration. Do not edit provider-reported time totals to make a review decision; use `Approved Seconds` for the human decision.
