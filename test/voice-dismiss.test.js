import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createAskFlow } from "../src/logic/ask-flow.js";
import { mergeSettings } from "../src/logic/settings.js";
import {
  dismissListeners,
  dismissOwwActive,
  firstDismiss,
  voiceDismissAction,
  voiceDismissActive,
  voiceDismissClipLog,
  voiceDismissMatch,
  voiceDismissOwwLog,
  dismissEnergyOk,
  echoCoversHit,
  clipLevels,
  owwDismissVerdict,
  createPlaybackEnvelope,
} from "../src/logic/voice-dismiss.js";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");

test("done and stop dismiss only when they are the whole utterance", () => {
  assert.equal(voiceDismissMatch("done"), "done");
  assert.equal(voiceDismissMatch("Done!"), "done");
  assert.equal(voiceDismissMatch("STOP."), "stop");
  assert.equal(voiceDismissMatch("stop stop"), "stop");
  assert.equal(voiceDismissMatch("done, done"), "done");
  assert.equal(voiceDismissMatch("I'm done with that"), null);
  assert.equal(voiceDismissMatch("stop by the store"), null);
  assert.equal(voiceDismissMatch("hey flip"), null);
  assert.equal(voiceDismissMatch("please stop"), null);
  assert.equal(voiceDismissMatch(""), null);
});

test("stop and done models run only while answering, and the first hit wins", () => {
  for (const phase of ["idle", "listening", "thinking"]) {
    assert.equal(dismissOwwActive({ phase, engine: "both" }), false, phase);
  }
  assert.equal(dismissOwwActive({ phase: "talking", paused: true, engine: "both" }), false);
  assert.equal(dismissOwwActive({ phase: "talking", engine: "whisper" }), false);
  assert.equal(dismissOwwActive({ phase: "talking", engine: "both" }), true);
  assert.equal(dismissOwwActive({ phase: "talking", engine: "oww" }), true);
  assert.deepEqual(dismissListeners("both"), { oww: true, whisper: true });
  assert.deepEqual(dismissListeners("oww"), { oww: true, whisper: false });
  assert.deepEqual(dismissListeners("whisper"), { oww: false, whisper: true });
  const owwHit = { action: "dismiss", keyword: "stop", source: "oww" };
  const whisperHit = { action: "dismiss", keyword: "done", source: "whisper" };
  assert.equal(firstDismiss(owwHit, whisperHit).keyword, "stop");
  assert.equal(firstDismiss(null, whisperHit).keyword, "done");
  assert.equal(firstDismiss(null, null).action, "ignore");
  assert.equal(voiceDismissOwwLog("stop", 0.93), 'Voice dismiss: openWakeWord heard "stop" (score 0.93).');
  const settings = mergeSettings({ qaProvider: "claude" }).settings;
  assert.equal(settings.voiceDismiss.engine, "both");
  assert.equal(settings.voiceDismiss.owwThreshold, 0.9);
  assert.equal(settings.voiceDismiss.owwPatience, 2);
  assert.equal(settings.voiceDismiss.owwCooldownMs, 1500);
  const raised = mergeSettings({ voiceDismiss: { owwThreshold: 0.97, engine: "oww" } }).settings;
  assert.equal(raised.voiceDismiss.engine, "oww");
  assert.equal(raised.voiceDismiss.owwThreshold, 0.97);
  assert.deepEqual(raised.voiceDismiss.keywords, ["done", "stop"]);
});

