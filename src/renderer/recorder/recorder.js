/**
 * One microphone, two jobs.
 *
 * The archive saves a WAV every chunkMs (30 seconds) unless recording is
 * paused. A question uses the same stream, and createVad() ends it after
 * about a second of silence. The Done button asks us to end early.
 *
 * Hey Flip is spotted on this same stream, only while the main process
 * says wake spotting is armed. The clip stays in memory and is not saved.
 */

import { isMissingDeviceError, micConstraints } from "../../logic/audio-devices.js";
import { createVad, rms } from "../../logic/vad.js";
import { concatFloat32, resampleLinear, floatToPcm16 } from "../../logic/audio.js";
import { createAutoGain } from "../../logic/gain.js";
import { OWW_WAKE_PREROLL_MS, createPreRoll, wakeListeners } from "../../logic/openwakeword.js";
import { DISMISS_PREROLL_MS } from "../../logic/voice-dismiss.js";
import {
  QUESTION_END_SILENCE_MS,
  THINKING_PLACEHOLDER_MS,
  questionSilenceAction,
  WAKE_MAX_MS,
  WAKE_MIN_SPEECH_MS,
  WAKE_OVERLAP_MS,
  WAKE_PEEK_MS,
  WAKE_PREROLL_MS,
  WAKE_SILENCE_MS,
  wakeOverlapChunks,
} from "../../logic/wake.js";

const TARGET_RATE = 16000;

let audioContext = null;
let micStream = null;
let micReady = false;
let inputDeviceId = "";
let micOpenToken = 0;
let archivePaused = true;
let chunkMs = 30000;
let archiveParts = [];
let archiveStarted = 0;
let utterance = null;
let wakeArmed = false;
let wakeVad = null;
let wakeChunks = [];
let wakePreroll = [];
let wakePrerollMs = 0;
let wakePeak = 0;
let wakeStarted = 0;
let wakeSilenceMs = WAKE_SILENCE_MS;
let wakeMaxMs = WAKE_MAX_MS;
let wakeThreshold = 0.012;
let wakePreRollMs = WAKE_PREROLL_MS;
let wakeOverlapMs = WAKE_OVERLAP_MS;
let wakeEngine = "both";
let wakeCarry = [];
let wakeSpeechMs = 0;
let wakePeekMark = 0;
let wakePeekPending = 0;
let wakePeekStop = false;
let wakePeekSerial = 0;
let owwArmed = false;
let owwRaw = false;
let dismissArmed = false;
let dismissVad = null;
let dismissChunks = [];
let dismissStarted = 0;
let dismissSilenceMs = 250;
let dismissMaxMs = 1500;
let dismissThreshold = 0.012;
const dismissPreRoll = createPreRoll(DISMISS_PREROLL_MS);
const wakePreRoll = createPreRoll(OWW_WAKE_PREROLL_MS);
const autoGain = createAutoGain();
let screenRecorder = null;
let screenStream = null;

function fail(message) {
  window.flipRecorder.fail(message);
}

async function flushArchive() {
  if (!archiveParts.length) return;
  const parts = archiveParts;
  archiveParts = [];
  archiveStarted = performance.now();
  const mixed = concatFloat32(parts);
  const resampled = resampleLinear(mixed, audioContext.sampleRate, TARGET_RATE);
  if (resampled.length < TARGET_RATE / 2) return;
  const pcm = floatToPcm16(resampled);
  window.flipRecorder.sendChunk({ pcm: pcm.buffer, sampleRate: TARGET_RATE });
}

function resetDismiss() {
  dismissChunks = [];
  dismissStarted = 0;
  dismissPreRoll.take();
  dismissVad = createVad({
    silenceMs: dismissSilenceMs,
    threshold: dismissThreshold,
    minSpeechMs: 80,
  });
}

function finishDismiss() {
  const snapshot = dismissChunks;
  resetDismiss();
  if (!snapshot.length || !audioContext) return;
  const mixed = concatFloat32(snapshot);
  const resampled = resampleLinear(mixed, audioContext.sampleRate, TARGET_RATE);
  if (resampled.length < TARGET_RATE / 10) return;
  const pcm = floatToPcm16(resampled);
  const bytes = new Uint8Array(pcm.byteLength);
  bytes.set(new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength));
  window.flipRecorder.sendDismiss?.({ pcm: bytes, sampleRate: TARGET_RATE });
}

