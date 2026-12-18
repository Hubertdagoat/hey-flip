/**
 * Pick Qwen or Kokoro for each sentence.
 *
 * Only one Qwen request is in flight. The 4 second budget is how long the
 * listener actually waits: from the request for the first sentence, and
 * from the end of the previous sentence after that. The wait is
 * `qwenFirstAudioMs` (default 4000). Audio that is already ready when the
 * listener gets there is not late. A slow Qwen call keeps the slot until
 * it returns, and that late audio is discarded. Once Kokoro speaks any
 * piece of an answer, the rest of that answer stays on Kokoro. The next
 * answer tries Qwen again. Slowness does not count as a crash. A server
 * error or a server timeout does, and two of those stay on Kokoro until
 * /health is ok again. Stop (abort) is not a failure.
 */

export const QWEN_FIRST_AUDIO_MS = 4000;
export const QWEN_FAILURE_LIMIT = 2;
export const QWEN_FIRST_SPLIT = 60;
export const QWEN_CHUNK_CAP = 120;

export const TRAY_VOICES = [
  ["serena", "Qwen"],
  ["kokoro", "Kokoro"],
];

export function trayVoicePlan(choice) {
  const voice = choice === "kokoro" ? "kokoro" : "serena";
  return { voice, sidecar: voice === "serena" ? "start" : "stop" };
}

export function chooseSentenceEngine({ voice, sidecarReady, failures }) {
  if (voice !== "serena") return { engine: "kokoro", reason: "voice-kokoro" };
  if (!sidecarReady) return { engine: "kokoro", reason: "not-ready" };
  if ((Number(failures) || 0) >= QWEN_FAILURE_LIMIT) return { engine: "kokoro", reason: "failure-latch" };
  return { engine: "qwen", reason: "" };
}

export function qwenFailureReason(error) {
  if (!error) return "error";
  if (error.message === "stopped" || error.name === "AbortError" && error.cause === "stop") return "stopped";
  if (error.message === "timeout" || error.name === "TimeoutError") return "timeout";
  const text = String(error.message || "error");
  if (/timeout|timed out/i.test(text)) return "timeout";
  return text.slice(0, 120);
}

function withDeadline(promise, ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error("stopped"));
      return;
    }
    const timer = setTimeout(() => reject(new Error("timeout")), ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new Error("stopped"));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (value) => {
        clearTimeout(timer);
        signal?.removeEventListener("abort", onAbort);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        signal?.removeEventListener("abort", onAbort);
        reject(error);
      },
    );
  });
}

export function createSentenceRouter({
  qwen,
  kokoro,
  log = () => {},
  deadlineMs = QWEN_FIRST_AUDIO_MS,
  now = Date.now,
  speaker = "Aiden",
}) {
  let failures = 0;

  return {
    failures() {
      return failures;
    },
    markHealthy() {
      failures = 0;
    },
    async synthesize({ text, index, voice, sidecarReady, signal }) {
      const chars = String(text || "").length;
      const sentence = (Number(index) || 0) + 1;
      const started = now();
      const choice = chooseSentenceEngine({ voice, sidecarReady, failures });
      const finish = (engine, audio, firstAudioMs, waitMs) => {
        log(`TTS timing: engine=${engine} sentence=${sentence} chars=${chars} firstAudioMs=${firstAudioMs} waitMs=${waitMs} speaker=${speaker}`);
        if (audio && typeof audio === "object") audio.synthMs = firstAudioMs;
        return audio;
      };
      if (choice.engine === "kokoro") {
        if (voice === "serena") log(`TTS fallback: qwen->kokoro reason=${choice.reason}`);
        const kokoroStarted = now();
        const audio = await kokoro(text, signal);
        const elapsed = now() - kokoroStarted;
        return finish("kokoro", audio, elapsed, now() - started);
      }
      try {
        const audio = await withDeadline(qwen(text, signal), deadlineMs, signal);
        failures = 0;
        const elapsed = now() - started;
        return finish("qwen", audio, elapsed, elapsed);
      } catch (error) {
        if (qwenFailureReason(error) === "stopped") throw new Error("stopped");
        const reason = qwenFailureReason(error);
        failures += 1;
        log(`TTS fallback: qwen->kokoro reason=${reason}`);
        const kokoroStarted = now();
        const audio = await kokoro(text, signal);
        return finish("kokoro", audio, now() - kokoroStarted, now() - started);
      }
    },
  };
}

