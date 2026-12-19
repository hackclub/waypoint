// Only Waypoint's supplied workspace emoji belong in participant-facing copy.
// Keep shortcodes here so changing a mascot asset never requires hunting through
// Block Kit builders or request handlers.
export const emoji = Object.freeze({
  rosie: ':rosie-waypoint:',
  dozer: ':dozer:',
  waypoint: ':waypoint:',
  welcome: ':rosie-hopper:',
  loading: ':rosie-spin:',
  question: ':rosie-think:',
  explain: ':rosie-explain:',
  software: ':dozer-matrix:',
  start: ':rosie-jam:',
  completion: ':rosie-sparkle:',
  firstBuild: ':dozer-amaze:',
  encouragement: ':rosie-pet:',
  finalSubmission: ':dozer-lightspeed-jump:',
  approved: ':dozer-crab-rave:',
  pulse: ':waypoint-pulse:',
  scroll: ':waypoint-scroll:',
  waypointSpin: ':waypoint-spin:',
  leaveDozer: ':leave-me-alone-dozer:',
  dozerWave: ':dozer-wave:',
  dozerLightspeed: ':dozer-lightspeed-jump:',
  dozerExplode: ':dozer-explode:',
  rosieJitter: ':rosie-jitter:',
  rosieRipple: ':rosie-ripple:',
  rosieSpin: ':rosie-spin:',
  rosiePet: ':rosie-pet:',
});

export const withEmoji = (entry) => (entry.emoji ? entry.emoji + ' ' : '') + entry.text;
