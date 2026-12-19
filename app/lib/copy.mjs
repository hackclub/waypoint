
/**
 * ROSie dialogue.
 *
 * Keep conversational variants here.
 * Navigation labels and technical instructions should stay
 * consistent rather than changing randomly.
 */

export function pick(options, random = Math.random) {
  if (!Array.isArray(options) || options.length === 0) {
    throw new Error('Expected a non-empty copy collection');
  }

  return options[Math.floor(random() * options.length)];
}

export const rosieCopy = {
  welcomes: [
    "i'm ROSie! i have a little problem... i'm really bad at finding my way around.\nso i've decided that instead of learning how to navigate, i'm going to help people build robots that can explore for me!\nwanna build one together?",
    "hi!! i'm ROSie. i'm looking for a robot friend to help me explore the world. wanna make one?",
  ],

  returning: [
    "hey, welcome back!",
    "ooo, you're back!",
    "ready to make something cool today?",
    "another day, another robot adventure!"
  ],

  loading: [
    "one sec, i'm finding your robot...",
    "lemme find where we left off...",
    "looking for our little robot friend..."
  ],

  sessionStarts: [
    "let's make something cool!",
    "ooo, a new build!",
    "another step closer to a working robot :3",
    "time to turn some ideas into a robot."
  ],

  threadInvites: [
    "got any progress pics? drop them in the thread!",
    "show us what you're making!",
    "leave your updates here so we can build together.",
    "found something interesting? share it in the thread!"
  ],

  celebrations: [
    "scrap acquired!!",
    "another little piece of the puzzle!",
    "nice work, frenn :3",
    "one step closer to a robot that doesn't run into furniture.",
    "look at you making things!",
    "another scrap for the collection!"
  ],

  stuck: [
    "robots can be stubborn sometimes. ask in your thread if you need a hand!",
    "getting stuck is part of building. let's figure it out together.",
    "not everything works on the first try. that's what building is all about!"
  ],

  recovery: [
    "looks like our build thread got lost. your work is still saved, though!",
  ],

  finishHeadings: [
    "show me what you made!",
    "how'd it go?",
    "time for an update!",
    "what have you been working on?"
  ]
};

export const sessionCompletionPrompts = [
  {
    label: 'what did you get done?',
    hint: 'tell us what you made and whether anything got in your way.'
  },
  {
    label: 'how did it go?',
    hint: 'share what worked, what broke, and what you figured out.'
  },
  {
    label: 'what did you make today?',
    hint: 'progress, problems, and little discoveries all count.'
  },
  {
    label: 'what changed since you started?',
    hint: 'tell us what you accomplished and anything you got stuck on.'
  },
  {
    label: 'how is your robot coming along?',
    hint: 'what did you finish? is there anything you still need help with?'
  },
  {
    label: 'what have you been cooking?',
    hint: 'show us what you made and tell us about any roadblocks.'
  }
];

export const onboardingCopy = {
  auth: {
    heading: "first, let's meet!",
    body:
      "connect your Hack Club account so i know who i'm building with!",
    button: 'Connect Hack Club'
  },

  hackatime: {
    heading: "let's get your code tracked!",
    body:
      "Hackatime tracks the code you write for your robot, even when you aren't in a build session.",
    button: 'Connect Hackatime'
  },

  lapse: {
    heading: "robots need more than code!",
    body:
      "we'll use Lapse to record your PCB and chassis work. when you finish building, you'll attach your recording as evidence.",
    button: 'Connect Lapse'
  },

  project: {
    heading: 'every robot needs a name!',
    body:
      "what should we call yours? don't worry, you can change its details later.",
    button: 'Create robot'
  },

  tracking: {
    heading: "one last thing!",
    body:
      "choose the Hackatime project where you'll write your robot's code.",
    button: 'Set up tracking'
  },

  complete: {
    heading: "we're ready to build!!",
    body:
      "your accounts are connected and your robot is ready to go!",
    button: 'Open Mission Control'
  }
};

export const messages = {
  start: {
    heading: 'what are we working on?',
    goal: "what's the plan?",
    goalHint:
      'e.g. finish putting together my schematic',
    visibility:
      'your build goal and written scrap will be shared in #waypoint.',
    software:
      "keep Hackatime running while you code. work outside this session still counts.",
    hardware:
      "start a Lapse recording before you build. you'll attach it when you're done."
  },

  started: {
    heading: "you're all set!",
    body:
      "your build is up in #waypoint. come show us what you're making!"
  },

  finish: {
    evidenceLabel: 'Evidence link (optional)',
    lapseLabel: 'Lapse recording',
    evidencePrivacy:
      'Used for program review. Not posted in Slack.',
    software:
      'Your full Hackatime project total will be refreshed.'
  },

  saved: {
    heading: 'scrap acquired!!',
    hardware:
      "your scrap is saved, and i've added the recorded hardware work.",
    software:
      'scrap saved! your Hackatime project is up to date.',
    trackingPending:
      "your scrap is saved! i couldn't refresh your tracked work just yet. you can try again from Progress."
  },

  active: {
    heading: "we've already got a build going!",
    body: 'want to pick up where we left off?'
  },

  cancel: {
    heading: 'done building for now?',
    body:
      "closing this session won't delete your Hackatime or Lapse work. you can start another whenever you're ready.",
    success:
      'all good! your tracked work is still there.'
  },

  errors: {
    wrongChannel:
      "come find me in #waypoint! that's where we're building together.",

    notOwner:
      "that's their build session! make your own by running /waypoint !",

    alreadyActive:
      "we've already got a build going. finish or close it before starting another.",

    noLapses:
      "i couldn't find any published recordings yet. finish your recording in Lapse, then come back and refresh.",

    lapseAlreadyUsed:
      "that recording is already attached to another scrap. pick a different one!",

    lapseUnavailable:
      "i couldn't load your Lapse recordings. try refreshing, or reconnect Lapse in Settings.",

    loadingFailed:
      "i couldn't load that right now. give it another try?",

    publishFailed:
      "i couldn't post your build in #waypoint. your goal is still saved, so you can try again.",

    accessPaused:
      'your Waypoint access is paused. please contact the program team for help.',

    eligibilityPending:
      "we still need to check your Waypoint eligibility. ask the program team if you need a hand."
  }
};

export const labels = {
  missionControl: 'Mission Control',
  start: 'Start building',
  finish: 'Finish building',
  submitScrap: 'Submit scrap',
  openThread: 'Open build thread',
  cancel: 'Cancel session',
  keepBuilding: 'Keep building',
  robot: 'My robot',
  progress: 'Progress',
  scraps: 'Scraps',
  settings: 'Settings',
  guides: 'Build guides',
  refresh: 'Refresh',
  reconnect: 'Reconnect',
  retry: 'Try again',
  back: 'Back',
  close: 'Close'
};

export function sessionCompletionPrompt(random = Math.random) {
  return pick(sessionCompletionPrompts, random);
}