function resetWake() {
  wakeChunks = [];
  wakePreroll = [];
  wakePrerollMs = 0;
  wakePeak = 0;
  wakeStarted = 0;
  wakeSpeechMs = 0;
  wakePeekMark = 0;
  wakePeekPending = 0;
  wakePeekStop = false;
  wakeVad = createVad({
    silenceMs: wakeSilenceMs,
    threshold: wakeThreshold,
    minSpeechMs: WAKE_MIN_SPEECH_MS,
  });
}

function finishWake(reason) {
  const snapshot = wakeChunks;
  const peak = wakePeak;
  const rate = audioContext?.sampleRate || TARGET_RATE;
  if (!snapshot.length || !audioContext) {
    resetWake();
    return;
  }
  wakeCarry = wakeOverlapChunks(snapshot, rate, wakeOverlapMs);
  resetWake();
  const mixed = concatFloat32(snapshot);
  const resampled = resampleLinear(mixed, rate, TARGET_RATE);
  if (resampled.length < TARGET_RATE / 4) return;
  const pcm = floatToPcm16(resampled);
  const bytes = new Uint8Array(pcm.byteLength);
  bytes.set(new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength));
  window.flipRecorder.sendWake({
    pcm: bytes,
    sampleRate: TARGET_RATE,
    peakRms: peak,
  });
}

function maybePeekWake() {
  if (wakePeekStop || wakePeekPending) return;
  if (wakeSpeechMs < WAKE_PEEK_MS || wakeSpeechMs - wakePeekMark < WAKE_PEEK_MS) return;
  if (!wakeChunks.length || !audioContext) return;
  const mixed = concatFloat32(wakeChunks);
  const resampled = resampleLinear(mixed, audioContext.sampleRate, TARGET_RATE);
  if (resampled.length < TARGET_RATE / 4) return;
  wakePeekSerial += 1;
  wakePeekPending = wakePeekSerial;
  wakePeekMark = wakeSpeechMs;
  const pcm = floatToPcm16(resampled);
  const bytes = new Uint8Array(pcm.byteLength);
  bytes.set(new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength));
  window.flipRecorder.sendWakePeek({
    pcm: bytes,
    sampleRate: TARGET_RATE,
    peekId: wakePeekPending,
  });
}

function sendOwwAudio(copy) {
  if (!audioContext || !window.flipRecorder.sendOww) return;
  const resampled = resampleLinear(copy, audioContext.sampleRate, TARGET_RATE);
  if (!resampled.length) return;
  const pcm = floatToPcm16(resampled);
  const bytes = new Uint8Array(pcm.byteLength);
  bytes.set(new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength));
  window.flipRecorder.sendOww({ pcm: bytes, sampleRate: TARGET_RATE });
}

function finishUtterance(reason) {
  if (!utterance) return;
  const snapshot = utterance;
  utterance = null;
  const mixed = concatFloat32(snapshot.chunks);
  const resampled = resampleLinear(mixed, snapshot.rate, TARGET_RATE);
  const pcm = floatToPcm16(resampled);
  const bytes = new Uint8Array(pcm.byteLength);
  bytes.set(new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength));
  window.flipRecorder.log(
    `Question audio ready (${reason}), ${pcm.length} samples, peak ${snapshot.peak.toFixed(4)}.`,
  );
  window.flipRecorder.sendUtterance({
    pcm: bytes,
    sampleRate: TARGET_RATE,
    peakRms: snapshot.peak,
    samples: pcm.length,
    reason,
    silenceMs: snapshot.silenceMs || 0,
  });
}

