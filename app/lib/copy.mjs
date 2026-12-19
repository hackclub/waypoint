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
    hint: 'a short summary is perfect — wins, roadblocks, and next steps are all useful.',
  },
];

export function sessionCompletionPrompt() {
  return sessionCompletionPrompts[Math.floor(Math.random() * sessionCompletionPrompts.length)];
}
