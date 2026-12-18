/**
 * Whether the background loop should take screenshots this tick.
 * Mic chunks are a separate path and are not decided here.
 * Screenshots are off unless recorder.screenshots is explicitly true.
 */
export function shouldTakeBackgroundShots(settings, { paused = false, busy = false } = {}) {
  if (paused || busy) return false;
  return settings?.recorder?.screenshots === true;
}
