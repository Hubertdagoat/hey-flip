/**
 * ElevenLabs speech for one answer, with Kokoro underneath.
 *
 * The sentence list is whatever the existing splitter already produced.
 * This module does not split or re-chunk. It starts the next requests
 * while the current sentence is still arriving, and it plays PCM as soon
 * as the first bytes are in so the opening of the answer is not held for
 * the rest of the sentence.
 *
 * The API key stays with the caller. Nothing here puts it in a log line,
 * an error message, or a URL.
 */

import { SPEECH_LOOKAHEAD } from "./speech-pipeline.js";

export const ELEVEN_API = "https://api.elevenlabs.io";
export const ELEVEN_MODEL = "eleven_flash_v2_5";
export const ELEVEN_VOICE_BRIAN = "nPczCjzI2devNBz1zQrb";
export const ELEVEN_VOICE_POSH = "3Drdg7QWqr45nZmYpXRP";
export const ELEVEN_OUTPUT = "pcm_24000";
export const ELEVEN_SAMPLE_RATE = 24000;
export const ELEVEN_FIRST_BYTE_MS = 3000;
export const ELEVEN_COLD_FIRST_BYTE_MS = 6000;
export const ELEVEN_CREDIT_INTERVAL_MS = 30 * 60 * 1000;
export const ELEVEN_CREDIT_WARN = 0.9;

const SPEED_MIN = 0.7;
const SPEED_MAX = 1.2;

export function elevenKey(env = process.env) {
  return String(env?.ELEVENLABS_API_KEY || "").trim();
}

export function redactSecret(text, secret) {
  const raw = String(text || "");
  const key = String(secret || "");
  if (!key) return raw;
  return raw.split(key).join("[key]");
}

export function speechProvider(settings, { key = "", latched = false } = {}) {
  const provider = settings?.tts?.provider || "auto";
  if (provider === "kokoro") return "kokoro";
  if (!key || latched) return "kokoro";
  return "elevenlabs";
}

/**
 * Keyless ElevenLabs pings and the startup voice request. Off while xAI
 * is the voice that will speak, and on again for an ElevenLabs choice or
 * when the xAI key is missing.
 */
export function elevenWarmEnabled(settings, { xaiKey = "", spokenEngine = "" } = {}) {
  const provider = settings?.tts?.provider || "auto";
  if (provider === "kokoro" || spokenEngine === "windows-sapi") return false;
  if (provider === "elevenlabs") return true;
  return !String(xaiKey || "").trim();
}

/**
 * Who may speak this answer, in order. auto is xAI, then ElevenLabs, then
 * Kokoro. An explicit kokoro or elevenlabs choice is left as saved.
 */
export function voiceChain(settings, {
  xaiKey = "",
  elevenKey = "",
  elevenLatched = false,
} = {}) {
  const provider = settings?.tts?.provider || "auto";
  if (provider === "kokoro") return ["kokoro"];
  const chain = [];
  if (provider !== "elevenlabs" && xaiKey) chain.push("xai");
  if (provider !== "kokoro" && elevenKey && !elevenLatched) chain.push("elevenlabs");
  chain.push("kokoro");
  return chain;
}

/** First request after launch gets a longer clock for DNS and TLS. */
export function firstByteBudget(configured, { cold = false } = {}) {
  const parsed = Number(configured);
  const base = Number.isFinite(parsed) && parsed > 0 ? parsed : ELEVEN_FIRST_BYTE_MS;
  if (!cold) return base;
  return Math.max(base, ELEVEN_COLD_FIRST_BYTE_MS);
}

/**
 * A Kokoro fallback for ElevenLabs speaks at 1.0. playbackRate is applied
 * later, when the samples are played. Plain Kokoro mode keeps tts.speed.
 */
export function kokoroSynthSpeed({ fallback = false, ttsSpeed = 1 } = {}) {
  if (fallback) return 1;
  const speed = Number(ttsSpeed);
  return Number.isFinite(speed) && speed > 0 ? speed : 1;
}

