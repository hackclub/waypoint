# Orchard deployment

1. Create an Orchard project in the Hack Club organization and add a deployment from this GitHub repository. Select its `Dockerfile`, port `3000`, and a `waypoint.hackclub.com` domain.
2. Create no separate database: the existing program Airtable base is the supported persistent store for this launch-sized program. Complete [the Airtable schema gate](AIRTABLE.md) before production traffic.
3. Add every production value in [`.env.example`](../.env.example) as Orchard secrets. Set `PUBLIC_URL` to the final HTTPS origin before registering OAuth redirects.
4. Build and deploy. Check `/healthz`; it reports only that the process is running. The admin Settings page shows which integrations are configured.
5. Enable the `slack_id` and `verification_status` scopes on the Hack Club Auth app, and include both in `HACK_CLUB_AUTH_SCOPES`. ROSie refuses to connect an account when Hack Club Auth does not confirm the participant's Slack ID.
6. Register the Slack request URLs and OAuth redirects only after the domain serves HTTPS. Run the test checklist in the root README with test accounts first.

The Docker image builds the static Astro guides and runs the service that serves them, Slack endpoints, OAuth callbacks, and the admin dashboard from one origin. Hackatime is synchronized when a participant asks for progress. To enable gentle inactivity reminders, add a second Orchard deployment from the same image with command `node app/worker.mjs`, schedule it daily, set `REMINDERS_ENABLED=1`, and add the `im:write` Slack scope. The worker sends at most one DM per inactive participant per day; leave it disabled until its wording and cadence are approved.