test("an openWakeWord dismiss hit needs speech energy and a strict whisper match", () => {
  const speech = { rms: 0.05, peak: 0.22, voicedMs: 280 };
  const rejected = owwDismissVerdict({
    keyword: "stop",
    score: 0.98,
    ...speech,
    whisperText: "hello there",
  });
  assert.equal(rejected.action, "reject");
  assert.equal(rejected.keyword, null);
  assert.equal(
    rejected.log,
    'Voice dismiss: oww stop 0.98 rms 0.050 vad 280ms rejected, whisper heard "hello there".',
  );

  const click = owwDismissVerdict({
    keyword: "stop",
    score: 1,
    rms: 0.04,
    peak: 0.9,
    voicedMs: 20,
    whisperText: "stop",
  });
  assert.equal(click.action, "reject");
  assert.match(click.log, /rejected, whisper heard "stop"/);

  const fuzzy = owwDismissVerdict({ keyword: "stop", score: 0.96, ...speech, whisperText: "tip" });
  assert.equal(fuzzy.action, "reject");

  const echo = owwDismissVerdict({
    keyword: "done",
    score: 0.97,
    ...speech,
    whisperText: "done",
    echo: true,
  });
  assert.equal(echo.action, "reject");

  const confirmed = owwDismissVerdict({ keyword: "stop", score: 0.97, ...speech, whisperText: "Stop." });
  assert.equal(confirmed.action, "dismiss");
  assert.equal(confirmed.keyword, "stop");
  assert.match(confirmed.log, /confirmed, whisper heard "Stop."/);

  assert.equal(dismissEnergyOk(speech), true);
  assert.equal(dismissEnergyOk({ rms: 0.004, peak: 0.02, voicedMs: 400 }), false);
  assert.equal(dismissEnergyOk({ rms: 0.05, peak: 0.9, voicedMs: 40 }), false);
  assert.equal(echoCoversHit({ micRms: 0.01, ttsRms: 0.2 }), true);
  assert.equal(echoCoversHit({ micRms: 0.08, ttsRms: 0.2 }), false);
  assert.equal(echoCoversHit({ micRms: 0.01, ttsRms: 0.005 }), false);

  const clickWave = new Float32Array(16000);
  clickWave[100] = 0.8;
  const clickLevel = clipLevels(clickWave, 16000);
  assert.equal(dismissEnergyOk(clickLevel), false);
  const tone = new Float32Array(16000);
  for (let index = 2000; index < 9000; index += 1) tone[index] = 0.08 * Math.sin(index / 8);
  const toneLevel = clipLevels(tone, 16000);
  assert.equal(dismissEnergyOk(toneLevel), true);

  const envelope = createPlaybackEnvelope();
  const playback = new Float32Array(24000);
  playback.fill(0.25);
  envelope.push(playback, 24000, 10_000);
  assert.ok(envelope.delayedRms(10_280) > 0.2);
  envelope.clear();
  assert.equal(envelope.delayedRms(10_280), 0);
});

test("the stop and done openWakeWord files match the wake classifier", () => {
  for (const name of ["stop.onnx", "done.onnx"]) {
    const file = path.join(root, "assets", "wakeword", name);
    assert.equal(existsSync(file), true, name);
    const size = statSync(file).size;
    assert.ok(size > 200_000 && size < 2_000_000, `${name} is ${size} bytes`);
    const bytes = readFileSync(file);
    const text = bytes.toString("latin1");
    assert.equal(text.includes("onnx::Flatten_0"), true, name);
    assert.equal(text.includes("39"), true, name);
  }
});

test("voice dismiss listens only while an answer is being spoken", () => {
  assert.equal(voiceDismissActive({ phase: "talking" }), true);
  assert.equal(voiceDismissActive({ phase: "listening" }), false);
  assert.equal(voiceDismissActive({ phase: "thinking" }), false);
  assert.equal(voiceDismissActive({ phase: "idle" }), false);
  assert.equal(voiceDismissActive({ phase: "talking", paused: true }), false);
  assert.equal(voiceDismissActive({ phase: "talking", enabled: false }), false);
});

