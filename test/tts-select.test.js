import test from "node:test";
import assert from "node:assert/strict";
import { kokoroEnsureResult, resolveSpokenEngine, selectSpeechEngine, unhandledVoiceFallback } from "../src/logic/tts-select.js";
import { mergeSettings } from "../src/logic/settings.js";

test("Kokoro is the default voice and speed", () => {
  const { settings, warnings } = mergeSettings({});
  assert.equal(settings.tts.engine, "kokoro");
  assert.equal(settings.tts.voice, "af_heart");
  assert.equal(settings.tts.speed, 1);
  assert.equal(settings.tts.rate, 0);
  assert.deepEqual(warnings, []);
});

test("an unknown Kokoro voice falls back to af_heart", () => {
  const { settings, warnings } = mergeSettings({ tts: { engine: "kokoro", voice: "Zira" } });
  assert.equal(settings.tts.voice, "af_heart");
  assert.match(warnings.join(" "), /af_heart/);
});

test("the Windows voice stays when it is chosen", () => {
  const { settings, warnings } = mergeSettings({ tts: { engine: "windows-sapi", voice: "" } });
  assert.equal(settings.tts.engine, "windows-sapi");
  assert.equal(settings.tts.voice, "");
  assert.deepEqual(warnings, []);
});

test("windows-sapi wins even when the tray voice is Serena", () => {
  assert.equal(resolveSpokenEngine({ voice: "serena", engine: "windows-sapi", kokoroReady: true }), "windows-sapi");
  assert.equal(resolveSpokenEngine({ voice: "kokoro", engine: "windows-sapi", kokoroReady: true }), "windows-sapi");
  assert.equal(resolveSpokenEngine({ voice: "serena", engine: "kokoro", kokoroReady: true }), "serena");
  assert.equal(resolveSpokenEngine({ voice: "kokoro", engine: "kokoro", kokoroReady: false }), "windows-sapi");
});

test("an unhandled voice error speaks the rest with the Windows voice", () => {
  const plan = unhandledVoiceFallback(new Error("a sentence came back with no audio"), "Second sentence.");
  assert.equal(plan.remainder, "Second sentence.");
  assert.match(plan.log, /Using Windows voice for the rest/);
  assert.equal(unhandledVoiceFallback(new Error("stopped"), "Second sentence."), null);
});

test("a Kokoro load timeout says it is still loading", () => {
  const outcome = kokoroEnsureResult({ state: "starting", timedOut: true });
  assert.equal(outcome.log, "Kokoro still loading after 20s; using Windows voice");
  assert.equal(outcome.error, "Kokoro still loading");
  assert.equal(outcome.log.includes("failed to load"), false);
  const failed = kokoroEnsureResult({ state: "failed", timedOut: false });
  assert.equal(failed.error, "Kokoro failed to load");
  assert.equal(failed.log, "");
});

test("Kokoro is used only when it is ready", () => {
  assert.equal(selectSpeechEngine({ requested: "kokoro", kokoroReady: true }), "kokoro");
  assert.equal(selectSpeechEngine({ requested: "kokoro", kokoroReady: false }), "windows-sapi");
  assert.equal(selectSpeechEngine({ requested: "windows-sapi", kokoroReady: true }), "windows-sapi");
  assert.equal(selectSpeechEngine({ requested: "windows-sapi", kokoroReady: false }), "windows-sapi");
});