function onCommand(command) {
  if (!command || !command.type) return;
  if (command.type === "archive") {
    const wasPaused = archivePaused;
    archivePaused = Boolean(command.paused);
    if (command.chunkMs) chunkMs = command.chunkMs;
    if (!wasPaused && archivePaused) flushArchive();
    if (archivePaused) {
      archiveParts = [];
      archiveStarted = performance.now();
    }
    return;
  }
  if (command.type === "begin-utterance") {
    if (!micReady || !audioContext) {
      fail("The microphone is not available. Allow desktop apps to use the microphone in Windows privacy settings, then quit Flip and start it again.");
      return;
    }
    audioContext.resume();
    const kept = command.keepClip ? wakeChunks.slice() : [];
    resetWake();
    resetDismiss();
    const seeded = kept.length ? kept : (command.preRoll ? wakePreRoll.take() : []);
    utterance = {
      chunks: [],
      peak: 0,
      rate: audioContext.sampleRate,
      started: performance.now(),
      maxMs: command.maxMs || 45000,
      waitForSpeechMs: command.waitForSpeechMs || 0,
      speechHeard: false,
      silenceMs: 0,
      placeholderSent: false,
      threshold: command.threshold || 0.02,
      endSilenceMs: command.silenceMs || QUESTION_END_SILENCE_MS,
      vad: createVad({
        silenceMs: command.silenceMs || QUESTION_END_SILENCE_MS,
        threshold: command.threshold || 0.02,
        minSpeechMs: 200,
      }),
    };
    // Pre-roll is kept in the recording so "hey flip hard" is still heard.
    // It is not fed to the question VAD, so that earlier speech cannot
    // count as the end of the question.
    for (const chunk of seeded) {
      utterance.chunks.push(chunk);
      const level = rms(chunk);
      if (level > utterance.peak) utterance.peak = level;
    }
    if (seeded.length) {
      const samples = seeded.reduce((sum, chunk) => sum + chunk.length, 0);
      const ms = Math.round((samples / audioContext.sampleRate) * 1000);
      window.flipRecorder.log(`Pre-roll ${ms} ms kept at the start of the question.`);
    }
    return;
  }
  if (command.type === "drop-utterance") {
    utterance = null;
    return;
  }
  if (command.type === "end-utterance") {
    if (utterance?.waitForSpeechMs && !utterance.speechHeard) return;
    finishUtterance("manual");
    return;
  }
  if (command.type === "wake") {
    const nextArmed = Boolean(command.armed);
    const wasArmed = wakeArmed;
    wakeArmed = nextArmed;
    if (command.silenceMs) wakeSilenceMs = command.silenceMs;
    if (command.maxMs) wakeMaxMs = command.maxMs;
    if (command.threshold) wakeThreshold = command.threshold;
    if (command.preRollMs) wakePreRollMs = command.preRollMs;
    if (command.overlapMs) wakeOverlapMs = command.overlapMs;
    if (command.gainTarget) autoGain.setTarget(command.gainTarget);
    if (command.engine) wakeEngine = command.engine;
    if (command.owwArmed != null) owwArmed = Boolean(command.owwArmed);
    if (command.owwRaw != null) owwRaw = Boolean(command.owwRaw);
    if (wasArmed !== nextArmed || !wakeVad) resetWake();
    if (!nextArmed) wakeCarry = [];
    return;
  }
  if (command.type === "dismiss") {
    const next = Boolean(command.armed);
    dismissArmed = next;
    if (command.silenceMs) dismissSilenceMs = command.silenceMs;
    if (command.maxMs) dismissMaxMs = command.maxMs;
    if (command.threshold) dismissThreshold = command.threshold;
    resetDismiss();
    return;
  }
  if (command.type === "wake-drop-carry") {
    wakeCarry = [];
    return;
  }
  if (command.type === "wake-peek-hit" || command.type === "wake-peek-miss") {
    if (Number(command.peekId) !== wakePeekPending) return;
    wakePeekStop = command.type === "wake-peek-hit";
    wakePeekPending = 0;
    return;
  }
  if (command.type === "mic-device") {
    inputDeviceId = String(command.deviceId || "");
    if (micReady) reopenMic().catch((error) => fail(error.message || "The microphone failed to switch."));
    return;
  }
  if (command.type === "mic") {
    if (command.open) openMic();
    else closeMic();
    return;
  }
  if (command.type === "screen-start") {
    startScreenRecording(command).catch((error) => {
      window.flipRecorder.log(`Screen recording failed: ${error.message}`);
      window.flipRecorder.recordingStopped();
    });
    return;
  }
  if (command.type === "screen-stop") stopScreenRecording();
}

function releaseMicGraph() {
  micOpenToken += 1;
  micReady = false;
  if (micStream) {
    for (const track of micStream.getTracks()) track.stop();
    micStream = null;
  }
  if (audioContext) {
    audioContext.close().catch(() => {});
    audioContext = null;
  }
}

function closeMic() {
  utterance = null;
  wakeArmed = false;
  resetWake();
  archiveParts = [];
  releaseMicGraph();
}

async function reopenMic() {
  const keepWake = wakeArmed;
  const keepOww = owwArmed;
  const keepDismiss = dismissArmed;
  releaseMicGraph();
  await openMic();
  if (!micReady) return;
  wakeArmed = keepWake;
  owwArmed = keepOww;
  dismissArmed = keepDismiss;
}