function capChunks(text, cap) {
  const chunks = [];
  let rest = text.trim();
  while (rest.length > cap) {
    let cut = rest.lastIndexOf(" ", cap);
    if (cut < Math.floor(cap / 2)) cut = cap;
    chunks.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest) chunks.push(rest);
  return chunks;
}

/** Sentence 1 breaks at the first comma when it is long. Every piece stays under the cap. */
export function splitQwenChunks(text, { first = false, firstSplit = QWEN_FIRST_SPLIT, cap = QWEN_CHUNK_CAP } = {}) {
  const source = String(text || "").trim();
  if (!source) return [];
  let parts = [source];
  if (first && source.length > firstSplit) {
    const comma = source.search(/[,;:]/);
    if (comma > 0 && comma < source.length - 1) {
      parts = [source.slice(0, comma + 1).trim(), source.slice(comma + 1).trim()].filter(Boolean);
    }
  }
  return parts.flatMap((part) => capChunks(part, cap));
}

/** One Qwen request at a time, including a request the previous answer abandoned. */
export function createQwenFlight() {
  let current = null;
  return {
    busy() {
      return Boolean(current && !current.settled);
    },
    track(promise) {
      const entry = { settled: false };
      current = entry;
      Promise.resolve(promise).then(
        () => {
          entry.settled = true;
        },
        () => {
          entry.settled = true;
        },
      );
      return promise;
    },
  };
}

export function audioDurationMs(audio) {
  const count = audio?.samples?.length || 0;
  const rate = Number(audio?.sampleRate) || 24000;
  if (!count || !rate) return 0;
  return Math.round((count / rate) * 1000);
}

async function flushMicrotasks() {
  for (let step = 0; step < 6; step += 1) await Promise.resolve();
}

/**
 * Speak Qwen one request at a time.
 * `ensureKokoro` runs before every Kokoro fallback and must resolve true
 * once Kokoro has loaded. A false result means Kokoro itself failed.
 */