export function sentenceVoiceLog({
  index = 0,
  provider = "ElevenLabs",
  firstByteMs = 0,
  timeoutMs = 0,
  retrying = false,
  fallback = "",
} = {}) {
  const sentence = (Number(index) || 0) + 1;
  if (retrying) return `Voice: sentence ${sentence} ElevenLabs timeout after ${Math.round(timeoutMs)} ms (retrying)`;
  if (fallback) return `Voice: sentence ${sentence} Kokoro, fallback=${fallback}`;
  if (provider === "ElevenLabs") return `Voice: sentence ${sentence} ElevenLabs first byte ${Math.round(firstByteMs)} ms`;
  return `Voice: sentence ${sentence} ${provider}`;
}

/** Quota, a bad key, and a plan refusal keep the rest of the answer off ElevenLabs. */
export function elevenFailureLatches(failure) {
  const reason = failure?.reason;
  const latch = failure?.latch;
  return reason === "quota_exceeded"
    || reason === "invalid_key"
    || reason === "plan_required"
    || latch === "credits"
    || latch === "auth"
    || latch === "plan";
}

export function voiceAnswerLog({ provider = "Kokoro", characters = 0, fallback = "" } = {}) {
  const count = Math.max(0, Number(characters) || 0);
  const reason = fallback ? `, fallback=${fallback}` : "";
  return `Voice: ${provider}, ${count} characters${reason}.`;
}

export function creditLog(used, limit) {
  return `Voice credits: ${Math.max(0, Number(used) || 0)}/${Math.max(0, Number(limit) || 0)} characters.`;
}

export function formatCreditReset(unixSeconds) {
  const unix = Number(unixSeconds) || 0;
  if (!unix) return "";
  const date = new Date(unix * 1000);
  if (Number.isNaN(date.getTime())) return "";
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return `${months[date.getUTCMonth()]} ${date.getUTCDate()}`;
}

/** 90% warns. 100% is the backup-voice line and a credits latch. */
export function creditStatus(subscription, now = Date.now()) {
  const used = Math.max(0, Number(subscription?.character_count) || 0);
  const limit = Math.max(0, Number(subscription?.character_limit) || 0);
  const resetUnix = Number(subscription?.next_character_count_reset_unix) || 0;
  const ratio = limit > 0 ? used / limit : 0;
  const reset = formatCreditReset(resetUnix);
  let line = "";
  if (ratio >= 1) line = reset ? `Using backup voice until ${reset}` : "Using backup voice until credits reset";
  else if (ratio >= ELEVEN_CREDIT_WARN) line = reset ? `Voice credits at 90% until ${reset}` : "Voice credits at 90%";
  return { used, limit, ratio, reset, line, exhausted: ratio >= 1, checkedAt: now };
}

export function classifyElevenFailure(status, bodyText) {
  const text = String(bodyText || "").slice(0, 500);
  let code = "";
  let detail = text;
  try {
    const parsed = JSON.parse(text);
    const item = parsed?.detail;
    if (typeof item === "string") detail = item;
    else if (item && typeof item === "object") {
      code = String(item.status || item.code || "");
      detail = String(item.message || "");
    }
  } catch {
    detail = text;
  }
  const blob = `${code} ${detail}`.toLowerCase();
  const codeName = status === 401 && /quota|credit/.test(blob) ? "quota_exceeded" : "";
  if (codeName === "quota_exceeded" || (status === 401 && /quota_exceeded/.test(blob))) {
    return { reason: "quota_exceeded", latch: "credits", retryVoice: false };
  }
  if (status === 401) return { reason: "invalid_key", latch: "auth", retryVoice: false };
  if (
    status === 402
    || /paid plan|payment required|upgrade your|only available|library voice|not allowed|voice_not_allowed/.test(blob)
  ) {
    return { reason: "plan_required", latch: null, retryVoice: true };
  }
  if (status === 429) return { reason: "rate_limited", latch: null, retryVoice: false };
  if (status >= 500) return { reason: "server", latch: null, retryVoice: false };
  return { reason: `http_${status || 0}`, latch: null, retryVoice: false };
}

function failureError(failure) {
  const error = new Error(failure.reason || "network");
  error.failure = failure;
  return error;
}

export function pcm16leToFloat(bytes) {
  const list = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || []);
  const length = Math.floor(list.length / 2);
  const out = new Float32Array(length);
  const view = new DataView(list.buffer, list.byteOffset, list.byteLength);
  for (let index = 0; index < length; index += 1) {
    const value = view.getInt16(index * 2, true);
    out[index] = value < 0 ? value / 32768 : value / 32767;
  }
  return out;
}

