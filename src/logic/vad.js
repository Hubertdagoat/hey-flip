/**
 * End a question after about a second of silence.
 *
 * The recorder calls push() once per mic block while Flip is listening.
 * Short blips do not count as speech (minSpeechMs). Silence only ends the
 * question after real speech has already been heard, so Flip doesn't give
 * up during the moment before you start talking.
 */

export function rms(samples) {
  if (!samples || samples.length === 0) return 0;
  let sum = 0;
  for (let index = 0; index < samples.length; index += 1) {
    const value = samples[index];
    sum += value * value;
  }
  return Math.sqrt(sum / samples.length);
}

export function createVad({ silenceMs = 1000, threshold = 0.02, minSpeechMs = 200 } = {}) {
  let speechMs = 0;
  let silenceRun = 0;
  let armed = false;

  return {
    reset() {
      speechMs = 0;
      silenceRun = 0;
      armed = false;
    },
    /**
     * @returns {"wait" | "listen" | "endpoint"}
     *   wait     — haven't heard enough speech yet
     *   listen   — speech is in progress (or a short pause inside it)
     *   endpoint — silenceMs of quiet after real speech
     */
    push({ rms: level, dtMs }) {
      const dt = Math.max(0, Number(dtMs) || 0);
      const hot = level >= threshold;
      if (!armed) {
        if (hot) {
          speechMs += dt;
          if (speechMs >= minSpeechMs) armed = true;
        } else {
          speechMs = 0;
        }
        silenceRun = 0;
        return "wait";
      }
      if (hot) {
        silenceRun = 0;
        return "listen";
      }
      silenceRun += dt;
      if (silenceRun >= silenceMs) return "endpoint";
      return "listen";
    },
  };
}
