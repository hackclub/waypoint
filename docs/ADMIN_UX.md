# Administrator UX

The `/admin` workspace remains the operational surface for participant recovery, provider troubleshooting, private evidence, project correction, review, and fulfillment. Administrative fields such as project status, component status, eligible time, and fulfillment state are not participant navigation or participant-managed milestones. A component still saved as Not started appears as In progress once the participant has published a build for it or has tracked time on it; there is no minimum time. Only an administrator marks a component Complete.

Administrators may inspect and correct records, recover definitely missing public posts, request changes, approve or reject final work, and manage fulfillment. Administrators may act as a participant through the participant's own menu. That page must run the normal participant handlers, state clearly that changes are real, record who acted, and never show sign-in links or send private screens to Slack.

Administrators may write and schedule channel messages as ROSie. That tool is for lore and announcements, is kept apart from participant recovery, and must never be presented as a way to reply to participants.

Participant-facing flow must not bypass those review and Airtable submission controls.
