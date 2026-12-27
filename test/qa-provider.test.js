import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mergeSettings } from "../src/logic/settings.js";
import { startupPublicState } from "../src/logic/env-file.js";
import { startupSettingsPatch } from "../src/logic/startup-window.js";
import {
  DEFAULT_CLAUDE_MODEL,
  DEFAULT_GROK_MODEL,
  DEFAULT_QA_PROVIDER,
  QA_PROVIDER_OFF,
  qaProviderChosen,
  resolveClaudeModel,
  resolveGrokModel,
  resolveQaProvider,
  toggleQaProvider,
} from "../src/logic/qa-provider.js";
import { askModel } from "../src/main/ask-model.js";
import { createAskFlow } from "../src/logic/ask-flow.js";

test("both API providers start off until one is chosen", () => {
  assert.equal(DEFAULT_QA_PROVIDER, "none");
  assert.equal(resolveQaProvider({}), "none");
  assert.equal(resolveQaProvider({ qaProvider: "" }), "none");
  assert.equal(resolveQaProvider({ qaProvider: "none" }), "none");
  assert.equal(resolveQaProvider({ qaProvider: "GROK" }), "grok");
  assert.equal(resolveQaProvider({ qaProvider: "claude" }), "claude");
  assert.equal(resolveQaProvider({ qaProvider: "other" }), "none");
  assert.equal(qaProviderChosen({}), false);
  assert.equal(qaProviderChosen({ qaProvider: "claude" }), true);
  assert.equal(mergeSettings({}).settings.qaProvider, "none");
  assert.equal(mergeSettings({}).settings.claudeModel, DEFAULT_CLAUDE_MODEL);
  assert.equal(mergeSettings({}).settings.grok.model, DEFAULT_GROK_MODEL);
  assert.equal(mergeSettings({ qaProvider: "claude" }).settings.qaProvider, "claude");
});

test("API Selection toggles are mutually exclusive and can both be off", () => {
  assert.equal(toggleQaProvider("none", "claude"), "claude");
  assert.equal(toggleQaProvider("claude", "grok"), "grok");
  assert.equal(toggleQaProvider("grok", "claude"), "claude");
  assert.equal(toggleQaProvider("claude", "claude"), "none");
  assert.equal(toggleQaProvider("grok", "grok"), "none");
});

test("startup save persists the provider and the chosen models", () => {
  const previous = mergeSettings({
    qaProvider: "none",
    voiceSpeed: 1.2,
    tts: { elevenlabs: { playbackRate: 1 } },
  }).settings;
  const checked = startupSettingsPatch({
    startWithWindows: true,
    voiceSpeed: 1.2,
    qaProvider: "claude",
    claudeModel: "claude-haiku-5-5",
    grokModel: "grok-4.6",
  });
  assert.equal(checked.ok, true);
  assert.equal(checked.patch.qaProvider, "claude");
  assert.equal(checked.patch.claudeModel, "claude-haiku-5-5");
  assert.equal(checked.patch.grok.model, "grok-4.6");
  const next = mergeSettings({ ...previous, ...checked.patch }).settings;
  assert.equal(next.qaProvider, "claude");
  assert.equal(next.claudeModel, "claude-haiku-5-5");
  assert.equal(next.grok.model, "grok-4.6");
  assert.equal(next.tts.elevenlabs.playbackRate, 1);
  const off = startupSettingsPatch({ startWithWindows: true, voiceSpeed: 1.2, qaProvider: "none" });
  assert.equal(off.ok, true);
  assert.equal(off.patch.qaProvider, "none");
  const omitted = startupSettingsPatch({ startWithWindows: false, voiceSpeed: 1.2 });
  assert.equal("qaProvider" in omitted.patch, false);
  const kept = mergeSettings({ ...next, ...omitted.patch }).settings;
  assert.equal(kept.qaProvider, "claude");
  const bad = startupSettingsPatch({ startWithWindows: true, voiceSpeed: 1.2, qaProvider: "gemini" });
  assert.equal(bad.ok, false);
  const state = startupPublicState({
    qaProvider: "grok",
    claudeModel: "claude-haiku-5-5",
    grok: { model: "grok-4.5" },
    voiceSpeed: 1.2,
    startWithWindows: true,
  }, "");
  assert.equal(state.qaProvider, "grok");
  assert.equal(state.claudeModel, "claude-haiku-5-5");
  assert.equal(state.grokModel, "grok-4.5");
  assert.equal(startupPublicState({}, "").qaProvider, "none");
  assert.equal(resolveClaudeModel({ claudeModel: "claude-haiku-5-5" }), "claude-haiku-5-5");
  assert.equal(resolveGrokModel({ grok: { model: "grok-4.7" } }), "grok-4.7");
});