export function createPcmCarry() {
  let pending = new Uint8Array(0);
  return {
    push(chunk) {
      const bytes = chunk instanceof Uint8Array ? chunk : new Uint8Array(chunk || []);
      if (!bytes.length && !pending.length) return new Float32Array(0);
      const merged = new Uint8Array(pending.length + bytes.length);
      merged.set(pending, 0);
      merged.set(bytes, pending.length);
      const even = merged.length - (merged.length % 2);
      pending = merged.subarray(even);
      return pcm16leToFloat(merged.subarray(0, even));
    },
  };
}

/**
 * Pitch-preserving speed change. 1.2 plays the same grains faster.
 * A rate of 1 returns the same samples.
 */
export function stretchSpeech(samples, speed) {
  const factor = Number(speed);
  if (!samples?.length || !Number.isFinite(factor) || Math.abs(factor - 1) < 0.001) return samples;
  const rate = Math.min(2, Math.max(0.5, factor));
  if (samples.length < 480 || Math.abs(rate - 1) < 0.001) return samples;
  const win = 480;
  const synthHop = 240;
  const analysisHop = Math.max(1, Math.round(synthHop * rate));
  const out = new Float32Array(Math.ceil(samples.length / rate) + win);
  const window = new Float32Array(win);
  for (let index = 0; index < win; index += 1) {
    window[index] = 0.5 - 0.5 * Math.cos((2 * Math.PI * index) / (win - 1));
  }
  let inPos = 0;
  let outPos = 0;
  while (inPos + win <= samples.length && outPos + win <= out.length) {
    for (let index = 0; index < win; index += 1) out[outPos + index] += samples[inPos + index] * window[index];
    inPos += analysisHop;
    outPos += synthHop;
  }
  return out.subarray(0, Math.max(1, outPos));
}

/**
 * One stretch for a whole utterance. Network PCM arrives in short slices.
 * Stretching each slice on its own with a 480-sample window keeps only one
 * hop and plays that slice about twice as fast. This carries the unused
 * tail into the next slice, so the rate is applied once across the stream.
 * A rate of 1 returns each slice unchanged and flush is empty.
 */
export function createTimeStretch(speed) {
  const factor = Number(speed);
  const passthrough = !Number.isFinite(factor) || Math.abs(factor - 1) < 0.001;
  const rate = Math.min(2, Math.max(0.5, passthrough ? 1 : factor));
  const win = 480;
  const synthHop = 240;
  const analysisHop = Math.max(1, Math.round(synthHop * rate));
  const window = new Float32Array(win);
  for (let index = 0; index < win; index += 1) {
    window[index] = 0.5 - 0.5 * Math.cos((2 * Math.PI * index) / (win - 1));
  }
  let pending = new Float32Array(0);
  let overlap = new Float32Array(win);
  let weight = new Float32Array(win);

  function concat(left, right) {
    if (!right?.length) return left;
    if (!left.length) return right;
    const merged = new Float32Array(left.length + right.length);
    merged.set(left, 0);
    merged.set(right, left.length);
    return merged;
  }

  function emitHop() {
    const frame = pending.subarray(0, win);
    for (let index = 0; index < win; index += 1) {
      overlap[index] += frame[index] * window[index];
      weight[index] += window[index];
    }
    const out = new Float32Array(synthHop);
    for (let index = 0; index < synthHop; index += 1) {
      out[index] = weight[index] > 1e-4 ? overlap[index] / weight[index] : 0;
    }
    overlap.copyWithin(0, synthHop);
    overlap.fill(0, win - synthHop);
    weight.copyWithin(0, synthHop);
    weight.fill(0, win - synthHop);
    pending = pending.subarray(analysisHop);
    return out;
  }

  return {
    push(samples) {
      if (!samples?.length) return new Float32Array(0);
      if (passthrough) return samples;
      pending = concat(pending, samples);
      const parts = [];
      while (pending.length >= win) parts.push(emitHop());
      return parts.reduce((left, right) => concat(left, right), new Float32Array(0));
    },
    flush() {
      if (passthrough || !pending.length) {
        pending = new Float32Array(0);
        overlap = new Float32Array(win);
        weight = new Float32Array(win);
        return new Float32Array(0);
      }
      const outLen = Math.max(1, Math.round(pending.length / rate));
      const out = new Float32Array(outLen);
      for (let index = 0; index < outLen; index += 1) {
        const pos = index * rate;
        const left = Math.min(pending.length - 1, Math.floor(pos));
        const right = Math.min(pending.length - 1, left + 1);
        const frac = pos - Math.floor(pos);
        out[index] = pending[left] + (pending[right] - pending[left]) * frac;
      }
      pending = new Float32Array(0);
      overlap = new Float32Array(win);
      weight = new Float32Array(win);
      return out;
    },
  };
}

