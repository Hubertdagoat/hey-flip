import test from "node:test";
import assert from "node:assert/strict";
import { mergeSettings } from "../src/logic/settings.js";
import {
  GROK_DEFAULT_MODEL,
  GROK_MISSING_KEY,
  GROK_RESPONSES_URL,
  buildGrokRequestBody,
  createGrokAssembler,
  extractGrokAnswer,
  grokCostUsd,
  grokExplainFailure,
  grokReasoningEffort,
  grokSearchCounts,
} from "../src/logic/grok-messages.js";
import { askGrok } from "../src/main/grok.js";
import { SYSTEM_PROMPT } from "../src/logic/claude-messages.js";

function fastSettings(extra = {}) {
  return { ...mergeSettings(extra).settings, tier: "fast" };
}

test("a Grok Fast request uses grok-4.3, effort none, and the Responses API shape", () => {
  const body = buildGrokRequestBody({
    settings: fastSettings(),
    question: "what is on this screen",
    images: [{ monitor: 1, mediaType: "image/jpeg", data: "abc123" }],
    history: [],
    webSearch: true,
    xSearch: true,
    now: new Date("2026-12-27T12:00:00Z"),
  });
  assert.equal(GROK_RESPONSES_URL, "https://api.x.ai/v1/responses");
  assert.equal(body.model, GROK_DEFAULT_MODEL);
  assert.deepEqual(body.reasoning, { effort: "none" });
  assert.equal(body.stream, true);
  assert.equal(body.store, false);
  assert.equal(body.max_output_tokens, 2048);
  assert.match(body.instructions, /Lead with the verdict/);
  assert.equal(body.instructions.includes(SYSTEM_PROMPT), true);
  assert.equal(body.input[0].role, "user");
  assert.equal(body.input[0].content[0].type, "input_image");
  assert.match(body.input[0].content[0].image_url, /^data:image\/jpeg;base64,abc123$/);
  assert.match(body.input[0].content[1].text, /monitor 1/);
  assert.deepEqual(body.tools.map((tool) => tool.type), ["web_search", "x_search"]);
  assert.equal(body.tools[1].from_date, "2026-12-27");
});

test("Grok reasoning follows the selected model", () => {
  assert.equal(grokReasoningEffort({ ...mergeSettings({}).settings, tier: "fast" }), "none");
  assert.equal(grokReasoningEffort({ ...mergeSettings({ grok: { model: "grok-4.3" } }).settings }), "none");
  assert.equal(grokReasoningEffort({ ...mergeSettings({ grok: { model: "grok-4.7" } }).settings }), "low");
  assert.equal(grokReasoningEffort({ ...mergeSettings({ grok: { model: "grok-4.5" } }).settings }), "low");
  assert.equal(grokReasoningEffort({ ...mergeSettings({ grok: { model: "grok-4.6" } }).settings }), "low");
  assert.equal(grokReasoningEffort({ ...mergeSettings({ grok: { model: "grok-4.20-0309-reasoning" } }).settings }), "low");
  assert.equal(grokReasoningEffort({ ...mergeSettings({ grok: { model: "grok-4.20-0309-non-reasoning" } }).settings }), null);
  const omitted = buildGrokRequestBody({
    settings: { ...mergeSettings({ grok: { model: "grok-4.20-0309-non-reasoning" } }).settings, tier: "fast" },
    question: "hello",
    images: [],
    history: [],
    webSearch: false,
    xSearch: false,
  });
  assert.equal(omitted.model, "grok-4.20-0309-non-reasoning");
  assert.equal("reasoning" in omitted, false);
});

test("follow-up history keeps the first screenshot and the prior answer", () => {
  const body = buildGrokRequestBody({
    settings: fastSettings(),
    question: "and the price?",
    images: [],
    history: [{
      question: "what is this",
      answer: "A red mug.",
      image: { monitor: 2, mediaType: "image/jpeg", data: "shot" },
    }],
    webSearch: false,
    xSearch: false,
  });
  assert.equal(body.input.length, 3);
  assert.equal(body.input[0].content[0].type, "input_image");
  assert.equal(body.input[1].content, "A red mug.");
  assert.equal(body.input[2].content, "and the price?");
  assert.equal(body.tools, undefined);
});

test("Grok responses drop search bookkeeping and keep the spoken answer", () => {
  const extracted = extractGrokAnswer({
    output: [
      { type: "web_search_call", status: "completed" },
      {
        type: "message",
        content: [{
          type: "output_text",
          text: "It is $12. <cite>shop</cite>",
          annotations: [{ type: "url_citation", title: "Shop", url: "https://example.com/mug" }],
        }],
      },
    ],
  });
  assert.equal(extracted.text, "It is $12.");
  assert.equal(extracted.sources[0].url, "https://example.com/mug");
  assert.deepEqual(grokSearchCounts({
    output: [{ type: "web_search_call" }, { type: "x_search_call" }, { type: "message" }],
  }), { web: 1, x: 1, total: 2 });
  assert.equal(grokCostUsd({ cost_in_usd_ticks: 250000000 }), 0.025);
  assert.match(grokExplainFailure(401), /xAI rejected the API key/);
});

