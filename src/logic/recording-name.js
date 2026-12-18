/**
 * Video file name for a monitor recording.
 * The clock is America/Denver, matching the question history.
 * Example: Flip recording 2026-07-15 12-30-45.webm
 */

import { formatDenver } from "./history.js";

export function recordingFilename(date) {
  const stamp = formatDenver(date).replace(/:/g, "-");
  return `Flip recording ${stamp}.webm`;
}