/** Echo envelope times for back-to-back chunks. The next chunk starts when the previous one ends. */
export function nextPlaybackStamp(cursor, durationMs, now = Date.now()) {
  const start = Math.max((Number(now) || 0) + 30, Number(cursor) || 0);
  const duration = Math.max(0, Number(durationMs) || 0);
  return { start, next: start + duration };
}

function elevenUrl(voiceId) {
  return `${ELEVEN_API}/v1/text-to-speech/${encodeURIComponent(voiceId)}/stream?output_format=${ELEVEN_OUTPUT}`;
}

function speakBody(text, model, speed) {
  const paced = Math.min(SPEED_MAX, Math.max(SPEED_MIN, Number(speed) || 1));
  return {
    text: String(text || ""),
    model_id: model || ELEVEN_MODEL,
    voice_settings: { speed: paced },
  };
}

async function readBodyText(response) {
  try {
    return await response.text();
  } catch {
    return "";
  }
}

/**
 * Stream one sentence. Resolves with float samples in pieces via onChunk,
 * starting at the first PCM that arrives. Throws a failure error otherwise.
 */
export async function streamSentence({
  fetchImpl,
  key,
  voiceId,
  text,
  model,
  speed,
  firstByteMs = ELEVEN_FIRST_BYTE_MS,
  signal,
  onChunk,
  onFirstByte,
  onTiming,
  beforeFetch,
  warm = false,
}) {
  const controller = new AbortController();
  const onAbort = () => controller.abort();
  signal?.addEventListener("abort", onAbort);
  let timer = null;
  let timedOut = false;
  let heard = false;
  const stopTimer = () => {
    if (timer) clearTimeout(timer);
    timer = null;
  };
  const timeoutFailure = () => failureError({
    reason: "timeout",
    latch: null,
    retryVoice: false,
    elapsed: firstByteMs,
  });
  try {
    if (signal?.aborted) throw failureError({ reason: "stopped", latch: null, retryVoice: false });
    if (beforeFetch) await beforeFetch();
    const warmNow = typeof warm === "function" ? Boolean(warm()) : Boolean(warm);
    // The clock starts as fetch() is called, not while a job is only queued.
    const startedAt = Date.now();
    const pending = fetchImpl(elevenUrl(voiceId), {
      method: "POST",
      headers: {
        "xi-api-key": key,
        "Content-Type": "application/json",
        Accept: "application/octet-stream",
      },
      body: JSON.stringify(speakBody(text, model, speed)),
      signal: controller.signal,
    });
    timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, firstByteMs);
    const response = await pending;
    const connectMs = Date.now() - startedAt;
    const headersAt = Date.now();
    if (timedOut && !heard) throw timeoutFailure();
    if (!response.ok) {
      stopTimer();
      const body = await readBodyText(response);
      throw failureError(classifyElevenFailure(response.status, body));
    }
    if (!response.body?.getReader) {
      stopTimer();
      throw failureError({ reason: "network", latch: null, retryVoice: false });
    }
    const reader = response.body.getReader();
    const carry = createPcmCarry();
    const take = (value) => {
      const samples = carry.push(value);
      if (!samples.length) return;
      if (!heard) {
        heard = true;
        stopTimer();
        onTiming?.({
          connectMs,
          audioMs: Date.now() - headersAt,
          warm: warmNow,
        });
        onFirstByte?.(Date.now() - startedAt);
      }
      onChunk?.(samples);
    };
    while (!signal?.aborted) {
      const packet = await reader.read();
      if (timedOut && !heard) throw timeoutFailure();
      if (packet.done) break;
      take(packet.value);
    }
    if (signal?.aborted) throw failureError({ reason: "stopped", latch: null, retryVoice: false });
    if (!heard) throw failureError({ reason: "network", latch: null, retryVoice: false });
  } catch (error) {
    if (error?.failure) throw error;
    if (timedOut) throw timeoutFailure();
    if (error?.name === "AbortError" || signal?.aborted) {
      throw failureError({ reason: "stopped", latch: null, retryVoice: false });
    }
    throw failureError({ reason: "network", latch: null, retryVoice: false });
  } finally {
    stopTimer();
    signal?.removeEventListener("abort", onAbort);
  }
}

