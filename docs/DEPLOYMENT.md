# Orchard deployment

1. Create an Orchard project in the Hack Club organization and add a deployment from this GitHub repository. Select its `Dockerfile`, port `3000`, and a `waypoint.hackclub.com` domain.
2. Create no separate database: the existing program Airtable base is the supported persistent store for this launch-sized program. Complete [the Airtable schema gate](AIRTABLE.md) before production traffic.
3. Add every production value in [`.env.example`](../.env.example) as Orchard secrets. Set `PUBLIC_URL` to the final HTTPS origin before registering OAuth redirects.
4. Build and deploy. Check `/healthz`; it reports only that the process is running. The admin Settings page shows which integrations are configured.
5. Enable the `slack_id` and `verification_status` scopes on the Hack Club Auth app, and include both in `HACK_CLUB_AUTH_SCOPES`. ROSie refuses to connect an account when Hack Club Auth does not confirm the participant's Slack ID.
6. Register the Slack request URLs and OAuth redirects only after the domain serves HTTPS. Run the test checklist in the root README with test accounts first.

The Docker image builds the static Astro guides and runs the service that serves them, Slack endpoints, OAuth callbacks, and the admin dashboard from one origin. Hackatime is synchronized when a participant asks for progress. To enable gentle inactivity reminders, add a second Orchard deployment from the same image with command `node app/worker.mjs`, schedule it daily, set `REMINDERS_ENABLED=1`, and add the `im:write` Slack scope. The worker sends at most one DM per inactive participant per day; leave it disabled until its wording and cadence are approved.

## Scaling

Run **one** replica of the web service. Airtable allows five requests a second for the whole base, so it sets the limit on throughput and a second replica would only split the same allowance. Participant locks, open-menu references, and administrator sessions acting as a participant also live in that process; a second replica could let one person start two builds.

The service is built to absorb load in one process:

- Airtable requests are paced by `AIRTABLE_REQUESTS_PER_SECOND` (default `4`) and wait out a rate-limit lockout. Lower the value if other tools use the same base heavily, and keep the total across the web service, the reminder worker, and those tools under five.
- Participant actions ask Airtable for that person's rows only. This relies on `Slack ID` being the primary field of `Waypoint Users`; with any other primary field ROSie still works, but reads whole tables.
- Menus open at once and fill in when the data arrives, so a queue shows as a longer loading screen, not an error.

If ROSie is slow, look for `Airtable rate limit reached` in the logs first. Give the container more memory (512 MB is a sensible minimum) if it restarts while refreshing hours. More participants than one Airtable base can serve means moving state to a real database and the locks to a shared store; only then add replicas.

Deployments send `SIGTERM`. The service stops accepting requests, finishes work already under way for up to 25 seconds, and exits, so allow a termination grace period of at least 30 seconds.

## Logs and personal data

Every log line passes through `app/lib/safe-log.mjs`, which removes email addresses, Slack member IDs, OAuth codes, and tokens. Provider response bodies are not logged. Log record IDs, never names or message text, when adding diagnostics.
