# Waypoint

Waypoint is a Hack Club You Ship, We Ship (YSWS) program where participants design a ROS 2 robot.

## You ship

- A custom PCB design.
- A chassis design in a modifiable format.
- A ROS 2 software package.

## We ship

- A Waypoint hardware kit.
- A PCB manufacturing grant and printed chassis after human review and fulfillment approval.

## Application architecture

The production image serves the Astro marketing site and guides plus a small Node service from the same origin. The service uses the program's existing Airtable base for participant, project, session, evidence, fulfillment, and operational state. It provides:

- Verified Slack `/waypoint`, App Home, buttons, and modals.
- Hack Club Auth and Hackatime OAuth callbacks.
- Official filtered Hackatime time sync (never summed client-side) and red-trust blocking.
- Read-only Lapse OAuth and automatic retrieval of published/unlisted evidence for the linked Hackatime projects.
- A Hack Club Auth-protected `/admin` review dashboard that keeps tracked, eligible, and approved hours separate.
- Fillout as the official final submission path into the existing YSWS Airtable component; the app never submits directly to Unified YSWS.

## Local development

The guides live in [`website/`](website).

```bash
npm --prefix website ci
npm --prefix website run build
npm --prefix website test
node --test app/tests/*.test.mjs
```

To run the app locally, copy `.env.example` to a private environment file (never commit it), export its values in your shell, build the website, then run:

```bash
node app/server.mjs
```

See [Airtable setup](docs/AIRTABLE.md), [Slack setup](docs/SLACK.md), and [Orchard deployment](docs/DEPLOYMENT.md) for the production workflow.