/** One short request so the configured voice is not cold on the first sentence. */
export async function warmElevenVoice({ fetchImpl, key, voiceId, model } = {}) {
  if (!fetchImpl || !key || !voiceId) return { ok: false, reason: "skipped" };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetchImpl(elevenUrl(voiceId), {
      method: "POST",
      headers: {
        "xi-api-key": key,
        "Content-Type": "application/json",
        Accept: "application/octet-stream",
      },
      body: JSON.stringify(speakBody("Hi.", model, 1)),
      signal: controller.signal,
    });
    if (!response.ok) {
      const body = await readBodyText(response);
      return { ok: false, ...classifyElevenFailure(response.status, body) };
    }
    if (response.body?.cancel) await response.body.cancel();
    else if (response.arrayBuffer) await response.arrayBuffer();
    return { ok: true, reason: "" };
  } catch {
    return { ok: false, reason: "network" };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Opens a TLS connection with a keyless GET. HEAD is answered with
 * "connection: close", which drops the socket. A GET of "/" keeps it.
 * No API key and no synthesis, so it cannot spend credits.
 */
export async function warmElevenHost({ fetchImpl, url = `${ELEVEN_API}/` } = {}) {
  if (!fetchImpl) return false;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4000);
  try {
    const response = await fetchImpl(url, { method: "GET", signal: controller.signal });
    if (response?.body?.cancel) await response.body.cancel();
    else if (response?.arrayBuffer) await response.arrayBuffer();
    else if (response?.text) await response.text();
    return true;
  } catch {
    // A network failure leaves the next sentence on the cold path.
    return false;
  } finally {
    clearTimeout(timer);
  }
}

export const ELEVEN_WARM_INTERVAL_MS = 2000;
export const ELEVEN_WARM_USABLE_MS = 3500;

/**
 * Repeat a keyless GET while an ask is in flight so the socket stays inside
 * the server's idle window. handoff() stops the repeats and waits for the
 * GET already running, so it cannot race the speech POST.
 */
export function createElevenWarm({
  fetchImpl,
  intervalMs = ELEVEN_WARM_INTERVAL_MS,
  usableMs = ELEVEN_WARM_USABLE_MS,
  url,
} = {}) {
  let timer = null;
  let running = false;
  let lastOkAt = 0;
  let pending = null;

  function once() {
    if (pending) return pending;
    const run = (async () => {
      const ok = await warmElevenHost({ fetchImpl, url });
      if (ok) lastOkAt = Date.now();
      return ok;
    })();
    // finally() returns a new promise. Compare against that, not run,
    // or the slot stays full and later intervals never send another GET.
    const tracked = run.finally(() => {
      if (pending === tracked) pending = null;
    });
    pending = tracked;
    return pending;
  }

  return {
    start() {
      if (running || !fetchImpl) return;
      running = true;
      once();
      timer = setInterval(() => {
        if (running) once();
      }, intervalMs);
      timer.unref?.();
    },
    handoff() {
      running = false;
      if (timer) clearInterval(timer);
      timer = null;
      return pending || Promise.resolve(false);
    },
    stop() {
      return this.handoff();
    },
    usable(now = Date.now()) {
      return lastOkAt > 0 && now - lastOkAt <= usableMs;
    },
  };
}

/** Connect is fetch start to response headers. First audio is headers to the first PCM byte. */
export function ttsConnectLog({ connectMs = 0, audioMs = 0, warm = false, provider = "", voice = "" } = {}) {
  const connect = Math.max(0, Math.round(Number(connectMs) || 0));
  const audio = Math.max(0, Math.round(Number(audioMs) || 0));
  const who = provider ? ` (${provider}${voice ? `/${voice}` : ""})` : "";
  return `Timing: TTS connect${who} ${connect} ms (${warm ? "warm" : "cold"}), first audio ${audio} ms`;
}

