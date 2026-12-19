# Fallout operational reference

Waypoint's operational UI is informed by the actual Fallout source at revision
`d5d522ff85faa70eb4bb2dae09f7f73300dc3975` (inspected locally from
`hackclub/fallout`). In particular, the review used Fallout's `AdminSidebar`,
review layouts, time-audit workspace, project detail pages, and shop-order
workflows as references for an operations-first navigation model.

No Fallout application source is copied into Waypoint. Fallout is a Rails /
PostgreSQL / Inertia application, while Waypoint deliberately keeps its existing
Node, Orchard, Slack, and Airtable architecture. This avoids importing an
incompatible data model or creating a second source of truth.

| Fallout pattern | Waypoint equivalent | Current data authority |
| --- | --- | --- |
| Admin sidebar and queue counts | compact Waypoint admin navigation and review queue | Airtable project/session records |
| Project review workspace | project detail plus human approved-hours/feedback decision | Airtable project record; final Unified action stays in Airtable |
| Time-audit separation | distinct Hackatime, PCB Lapse, chassis Lapse, tracked, eligible, and approved fields | provider measurements plus reviewer decision |
| Order management | kit, PCB grant, chassis-print, shipping fulfillment record | Airtable fulfillment record |
| Activity/audit-oriented operations | Waypoint Events for significant workflow actions | Airtable event record |

The reference repository did not include a root license file at that revision.
Accordingly, Waypoint copies no Fallout code or assets; this document records
only the independently implemented operational-pattern mapping.
