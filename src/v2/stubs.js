/**
 * Version 2 seams. Nothing in this file runs during the beta.
 * Read docs/V2.md before building any of it. The notes say which current
 * file is the right place to plug the feature in.
 */

export const V2 = {
  idleBlink: {
    status: "not-built",
    where: "src/renderer/character/character.css",
    note: "While Flip is idle, blink every few seconds. The beta only bobs the whole sprite. A blink can be a short CSS scale on the eyes, or a second PNG swapped in for a few frames.",
  },
  sleepWake: {
    status: "not-built",
    where: "src/renderer/character/character.js",
    note: "After a few minutes with no clicks, play a sleep pose. A click or the wake word plays a pop-up wake animation, then returns to idle. Add a 'sleep' state next to idle, listening, thinking, and talking. Do not add it to the beta state machine until the art exists.",
  },
  wakeWord: {
    status: "not-built",
    phrase: "hey flip",
    where: "src/renderer/recorder/recorder.js",
    note: "The background mic stream already sees every sample. Run an on-device spotter there. On 'hey Flip', call the same ask-start path a click uses. Do not send audio off the PC just to detect the phrase.",
  },
  recallLastHalfHour: {
    status: "not-built",
    where: "src/logic/ask-flow.js",
    note: "Answers today only see a fresh screenshot. The last 30 minutes of screenshots and mic audio are already on disk under %LOCALAPPDATA%\\Flip\\data\\recordings. A later version can search that folder when the question is about what just happened. Keep those files local.",
  },
};
