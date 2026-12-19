// Keep recurring ROSie prompts here so changing the voice or adding a new
// completion question does not require touching Slack handlers.
export const sessionCompletionPrompts = [
  {
    label: 'what did you get done?',
    hint: 'tell ROSie what changed, and mention anything that got in your way.',
  },
  {
    label: 'how did your robot grow today?',
    hint: 'share what you made and any problems you ran into.',
  },
  {
    label: 'what happened in this build session?',
    hint: 'a short summary is perfect — wins or roadblocks are all useful.',
  },
];

export const rosieCopy = {
  welcomes: ['haii frenn!! i\'m ROSie, and i need a robot friend to help me explore.', 'welcome to Waypoint!! wanna build a little robot with me?'],
  returning: ['welcome back!! ready to make something cool today?', 'ooo, your robot is back! what are we building today?'],
  loading: ["one sec, frenn! i'm finding your robot...", 'looking through your little collection of Lapses...'],
  sessionStarts: ['ooo, we\'re building something today!!', 'go make your robot a little more real :3'],
  celebrations: ['nice work, frenn! we\'re one step closer to having a little robot friend :3', 'scrap acquired!! your robot grew today.'],
  stuck: ['robots can be stubborn sometimes. tell us what is not working and we can figure it out together!', 'getting stuck is part of building. leave a note in the thread so your frenns can help.'],
  recovery: ['your session is still safe. let\'s recover it together.', 'i found an older build session that needs a little help getting home.'],
};

export function sessionCompletionPrompt() {
  return sessionCompletionPrompts[Math.floor(Math.random() * sessionCompletionPrompts.length)];
}
