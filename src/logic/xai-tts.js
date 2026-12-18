/**
 * xAI speech for one sentence. The body is MP3. Samples are handed to the
 * same player ElevenLabs uses. No API key is written into a log line.
 */

import { takeMp3Frames, decodeMp3Frames, resetMp3Decoder } from "./mp3-pcm.js";
import { redactSecret } from "./elevenlabs.js";

export const XAI_TTS_URL = "https://api.x.ai/v1/tts";
export const XAI_API = "https://api.x.ai";
export const XAI_VOICE_LIORA = "liora";
export const XAI_TTS_SPEED = 1.2;

export function xaiKey(env = process.env) {
  return String(env?.XAI_API_KEY || "").trim();
}

export function xaiTtsRequest(text, { voiceId = XAI_VOICE_LIORA, speed = XAI_TTS_SPEED } = {}) {
  return {
    text: String(text || ""),
    voice_id: voiceId || XAI_VOICE_LIORA,
    language: "en",
    output_format: {
      codec: "mp3",
      sample_rate: 24000,
      bit_rate: 128000,
    },
    speed: Number(speed) || XAI_TTS_SPEED,
    optimize_streaming_latency: 1,
  };
}

function failure(reason) {
  const error = new Error(reason);
  error.failure = { reason };
  return error;
}

export function voiceFailureReason(error, secrets = []) {
  let reason = error?.failure?.reason || error?.message || "network";
  reason = String(reason);
  for (const secret of secrets) reason = redactSecret(reason, secret);
  return reason.replace(/\s+/g, " ").trim().slice(0, 120) || "network";
}

/**
 * Try each engine in order for one sentence. A stop is not a fallback.
 * Anything else is logged and the next engine speaks that same sentence.
 */
export async function speakTiered({
  text,
  chain = [],
  speak,
  log = () => {},
  isCancelled = () => false,
  secrets = [],
} = {}) {
  for (const tier of chain) {
    if (isCancelled()) return { tier: "", cancelled: true };
    try {
      const played = await speak(tier, text);
      if (played === false) throw failure("empty");
      return { tier, cancelled: false };
    } catch (error) {
      if (error?.failure?.reason === "stopped" || isCancelled()) return { tier, cancelled: true };
      log(`Voice: ${tier} failed (${voiceFailureReason(error, secrets)}).`);
    }
  }
  log("Voice: no engine could speak this sentence.");
  return { tier: "", cancelled: false };
}

function concatBytes(left, right) {
  const extra = right instanceof Uint8Array ? right : new Uint8Array(right || []);
  if (!extra.length) return left;
  const merged = new Uint8Array(left.length + extra.length);
  merged.set(left, 0);
  merged.set(extra, left.length);
  return merged;
}

/**
 * POST one sentence and emit mono PCM as MP3 frames arrive.
 * `decodeFrames` lets tests skip the real decoder.
 */
export async function streamXaiSentence({
  fetchImpl,
  key,
  text,
  voiceId = XAI_VOICE_LIORA,
  speed = XAI_TTS_SPEED,
  signal,
  onChunk,
  onTiming,
  beforeFetch,
  warm = false,
  decodeFrames = decodeMp3Frames,
  decodeChunk = null,
  firstByteMs = 3000,
} = {}) {
  if (!key) throw failure("missing_key");
  if (beforeFetch) await beforeFetch();
  if (signal?.aborted) throw failure("stopped");
  if (!decodeChunk) {
    try {
      await resetMp3Decoder();
    } catch {
      throw failure("network");
    }
  }
  const warmNow = typeof warm === "function" ? Boolean(warm()) : Boolean(warm);
  const controller = new AbortController();
  const onAbort = () => controller.abort();
  signal?.addEventListener?.("abort", onAbort);
  const startedAt = Date.now();
  let timer = setTimeout(() => controller.abort(), firstByteMs);
  let heard = false;
  let connectMs = 0;
  let headersAt = startedAt;
  let buffer = new Uint8Array(0);
  const stopTimer = () => {
    if (timer) clearTimeout(timer);
    timer = null;
  };
  try {
    const response = await fetchImpl(XAI_TTS_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(xaiTtsRequest(text, { voiceId, speed })),
      signal: controller.signal,
    });
    connectMs = Date.now() - startedAt;
    headersAt = Date.now();
    if (controller.signal.aborted && !heard) throw failure("timeout");
    if (!response?.ok) throw failure(`status ${response?.status || 0}`);
    if (!response.body?.getReader) throw failure("network");
    const reader = response.body.getReader();
    while (!signal?.aborted) {
      const packet = await reader.read();
      if (controller.signal.aborted && !heard) throw failure("timeout");
      if (packet.done) break;
      let samples;
      if (decodeChunk) {
        samples = await decodeChunk(packet.value);
      } else {
        buffer = concatBytes(buffer, packet.value);
        const split = takeMp3Frames(buffer);
        buffer = split.rest;
        samples = split.frames.length ? await decodeFrames(split.frames) : new Float32Array(0);
      }
      if (!samples?.length) continue;
      if (!heard) {
        heard = true;
        stopTimer();
        onTiming?.({
          connectMs,
          audioMs: Date.now() - headersAt,
          warm: warmNow,
          provider: "xai",
          voice: voiceId || XAI_VOICE_LIORA,
        });
      }
      onChunk?.(samples, 24000);
    }
    if (signal?.aborted) throw failure("stopped");
    if (!heard) throw failure("empty");
  } catch (error) {
    if (error?.failure) throw error;
    if (signal?.aborted) throw failure("stopped");
    if (controller.signal.aborted) throw failure("timeout");
    throw failure("network");
  } finally {
    stopTimer();
    signal?.removeEventListener?.("abort", onAbort);
  }
}
