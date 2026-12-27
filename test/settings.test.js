import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mergeSettings, validateFormPatch } from "../src/logic/settings.js";

test("a partial file keeps the defaults and a bad effort is replaced", () => {
  const { settings, warnings } = mergeSettings({ model: "claude-haiku-5-5", effort: "turbo" });
  assert.equal(settings.model, "claude-haiku-5-5");
  assert.equal(settings.qaProvider, "none");
  assert.equal(settings.claudeModel, "claude-sonnet-5-5");
  assert.equal(settings.grok.model, "grok-4.3");
  assert.equal(settings.grok.fast, "grok-4.3");
  assert.equal(settings.grok.effort.fast, "none");
  assert.equal(settings.effort, "low");
  assert.equal(settings.stt.model, "onnx-community/whisper-small.en");
  assert.equal(settings.stt.device, "auto");
  assert.equal(settings.wakeListen, true);
  assert.equal(settings.wake.gainTarget, 0.08);
  assert.equal(settings.wake.vadThreshold, 0.012);
  assert.equal(settings.wake.preRollMs, 400);
  assert.equal(settings.wake.overlapMs, 1000);
  assert.equal(settings.wake.logTranscripts, true);
  assert.equal(settings.wake.engine, "both");
  assert.equal(settings.wake.owwThreshold, 0.9);
  assert.equal(settings.wake.owwPatience, 1);
  assert.equal(settings.wake.owwCooldownMs, 2000);
  assert.deepEqual(settings.recorder.skipMonitors, [2]);
  assert.equal(settings.recorder.screenshots, false);
  assert.equal(settings.retention.maxAgeHours, 48);
  assert.equal(settings.voiceDismiss.enabled, true);
  assert.deepEqual(settings.voiceDismiss.keywords, ["done", "stop"]);
  assert.equal(settings.voiceDismiss.engine, "both");
  assert.equal(settings.voiceDismiss.owwThreshold, 0.9);
  assert.equal(settings.voiceDismiss.owwPatience, 2);
  assert.equal(settings.models.maxTokens.hard, 1200);
  assert.equal(settings.games, undefined);
  assert.equal(settings.historyTurns, undefined);
  assert.match(warnings[0], /effort/);
});

test("an old game list is dropped and dml means gpu", () => {
  const { settings, warnings } = mergeSettings({
    games: { pauseProcesses: ["VALORANT-Win64-Shipping.exe"] },
    historyTurns: 6,
    stt: { device: "dml" },
  });
  assert.equal(settings.games, undefined);
  assert.equal(settings.historyTurns, undefined);
  assert.equal(settings.stt.device, "gpu");
  assert.match(warnings.join(" "), /gpu/);
});

test("the settings form rejects a blank model", () => {
  const result = validateFormPatch({
    model: "  ",
    characterMonitor: 1,
    vadSilenceMs: 1000,
    maxLongEdge: 1920,
    effort: "low",
    sttEngine: "transformers",
    ttsRate: 0,
    pauseProcesses: "",
  });
  assert.equal(result.ok, false);
});

test("the settings form keeps the API Selection provider and models", () => {
  const grok = validateFormPatch({
    characterMonitor: 1,
    vadSilenceMs: 1000,
    maxLongEdge: 1920,
    effort: "low",
    sttEngine: "transformers",
    ttsRate: 0,
    qaProvider: "claude",
    claudeModel: "claude-haiku-5-5",
    grokModel: "grok-4.5",
  });
  assert.equal(grok.ok, true);
  assert.equal(grok.patch.qaProvider, "claude");
  assert.equal(grok.patch.claudeModel, "claude-haiku-5-5");
  assert.equal(grok.patch.grok.model, "grok-4.5");
  const off = validateFormPatch({
    characterMonitor: 1,
    vadSilenceMs: 1000,
    maxLongEdge: 1920,
    effort: "low",
    sttEngine: "transformers",
    ttsRate: 0,
    qaProvider: "none",
  });
  assert.equal(off.ok, true);
  assert.equal(off.patch.qaProvider, "none");
  const bad = validateFormPatch({
    characterMonitor: 1,
    vadSilenceMs: 1000,
    maxLongEdge: 1920,
    effort: "low",
    sttEngine: "transformers",
    ttsRate: 0,
    qaProvider: "gemini",
  });
  assert.equal(bad.ok, false);
  const switched = mergeSettings({ qaProvider: "claude" });
  assert.equal(switched.settings.qaProvider, "claude");
  const fallback = mergeSettings({ qaProvider: "other" });
  assert.equal(fallback.settings.qaProvider, "none");
  assert.match(fallback.warnings.join(" "), /qaProvider/);
});

