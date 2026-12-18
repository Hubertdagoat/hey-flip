/**
 * Speak an answer.
 *
 * Kokoro (a local female voice) is the default. It prefers WebGPU fp32 in
 * the hidden speech window. If that GPU is missing, it uses the CPU q8
 * model in the ONNX helper. tts.engine "windows-sapi" uses the Windows
 * voice even when the tray voice is Qwen. Any other voice error that
 * is not a stop speaks the rest of the answer with the Windows voice.
 *
 * The first sentence starts playing while the next two are already queued.
 * The bubble's stop button and Esc call stopByUser(), which cuts the audio
 * and drops every sentence that has not played. A new answer calls stop()
 * first, so the old audio cannot resume.
 */

import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import fsSync from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { ipcMain } from "electron";
import { onOnnxMessage, postOnnx, releaseOnnx, retainOnnx } from "./onnx-client.js";
import { getSettings } from "./settings-file.js";
import { MODELS, SETTINGS_PATH, TTS_DIR, SPEAK_SCRIPT } from "./paths.js";
import { log } from "./log.js";
import { KOKORO_READY_MS, kokoroTimeoutMs, voiceTimeoutMs } from "../logic/voice-timeout.js";
import { prepareSpeechText, splitSentences } from "../logic/speech-text.js";
import { realtimeFactor, runSpeechPipeline, userStopRequest } from "../logic/speech-pipeline.js";
import { createQwenFlight, runSerenaSentences } from "../logic/tts-router.js";
import { kokoroDevicePlan } from "../logic/tts-plan.js";
import { kokoroEnsureResult, resolveSpokenEngine, selectSpeechEngine, unhandledVoiceFallback } from "../logic/tts-select.js";
import { KOKORO_VOICES } from "../logic/settings.js";
import { createPlaybackEnvelope } from "../logic/voice-dismiss.js";
import {
  ELEVEN_CREDIT_INTERVAL_MS,
  ELEVEN_VOICE_BRIAN,
  applySubscription,
  creditLog,
  elevenKey,
  fetchSubscription,
  nextPlaybackStamp,
  kokoroSynthSpeed,
  speakWithEleven,
  createTimeStretch,
  createElevenWarm,
  elevenWarmEnabled,
  ttsConnectLog,
  voiceChain,
  warmElevenHost,
  warmElevenVoice,
} from "../logic/elevenlabs.js";
import {
  XAI_API,
  XAI_TTS_SPEED,
  XAI_VOICE_LIORA,
  speakTiered,
  streamXaiSentence,
  xaiKey,
} from "../logic/xai-tts.js";
import {
  cancelKokoroWebGpu,
  generateKokoroWebGpu,
  loadKokoroWebGpu,
  probeWebGpu,
} from "./stt-window.js";

const scriptPath = SPEAK_SCRIPT;

function withStall(promise, ms, label) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(label)), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

