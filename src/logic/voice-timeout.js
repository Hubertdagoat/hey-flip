/**
 * How long to let Windows finish speaking before Flip gives up.
 * A fixed cap cut off longer answers. 10 seconds plus about 90ms per
 * character covers a slow voice without waiting forever if speech hangs.
 * 419 characters is about 48 seconds.
 */
export function voiceTimeoutMs(text) {
  const length = String(text || "").length;
  return 10000 + length * 90;
}

/** How long a Qwen fallback waits for Kokoro to finish loading before giving up. */
export const KOKORO_READY_MS = 20000;

/**
 * Hang limit for Kokoro. Synthesis and playback both take time, so this
 * is longer than the Windows voice limit and grows with the answer.
 * It is a safety stop if speech stalls, not a target length.
 */
export function kokoroTimeoutMs(text) {
  const length = String(text || "").length;
  return 30000 + length * 400;
}