async function captureMic() {
  const wanted = inputDeviceId;
  try {
    return await navigator.mediaDevices.getUserMedia(micConstraints(wanted));
  } catch (error) {
    if (wanted && isMissingDeviceError(error)) {
      inputDeviceId = "";
      window.flipRecorder.log("Chosen microphone is unavailable. Using the system default.");
      return navigator.mediaDevices.getUserMedia(micConstraints(""));
    }
    throw error;
  }
}

function stopScreenRecording() {
  if (!screenRecorder) {
    window.flipRecorder.recordingStopped();
    return;
  }
  if (screenRecorder.state !== "inactive") screenRecorder.stop();
}

async function startScreenRecording(command) {
  if (screenRecorder) stopScreenRecording();
  const width = command.width || 1920;
  const height = command.height || 1080;
  screenStream = await navigator.mediaDevices.getDisplayMedia({
    audio: false,
    video: {
      frameRate: { ideal: 30, max: 30 },
      width: { ideal: width },
      height: { ideal: height },
    },
  });
  const mimeType = MediaRecorder.isTypeSupported("video/webm;codecs=vp9")
    ? "video/webm;codecs=vp9"
    : "video/webm;codecs=vp8";
  screenRecorder = new MediaRecorder(screenStream, { mimeType });
  screenRecorder.ondataavailable = async (event) => {
    if (!event.data || event.data.size === 0) return;
    const bytes = new Uint8Array(await event.data.arrayBuffer());
    window.flipRecorder.sendVideoChunk(bytes);
  };
  screenRecorder.onstop = () => {
    if (screenStream) {
      for (const track of screenStream.getTracks()) track.stop();
      screenStream = null;
    }
    screenRecorder = null;
    window.flipRecorder.recordingStopped();
  };
  screenRecorder.start(1000);
  window.flipRecorder.log(`Screen recording started ${width}x${height} ${mimeType}.`);
}

