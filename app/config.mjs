const required = (name) => {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is required`);
  return value;
};

const optional = (name, fallback = '') => process.env[name] || fallback;
const lapseUrl = optional('LAPSE_URL', 'https://lapse.hackclub.com').replace(/\/$/, '');
// Open Lapse at its recorder instead of making participants navigate there
// themselves. This remains overrideable for development and self-hosted Lapse.
const lapseRecordingUrl = optional('LAPSE_RECORDING_URL', new URL('timelapse/create', `${lapseUrl}/`).toString());

export const config = {
  port: Number(optional('PORT', '3000')),
  publicUrl: optional('PUBLIC_URL', 'http://localhost:3000').replace(/\/$/, ''),
  appSecret: optional('WAYPOINT_APP_SECRET'),
  programStart: optional('WAYPOINT_PROGRAM_START'),
  programEnd: optional('WAYPOINT_PROGRAM_END'),
  filloutUrl: optional('FILLOUT_SUBMISSION_URL'),
  npsUrl: optional('NPS_FORM_URL'),
  lapseUrl,
  lapseRecordingUrl,
  // Lapse's own way to start a fresh sign-in, even for someone already signed in.
  lapseSignInUrl: new URL('auth?force=1', `${lapseUrl}/`).toString(),
  guidesUrl: optional('GUIDES_URL', 'https://waypoint.hackclub.com/guides/first-steps'),
  admins: new Set(optional('WAYPOINT_ADMIN_EMAILS').split(',').map((email) => email.trim().toLowerCase()).filter(Boolean)),
  slack: {
    signingSecret: optional('SLACK_SIGNING_SECRET'),
    botToken: optional('SLACK_BOT_TOKEN'),
    communityChannelId: optional('SLACK_COMMUNITY_CHANNEL_ID'),
    announcementsChannelId: optional('SLACK_ANNOUNCEMENTS_CHANNEL_ID'),
    // chat.postMessage accepts a public channel name, so this works without
    // broad conversation-list scopes. Set an ID instead when available.
    fallbackCommunityChannel: optional('SLACK_FALLBACK_COMMUNITY_CHANNEL', 'waypoint-bts-bts'),
    allowedChannelIds: new Set(optional('SLACK_ALLOWED_CHANNEL_IDS').split(',').map((id) => id.trim()).filter(Boolean)),
  },
  airtable: {
    token: optional('AIRTABLE_TOKEN'),
    baseId: optional('AIRTABLE_BASE_ID'),
    // Airtable allows five requests a second for the whole base, shared by every
    // client. Stay under it: exceeding it locks the base out for 30 seconds.
    requestsPerSecond: Math.max(1, Math.floor(Number(optional('AIRTABLE_REQUESTS_PER_SECOND', '4'))) || 4),
    tables: {
      users: optional('AIRTABLE_USERS_TABLE', 'Waypoint Users'),
      projects: optional('AIRTABLE_PROJECTS_TABLE', 'Waypoint Projects'),
      sessions: optional('AIRTABLE_SESSIONS_TABLE', 'Waypoint Sessions'),
      submissions: optional('AIRTABLE_SUBMISSIONS_TABLE', 'Waypoint Submissions'),
      fulfillments: optional('AIRTABLE_FULFILLMENTS_TABLE', 'Waypoint Fulfillments'),
      events: optional('AIRTABLE_EVENTS_TABLE', 'Waypoint Events'),
    },
  },
  auth: {
    clientId: optional('HACK_CLUB_AUTH_CLIENT_ID'),
    clientSecret: optional('HACK_CLUB_AUTH_CLIENT_SECRET'),
    authorizationUrl: optional('HACK_CLUB_AUTHORIZATION_URL'),
    tokenUrl: optional('HACK_CLUB_TOKEN_URL'),
    userInfoUrl: optional('HACK_CLUB_USERINFO_URL'),
    scopes: optional('HACK_CLUB_AUTH_SCOPES', 'openid profile email slack_id verification_status'),
  },
  hackatime: {
    clientId: optional('HACKATIME_CLIENT_ID'),
    clientSecret: optional('HACKATIME_CLIENT_SECRET'),
  },
  lapse: {
    apiUrl: optional('LAPSE_API_URL', 'https://api.lapse.hackclub.com/api').replace(/\/$/, ''),
    clientId: optional('LAPSE_CLIENT_ID'),
    clientSecret: optional('LAPSE_CLIENT_SECRET'),
  },
  filloutWebhookSecret: optional('FILLOUT_WEBHOOK_SECRET'),
  reminders: {
    enabled: optional('REMINDERS_ENABLED') === '1',
    inactiveDays: Number(optional('REMINDER_INACTIVE_DAYS', '7')),
  },
};

export function integrationStatus() {
  return {
    slack: Boolean(config.slack.signingSecret && config.slack.botToken),
    airtable: Boolean(config.airtable.token && config.airtable.baseId),
    auth: Boolean(config.auth.clientId && config.auth.clientSecret && config.auth.authorizationUrl && config.auth.tokenUrl && config.auth.userInfoUrl),
    hackatime: Boolean(config.hackatime.clientId && config.hackatime.clientSecret && config.programStart && config.programEnd),
    lapse: Boolean(config.lapse.clientId && config.lapse.clientSecret),
  };
}

export { required };
