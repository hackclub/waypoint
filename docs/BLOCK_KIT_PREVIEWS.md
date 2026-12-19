# Block Kit previews

The major participant surfaces are generated from reusable builders in `app/lib/slack.mjs` and exported as `blockKitPreviews`.

Run this from the repository root, then paste one top-level object at a time into Slack's Block Kit Builder:

```bash
node scripts/print-block-kit-previews.mjs
```

Included previews: Welcome and every onboarding step; each progressive dashboard state (newly onboarded, PCB started, PCB/chassis started, PCB/firmware started, all stages started, and active session); PCB, chassis, and firmware build forms; public builds; the thread-native PCB and Firmware completion prompts, loading and saved states; the private Lapse attachment picker; progress with no work, no linked code projects, and recorded work; and submission preparation, unavailable, under-review, and changes-requested states. The production handlers use these same builders; the preview data is not a separate mock layout.