export async function runSerenaSentences({
  sentences,
  qwen,
  kokoro,
  ensureKokoro = async () => true,
  play,
  isCancelled = () => false,
  log = () => {},
  sidecarReady = true,
  initialFailures = 0,
  deadlineMs = QWEN_FIRST_AUDIO_MS,
  now = Date.now,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  onServerFailure = () => {},
  qwenBusy = false,
  speaker = "Aiden",
}) {
  const list = [];
  (sentences || []).forEach((sentence, sentenceIndex) => {
    const chunks = splitQwenChunks(sentence, { first: sentenceIndex === 0 });
    for (const chunk of chunks) list.push(chunk);
  });
  let failures = Number(initialFailures) || 0;
  let answerOnKokoro = Boolean(qwenBusy);

  function countServerFailure() {
    failures += 1;
    onServerFailure(failures);
  }
  let playbackEndsAt = 0;
  let inflight = null;
  let sent = 0;

  function arm(index) {
    if (isCancelled()) return;
    if (answerOnKokoro) return;
    if (!sidecarReady || failures >= QWEN_FAILURE_LIMIT) return;
    if (inflight && !inflight.settled) return;
    if (index >= list.length) return;
    const entry = {
      index,
      requestedAt: now(),
      settled: false,
      audio: null,
      error: null,
      resolvedAt: 0,
      discard: false,
    };
    entry.promise = Promise.resolve()
      .then(() => qwen(list[index], index))
      .then(
        (audio) => {
          entry.settled = true;
          entry.resolvedAt = now();
          if (!entry.discard) entry.audio = audio;
          return audio;
        },
        (error) => {
          entry.settled = true;
          entry.resolvedAt = now();
          entry.error = error;
        },
      );
    inflight = entry;
  }

  async function waitSettled(entry) {
    if (!entry || entry.settled) return;
    try {
      await entry.promise;
    } catch {
      // The error is stored on the entry. The listener already moved on.
    }
  }

  async function speakWithKokoro(text, index, reason) {
    log(`TTS fallback: qwen->kokoro reason=${reason}`);
    const ready = await ensureKokoro();
    if (!ready) throw new Error("Kokoro failed to load");
    const kokoroStarted = now();
    const audio = await kokoro(text, index);
    if (audio && typeof audio === "object" && !Number.isFinite(Number(audio.synthMs))) {
      audio.synthMs = now() - kokoroStarted;
    }
    return { audio, firstAudioMs: now() - kokoroStarted };
  }

  try {
    for (let index = 0; index < list.length; index += 1) {
      if (isCancelled()) return { cancelled: true, sent, failures };
      if (!inflight || inflight.index !== index) {
        arm(index);
        await flushMicrotasks();
      }
      const mine = inflight && inflight.index === index ? inflight : null;
      const requestStarted = mine?.requestedAt ?? now();
      const listenerFreeAt = index === 0 ? requestStarted : playbackEndsAt;
      if (now() < listenerFreeAt) await sleep(listenerFreeAt - now());
      if (isCancelled()) return { cancelled: true, sent, failures };
      await flushMicrotasks();
      const waitStarted = index === 0 ? requestStarted : now();
      const text = list[index];
      let engine = "kokoro";
      let audio = null;
      let firstAudioMs = 0;

      if (mine?.error && qwenFailureReason(mine.error) === "stopped") throw new Error("stopped");

      if (mine && !mine.discard && mine.audio) {
        engine = "qwen";
        audio = mine.audio;
        firstAudioMs = Math.max(0, mine.resolvedAt - requestStarted);
        audio.synthMs = firstAudioMs;
        failures = 0;
      } else if (mine && !mine.settled) {
        await sleep(deadlineMs);
        await flushMicrotasks();
        if (isCancelled()) return { cancelled: true, sent, failures };
        if (!mine.discard && mine.audio) {
          engine = "qwen";
          audio = mine.audio;
          firstAudioMs = Math.max(0, mine.resolvedAt - requestStarted);
          audio.synthMs = firstAudioMs;
          failures = 0;
        } else if (mine.error && qwenFailureReason(mine.error) === "stopped") {
          throw new Error("stopped");
        } else {
          mine.discard = true;
          answerOnKokoro = true;
          const serverFailed = Boolean(mine.error) && qwenFailureReason(mine.error) !== "stopped";
          if (serverFailed) countServerFailure();
          else mine.promise.then(() => {
            if (mine.error && qwenFailureReason(mine.error) !== "stopped") countServerFailure();
          });
          const reason = serverFailed ? qwenFailureReason(mine.error) : "slow";
          const spoken = await speakWithKokoro(text, index, reason);
          audio = spoken.audio;
          firstAudioMs = spoken.firstAudioMs;
        }
      } else if (mine?.error) {
        answerOnKokoro = true;
        if (qwenFailureReason(mine.error) !== "stopped") countServerFailure();
        const spoken = await speakWithKokoro(text, index, qwenFailureReason(mine.error));
        audio = spoken.audio;
        firstAudioMs = spoken.firstAudioMs;
      } else {
        const reason = qwenBusy && index === 0
          ? "busy"
          : answerOnKokoro
            ? "answer-latch"
            : (!sidecarReady ? "not-ready" : "failure-latch");
        answerOnKokoro = true;
        const spoken = await speakWithKokoro(text, index, reason);
        audio = spoken.audio;
        firstAudioMs = spoken.firstAudioMs;
      }

      if (!audio?.samples?.length) throw new Error("a sentence came back with no audio");
      const waitMs = Math.max(0, now() - waitStarted);
      log(`TTS timing: engine=${engine} sentence=${index + 1} chars=${text.length} firstAudioMs=${firstAudioMs} waitMs=${waitMs} speaker=${speaker}`);
      play(audio, index);
      sent += 1;
      const startedPlaying = Math.max(now(), playbackEndsAt);
      playbackEndsAt = startedPlaying + audioDurationMs(audio);
    }
  } catch (error) {
    if (inflight && !inflight.settled) inflight.discard = true;
    if (isCancelled() || error?.message === "stopped") return { cancelled: true, sent, failures };
    return { cancelled: false, sent, failures, error, remainder: list.slice(sent).join(" ").trim() };
  }
  if (isCancelled()) return { cancelled: true, sent, failures };
  return { cancelled: false, sent, failures };
}
