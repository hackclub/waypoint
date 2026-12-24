# Waypoint product vision

Waypoint is a Hack Club robotics YSWS where a young builder progressively makes a robot with ROSie. The private Slack experience should make the next useful action obvious; public build threads are where people share work and get help.

## Binding program requirements

- One robot and one active public build session per participant.
- Hack Club Auth, Hackatime, and Lapse connections plus a robot name are required before building. Eligibility verification is required only to submit a robot for review.
- Website joining uses Hack Club Auth and returns the participant to the Waypoint Slack channel. Hack Club controls workspace provisioning and channel access. Website joining never creates a robot or completes Waypoint onboarding.
- PCB starts the journey. A successfully published PCB session unlocks chassis and firmware. Chassis is the preferred next stage; firmware is an available alternative. Previously unlocked work remains available.
- Starting a stage is not completing it. Participants never manage component completion or milestones.
- Existing legitimate work retains stage access through historical sessions and source-specific tracked work.
- PCB and chassis evidence is private Lapse evidence. Firmware tracks all work in linked Hackatime projects. There are no timers, session-count goals, or participant scrap counters.
- Final submission is a participant declaration in the official Airtable-connected workflow; humans review it. Do not infer readiness, approval, or fulfillment.

## Product principles

- Show the journey through order, available actions, and one intentional primary action—not explanatory policy text.
- Keep the participant surface lightweight. Preserve operational detail, recovery, correction, and review tools for administrators.
- Use direct links for external destinations. Do not add a modal merely to present an external link.
- ROSie is conversational, mostly lowercase, and uses animation only when it adds feeling or context. Functional labels remain clear and stable.

## Implementation notes

`app/lib/participant-state.mjs` derives progression from successful (`Active` or `Completed`) session records and safe legacy tracking backfill. `app/server.mjs` enforces availability again when a session form is submitted. `app/lib/slack.mjs` is the production Block Kit source and exposes fixtures through `blockKitPreviews`.

## Future ideas

Ideas such as new lessons, social prompts, or additional evidence tools are optional unless they are added to the binding requirements above.