test("short dismiss clips accept whisper mishearings and drop a thank-you tail", () => {
  assert.equal(voiceDismissMatch("tip", ["done", "stop"], { fuzzy: true }), "stop");
  assert.equal(voiceDismissMatch("tonk", ["done", "stop"], { fuzzy: true }), "done");
  assert.equal(voiceDismissMatch("stop you"), "stop");
  assert.equal(voiceDismissMatch("done thank you"), "done");
  assert.equal(voiceDismissMatch("tip"), null);
  assert.equal(voiceDismissMatch("I'm done with that", ["done", "stop"], { fuzzy: true }), null);
  assert.equal(voiceDismissMatch("stop it", ["done", "stop"], { fuzzy: true }), null);
  assert.equal(voiceDismissMatch("down", ["done", "stop"], { fuzzy: true }), null);
  assert.equal(voiceDismissMatch("tip so tonk", ["done", "stop"], { fuzzy: true }), null);

  const tip = voiceDismissAction("tip", { active: true, clipMs: 600 });
  assert.equal(tip.action, "dismiss");
  assert.equal(tip.keyword, "stop");
  assert.equal(tip.stopSpeech, true);
  assert.equal(tip.closeBubble, true);
  assert.equal(tip.saveAsk, false);
  assert.equal(voiceDismissClipLog(600, "tip", true), 'Voice dismiss: clip 0.6s heard "tip" -> match');

  const sentence = voiceDismissAction("I'm done with that", { active: true, clipMs: 600 });
  assert.equal(sentence.action, "ignore");
  const long = voiceDismissAction("tip", { active: true, clipMs: 2000 });
  assert.equal(long.action, "ignore");
  assert.equal(voiceDismissClipLog(800, "tonk you", false), 'Voice dismiss: clip 0.8s heard "tonk you" -> no match');
});

test("voice dismiss stays armed while the answer voice is playing", async () => {
  const seen = [];
  let releaseSpeak;
  const speaking = new Promise((resolve) => {
    releaseSpeak = resolve;
  });
  const flow = createAskFlow({
    transcribe: async () => "what is this",
    capture: async (targets) => targets.map((item) => ({ monitor: item.number, data: "abc" })),
    answer: async () => ({ text: "It is a window." }),
    speak: {
      async speak() {
        await speaking;
      },
      async stop() {
        releaseSpeak();
      },
    },
    loadContext: () => ({
      settings: {
        qaProvider: "claude",
        model: "m",
        models: { fast: "m" },
        characterMonitor: 1,
        recorder: { skipMonitors: [] },
        capture: {},
      },
      tier: "fast",
      numbered: [{ number: 1, display: { id: 1, bounds: { x: 0, y: 0, width: 100, height: 100 } } }],
      cursor: { x: 10, y: 10 },
    }),
    onState: (payload) => {
      if (payload.state === "talking") seen.push(voiceDismissActive({ phase: payload.state }));
    },
    log() {},
  });
  const pending = flow.submit({ pcm: new Int16Array(8000).fill(1000), sampleRate: 16000, peakRms: 0.2 });
  const started = Date.now();
  while (!seen.length && Date.now() - started < 1000) {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assert.deepEqual(seen, [true]);
  releaseSpeak();
  await pending;
});

test("a dismiss keyword stops speech and closes the bubble without saving an ask", () => {
  const heard = voiceDismissAction("Stop!", { active: true });
  assert.equal(heard.action, "dismiss");
  assert.equal(heard.keyword, "stop");
  assert.equal(heard.stopSpeech, true);
  assert.equal(heard.closeBubble, true);
  assert.equal(heard.saveAsk, false);
  assert.equal(heard.log, 'Voice dismiss: heard "stop".');

  const embedded = voiceDismissAction("I'm done with that", { active: true });
  assert.equal(embedded.action, "ignore");
  assert.equal(embedded.saveAsk, false);

  const idle = voiceDismissAction("done", { active: voiceDismissActive({ phase: "idle" }) });
  assert.equal(idle.action, "ignore");
  const listening = voiceDismissAction("done", { active: voiceDismissActive({ phase: "listening" }) });
  assert.equal(listening.action, "ignore");
});
