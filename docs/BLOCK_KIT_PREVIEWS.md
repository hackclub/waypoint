# Block Kit previews

The major participant surfaces are generated from reusable builders in `app/lib/slack.mjs` and exported as `blockKitPreviews`.

Run this from the repository root, then paste one top-level object at a time into Slack's Block Kit Builder:

```bash
node scripts/print-block-kit-previews.mjs
```

Included previews: sequential onboarding, Mission Control (idle and active), Start building, Submit a scrap, My robot, Progress, Scraps, Settings, Hackatime project linking, session-started confirmation, scrap-saved confirmation, cancellation confirmation, and the public session post. The production handlers use these same builders; the preview data is not a separate mock layout.
