# Block Kit previews

The major participant surfaces are generated from reusable builders in `app/lib/slack.mjs` and exported as `blockKitPreviews`.

Run this from the repository root, then paste one top-level object at a time into Slack's Block Kit Builder:

```bash
node scripts/print-block-kit-previews.mjs
```

Included previews: Welcome; every onboarding step; new, returning, and active Your Waypoint dashboards; generic and direct PCB/chassis/software build forms; active and completed public builds; PCB, chassis, and software completion forms; the missing-Lapse state; Progress; Work history; Settings; Hackatime project linking; submission readiness; under review; and changes requested. The production handlers use these same builders; the preview data is not a separate mock layout.
