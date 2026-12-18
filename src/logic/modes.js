/**
 * What a single click does, and how Pause, Resume, and Record interact.
 *
 * Pause blocks background captures, the microphone, and asks.
 * A single click never resumes. Resume is the double-click menu or the tray.
 * Starting a recording does not resume either. Pause still stops a recording.
 */

/**
 * The pause mark above Flip. Size is CSS pixels. The window is locked in
 * DIP, so the mark stays the same size at 100%, 125%, and 150%.
 * pointerEvents "none" so it never takes a click meant for the spider.
 */
export const PAUSE_MARK = {
  sizePx: 40,
  gapPx: 6,
  pointerEvents: "none",
};

/** Shown only while Flip is paused and the Fast/Hard or action menu is closed. */
export function pauseMarkState(paused, { menuOpen = false } = {}) {
  return {
    visible: Boolean(paused) && !menuOpen,
    pointerEvents: PAUSE_MARK.pointerEvents,
    sizePx: PAUSE_MARK.sizePx,
    gapPx: PAUSE_MARK.gapPx,
  };
}

/** The double-click menu's first button. Resume only while Flip is paused. */
export function menuActivityAction(paused) {
  return paused ? "resume" : "pause";
}

export function singleClickAction({ paused, recording, listening, bubbleOpen, modelPickerOpen }) {
  if (recording) return "stop-recording";
  if (paused) return "ignore";
  if (listening) return "ignore";
  if (modelPickerOpen) return "cancel-model";
  if (bubbleOpen) return "dismiss";
  return "pick-model";
}

export function allowedWhilePaused(paused) {
  return {
    backgroundCapture: !paused,
    mic: !paused,
    asks: !paused,
  };
}

/**
 * @param {"pause"|"resume"|"record"|"stop-recording"} action
 */
export function nextActivity({ paused, recording, action }) {
  if (action === "pause") return { paused: true, recording: false };
  if (action === "resume") return { paused: false, recording };
  if (action === "record") return { paused, recording: true };
  if (action === "stop-recording") return { paused, recording: false };
  return { paused, recording };
}
