/**
 * A second Flip.exe click while Flip is already running.
 * Show the spider and the control panel. Do not start another copy.
 */

export function handleSecondInstance(session) {
  if (!session) return { shown: false, settings: false };
  let shown = false;
  let settings = false;
  if (typeof session.show === "function") {
    session.show();
    shown = true;
  }
  if (typeof session.openSettings === "function") {
    session.openSettings();
    settings = true;
  }
  return { shown, settings };
}