async function openMic() {
  if (micReady) return;
  const token = ++micOpenToken;
  let stream = null;
  try {
    // The browser suppressor stays on. Gain below lifts quiet speech without clipping.
    stream = await captureMic();
    if (token !== micOpenToken) {
      for (const track of stream.getTracks()) track.stop();
      return;
    }
    micStream = stream;
    const track = stream.getAudioTracks()[0];
    let reported = track?.getSettings?.() || {};
    if (reported.echoCancellation === false && track?.applyConstraints) {
      try {
        await track.applyConstraints({
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        });
        reported = track.getSettings?.() || reported;
      } catch {
        // The OS can refuse. The log below says what actually stuck.
      }
    }
    const echoCancellation = Boolean(reported.echoCancellation);
    window.flipRecorder.echoCancel?.(echoCancellation);
    window.flipRecorder.log(
      `Mic constraints: echoCancellation=${Boolean(reported.echoCancellation)} noiseSuppression=${Boolean(reported.noiseSuppression)} autoGainControl=${Boolean(reported.autoGainControl)}. TTS plays in the character window, so this page cannot cancel Flip's voice.`,
    );
  } catch (error) {
    if (token !== micOpenToken) return;
    fail(`Flip could not open the microphone (${error.message}). Allow desktop apps to use the microphone in Windows privacy settings, then restart Flip.`);
    return;
  }

  const context = new AudioContext();
  await context.resume();
  if (token !== micOpenToken) {
    for (const track of stream.getTracks()) track.stop();
    context.close().catch(() => {});
    if (micStream === stream) micStream = null;
    return;
  }
  audioContext = context;
  const source = audioContext.createMediaStreamSource(micStream);
  const processor = audioContext.createScriptProcessor(4096, 1, 1);
  // ScriptProcessor only runs while connected. A gain of 0 keeps it
  // running without playing the microphone back through the speakers.
  const mute = audioContext.createGain();
  mute.gain.value = 0;
  source.connect(processor);
  processor.connect(mute);
  mute.connect(audioContext.destination);

  processor.onaudioprocess = (event) => {
    const input = event.inputBuffer.getChannelData(0);
    // The buffer is reused on the next callback. Copy before any await.
    const raw = new Float32Array(input);
    const copy = autoGain.apply(input);
    const dtMs = (copy.length / audioContext.sampleRate) * 1000;

    if (!archivePaused) {
      if (archiveParts.length === 0) archiveStarted = performance.now();
      archiveParts.push(copy);
      if (performance.now() - archiveStarted >= chunkMs) flushArchive();
    }

    const listeners = wakeListeners(wakeEngine);
    if (!utterance) wakePreRoll.push(copy, dtMs);
    // Hey Flip and stop/done both score the raw mic. Auto-gain lifts yawns,
    // clicks, and headphone bleed into the speech range.
    if (!utterance && (wakeArmed || owwArmed) && (listeners.oww || owwRaw)) {
      sendOwwAudio(raw);
    }

    if (!utterance && wakeArmed && listeners.whisper && wakeVad) {
      const level = rms(copy);
      const decision = wakeVad.push({ rms: level, dtMs });
      if (decision === "wait") {
        wakePreroll.push(copy);
        wakePrerollMs += dtMs;
        while (wakePrerollMs > wakePreRollMs && wakePreroll.length > 1) {
          const removed = wakePreroll.shift();
          wakePrerollMs -= (removed.length / audioContext.sampleRate) * 1000;
        }
        return;
      }
      if (!wakeChunks.length) {
        wakeChunks = wakeCarry.length ? wakeCarry.concat(wakePreroll) : wakePreroll.slice();
        wakeCarry = [];
        wakePreroll = [];
        wakePrerollMs = 0;
        wakeStarted = performance.now();
      }
      if (decision === "listen") {
        wakeChunks.push(copy);
        wakeSpeechMs += dtMs;
        if (level > wakePeak) wakePeak = level;
      }
      const timedOut = wakeStarted > 0 && performance.now() - wakeStarted >= wakeMaxMs;
      if (decision === "endpoint") finishWake("endpoint");
      else if (timedOut) finishWake("max");
      else maybePeekWake();
      return;
    }

    if (!utterance && dismissArmed && dismissVad && !wakeChunks.length) {
      const level = rms(copy);
      const decision = dismissVad.push({ rms: level, dtMs });
      if (decision === "wait") {
        dismissPreRoll.push(copy, dtMs);
        return;
      }
      if (!dismissChunks.length) {
        dismissStarted = performance.now();
        for (const chunk of dismissPreRoll.take()) dismissChunks.push(chunk);
      }
      dismissChunks.push(copy);
      const timedOut = dismissStarted > 0 && performance.now() - dismissStarted >= dismissMaxMs;
      if (decision === "endpoint" || timedOut) finishDismiss();
      return;
    }

    if (!utterance) return;
    utterance.chunks.push(copy);
    const level = rms(copy);
    if (level > utterance.peak) utterance.peak = level;
    const decision = utterance.vad.push({ rms: level, dtMs });
    if (decision !== "wait") utterance.speechHeard = true;
    const quiet = level < utterance.threshold;
    if (utterance.speechHeard && quiet) utterance.silenceMs += dtMs;
    else utterance.silenceMs = 0;
    const silenceAction = questionSilenceAction({
      speechHeard: utterance.speechHeard,
      silenceMs: utterance.silenceMs,
      placeholderShown: utterance.placeholderSent,
      endMs: utterance.endSilenceMs,
    });
    if (utterance.speechHeard && !quiet && utterance.placeholderSent) {
      utterance.placeholderSent = false;
      window.flipRecorder.listenSpeech?.();
    } else if (silenceAction === "placeholder") {
      utterance.placeholderSent = true;
      window.flipRecorder.listenSilence?.(Math.round(utterance.silenceMs));
    }
    const waitingForSpeech = utterance.waitForSpeechMs > 0 && !utterance.speechHeard;
    if (waitingForSpeech && performance.now() - utterance.started >= utterance.waitForSpeechMs) {
      finishUtterance("nospeech");
      return;
    }
    const timedOut = performance.now() - utterance.started >= utterance.maxMs;
    if (decision === "endpoint" || silenceAction === "finalize") finishUtterance("vad");
    else if (!waitingForSpeech && timedOut) finishUtterance("max");
  };

  micReady = true;
  window.flipRecorder.log(`Microphone open at ${audioContext.sampleRate} Hz${inputDeviceId ? " on the chosen input." : "."}`);
}

async function boot() {
  window.flipRecorder.onCommand(onCommand);
  await openMic();
  window.flipRecorder.ready();
}

boot().catch((error) => {
  fail(error.message || "The microphone failed to start.");
  window.flipRecorder.ready();
});