test("the startup panel puts API Selection at the bottom with side-by-side toggles", () => {
  const html = readFileSync(new URL("../src/renderer/startup/index.html", import.meta.url), "utf8");
  const css = readFileSync(new URL("../src/renderer/startup/startup.css", import.meta.url), "utf8");
  const page = readFileSync(new URL("../src/renderer/startup/startup.js", import.meta.url), "utf8");
  const tray = readFileSync(new URL("../src/main/tray.js", import.meta.url), "utf8");
  const form = readFileSync(new URL("../src/renderer/settings/index.html", import.meta.url), "utf8");
  const prefs = html.slice(html.indexOf(">Preferences<"), html.indexOf(">Controls<"));
  assert.equal(prefs.includes("Answer with"), false);
  assert.equal(html.includes('id="qa-provider"'), false);
  const selection = html.slice(html.indexOf('class="api-selection"'), html.indexOf("<footer class=\"bar\">"));
  assert.match(selection, /<h2>API Selection<\/h2>/);
  assert.match(selection, /Claude/);
  assert.match(selection, /Grok API/);
  assert.ok(selection.indexOf("Claude") < selection.indexOf("Grok API"));
  assert.match(selection, /id="api-claude"[^>]*class="switch"|class="switch" id="api-claude"/);
  assert.match(html, /id="api-claude"/);
  assert.match(html, /id="api-grok"/);
  assert.match(html, /aria-checked="false"/);
  assert.match(html, /id="claude-model"/);
  assert.match(html, /id="grok-model"/);
  assert.match(html, /grok-4.20-0309-non-reasoning/);
  assert.match(html, /Grok \/ xAI \(voice & Grok chat\)/);
  assert.match(css, /\.api-choice-row \{[\s\S]*grid-template-columns: 1fr 1fr;/);
  assert.match(page, /toggleQaProvider/);
  assert.match(tray, /label: "API Selection"/);
  assert.match(tray, /label: "Grok API"/);
  assert.match(form, /name="qaProvider"/);
  assert.match(form, /value="none"/);
  assert.match(form, /name="claudeModel"/);
  assert.match(form, /name="grokModel"/);
});

test("askModel refuses a question when both providers are off", async () => {
  await assert.rejects(
    () => askModel({
      question: "what is this",
      images: [],
      history: [],
      settings: { ...mergeSettings({}).settings, tier: "fast" },
      webSearch: false,
    }),
    (error) => error.message === QA_PROVIDER_OFF,
  );
});

test("a question with both providers off tells the user to turn one on", async () => {
  const spoken = [];
  const flow = createAskFlow({
    transcribe: async () => "what is on this screen",
    capture: async () => [{ monitor: 1, data: "img" }],
    answer: async () => {
      throw new Error("should not ask");
    },
    speak: {
      async speak(text) { spoken.push(text); },
      async stop() {},
    },
    loadContext: () => ({
      settings: mergeSettings({}).settings,
      numbered: [{ number: 1, display: { id: 1, bounds: { x: 0, y: 0, width: 800, height: 600 } } }],
      cursor: { x: 10, y: 10 },
    }),
    onState: () => {},
  });
  await flow.submit({ pcm: new Int16Array(8000).fill(1000), sampleRate: 16000, peakRms: 0.2 });
  assert.equal(spoken.at(-1), QA_PROVIDER_OFF);
});

test("askModel sends Claude only when that provider is selected", async () => {
  const previousAnthropic = process.env.ANTHROPIC_API_KEY;
  const previousXai = process.env.XAI_API_KEY;
  const originalFetch = global.fetch;
  process.env.ANTHROPIC_API_KEY = "sk-ant-test";
  process.env.XAI_API_KEY = "xai-test-key";
  const calls = [];
  global.fetch = async (url, init) => {
    calls.push({ url: String(url), body: JSON.parse(init.body) });
    if (String(url).includes("anthropic")) {
      const payload = {
        stop_reason: "end_turn",
        usage: { input_tokens: 4, output_tokens: 3 },
        content: [{ type: "text", text: "Claude answered." }],
      };
      const bytes = new TextEncoder().encode(JSON.stringify(payload));
      return {
        ok: true,
        status: 200,
        async text() { return JSON.stringify(payload); },
        body: { getReader: () => ({ async read() { return { done: true, value: bytes }; } }) },
      };
    }
    const payload = {
      status: "completed",
      usage: { input_tokens: 4, output_tokens: 3, cost_in_usd_ticks: 10000000 },
      output: [{ type: "message", content: [{ type: "output_text", text: "Grok answered." }] }],
    };
    return {
      ok: true,
      status: 200,
      async text() { return JSON.stringify(payload); },
      json: async () => payload,
      body: { getReader: () => ({ async read() { return { done: true, value: new TextEncoder().encode(JSON.stringify(payload)) }; } }) },
    };
  };
  try {
    const grok = await askModel({
      question: "what is this",
      images: [],
      history: [],
      settings: { ...mergeSettings({ qaProvider: "grok", grok: { model: "grok-4.6" } }).settings, tier: "fast" },
      webSearch: false,
    });
    assert.equal(grok.text, "Grok answered.");
    assert.equal(calls.some((call) => call.url.includes("api.x.ai/v1/responses")), true);
    assert.equal(calls.find((call) => call.url.includes("api.x.ai/v1/responses")).body.model, "grok-4.6");
    assert.deepEqual(calls.find((call) => call.url.includes("api.x.ai/v1/responses")).body.reasoning, { effort: "low" });
    assert.equal(calls.some((call) => call.url.includes("anthropic")), false);

    calls.length = 0;
    const claude = await askModel({
      question: "what is this",
      images: [],
      history: [],
      settings: {
        ...mergeSettings({ qaProvider: "claude", claudeModel: "claude-haiku-5-5" }).settings,
        tier: "fast",
        model: "claude-haiku-5-5",
      },
      webSearch: false,
    });
    assert.equal(claude.text, "Claude answered.");
    assert.equal(calls.some((call) => call.url.includes("anthropic")), true);
    assert.equal(calls.find((call) => call.url.includes("anthropic")).body.model, "claude-haiku-5-5");
    assert.equal(calls.some((call) => call.url.includes("api.x.ai/v1/responses")), false);
  } finally {
    global.fetch = originalFetch;
    if (previousAnthropic == null) delete process.env.ANTHROPIC_API_KEY;
    else process.env.ANTHROPIC_API_KEY = previousAnthropic;
    if (previousXai == null) delete process.env.XAI_API_KEY;
    else process.env.XAI_API_KEY = previousXai;
  }
});