test("the Grok stream speaks a finished sentence and resets when a search starts", () => {
  const assembler = createGrokAssembler({ tools: true });
  const first = assembler.push({ type: "response.output_text.delta", delta: "Let me check. " });
  assert.deepEqual(first.sentences, []);
  const search = assembler.push({ type: "response.x_search_call.in_progress" });
  assert.equal(search.search, "x");
  assert.equal(search.reset, false);
  const spoken = [];
  spoken.push(...assembler.push({ type: "response.output_text.delta", delta: "The NYT broke it. Traders sold off." }).sentences);
  const done = assembler.finish({
    output: [
      { type: "x_search_call" },
      { type: "message", content: [{ type: "output_text", text: "The NYT broke it. Traders sold off." }] },
    ],
  });
  spoken.push(...done.sentences);
  assert.deepEqual(spoken, ["The NYT broke it.", "Traders sold off."]);
});

test("askGrok posts to the Responses API and refuses a missing key", async () => {
  const previous = process.env.XAI_API_KEY;
  const originalFetch = global.fetch;
  delete process.env.XAI_API_KEY;
  await assert.rejects(
    () => askGrok({
      question: "hello",
      images: [],
      history: [],
      settings: fastSettings(),
      webSearch: false,
    }),
    (error) => error.message === GROK_MISSING_KEY,
  );

  process.env.XAI_API_KEY = "xai-test-key";
  const calls = [];
  const spoken = [];
  global.fetch = async (url, init) => {
    calls.push({ url: String(url), headers: init.headers, body: JSON.parse(init.body) });
    const events = [
      { type: "response.created", response: { id: "resp_1", status: "in_progress" } },
      { type: "response.output_text.delta", delta: "Yes, that works. " },
      { type: "response.output_text.delta", delta: "The cable is seated." },
      {
        type: "response.completed",
        response: {
          status: "completed",
          usage: { input_tokens: 20, output_tokens: 8, cost_in_usd_ticks: 40000000 },
          output: [{ type: "message", content: [{ type: "output_text", text: "Yes, that works. The cable is seated." }] }],
        },
      },
    ];
    const sse = events.map((event) => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join("");
    const bytes = new TextEncoder().encode(sse);
    let sent = false;
    return {
      ok: true,
      status: 200,
      async text() { return sse; },
      body: {
        getReader: () => ({
          async read() {
            if (sent) return { done: true, value: undefined };
            sent = true;
            return { done: false, value: bytes };
          },
        }),
      },
    };
  };
  try {
    let billed = 0;
    const result = await askGrok({
      question: "is the cable in",
      images: [{ monitor: 1, data: "img" }],
      history: [],
      settings: fastSettings(),
      webSearch: false,
      onUsage: (_usage, _model, extra) => {
        billed = extra.costUsd;
      },
      onSentence: (sentence) => spoken.push(sentence),
    });
    assert.equal(calls[0].url, "https://api.x.ai/v1/responses");
    assert.equal(calls[0].headers.authorization, "Bearer xai-test-key");
    assert.equal(calls[0].body.model, "grok-4.3");
    assert.deepEqual(calls[0].body.reasoning, { effort: "none" });
    assert.equal(JSON.stringify(calls[0]).includes("xai-test-key"), true);
    assert.equal(result.text, "Yes, that works. The cable is seated.");
    assert.deepEqual(spoken, ["Yes, that works.", "The cable is seated."]);
    assert.equal(billed, 0.004);
  } finally {
    global.fetch = originalFetch;
    if (previous == null) delete process.env.XAI_API_KEY;
    else process.env.XAI_API_KEY = previous;
  }
});

test("askGrok turns an xAI auth failure into a short spoken error", async () => {
  const previous = process.env.XAI_API_KEY;
  const originalFetch = global.fetch;
  process.env.XAI_API_KEY = "xai-bad";
  global.fetch = async () => ({
    ok: false,
    status: 401,
    async text() { return JSON.stringify({ error: { message: "invalid api key xai-bad" } }); },
  });
  try {
    await assert.rejects(
      () => askGrok({
        question: "hello",
        images: [],
        history: [],
        settings: fastSettings(),
        webSearch: false,
      }),
      (error) => /xAI rejected the API key/.test(error.message) && !error.message.includes("xai-bad"),
    );
  } finally {
    global.fetch = originalFetch;
    if (previous == null) delete process.env.XAI_API_KEY;
    else process.env.XAI_API_KEY = previous;
  }
});