function summary({ characters, usedEleven, usedKokoro, fallback, sent, buffers, cancelled }) {
  let provider = "Kokoro";
  if (usedEleven && usedKokoro) provider = "ElevenLabs then Kokoro";
  else if (usedEleven) provider = "ElevenLabs";
  return {
    provider,
    characters,
    fallback: fallback || "",
    sent,
    buffers,
    cancelled: Boolean(cancelled),
    usedEleven: Boolean(usedEleven),
    log: voiceAnswerLog({ provider, characters, fallback }),
  };
}

/**
 * Speak the sentences in order. The next requests are already open while
 * the current sentence streams. A timeout retries that sentence once, then
 * Kokoro speaks only that sentence. Quota, a bad key, and a plan refusal
 * move the rest of the answer to Kokoro.
 */
export async function speakWithEleven({
  sentences,
  fetchImpl,
  key = "",
  voiceId = ELEVEN_VOICE_BRIAN,
  defaultVoiceId = ELEVEN_VOICE_BRIAN,
  model = ELEVEN_MODEL,
  speed = 1,
  firstByteMs = ELEVEN_FIRST_BYTE_MS,
  kokoro,
  play,
  isCancelled = () => false,
  signal,
  log = () => {},
  onFirstAudio,
  startedAt = Date.now(),
  lookahead = SPEECH_LOOKAHEAD,
  state = {},
  indexOffset = 0,
  warm = false,
  beforeFetch,
  onTiming,
  kokoroFallback = true,
} = {}) {
  function voiceIndex(index) {
    return (Number(index) || 0) + (Number(indexOffset) || 0);
  }
  const list = sentences || [];
  let characters = 0;
  let usedEleven = false;
  let usedKokoro = false;
  let fallback = state.latch ? state.latchReason || "credits" : "";
  let sent = 0;
  let buffers = 0;
  let announced = false;
  const jobs = [];
  const lines = [];
  let cursor = 0;
  const coldStart = !state.launched;
  function budgetFor(index) {
    return firstByteBudget(firstByteMs, { cold: coldStart && index === 0 });
  }
  function say(line) {
    lines.push(line);
    log(line);
  }
  function finish(extra) {
    return { ...summary(extra), lines };
  }

  function announce(ms) {
    if (announced) return;
    announced = true;
    onFirstAudio?.(ms);
  }

  async function playKokoroSentence(text, index) {
    usedKokoro = true;
    characters += String(text || "").length;
    const audio = await kokoro(text);
    if (isCancelled() || signal?.aborted) return false;
    const samples = audio?.samples || audio;
    play({ samples, sampleRate: audio?.sampleRate || ELEVEN_SAMPLE_RATE, synthMs: audio?.synthMs }, index);
    buffers += 1;
    sent += 1;
    return true;
  }

  function abandon(items) {
    for (const item of items) item.abort?.();
  }

  function openJob(text, index, voice, budget) {
    const controller = new AbortController();
    const onAbort = () => controller.abort();
    signal?.addEventListener("abort", onAbort, { once: true });
    const chunks = [];
    let failed = null;
    let finished = false;
    let firstMs = null;
    let notify = () => {};
    const poke = () => {
      const fn = notify;
      notify = () => {};
      fn();
    };
    const done = streamSentence({
      fetchImpl,
      key,
      voiceId: voice,
      text,
      model,
      speed,
      firstByteMs: budget,
      signal: controller.signal,
      beforeFetch: index === 0 ? beforeFetch : undefined,
      warm,
      onTiming: index === 0 ? onTiming : undefined,
      onFirstByte: (ms) => {
        firstMs = ms;
      },
      onChunk: (samples) => {
        chunks.push(samples);
        poke();
      },
    }).then(
      () => {
        finished = true;
        poke();
      },
      (error) => {
        failed = error;
        finished = true;
        poke();
      },
    );
    return {
      index,
      text,
      voice,
      budget,
      chunks,
      firstMs: () => firstMs,
      failed: () => failed,
      done,
      waitMore(played) {
        return new Promise((resolve) => {
          if (finished || chunks.length > played) resolve();
          else notify = resolve;
        });
      },
      isFinished: () => finished,
      abort() {
        controller.abort();
        signal?.removeEventListener("abort", onAbort);
      },
    };
  }

  function fill(limit) {
    const ahead = Math.max(1, Number(lookahead) || 1);
    while (jobs.length < limit && cursor < list.length && !isCancelled() && !state.latch) {
      const index = cursor;
      cursor += 1;
      jobs.push(openJob(list[index], index, state.voiceId || voiceId, budgetFor(index)));
    }
    return ahead;
  }

  if (!key || state.latch) {
    if (!key) fallback = "missing_key";
    else fallback = fallback || state.latchReason || "credits";
    if (!kokoroFallback) {
      return finish({ characters, usedEleven, usedKokoro, fallback, sent, buffers, cancelled: false });
    }
    for (let index = 0; index < list.length; index += 1) {
      if (isCancelled() || signal?.aborted) {
        return finish({ characters, usedEleven, usedKokoro, fallback, sent, buffers, cancelled: true });
      }
      const kept = await playKokoroSentence(list[index], index);
      if (!kept) return finish({ characters, usedEleven, usedKokoro, fallback, sent, buffers, cancelled: true });
    }
    return finish({ characters, usedEleven, usedKokoro, fallback, sent, buffers, cancelled: false });
  }

  state.launched = true;
  fill(1 + lookahead);
  try {
    while (jobs.length || cursor < list.length) {
      if (isCancelled() || signal?.aborted) {
        abandon(jobs);
        return finish({ characters, usedEleven, usedKokoro, fallback, sent, buffers, cancelled: true });
      }
      if (state.latch) break;
      if (!jobs.length) fill(1);
      const current = jobs.shift();
      if (!current) break;
      let playedChunks = 0;
      while (!current.isFinished() || playedChunks < current.chunks.length) {
        while (playedChunks < current.chunks.length) {
          const samples = current.chunks[playedChunks];
          playedChunks += 1;
          usedEleven = true;
          announce(Date.now() - startedAt);
          fill(lookahead);
          play({ samples, sampleRate: ELEVEN_SAMPLE_RATE }, current.index);
          buffers += 1;
        }
        if (current.isFinished()) break;
        await current.waitMore(playedChunks);
      }
      await current.done;
      const error = current.failed();
      if (!error) {
        characters += String(current.text || "").length;
        sent += 1;
        say(sentenceVoiceLog({ index: voiceIndex(current.index), firstByteMs: current.firstMs() }));
        continue;
      }
      if (playedChunks > 0) {
        characters += String(current.text || "").length;
        sent += 1;
        say(sentenceVoiceLog({ index: voiceIndex(current.index), firstByteMs: current.firstMs() }));
      }
      if (error.failure?.reason === "stopped" || isCancelled()) {
        abandon(jobs);
        return finish({ characters, usedEleven, usedKokoro, fallback, sent, buffers, cancelled: true });
      }
      let failure = error.failure || { reason: "network", latch: null, retryVoice: false };
      const configured = state.voiceId || voiceId;
      if (playedChunks === 0 && failure.reason === "timeout") {
        say(sentenceVoiceLog({
          index: voiceIndex(current.index),
          retrying: true,
          timeoutMs: failure.elapsed || current.budget,
        }));
        const retryChunks = [];
        let retryMs = null;
        try {
          await streamSentence({
            fetchImpl,
            key,
            voiceId: current.voice,
            text: current.text,
            model,
            speed,
            firstByteMs: current.budget,
            signal,
            beforeFetch: current.index === 0 ? beforeFetch : undefined,
            warm,
            onTiming: current.index === 0 ? onTiming : undefined,
            onFirstByte: (ms) => {
              retryMs = ms;
            },
            onChunk: (samples) => retryChunks.push(samples),
          });
          usedEleven = true;
          characters += String(current.text || "").length;
          announce(Date.now() - startedAt);
          fill(lookahead);
          for (const samples of retryChunks) {
            play({ samples, sampleRate: ELEVEN_SAMPLE_RATE }, current.index);
            buffers += 1;
          }
          sent += 1;
          say(sentenceVoiceLog({ index: voiceIndex(current.index), firstByteMs: retryMs }));
          continue;
        } catch (again) {
          if (again.failure?.reason === "stopped" || isCancelled()) {
            abandon(jobs);
            return finish({ characters, usedEleven, usedKokoro, fallback, sent, buffers, cancelled: true });
          }
          failure = again.failure || failure;
        }
      }
      if (playedChunks === 0 && failure.retryVoice && configured !== defaultVoiceId) {
        current.abort();
        const retryChunks = [];
        let retryMs = null;
        try {
          await streamSentence({
            fetchImpl,
            key,
            voiceId: defaultVoiceId,
            text: current.text,
            model,
            speed,
            firstByteMs: current.budget,
            signal,
            beforeFetch: current.index === 0 ? beforeFetch : undefined,
            warm,
            onTiming: current.index === 0 ? onTiming : undefined,
            onFirstByte: (ms) => {
              retryMs = ms;
            },
            onChunk: (samples) => retryChunks.push(samples),
          });
          state.voiceId = defaultVoiceId;
          usedEleven = true;
          characters += String(current.text || "").length;
          announce(Date.now() - startedAt);
          fill(lookahead);
          for (const samples of retryChunks) {
            play({ samples, sampleRate: ELEVEN_SAMPLE_RATE }, current.index);
            buffers += 1;
          }
          sent += 1;
          say(sentenceVoiceLog({ index: voiceIndex(current.index), firstByteMs: retryMs }));
          continue;
        } catch (again) {
          failure = again.failure || failure;
        }
      }
      if (elevenFailureLatches(failure)) {
        if (failure.latch) {
          state.latch = failure.latch;
          state.latchReason = failure.reason;
        } else if (failure.retryVoice || failure.reason === "plan_required") {
          state.latch = "plan";
          state.latchReason = failure.reason;
        }
        fallback = failure.reason;
        if (!kokoroFallback) {
          abandon(jobs);
          return finish({ characters, usedEleven, usedKokoro, fallback, sent, buffers, cancelled: false });
        }
        const queued = jobs.map((job) => job.text);
        abandon(jobs);
        jobs.length = 0;
        const rest = [
          ...(playedChunks > 0 ? [] : [current.text]),
          ...queued,
          ...list.slice(cursor),
        ];
        cursor = list.length;
        for (let index = 0; index < rest.length; index += 1) {
          if (isCancelled() || signal?.aborted) {
            return finish({ characters, usedEleven, usedKokoro, fallback, sent, buffers, cancelled: true });
          }
          say(sentenceVoiceLog({ index: voiceIndex(sent), fallback: failure.reason }));
          const kept = await playKokoroSentence(rest[index], sent);
          if (!kept) return finish({ characters, usedEleven, usedKokoro, fallback, sent, buffers, cancelled: true });
        }
        continue;
      }
      fallback = failure.reason;
      if (playedChunks === 0) {
        if (!kokoroFallback) {
          abandon(jobs);
          return finish({ characters, usedEleven, usedKokoro, fallback, sent, buffers, cancelled: false });
        }
        say(sentenceVoiceLog({ index: voiceIndex(current.index), fallback: failure.reason }));
        const kept = await playKokoroSentence(current.text, current.index);
        if (!kept) return finish({ characters, usedEleven, usedKokoro, fallback, sent, buffers, cancelled: true });
      }
    }
  } catch (error) {
    abandon(jobs);
    if (isCancelled() || error?.failure?.reason === "stopped") {
      return finish({ characters, usedEleven, usedKokoro, fallback, sent, buffers, cancelled: true });
    }
    throw error;
  }
  if (isCancelled()) return finish({ characters, usedEleven, usedKokoro, fallback, sent, buffers, cancelled: true });
  return finish({ characters, usedEleven, usedKokoro, fallback, sent, buffers, cancelled: false });
}

export async function fetchSubscription({ fetchImpl, key, signal }) {
  const response = await fetchImpl(`${ELEVEN_API}/v1/user/subscription`, {
    method: "GET",
    headers: { "xi-api-key": key, Accept: "application/json" },
    signal,
  });
  if (!response.ok) {
    const body = await readBodyText(response);
    throw failureError(classifyElevenFailure(response.status, body));
  }
  return response.json();
}

/**
 * Apply a subscription payload. A credits latch lifts when characters remain.
 * An auth or plan latch stays until the process starts again.
 */
export function applySubscription(state, subscription, now = Date.now()) {
  const status = creditStatus(subscription, now);
  if (status.exhausted) {
    state.latch = "credits";
    state.latchReason = "quota_exceeded";
  } else if (state.latch === "credits") {
    state.latch = null;
    state.latchReason = "";
  }
  return status;
}
