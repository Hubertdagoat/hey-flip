import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mergeSettings } from "../src/logic/settings.js";
import { startupPublicState } from "../src/logic/env-file.js";
import { startupSettingsPatch } from "../src/logic/startup-window.js";
import {
  DEFAULT_QA_PROVIDER,
  nextQaProvider,
  qaProviderLabel,
  resolveQaProvider,
} from "../src/logic/qa-provider.js";
import { askModel } from "../src/main/ask-model.js";

test("Grok is the default answer provider and Claude stays selectable", () => {
  assert.equal(DEFAULT_QA_PROVIDER, "grok");
  assert.equal(resolveQaProvider({}), "grok");
  assert.equal(resolveQaProvider({ qaProvider: "" }), "grok");
  assert.equal(resolveQaProvider({ qaProvider: "GROK" }), "grok");
  assert.equal(resolveQaProvider({ qaProvider: "claude" }), "claude");
  assert.equal(resolveQaProvider({ qaProvider: "other" }), "grok");
  assert.equal(qaProviderLabel("claude"), "Claude");
  assert.equal(qaProviderLabel("grok"), "Grok");
  assert.equal(nextQaProvider("grok"), "claude");
  assert.equal(nextQaProvider("claude"), "grok");
  assert.equal(mergeSettings({}).settings.qaProvider, "grok");
  assert.equal(mergeSettings({ qaProvider: "claude" }).settings.qaProvider, "claude");
});

test("startup save persists the answer provider without dropping other fields", () => {
  const previous = mergeSettings({
    qaProvider: "grok",
    voiceSpeed: 1.2,
    tts: { elevenlabs: { playbackRate: 1 } },
  }).settings;
  const checked = startupSettingsPatch({
    startWithWindows: true,
    voiceSpeed: 1.2,
    qaProvider: "claude",
  });
  assert.equal(checked.ok, true);
  assert.equal(checked.patch.qaProvider, "claude");
  const next = mergeSettings({ ...previous, ...checked.patch }).settings;
  assert.equal(next.qaProvider, "claude");
  assert.equal(next.tts.elevenlabs.playbackRate, 1);
  const omitted = startupSettingsPatch({ startWithWindows: false, voiceSpeed: 1.2 });
  assert.equal("qaProvider" in omitted.patch, false);
  const kept = mergeSettings({ ...next, ...omitted.patch }).settings;
  assert.equal(kept.qaProvider, "claude");
  const bad = startupSettingsPatch({ startWithWindows: true, voiceSpeed: 1.2, qaProvider: "gemini" });
  assert.equal(bad.ok, false);
  const state = startupPublicState({ qaProvider: "claude", voiceSpeed: 1.2, startWithWindows: true }, "");
  assert.equal(state.qaProvider, "claude");
  assert.equal(startupPublicState({}, "").qaProvider, "grok");
});

test("the tray and settings form can switch the answer provider", () => {
  const tray = readFileSync(new URL("../src/main/tray.js", import.meta.url), "utf8");
  const main = readFileSync(new URL("../src/main/app-session.js", import.meta.url), "utf8");
  const form = readFileSync(new URL("../src/renderer/settings/index.html", import.meta.url), "utf8");
  assert.match(tray, /label: "Answer with"/);
  assert.match(tray, /label: "Grok"/);
  assert.match(tray, /label: "Claude"/);
  assert.match(main, /onQaProvider/);
  assert.match(main, /askModel/);
  assert.match(form, /name="qaProvider"/);
  assert.match(form, /value="grok"/);
  assert.match(form, /value="claude"/);
});

test("askModel sends Claude only when that provider is selected", async () => {
  const previousAnthropic = process.env.ANTHROPIC_API_KEY;
  const previousXai = process.env.XAI_API_KEY;
  const originalFetch = global.fetch;
  process.env.ANTHROPIC_API_KEY = "sk-ant-test";
  process.env.XAI_API_KEY = "xai-test-key";
  const calls = [];
  global.fetch = async (url, init) => {
    calls.push(String(url));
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
      settings: { ...mergeSettings({}).settings, tier: "fast", qaProvider: "grok" },
      webSearch: false,
    });
    assert.equal(grok.text, "Grok answered.");
    assert.equal(calls.some((url) => url.includes("api.x.ai/v1/responses")), true);
    assert.equal(calls.some((url) => url.includes("anthropic")), false);

    calls.length = 0;
    const claude = await askModel({
      question: "what is this",
      images: [],
      history: [],
      settings: { ...mergeSettings({ qaProvider: "claude" }).settings, tier: "fast", model: "claude-haiku-5-5" },
      webSearch: false,
    });
    assert.equal(claude.text, "Claude answered.");
    assert.equal(calls.some((url) => url.includes("anthropic")), true);
    assert.equal(calls.some((url) => url.includes("api.x.ai/v1/responses")), false);
  } finally {
    global.fetch = originalFetch;
    if (previousAnthropic == null) delete process.env.ANTHROPIC_API_KEY;
    else process.env.ANTHROPIC_API_KEY = previousAnthropic;
    if (previousXai == null) delete process.env.XAI_API_KEY;
    else process.env.XAI_API_KEY = previousXai;
  }
});
