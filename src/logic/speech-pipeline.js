/**
 * Speak the first sentence as soon as it exists.
 *
 * The next two sentences are already submitted, so the voice model can
 * make them while the current one plays. They still run one at a time.
 * Stopping drops every sentence that has not started playing.
 */

export const SPEECH_LOOKAHEAD = 2;
export const VOICE_STOPPED_LOG = "Voice: stopped by user.";

/** The stop button and Esc only apply while an answer is being spoken. */
export function stopControlVisible(state) {
  return state === "talking";
}

/** No log line when nothing is playing, so a new question's own stop stays quiet. */
export function userStopRequest(speaking) {
  if (!speaking) return { stop: false, log: "" };
  return { stop: true, log: VOICE_STOPPED_LOG };
}

export function realtimeFactor(synthMs, audioMs) {
  const synth = Number(synthMs) || 0;
  const audio = Number(audioMs) || 0;
  if (audio <= 0) return 0;
  return synth / audio;
}

export async function runSpeechPipeline({
  sentences,
  synthesize,
  play,
  isCancelled = () => false,
  onFirstAudio,
  startedAt = Date.now(),
  lookahead = SPEECH_LOOKAHEAD,
}) {
  const list = sentences || [];
  const ahead = Math.max(1, Number(lookahead) || SPEECH_LOOKAHEAD);
  let sent = 0;
  let cursor = 0;
  const inflight = [];

  function abandon(items) {
    for (const item of items) item.job.catch(() => {});
  }

  function fill(limit) {
    while (inflight.length < limit && cursor < list.length && !isCancelled()) {
      const index = cursor;
      cursor += 1;
      inflight.push({
        index,
        job: Promise.resolve(synthesize(list[index], index)),
      });
    }
  }

  // Sentence 0 starts now. Sentences 1 and 2 are queued behind it, so the
  // model does not sit idle while the first audio travels back.
  fill(1 + ahead);

  try {
    while (inflight.length) {
      if (isCancelled()) {
        abandon(inflight);
        return { cancelled: true, sent };
      }
      const current = inflight.shift();
      const audio = await current.job;
      if (isCancelled()) {
        abandon(inflight);
        return { cancelled: true, sent };
      }
      if (sent === 0) onFirstAudio?.(Date.now() - startedAt);
      fill(ahead);
      play(audio, current.index);
      sent += 1;
      if (isCancelled()) {
        abandon(inflight);
        return { cancelled: true, sent };
      }
    }
  } catch (error) {
    abandon(inflight);
    if (isCancelled() || error?.message === "stopped") return { cancelled: true, sent };
    return { cancelled: false, sent, error, remainder: list.slice(sent).join(" ").trim() };
  }
  if (isCancelled()) return { cancelled: true, sent };
  return { cancelled: false, sent };
}