test("the settings form keeps a Serena model size", () => {
  const saved = validateFormPatch({
    characterMonitor: 1,
    vadSilenceMs: 1000,
    maxLongEdge: 1920,
    effort: "low",
    sttEngine: "transformers",
    ttsRate: 0,
    qwenModel: "1.7B",
  });
  assert.equal(saved.ok, true);
  assert.equal(saved.patch.qwenModel, "1.7B");
  const speaker = validateFormPatch({
    characterMonitor: 1,
    vadSilenceMs: 1000,
    maxLongEdge: 1920,
    effort: "low",
    sttEngine: "transformers",
    ttsRate: 0,
    qwenSpeaker: "Ryan",
  });
  assert.equal(speaker.ok, true);
  assert.equal(speaker.patch.qwenSpeaker, "Ryan");
  const rejected = validateFormPatch({
    characterMonitor: 1,
    vadSilenceMs: 1000,
    maxLongEdge: 1920,
    effort: "low",
    sttEngine: "transformers",
    ttsRate: 0,
    qwenModel: "9B",
  });
  assert.equal(rejected.ok, false);
});

test("a fast token cap below 1024 is raised", () => {
  const { settings, warnings } = mergeSettings({
    models: {
      maxTokens: { fast: 200, hard: 500 },
      maxTokensSearch: { fast: 200, hard: 2048 },
    },
  });
  assert.equal(settings.models.maxTokens.fast, 2048);
  assert.equal(settings.models.maxTokensSearch.fast, 2048);
  assert.match(warnings.join(" "), /below 1024/);
});

test("recorder.skipMonitors stays at the default when the key is missing", () => {
  const missing = mergeSettings({ recorder: { intervalMs: 4000 } });
  assert.deepEqual(missing.settings.recorder.skipMonitors, [2]);
  assert.equal(missing.settings.recorder.screenshots, false);
  assert.equal(missing.settings.retention.maxAgeHours, 48);
  assert.equal(missing.settings.recorder.intervalMs, 4000);
  const cleared = mergeSettings({ recorder: { skipMonitors: [] } });
  assert.deepEqual(cleared.settings.recorder.skipMonitors, []);
  const kept = mergeSettings({ recorder: { skipMonitors: [2, 3, 3] } });
  assert.deepEqual(kept.settings.recorder.skipMonitors, [2, 3]);
});

test("legacy hard and fast wake-word fields are ignored on load", () => {
  const { settings, warnings } = mergeSettings({
    wakeListen: true,
    wakeFast: "hey flip fast",
    wakeHard: "hey flip hard",
    wakePhraseFast: "hey flip fast",
    wakePhraseHard: "hey flip hard",
    heyFlipFast: true,
    heyFlipHard: true,
    wakePhrases: ["hey flip fast", "hey flip hard"],
    fastWake: "hey flip fast",
    hardWake: "hey flip hard",
    wakeWordFast: "hey flip fast",
    wakeWordHard: "hey flip hard",
    wakeWords: ["hey flip fast", "hey flip hard"],
    wake: {
      engine: "both",
      phrases: ["hey flip fast", "hey flip hard"],
      fast: "hey flip fast",
      hard: "hey flip hard",
    },
  });
  assert.equal(settings.wakeListen, true);
  assert.equal(settings.wake.engine, "both");
  assert.equal(settings.wakeFast, undefined);
  assert.equal(settings.wakeHard, undefined);
  assert.equal(settings.wakePhrases, undefined);
  assert.equal(settings.heyFlipFast, undefined);
  assert.equal(settings.heyFlipHard, undefined);
  assert.equal(settings.wake.phrases, undefined);
  assert.equal(settings.wake.fast, undefined);
  assert.equal(settings.wake.hard, undefined);
  assert.deepEqual(warnings, []);
});

test("the committed settings.json loads without warnings", (t) => {
  let raw;
  try {
    raw = JSON.parse(readFileSync(new URL("../settings.json", import.meta.url), "utf8"));
  } catch (error) {
    if (error?.code === "ENOENT") {
      t.skip("settings.json is written on first launch and is not in the repo.");
      return;
    }
    throw error;
  }
  const { settings, warnings } = mergeSettings(raw);
  assert.deepEqual(warnings, []);
  assert.equal(settings.model, "claude-sonnet-5-5");
  assert.equal(settings.vadSilenceMs, 1000);
  assert.equal(settings.recorder.activeMinutes, 30);
  assert.equal(settings.recorder.recycleMinutes, 60);
  assert.equal(settings.qwenSpeaker, "Aiden");
  assert.equal(settings.voice === "serena" || settings.voice === "kokoro", true);
  assert.equal(raw.systemPrompt, undefined);
});