export function createTts({
  isPaused = () => false,
  sendSpeech = () => {},
  sidecar = null,
  onSpeaking = () => {},
  onVoiceNotice = () => {},
  fetchImpl = globalThis.fetch,
} = {}) {
  let utterance = 0;
  let active = null;
  let playbackWait = null;
  let disposed = false;
  let kokoroState = "starting";
  let runtime = "cpu";
  let cpuWorkerStarted = false;
  let resolveReady = () => {};
  let readyPromise = new Promise((resolve) => {
    resolveReady = resolve;
  });
  const pending = new Map();
  let nextRequest = 0;
  let progressKey = "";
  const playback = createPlaybackEnvelope();
  const elevenState = { latch: null, latchReason: "", voiceId: "", configured: "" };
  const elevenWarm = createElevenWarm({ fetchImpl });
  const xaiWarm = createElevenWarm({ fetchImpl, url: `${XAI_API}/` });
  let missingKeyLogged = false;
  let missingXaiLogged = false;
  let skipXai = false;
  let creditTimer = null;
  let settingsWatch = null;
  let warmedVoice = "";
  let envelopeAt = 0;
  let playedBuffers = 0;
  let emittedSamples = 0;
  let emittedRate = 24000;
  let speechId = 0;

  function send(payload) {
    try {
      sendSpeech(payload);
    } catch (error) {
      log("error", `Could not send speech to Flip: ${error.message}`);
    }
  }

  function failKokoro(reason) {
    if (kokoroState === "failed") return;
    kokoroState = "failed";
    log("error", `Kokoro failed to load (${reason}). Using Windows voice instead.`);
    resolveReady(false);
  }

  function onWorkerMessage(message) {
    if (message.source && message.source !== "kokoro" && message.type !== "reset") return;
    if (message.type === "reset") {
      for (const job of pending.values()) job.reject(new Error(message.message));
      pending.clear();
      kokoroState = "starting";
      resolveReady(false);
      readyPromise = new Promise((resolve) => {
        resolveReady = resolve;
      });
      return;
    }
    if (message.type === "progress") {
      const bucket = `${message.status}|${message.file}|${message.progress == null ? "" : Math.floor(message.progress / 25)}`;
      if (bucket === progressKey) return;
      progressKey = bucket;
      const percent = message.progress == null ? "" : ` ${message.progress}%`;
      log("info", `Kokoro download: ${message.status} ${message.file}${percent}`.replace(/\s+/g, " ").trim());
      return;
    }
    if (message.type === "log") {
      log("info", message.message);
      return;
    }
    if (message.type === "kokoro-ready") {
      kokoroState = "ready";
      log("info", "Kokoro is ready.");
      resolveReady(true);
      return;
    }
    if (message.type === "audio") {
      pending.get(message.id)?.resolve(message);
      pending.delete(message.id);
      return;
    }
    if (message.type === "error") {
      if (String(message.op || "").startsWith("whisper")) return;
      if (message.op === "kokoro-load") failKokoro(message.message);
      pending.get(message.id)?.reject(new Error(message.message));
      pending.delete(message.id);
    }
  }

  function startCpuWorker() {
    cpuWorkerStarted = true;
    fs.mkdir(MODELS, { recursive: true }).catch(() => {});
    try {
      retainOnnx("tts");
      onOnnxMessage(onWorkerMessage);
    } catch (error) {
      failKokoro(error.message);
      return;
    }
    runtime = "cpu";
    log("info", "Kokoro is loading on the CPU (q8).");
    postOnnx({ type: "kokoro-load", cacheDir: MODELS });
  }

  async function bootKokoro() {
    log("info", "Voice: loading Kokoro at startup so Qwen can fall back to it.");
    const gpu = await probeWebGpu();
    const plan = kokoroDevicePlan(gpu);
    if (plan.runtime === "webgpu") {
      try {
        log("info", "Voice: loading Kokoro on WebGPU (fp32).");
        await loadKokoroWebGpu({ dtype: plan.dtype });
        if (disposed) return;
        runtime = "webgpu";
        kokoroState = "ready";
        log("info", "Kokoro is ready on WebGPU.");
        resolveReady(true);
        return;
      } catch (error) {
        log("error", `Kokoro WebGPU did not start (${error.message}). Using CPU q8.`);
      }
    }
    if (disposed) return;
    startCpuWorker();
  }

  async function waitForKokoro(requested, timeoutMs = KOKORO_READY_MS) {
    if (requested === "windows-sapi") return false;
    if (kokoroState === "ready") return true;
    if (kokoroState === "failed") return false;
    log("info", "Voice: waiting for Kokoro to finish loading.");
    let timer;
    const timedOut = new Promise((resolve) => {
      timer = setTimeout(() => resolve("timeout"), timeoutMs);
    });
    await Promise.race([readyPromise, timedOut]);
    clearTimeout(timer);
    return kokoroState === "ready";
  }

  function generate(text, voice, speed) {
    if (runtime === "webgpu") {
      return generateKokoroWebGpu({ text, voice, speed });
    }
    const id = ++nextRequest;
    return new Promise((resolve, reject) => {
      if (kokoroState !== "ready") {
        reject(new Error("Kokoro is not ready."));
        return;
      }
      pending.set(id, { resolve, reject });
      postOnnx({ type: "kokoro-generate", id, text, voice, speed });
    });
  }

  let speakAbort = null;

  async function synthesizeKokoro(sentence, { fallback = false } = {}) {
    if (kokoroState !== "ready") {
      const ready = await waitForKokoro("kokoro");
      if (!ready) throw new Error("Kokoro failed to load");
    }
    const settings = getSettings();
    const voice = KOKORO_VOICES.includes(settings.tts.voice) ? settings.tts.voice : "af_heart";
    const speed = kokoroSynthSpeed({ fallback, ttsSpeed: settings.tts.speed });
    const started = Date.now();
    const audio = await generate(sentence, voice, speed);
    if (audio && !Number.isFinite(Number(audio.synthMs))) audio.synthMs = Date.now() - started;
    return audio;
  }

  let qwenFailures = 0;
  const qwenFlight = createQwenFlight();
  sidecar?.onHealthy?.(() => {
    qwenFailures = 0;
  });

  function stopPlayback() {
    if (playbackWait) {
      const waiting = playbackWait;
      playbackWait = null;
      waiting.resolve();
    }
    send({ type: "stop" });
  }

  let speaking = false;
  let speakToken = 0;

  function setSpeaking(next) {
    if (speaking === next) return;
    speaking = next;
    onSpeaking(next);
  }

  async function stop({ notify = true } = {}) {
    speakToken += 1;
    utterance += 1;
    const wasSpeaking = speaking;
    speaking = false;
    if (notify && wasSpeaking) onSpeaking(false);
    speakAbort?.abort();
    speakAbort = null;
    if (active) {
      active.cancelled = true;
      active.child.kill();
      active = null;
    }
    for (const job of pending.values()) job.reject(new Error("stopped"));
    pending.clear();
    cancelKokoroWebGpu();
    if (cpuWorkerStarted) {
      try {
        postOnnx({ type: "kokoro-cancel" });
      } catch {
        // The helper is already gone. Nothing is left to cancel.
      }
    }
    stopPlayback();
    playback.clear();
    envelopeAt = 0;
  }

  function stopByUser() {
    const request = userStopRequest(speaking);
    if (!request.stop) return;
    log("info", request.log);
    return stop();
  }

  let notedSapiOutput = false;

  async function speakSapi(cleaned) {
    if (!cleaned) return;
    if (process.platform !== "win32") {
      log("info", `Voice plays on Windows. Answer: ${cleaned.slice(0, 180)}`);
      return;
    }

    const timeoutMs = voiceTimeoutMs(cleaned);
    log("info", `Voice: starting Windows speech (${cleaned.length} characters, limit ${timeoutMs} ms).`);

    const settings = getSettings();
    if (settings.audioOutputDeviceId && !notedSapiOutput) {
      notedSapiOutput = true;
      log("info", "Voice: Windows speech uses the Windows default output. The headset picker applies to Flip's own playback.");
    }
    const voice = KOKORO_VOICES.includes(settings.tts.voice) ? "" : (settings.tts.voice || "");
    await fs.mkdir(TTS_DIR, { recursive: true });
    const file = path.join(TTS_DIR, `say-${crypto.randomBytes(4).toString("hex")}.txt`);
    await fs.writeFile(file, cleaned, "utf8");

    await new Promise((resolve, reject) => {
      const child = spawn(
        "powershell.exe",
        ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", scriptPath],
        {
          windowsHide: true,
          env: {
            ...process.env,
            FLIP_TTS_TEXT_PATH: file,
            FLIP_TTS_RATE: String(settings.tts.rate),
            FLIP_TTS_VOICE: voice,
          },
        },
      );
      const run = { child, cancelled: false };
      active = run;
      let stderr = "";
      const timer = setTimeout(() => {
        log("error", "Voice timed out. The answer is still in the bubble.");
        run.cancelled = true;
        child.kill();
      }, timeoutMs);
      const finish = () => {
        clearTimeout(timer);
        if (active === run) active = null;
        fs.rm(file, { force: true }).catch(() => {});
      };
      child.stderr.on("data", (chunk) => {
        stderr += chunk.toString();
      });
      child.on("error", (error) => {
        finish();
        reject(new Error(`Windows voice could not start (${error.message}). The answer is still in the bubble.`));
      });
      child.on("close", (code) => {
        finish();
        if (run.cancelled || code === 0) {
          resolve();
          return;
        }
        log("error", `Voice exited ${code}. ${stderr.slice(0, 300)}`);
        reject(new Error("Windows voice failed. The answer is still in the bubble."));
      });
    });
  }

  function waitUntilPlayed(id, timeoutMs) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (playbackWait?.id === id) playbackWait = null;
        reject(new Error("playback stalled"));
      }, timeoutMs);
      playbackWait = {
        id,
        resolve: () => {
          clearTimeout(timer);
          if (playbackWait?.id === id) playbackWait = null;
          resolve();
        },
      };
    });
  }

  let playbackStretch = createTimeStretch(1);
  let stretchIndex = -1;

  function armStretch() {
    playbackStretch = createTimeStretch(getSettings().tts?.elevenlabs?.playbackRate ?? 1);
    stretchIndex = -1;
  }

  function flushStretch(index) {
    const tail = playbackStretch.flush();
    if (!tail?.length || index < 0) return;
    emitAudio({ samples: tail, sampleRate: emittedRate || 24000 }, index, { stretched: true });
  }

  let spokenSentence = { sentence: "", sentenceIndex: 0 };

  function emitAudio(audio, index, { stretched = false, sentence = "", sentenceIndex = index } = {}) {
    const samplesIn = audio?.samples;
    if (!samplesIn?.length) return;
    const sampleRate = audio.sampleRate || 24000;
    if (!stretched && index !== stretchIndex) {
      flushStretch(stretchIndex);
      stretchIndex = index;
    }
    const samples = stretched ? samplesIn : playbackStretch.push(samplesIn);
    if (!stretched) spokenSentence = { sentence, sentenceIndex };
    if (!samples?.length) return;
    const spoken = stretched ? spokenSentence : { sentence, sentenceIndex };
    const durationMs = (samples.length / sampleRate) * 1000;
    const stamp = nextPlaybackStamp(envelopeAt, durationMs);
    envelopeAt = stamp.next;
    const synthMs = Number(audio.synthMs);
    if (Number.isFinite(synthMs)) {
      const factor = realtimeFactor(synthMs, Math.round(durationMs));
      log("info", `Voice: sentence ${index + 1} synthesized in ${synthMs} ms for ${Math.round(durationMs)} ms of audio (${factor.toFixed(2)}x).`);
    }
    playback.push(samples, sampleRate, stamp.start - 30);
    playedBuffers += 1;
    emittedSamples += samples.length;
    emittedRate = sampleRate;
    send({
      type: "chunk",
      id: speechId,
      samples,
      sampleRate,
      seq: index,
      sentenceIndex: spoken.sentenceIndex,
      sentence: spoken.sentence,
    });
  }

  async function speakKokoro(cleaned, mine, startedAt) {
    const sentences = splitSentences(cleaned);
    if (!sentences.length) return;
    const deadline = Date.now() + kokoroTimeoutMs(cleaned);
    const settings = getSettings();
    const serena = settings.voice !== "kokoro";
    const speaker = settings.qwenSpeaker === "Ryan" || settings.qwenSpeaker === "Serena" ? settings.qwenSpeaker : "Aiden";
    log("info", `Voice: ${serena ? `Qwen (${speaker})` : "Kokoro"}, ${sentences.length} sentence${sentences.length === 1 ? "" : "s"} (${cleaned.length} characters).`);
    send({ type: "start", id: mine });
    speechId = mine;
    playedBuffers = 0;
    emittedSamples = 0;
    const play = (audio, index) => {
      emitAudio(audio, index, { sentence: sentences[index] || "", sentenceIndex: index });
    };
    const result = serena
      ? await runSerenaSentences({
        sentences,
        sidecarReady: Boolean(sidecar?.isReady?.()),
        initialFailures: qwenFailures,
        isCancelled: () => utterance !== mine || isPaused(),
        qwen: (sentence) => {
          if (!sidecar) throw new Error("not-ready");
          // Leave the request running after stop. The server stays busy until it returns.
          return qwenFlight.track(sidecar.synthesize(sentence));
        },
        kokoro: (sentence) => synthesizeKokoro(sentence),
        ensureKokoro: async () => {
          if (kokoroState === "ready") return true;
          if (kokoroState !== "failed") await waitForKokoro("kokoro");
          const outcome = kokoroEnsureResult({
            state: kokoroState,
            timedOut: kokoroState !== "ready" && kokoroState !== "failed",
          });
          if (outcome.log) log("error", outcome.log);
          if (outcome.error === "Kokoro still loading") throw new Error(outcome.error);
          return outcome.ready;
        },
        play,
        log: (message) => log("info", message),
        deadlineMs: getSettings().qwenFirstAudioMs,
        speaker,
        qwenBusy: qwenFlight.busy(),
        onServerFailure: (count) => {
          qwenFailures = count;
        },
      }).then((outcome) => {
        qwenFailures = outcome.failures ?? qwenFailures;
        return outcome;
      })
      : await runSpeechPipeline({
      sentences,
      startedAt,
      isCancelled: () => utterance !== mine || isPaused(),
      onFirstAudio: (ms) => log("info", `Voice: first audio after ${ms} ms`),
      synthesize: async (sentence, index) => {
        if (Date.now() > deadline) throw new Error("the answer was still going when the time limit ran out");
        if (utterance !== mine || isPaused()) throw new Error("stopped");
        const audio = await synthesizeKokoro(sentence);
        return audio;
      },
      play,
    });
    if (result.cancelled || utterance !== mine || isPaused()) {
      send({ type: "stop" });
      return;
    }
    if (result.error) {
      const plan = unhandledVoiceFallback(result.error, result.remainder ?? sentences.slice(result.sent).join(" "));
      if (!plan) return;
      if (plan.log) log("error", plan.log);
      if (!plan.remainder || utterance !== mine || isPaused()) return;
      send({ type: "stop" });
      await speakSapi(plan.remainder);
      return;
    }
    flushStretch(stretchIndex);
    const playbackMs = Math.ceil((emittedSamples / emittedRate) * 1000) + 8000;
    const played = waitUntilPlayed(mine, playbackMs);
    send({ type: "end", id: mine, count: playedBuffers });
    await played;
  }

  function noteMissingXai(settings) {
    const provider = settings?.tts?.provider || "auto";
    if (provider === "kokoro" || provider === "elevenlabs") return;
    if (xaiKey()) return;
    if (missingXaiLogged) return;
    missingXaiLogged = true;
    log("info", "Voice: xai failed (missing_key).");
  }

  function noteMissingEleven(settings) {
    const provider = settings?.tts?.provider || "auto";
    if (provider === "kokoro") return;
    if (elevenKey()) return;
    if (missingKeyLogged) return;
    missingKeyLogged = true;
    log("info", "Voice: ElevenLabs key is not set. Using Kokoro.");
  }

  function cloudChain() {
    const settings = getSettings();
    noteMissingXai(settings);
    noteMissingEleven(settings);
    return voiceChain(settings, {
      xaiKey: skipXai ? "" : xaiKey(),
      elevenKey: elevenKey(),
      elevenLatched: Boolean(elevenState.latch),
    });
  }

  async function playCloudSentence(sentence, index, { isCancelled, signal, logTiming } = {}) {
    const settings = getSettings();
    const voiceId = settings.tts?.xai?.voiceId || XAI_VOICE_LIORA;
    return speakTiered({
      text: sentence,
      chain: cloudChain(),
      isCancelled,
      log: (message) => log("info", message),
      secrets: [xaiKey(), elevenKey()].filter(Boolean),
      speak: async (tier) => {
        if (isCancelled()) {
          const error = new Error("stopped");
          error.failure = { reason: "stopped" };
          throw error;
        }
        if (tier === "xai") {
          let heard = false;
          try {
            await streamXaiSentence({
              fetchImpl,
              key: xaiKey(),
              text: sentence,
              voiceId,
              speed: xaiSpeakSpeed(),
              signal,
              beforeFetch: () => xaiWarm.handoff(),
              warm: () => xaiWarm.usable(),
              onTiming: logTiming,
              firstByteMs: settings.tts?.elevenlabs?.firstByteMs,
              onChunk: (samples, sampleRate) => {
                heard = true;
                emitAudio({ samples, sampleRate }, index, { sentence, sentenceIndex: index });
              },
            });
          } catch (error) {
            const reason = error?.failure?.reason || "";
            if (reason === "status 401" || reason === "status 403") skipXai = true;
            if (heard && reason !== "stopped") return true;
            throw error;
          }
          return true;
        }
        if (tier === "elevenlabs") {
          const configured = settings.tts?.elevenlabs?.voiceId || ELEVEN_VOICE_BRIAN;
          if (elevenState.configured !== configured) {
            elevenState.configured = configured;
            elevenState.voiceId = "";
          }
          const result = await speakWithEleven({
            sentences: [sentence],
            fetchImpl,
            key: elevenKey(),
            voiceId: elevenState.voiceId || configured,
            defaultVoiceId: ELEVEN_VOICE_BRIAN,
            model: settings.tts?.elevenlabs?.model,
            speed: settings.tts?.elevenlabs?.speed,
            firstByteMs: settings.tts?.elevenlabs?.firstByteMs,
            kokoroFallback: false,
            beforeFetch: () => elevenWarm.handoff(),
            warm: () => elevenWarm.usable(),
            onTiming: logTiming,
            play: (audio) => emitAudio(audio, index, { sentence, sentenceIndex: index }),
            isCancelled,
            signal,
            log: (message) => log("info", message),
            state: elevenState,
            indexOffset: index,
          });
          if (result.cancelled) {
            const error = new Error("stopped");
            error.failure = { reason: "stopped" };
            throw error;
          }
          if (!result.usedEleven) {
            const error = new Error(result.fallback || "empty");
            error.failure = { reason: result.fallback || "empty" };
            throw error;
          }
          return true;
        }
        const audio = await synthesizeKokoro(sentence, { fallback: true });
        if (isCancelled()) {
          const error = new Error("stopped");
          error.failure = { reason: "stopped" };
          throw error;
        }
        emitAudio(audio, index, { sentence, sentenceIndex: index });
        return true;
      },
    });
  }

  async function finishCloud(mine) {
    flushStretch(stretchIndex);
    const playbackMs = Math.ceil((emittedSamples / (emittedRate || 24000)) * 1000) + 8000;
    const played = waitUntilPlayed(mine, playbackMs);
    send({ type: "end", id: mine, count: playedBuffers });
    await played;
  }

  async function speakCloud(cleaned, mine) {
    const sentences = splitSentences(cleaned);
    if (!sentences.length) return;
    send({ type: "start", id: mine });
    speechId = mine;
    playedBuffers = 0;
    emittedSamples = 0;
    envelopeAt = 0;
    let loggedTiming = false;
    for (let index = 0; index < sentences.length; index += 1) {
      if (utterance !== mine || isPaused()) {
        send({ type: "stop" });
        return;
      }
      const outcome = await playCloudSentence(sentences[index], index, {
        isCancelled: () => utterance !== mine || isPaused(),
        signal: speakAbort?.signal,
        logTiming: loggedTiming ? undefined : (info) => {
          loggedTiming = true;
          log("info", ttsConnectLog(info));
        },
      });
      if (outcome.cancelled || utterance !== mine || isPaused()) {
        send({ type: "stop" });
        return;
      }
    }
    await finishCloud(mine);
  }

  async function refreshCredits() {
    const key = elevenKey();
    if (!key || getSettings().tts?.provider === "kokoro") return;
    try {
      const body = await fetchSubscription({ fetchImpl, key });
      const status = applySubscription(elevenState, body);
      log("info", creditLog(status.used, status.limit));
      onVoiceNotice(status.line);
    } catch (error) {
      const reason = error?.failure?.reason || "network";
      if (reason === "quota_exceeded" || reason === "invalid_key") {
        elevenState.latch = error.failure?.latch || "credits";
        elevenState.latchReason = reason;
        if (reason === "quota_exceeded") onVoiceNotice("Using backup voice until credits reset");
      }
      log("info", `Voice credits: check failed (${reason}).`);
    }
  }

  function xaiSpeakSpeed() {
    const chosen = Number(getSettings().voiceSpeed);
    if (!Number.isFinite(chosen)) return XAI_TTS_SPEED;
    return Math.min(XAI_TTS_SPEED, Math.max(0.7, Math.round(chosen * 10) / 10));
  }

  function spokenEngine() {
    const settings = getSettings();
    return resolveSpokenEngine({
      voice: settings.voice,
      engine: settings.tts?.engine,
      kokoroReady: true,
    });
  }

  function elevenPings() {
    return elevenWarmEnabled(getSettings(), { xaiKey: xaiKey(), spokenEngine: spokenEngine() });
  }

  async function warmConfiguredVoice(reason) {
    if (!elevenPings()) return;
    const settings = getSettings();
    const key = elevenKey();
    const voiceId = settings.tts?.elevenlabs?.voiceId || "";
    if (!key || !voiceId || elevenState.latch) {
      if (elevenState.latch) log("info", "Voice: ElevenLabs warm-up skipped (credits).");
      return;
    }
    if (warmedVoice === voiceId) return;
    warmedVoice = voiceId;
    log("info", `Voice: ElevenLabs warm-up (${reason}).`);
    const result = await warmElevenVoice({
      fetchImpl,
      key,
      voiceId,
      model: settings.tts?.elevenlabs?.model,
    });
    if (!result.ok) {
      log("info", `Voice: ElevenLabs warm-up failed (${result.reason || "network"}).`);
      if (result.latch) {
        elevenState.latch = result.latch;
        elevenState.latchReason = result.reason;
      }
      return;
    }
    log("info", "Voice: ElevenLabs warm-up ready.");
  }

  function elevenActive() {
    const settings = getSettings();
    if ((settings.tts?.provider || "auto") === "kokoro") return false;
    if (resolveSpokenEngine({
      voice: settings.voice,
      engine: settings.tts?.engine,
      kokoroReady: true,
    }) === "windows-sapi") return false;
    if (!elevenKey() || elevenState.latch) return false;
    return true;
  }

  function xaiWarmActive() {
    const settings = getSettings();
    const provider = settings.tts?.provider || "auto";
    if (provider === "kokoro" || provider === "elevenlabs") return false;
    if (resolveSpokenEngine({
      voice: settings.voice,
      engine: settings.tts?.engine,
      kokoroReady: true,
    }) === "windows-sapi") return false;
    return Boolean(xaiKey());
  }

  function warmConnection() {
    if (xaiWarmActive()) {
      try {
        xaiWarm.start();
      } catch {
        // A failed warm leaves the sentence on the normal fetch.
      }
    }
    if (!elevenPings() || !elevenActive()) return;
    try {
      elevenWarm.start();
    } catch {
      // A failed warm leaves the sentence on the normal fetch.
    }
  }

  function stopWarm() {
    try {
      xaiWarm.stop();
    } catch {
      // Stopping the keep-alive pings is optional.
    }
    try {
      elevenWarm.stop();
    } catch {
      // Stopping the keep-alive pings is optional.
    }
  }

  function startCredits() {
    if (creditTimer || disposed) return;
    if (elevenPings()) warmElevenHost({ fetchImpl }).catch(() => {});
    if (xaiWarmActive()) warmElevenHost({ fetchImpl, url: `${XAI_API}/` }).catch(() => {});
    refreshCredits().finally(() => warmConfiguredVoice("startup"));
    try {
      settingsWatch = fsSync.watch(SETTINGS_PATH, () => {
        const id = getSettings().tts?.elevenlabs?.voiceId || "";
        if (id && id !== warmedVoice) warmConfiguredVoice("voice change");
      });
    } catch {
      // settings.json is not there yet. The next start tries again.
    }
    creditTimer = setInterval(refreshCredits, ELEVEN_CREDIT_INTERVAL_MS);
  }

  function stream() {
    const settings = getSettings();
    const live = (settings.tts?.provider || "auto") !== "kokoro" && resolveSpokenEngine({
      voice: settings.voice,
      engine: settings.tts?.engine,
      kokoroReady: true,
    }) !== "windows-sapi";
    let cancelled = false;
    let chain = Promise.resolve();
    let opened = false;
    let mine = 0;
    let sentenceIndex = 0;
    const parts = [];
    return {
      sentence(text) {
        const sentence = String(text || "").trim();
        if (!sentence || cancelled) return;
        const index = sentenceIndex;
        sentenceIndex += 1;
        parts.push(sentence);
        if (!live) return;
        chain = chain.then(async () => {
          if (cancelled) return;
          if (!opened) {
            opened = true;
            await stop({ notify: false });
            if (cancelled) return;
            speakAbort = new AbortController();
            armStretch();
            mine = utterance;
            speechId = mine;
            playedBuffers = 0;
            emittedSamples = 0;
            envelopeAt = 0;
            setSpeaking(true);
            send({ type: "start", id: mine });
          }
          if (utterance !== mine || isPaused()) return;
          const outcome = await playCloudSentence(sentence, index, {
            isCancelled: () => cancelled || utterance !== mine || isPaused(),
            signal: speakAbort?.signal,
            logTiming: index === 0 ? (info) => log("info", ttsConnectLog(info)) : undefined,
          });
          if (outcome.cancelled) return;
        });
      },
      async finish() {
        if (!live) {
          if (parts.length) await speak(parts.join(" "));
          return;
        }
        await chain;
        if (cancelled || !opened || utterance !== mine) return;
        flushStretch(stretchIndex);
        const playbackMs = Math.ceil((emittedSamples / (emittedRate || 24000)) * 1000) + 8000;
        const played = waitUntilPlayed(mine, playbackMs);
        send({ type: "end", id: mine, count: playedBuffers });
        await played;
        if (!cancelled) setSpeaking(false);
      },
      stop() {
        cancelled = true;
        stop();
      },
    };
  }

  async function speak(text) {
    await stop({ notify: false });
    const token = ++speakToken;
    const mine = utterance;
    const startedAt = Date.now();
    speakAbort = new AbortController();
    armStretch();
    setSpeaking(true);
    try {
      if (isPaused()) {
        log("info", "Voice skipped because Flip is paused.");
        return;
      }
      const cleaned = prepareSpeechText(text);
      if (!cleaned) return;
      const settings = getSettings();
      if (resolveSpokenEngine({ voice: settings.voice, engine: settings.tts.engine, kokoroReady: true }) === "windows-sapi") {
        await speakSapi(cleaned);
        return;
      }
      const provider = settings.tts?.provider || "auto";
      if (provider === "auto" || provider === "elevenlabs") {
        await speakCloud(cleaned, mine);
        return;
      }
      if (settings.voice === "kokoro") {
        const kokoroReady = await waitForKokoro("kokoro");
        if (utterance !== mine || isPaused()) return;
        const engine = selectSpeechEngine({ requested: "kokoro", kokoroReady });
        if (engine === "windows-sapi") {
          log("info", "Voice: Kokoro is not available, so Flip is using the Windows voice.");
          await speakSapi(cleaned);
          return;
        }
      }
      if (utterance !== mine || isPaused()) return;
      await speakKokoro(cleaned, mine, startedAt);
    } finally {
      if (token === speakToken) setSpeaking(false);
    }
  }

  ipcMain.on("flip:speech-drained", (_event, id) => {
    if (playbackWait && playbackWait.id === id) playbackWait.resolve();
  });

  bootKokoro();

  return {
    speak,
    stop,
    isSpeaking: () => speaking,
    playbackRms: (now) => playback.delayedRms(now),
    stopByUser,
    startCredits,
    warmConnection,
    stopWarm,
    stream,
    dispose() {
      disposed = true;
      if (creditTimer) clearInterval(creditTimer);
      creditTimer = null;
      settingsWatch?.close?.();
      settingsWatch = null;
      stop();
      releaseOnnx("tts");
    },
  };
}
