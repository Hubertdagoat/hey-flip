import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { mergeSettings } from "../src/logic/settings.js";
import { localDateKey } from "../src/logic/cost.js";
import { createAnswerAssembler } from "../src/logic/answer-stream.js";
import { nextAskStep } from "../src/logic/claude-messages.js";
import {
  CLAUDE_FRIENDLY_ERROR,
  NEEDS_WEB_TOKEN,
  SEARCH_THEN_ANSWER,
  SEARCH_X_NAME,
  X_SEARCH_LINE,
  AFTER_X_ANSWER_LINE,
  AFTER_X_GATE_LINE,
  AFTER_X_WEB_LINE,
  assistantContentAfterSearchX,
  afterXAnswerRequest,
  afterXGateRequest,
  afterXWebRequest,
  createXSpeechGate,
  hopTimingLine,
  systemPromptFor,
  buildRequestBody,
  resolveSearchXTurn,
  spokenAskError,
  webAfterXLog,
  webSearchUnavailable,
  withoutWebSearch,
  xGateDecision,
  xSearchEnabled,
} from "../src/logic/claude-messages.js";
import {
  X_SEARCH_MODEL,
  X_SEARCH_URL,
  X_SEARCH_USED,
  asksForX,
  buildXSearchRequest,
  parseXSearchResponse,
  runXSearch,
  xSearchFromDate,
  xSearchLogLine,
} from "../src/logic/x-search.js";
import { searchX } from "../src/main/x-search.js";
import { askClaude } from "../src/main/claude.js";

const NOW = new Date("2026-12-16T02:00:00.000Z");

function sampleResponse({ status = "completed", text = "Confirmed. The NYT broke it.", extraUrls = 0 } = {}) {
  const annotations = [
    { type: "url_citation", url: "https://x.com/nytimes/status/1" },
    { type: "url_citation", url: "https://x.com/nytimes/status/1" },
    { type: "url_citation", url: "https://x.com/spectatorindex/status/2" },
  ];
  for (let i = 0; i < extraUrls; i += 1) {
    annotations.push({ type: "url_citation", url: `https://x.com/extra/status/${i}` });
  }
  return {
    status,
    output: [
      { type: "reasoning", content: [{ text: "hidden" }] },
      {
        type: "message",
        content: [
          { type: "output_text", text, annotations },
          { type: "output_text", text: " Spectator Index posted it." },
        ],
      },
    ],
    usage: {
      cost_in_usd_ticks: 360000000,
      server_side_tool_usage_details: { x_posts_fetched: 4 },
    },
  };
}

function okFetch(json, capture) {
  return async (url, init) => {
    if (capture) capture.push({ url, init, body: JSON.parse(init.body) });
    return { ok: true, status: 200, json: async () => json };
  };
}

test("search_x is absent without XAI_API_KEY and present for Fast and Hard with it", () => {
  const previous = process.env.XAI_API_KEY;
  try {
    delete process.env.XAI_API_KEY;
    assert.equal(xSearchEnabled(), false);
    for (const tier of ["fast", "hard"]) {
      const body = buildRequestBody({
        model: tier === "fast" ? "claude-haiku-5-5" : "claude-sonnet-5-5",
        maxTokens: 2048,
        history: [],
        question: "is this real",
        images: [],
        webSearch: true,
        xSearch: xSearchEnabled(),
        tier,
      });
      assert.equal(body.tools.some((tool) => tool.name === SEARCH_X_NAME), false);
      assert.equal(body.system.includes("Spectator Index"), false);
    }

    process.env.XAI_API_KEY = "xai-test-key";
    assert.equal(xSearchEnabled(), true);
    for (const tier of ["fast", "hard"]) {
      const body = buildRequestBody({
        model: tier === "fast" ? "claude-haiku-5-5" : "claude-sonnet-5-5",
        maxTokens: 2048,
        history: [],
        question: "is this real",
        images: [],
        webSearch: true,
        xSearch: true,
        tier,
      });
      const tool = body.tools.find((item) => item.name === SEARCH_X_NAME);
      assert.equal(body.tools[0].name, "web_search");
      assert.equal(tool.description.includes("Costs money"), false);
      assert.match(tool.description, /Twitter or X/);
      assert.deepEqual(tool.input_schema.required, ["query"]);
      assert.equal(tool.input_schema.properties.query.type, "string");
      assert.equal(body.system.includes(X_SEARCH_LINE), true);
      assert.match(body.system, /Don't say you're unsure when multiple big sources agree/);
    }
    const dropped = withoutWebSearch(buildRequestBody({
      model: "claude-haiku-5-5",
      maxTokens: 2048,
      history: [],
      question: "is this real",
      images: [],
      webSearch: true,
      xSearch: true,
      tier: "fast",
    }));
    assert.deepEqual(dropped.tools.map((tool) => tool.name), [SEARCH_X_NAME]);
  } finally {
    if (previous == null) delete process.env.XAI_API_KEY;
    else process.env.XAI_API_KEY = previous;
  }
});

test("the xAI request is grok-4.7, low effort, 1500 tokens, and the UTC date of now minus 12 hours", async () => {
  assert.equal(xSearchFromDate(NOW), "2026-12-15");
  assert.equal(xSearchFromDate(new Date("2026-12-16T13:00:00.000Z")), "2026-12-16");
  const sent = [];
  await runXSearch({
    query: "is the nyt story real",
    key: "xai-test-key",
    now: NOW,
    fetchImpl: okFetch(sampleResponse(), sent),
  });
  const body = sent[0].body;
  assert.equal(sent[0].url, X_SEARCH_URL);
  assert.equal(sent[0].init.method, "POST");
  assert.equal(sent[0].init.headers.Authorization, "Bearer xai-test-key");
  assert.equal(body.model, X_SEARCH_MODEL);
  assert.deepEqual(body.reasoning, { effort: "low" });
  assert.equal(body.max_output_tokens, 1500);
  assert.equal(body.tools.length, 1);
  assert.deepEqual(body.tools[0], { type: "x_search", from_date: "2026-12-15" });
  assert.deepEqual(body.input[1], { role: "user", content: "is the nyt story real" });
  assert.match(body.input[0].content, /Today is 2026-12-16T02:00:00.000Z/);
  assert.match(body.input[0].content, /Call x_search exactly ONCE with limit 4 and mode Top/);
  assert.match(body.input[0].content, /Reply in under 80 words: a 1-sentence verdict/);
  assert.match(body.input[0].content, /@handle \(followers if known\): short snippet - url/);
  assert.match(body.input[0].content, /return that parent tweet and its author and thread context/);
  assert.match(body.input[0].content, /do not drop the parent in favor of a generic news verdict/);
  assert.deepEqual(buildXSearchRequest("q", NOW).tools, body.tools);
});

test("a reply is parsed into text, deduped citations, cost, and posts", () => {
  const parsed = parseXSearchResponse(sampleResponse({ extraUrls: 6 }));
  assert.equal(parsed.text, "Confirmed. The NYT broke it. Spectator Index posted it.");
  assert.equal(parsed.citations.length, 6);
  assert.equal(parsed.citations[0], "https://x.com/nytimes/status/1");
  assert.equal(parsed.citations.filter((url) => url === parsed.citations[0]).length, 1);
  assert.equal(parsed.costUsd, 0.036);
  assert.equal(parsed.posts, 4);
  assert.equal(
    xSearchLogLine({ query: "is the nyt story real and also a much longer tail that must be cut off", ms: 8600, costUsd: parsed.costUsd, posts: parsed.posts, dayUsd: 0.536 }),
    'XSearch: "is the nyt story real and also a much longer tail that must " 8600 ms $0.0360 posts=4 day=$0.536',
  );
});

test("an incomplete xAI response still returns the text it has", async () => {
  const result = await runXSearch({
    query: "is this real",
    key: "xai-test-key",
    now: NOW,
    fetchImpl: okFetch(sampleResponse({ status: "incomplete", text: "Confirmed. Reuters had it." })),
  });
  assert.equal(result.ok, true);
  assert.equal(result.incomplete, true);
  assert.match(result.text, /Confirmed\. Reuters had it\./);
  assert.match(result.resultText, /Sources:\nhttps:\/\/x\.com\/nytimes\/status\/1/);
});

test("a second search_x in the same question does not call xAI", async () => {
  const message = {
    stop_reason: "tool_use",
    content: [
      { type: "tool_use", id: "toolu_1", name: "search_x", input: { query: "first" } },
      { type: "tool_use", id: "toolu_2", name: "search_x", input: { query: "second" } },
    ],
  };
  let calls = 0;
  const turn = await resolveSearchXTurn({
    message,
    messages: [{ role: "user", content: "is this real" }],
    search: async (query) => {
      calls += 1;
      assert.equal(query, "first");
      return { text: "Confirmed. The NYT broke it.", costUsd: 0.036 };
    },
  });
  assert.equal(calls, 1);
  assert.equal(turn.messages.at(-1).content[0].content, "Confirmed. The NYT broke it.");
  assert.equal(turn.messages.at(-1).content[1].is_error, true);
  assert.equal(turn.messages.at(-1).content[1].content, X_SEARCH_USED);
  let again = 0;
  const blocked = await resolveSearchXTurn({
    message: {
      stop_reason: "tool_use",
      content: [{ type: "tool_use", id: "toolu_3", name: "search_x", input: { query: "third" } }],
    },
    messages: turn.messages,
    alreadyUsed: true,
    search: async () => {
      again += 1;
      return { text: "nope", costUsd: 1 };
    },
  });
  assert.equal(again, 0);
  assert.equal(blocked.messages.at(-1).content[0].content, X_SEARCH_USED);
  assert.equal(blocked.costUsd, 0);
});

test("spend over half a dollar still calls xAI, and a new local date starts the total over", async () => {
  const today = localDateKey(new Date(2026, 11, 16, 0, 30));
  const yesterday = localDateKey(new Date(2026, 11, 15, 23, 0));
  assert.notEqual(today, yesterday);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "flip-xsearch-"));
  const spendPath = path.join(dir, "xsearch-spend.json");
  const now = new Date(2026, 11, 16, 1, 0, 0);
  fs.writeFileSync(spendPath, JSON.stringify({ date: localDateKey(now), spentUsd: 0.5 }));
  const previous = process.env.XAI_API_KEY;
  process.env.XAI_API_KEY = "xai-test-key";
  const logs = [];
  const original = console.log;
  console.log = (...args) => logs.push(args.join(" "));
  try {
    let fetched = 0;
    const over = await searchX({
      query: "is the nyt story real",
      now,
      spendPath,
      fetchImpl: okFetch(sampleResponse(), { push() { fetched += 1; } }),
    });
    assert.equal(fetched, 1);
    assert.equal(over.text.includes("daily limit"), false);
    assert.match(over.text, /Confirmed/);
    assert.equal(over.costUsd, 0.036);
    const saved = JSON.parse(fs.readFileSync(spendPath, "utf8"));
    assert.equal(saved.date, localDateKey(now));
    assert.equal(saved.spentUsd, 0.536);
    assert.match(logs.join("\n"), /XSearch: "is the nyt story real" \d+ ms \$0\.0360 posts=4 day=\$0\.536/);
    assert.equal(logs.some((line) => line.includes("xai-test-key") || line.includes("Bearer")), false);

    fs.writeFileSync(spendPath, JSON.stringify({ date: yesterday, spentUsd: 0.5 }));
    logs.length = 0;
    const fresh = await searchX({
      query: "is the nyt story real",
      now,
      spendPath,
      fetchImpl: okFetch(sampleResponse()),
    });
    assert.match(fresh.text, /Sources:/);
    assert.equal(fresh.costUsd, 0.036);
    const reset = JSON.parse(fs.readFileSync(spendPath, "utf8"));
    assert.equal(reset.date, localDateKey(now));
    assert.equal(reset.spentUsd, 0.036);
    assert.match(logs.join("\n"), /day=\$0\.036/);
    assert.equal(logs.some((line) => line.includes("xai-test-key") || line.includes("Bearer")), false);
  } finally {
    console.log = original;
    if (previous == null) delete process.env.XAI_API_KEY;
    else process.env.XAI_API_KEY = previous;
    fs.rmSync(dir, { recursive: true, force: true });
  }
  assert.equal(mergeSettings({}).settings.xSearch, undefined);
  assert.equal(mergeSettings({ xSearch: { dailyCapUsd: 1 } }).settings.xSearch, undefined);
});

test("an xAI error or timeout is a short error string and does not include the key", async () => {
  const http = await runXSearch({
    query: "nyt",
    key: "xai-secret",
    fetchImpl: async () => ({ ok: false, status: 503, json: async () => ({ error: "no" }) }),
  });
  assert.equal(http.ok, false);
  assert.equal(http.text, "X search failed: 503");

  const timed = await runXSearch({
    query: "nyt",
    key: "xai-secret",
    timeoutMs: 20,
    fetchImpl: (_url, init) => new Promise((_resolve, reject) => {
      init.signal.addEventListener("abort", () => {
        const error = new Error("The operation was aborted");
        error.name = "AbortError";
        reject(error);
      });
    }),
  });
  assert.equal(timed.text, "X search failed: timeout");

  const leaked = await runXSearch({
    query: "nyt",
    key: "xai-secret",
    fetchImpl: async () => {
      throw new Error("Bearer xai-secret rejected");
    },
  });
  assert.equal(leaked.text, "X search failed: error");
  assert.equal(leaked.text.includes("xai-secret"), false);
});

test("a search_x tool call sends the result back and the spoken answer continues", async () => {
  const assembler = createAnswerAssembler({ tools: true });
  assembler.push({
    type: "content_block_start",
    index: 0,
    content_block: { type: "tool_use", id: "toolu_stream", name: "search_x", input: {} },
  });
  assembler.push({
    type: "content_block_delta",
    index: 0,
    delta: { type: "input_json_delta", partial_json: "{\"query\":\"is the nyt story real\"}" },
  });
  assembler.push({ type: "message_delta", delta: { stop_reason: "tool_use" }, usage: { output_tokens: 4 } });
  const streamed = assembler.finish();
  assert.deepEqual(streamed.sentences, []);
  let streamedQuery = "";
  const planned = await resolveSearchXTurn({
    message: assembler.message(),
    messages: [{ role: "user", content: "is this real" }],
    search: async (query) => {
      streamedQuery = query;
      return { text: "Confirmed. The NYT broke it.\nSources:\nhttps://x.com/nytimes/status/1", costUsd: 0.036 };
    },
  });
  assert.equal(streamedQuery, "is the nyt story real");
  assert.equal(planned.messages.at(-1).content[0].type, "tool_result");
  assert.equal(planned.messages.at(-2).content[0].input.query, "is the nyt story real");
  assert.equal(planned.messages.at(-2).content[0].inputJson, undefined);

  const previousKey = process.env.XAI_API_KEY;
  const previousAnthropic = process.env.ANTHROPIC_API_KEY;
  const originalFetch = global.fetch;
  process.env.XAI_API_KEY = "xai-test-key";
  process.env.ANTHROPIC_API_KEY = "sk-ant-test";
  const calls = [];
  const spoken = [];
  global.fetch = async (url, init) => {
    const body = JSON.parse(init.body);
    calls.push({ url: String(url), body });
    if (String(url).includes("api.x.ai")) {
      return { ok: true, status: 200, json: async () => sampleResponse() };
    }
    const last = body.messages.at(-1);
    const continued = Array.isArray(last?.content) && last.content.some((block) => block.type === "tool_result");
    if (!continued) {
      const payload = {
        stop_reason: "tool_use",
        usage: { input_tokens: 12, output_tokens: 6 },
        content: [{
          type: "tool_use",
          id: "toolu_live",
          name: "search_x",
          input: { query: "is the nyt story real" },
        }],
      };
      const bytes = new TextEncoder().encode(JSON.stringify(payload));
      return {
        ok: true,
        status: 200,
        async text() { return JSON.stringify(payload); },
        body: { getReader: () => ({ async read() { return { done: true, value: bytes }; } }) },
      };
    }
    const events = [
      { type: "message_start", message: { usage: { input_tokens: 30, output_tokens: 1 } } },
      { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
      { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "The NYT broke it." } },
      { type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 8 } },
    ];
    const sse = events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join("");
    const bytes = new TextEncoder().encode(sse);
    return {
      ok: true,
      status: 200,
      async text() { return sse; },
      body: { getReader: () => ({ async read() { return { done: true, value: bytes }; } }) },
    };
  };
  try {
    const settings = {
      ...mergeSettings({}).settings,
      tier: "fast",
      model: "claude-haiku-5-5",
    };
    const result = await askClaude({
      question: "is this real",
      images: [],
      history: [],
      settings,
      webSearch: true,
      onUsage: () => ({ usd: 0.01 }),
      onSentence: (sentence) => spoken.push(sentence),
    });
    assert.equal(result.text, "The NYT broke it.");
    assert.deepEqual(spoken, ["The NYT broke it."]);
    assert.equal(calls.filter((call) => call.url.includes("api.x.ai")).length, 1);
    assert.equal(calls.filter((call) => call.url.includes("anthropic")).length, 2);
    const follow = calls[2] || calls.find((call) => call.body.messages?.some((message) => (
      Array.isArray(message.content) && message.content.some((block) => block.type === "tool_result")
    )));
    const toolResult = follow.body.messages.at(-1).content[0];
    assert.equal(toolResult.type, "tool_result");
    assert.equal(toolResult.tool_use_id, "toolu_live");
    assert.match(toolResult.content, /Confirmed\. The NYT broke it\./);
    assert.match(toolResult.content, /Sources:/);
    assert.equal(follow.body.tools, undefined);
    assert.match(follow.body.system, /web search is off/);
    assert.equal(JSON.stringify(follow.body).includes("web_search"), false);
    assert.ok(Math.abs(result.costUsd - 0.056) < 1e-9);
    const step = nextAskStep({ tier: "fast", text: result.text });
    assert.equal(step.action, "answer");
    assert.equal(step.text, "The NYT broke it.");
  } finally {
    global.fetch = originalFetch;
    if (previousKey == null) delete process.env.XAI_API_KEY;
    else process.env.XAI_API_KEY = previousKey;
    if (previousAnthropic == null) delete process.env.ANTHROPIC_API_KEY;
    else process.env.ANTHROPIC_API_KEY = previousAnthropic;
  }
});

test("a streamed web search plus search_x is sent back without assembler fields", async () => {
  const assembler = createAnswerAssembler({ tools: true });
  assembler.push({
    type: "content_block_start",
    index: 0,
    content_block: { type: "text", text: "" },
  });
  assembler.push({
    type: "content_block_delta",
    index: 0,
    delta: { type: "text_delta", text: "Let me check." },
  });
  assembler.push({
    type: "content_block_start",
    index: 1,
    content_block: { type: "server_tool_use", id: "srv_1", name: "web_search", input: {} },
  });
  assembler.push({
    type: "content_block_delta",
    index: 1,
    delta: { type: "input_json_delta", partial_json: "{\"query\":\"Jensen Huang NYT\"}" },
  });
  assembler.push({
    type: "content_block_start",
    index: 2,
    content_block: { type: "web_search_tool_result", tool_use_id: "srv_1", content: [{ type: "web_search_result", url: "https://example.com" }] },
  });
  assembler.push({
    type: "content_block_start",
    index: 3,
    content_block: { type: "tool_use", id: "toolu_x", name: "search_x", input: {} },
  });
  assembler.push({
    type: "content_block_delta",
    index: 3,
    delta: { type: "input_json_delta", partial_json: "{\"query\":\"Jensen Huang NYT\"}" },
  });
  assembler.push({ type: "message_delta", delta: { stop_reason: "tool_use" } });
  const assembled = assembler.message();
  assert.equal(assembled.content[1].text, "");
  assert.match(assembled.content[1].inputJson, /Jensen Huang NYT/);

  const turn = await resolveSearchXTurn({
    message: assembled,
    messages: [{ role: "user", content: "check this tweet" }],
    search: async (query) => {
      assert.equal(query, "Jensen Huang NYT");
      return { text: "Confirmed. The NYT broke it.", costUsd: 0.01 };
    },
  });
  const assistant = turn.messages.at(-2).content;
  const server = assistant.find((block) => block.type === "server_tool_use");
  assert.deepEqual(server, {
    type: "server_tool_use",
    id: "srv_1",
    name: "web_search",
    input: { query: "Jensen Huang NYT" },
  });
  const found = assistant.find((block) => block.type === "web_search_tool_result");
  assert.deepEqual(Object.keys(found).sort(), ["content", "tool_use_id", "type"]);
  assert.equal(found.tool_use_id, "srv_1");
  assert.equal(found.text, undefined);
  assert.equal(found.inputJson, undefined);
  const text = assistant.find((block) => block.type === "text");
  assert.equal(text.text, "Let me check.");
  assert.equal(text.inputJson, undefined);
  assert.deepEqual(text.citations, undefined);
  const toolResult = turn.messages.at(-1).content[0];
  assert.equal(toolResult.type, "tool_result");
  assert.equal(toolResult.tool_use_id, "toolu_x");
  assert.match(toolResult.content, /Confirmed/);
});

test("a validation 400 does not drop web search, and Flip does not speak it", async () => {
  const raw = "messages.1.content.1.server_tool_use.text: Extra inputs are not permitted";
  assert.equal(webSearchUnavailable(raw), false);
  assert.equal(webSearchUnavailable("tools are not permitted"), false);
  assert.equal(webSearchUnavailable("Web search is not available for this account"), true);
  assert.equal(webSearchUnavailable("web_search is disabled for this model"), true);
  assert.equal(webSearchUnavailable("The web search tool is unsupported"), true);
  assert.equal(
    spokenAskError(`Anthropic returned an error (400). ${raw}`),
    CLAUDE_FRIENDLY_ERROR,
  );
  assert.match(spokenAskError("Anthropic is rate-limiting requests. Wait a few seconds and try again."), /rate-limiting/);
  assert.match(spokenAskError("No API key yet. Copy .env.example to .env."), /API key/);

  const previous = process.env.ANTHROPIC_API_KEY;
  const originalFetch = global.fetch;
  process.env.ANTHROPIC_API_KEY = "sk-ant-test";
  let calls = 0;
  global.fetch = async () => {
    calls += 1;
    const body = JSON.stringify({ error: { message: raw } });
    return { ok: false, status: 400, async text() { return body; } };
  };
  try {
    const settings = { ...mergeSettings({}).settings, tier: "hard", model: "claude-sonnet-5-5" };
    await assert.rejects(
      () => askClaude({
        question: "check this tweet",
        images: [],
        history: [],
        settings,
        webSearch: true,
      }),
      (error) => {
        assert.equal(error.message, CLAUDE_FRIENDLY_ERROR);
        assert.equal(/400|Extra inputs|server_tool_use/.test(error.message), false);
        return true;
      },
    );
    assert.equal(calls, 1);
  } finally {
    global.fetch = originalFetch;
    if (previous == null) delete process.env.ANTHROPIC_API_KEY;
    else process.env.ANTHROPIC_API_KEY = previous;
  }
});

const ASKED_X = "hey fliphard can you search on twitter and tell me if people like santiago abascal";

test("an explicit X or Twitter question is detected, and a normal question is not", () => {
  const yes = [
    ASKED_X,
    "search on twitter",
    "check twitter",
    "search x",
    "check X",
    "what are people on X saying",
    "what's X saying about this",
    "search x if you need to",
    "look on x",
    "see on X",
    "X posts about the vote",
  ];
  for (const sample of yes) assert.equal(asksForX(sample), true, sample);
  const no = [
    "what color is the button",
    "play xbox",
    "the x-ray looks fine",
    "solve 2 x 4",
    "look at monitor x",
    "an extra example",
    "check this tweet",
  ];
  for (const sample of no) assert.equal(asksForX(sample), false, sample);
  assert.match(X_SEARCH_LINE, /never say you can't look it up/);
  assert.match(X_SEARCH_LINE, /what people are saying or posting on X/);
  assert.match(X_SEARCH_LINE, /web search for background, facts, news articles/);
  assert.match(X_SEARCH_LINE, /answer from the screenshot first/);
  assert.match(SEARCH_THEN_ANSWER, /answer from the screenshot first/);
  assert.match(SEARCH_THEN_ANSWER, /background, facts, news articles/);
  const fast = systemPromptFor("fast", { webSearch: true, xSearch: true });
  const hard = systemPromptFor("hard", { webSearch: true, xSearch: true });
  for (const prompt of [fast, hard]) {
    assert.match(prompt, /reactions, sentiment, and breaking chatter/);
    assert.match(prompt, /Accuracy is the top priority/);
    assert.match(prompt, /handing this off/);
    assert.equal(prompt.includes("whenever the user mentions Twitter or X"), false);
  }
  assert.equal(fast.includes("If web search is not available"), false);
  assert.match(fast, /\[\[ESCALATE\]\]/);
});


test("fast and hard offer both searches and do not call X before Claude", async () => {
  const previousKey = process.env.XAI_API_KEY;
  const previousAnthropic = process.env.ANTHROPIC_API_KEY;
  const originalFetch = global.fetch;
  process.env.XAI_API_KEY = "xai-test-key";
  process.env.ANTHROPIC_API_KEY = "sk-ant-test";
  const calls = [];
  function claudeAnswer() {
    const payload = {
      stop_reason: "end_turn",
      usage: { output_tokens: 8 },
      content: [{ type: "text", text: "People on X are split about him." }],
    };
    const bytes = new TextEncoder().encode(JSON.stringify(payload));
    return {
      ok: true,
      status: 200,
      async text() { return JSON.stringify(payload); },
      body: { getReader() { return { async read() { return { done: true, value: bytes }; } }; } },
    };
  }
  global.fetch = async (url, init) => {
    const body = JSON.parse(init.body);
    calls.push({ url: String(url), body });
    if (String(url).includes("api.x.ai")) {
      throw new Error("X was called before Claude chose it");
    }
    return claudeAnswer();
  };
  try {
    const base = mergeSettings({}).settings;
    const fast = { ...base, tier: "fast", model: "claude-haiku-5-5" };
    const answered = await askClaude({
      question: ASKED_X,
      images: [],
      history: [],
      settings: fast,
      webSearch: true,
      onUsage: () => ({ usd: 0 }),
    });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url.includes("anthropic"), true);
    assert.equal(calls[0].body.tool_choice, undefined);
    assert.deepEqual(calls[0].body.tools.map((tool) => tool.name), ["web_search", "search_x"]);
    assert.equal(calls[0].body.max_tokens, 2048);
    assert.equal(calls[0].body.thinking.type, "disabled");
    assert.equal(answered.text, "People on X are split about him.");
    calls.length = 0;
    await askClaude({
      question: "what color is the button",
      images: [],
      history: [],
      settings: fast,
      webSearch: true,
      onUsage: () => ({ usd: 0 }),
    });
    assert.equal(calls.some((call) => call.url.includes("api.x.ai")), false);
    assert.deepEqual(calls[0].body.tools.map((tool) => tool.name), ["web_search", "search_x"]);

    calls.length = 0;
    const hard = { ...base, tier: "hard", model: "claude-sonnet-5-5" };
    await askClaude({
      question: ASKED_X,
      images: [],
      history: [],
      settings: hard,
      webSearch: true,
      onUsage: () => ({ usd: 0 }),
    });
    assert.equal(calls.filter((call) => call.url.includes("api.x.ai")).length, 0);
    const request = calls[0].body;
    assert.equal(request.tool_choice, undefined);
    assert.deepEqual(request.thinking, { type: "between_tools" });
    assert.deepEqual(request.tools.map((tool) => tool.name), ["web_search", "search_x"]);
    assert.equal(request.tools[0].max_uses, base.webSearch.maxUses);
  } finally {
    global.fetch = originalFetch;
    if (previousKey == null) delete process.env.XAI_API_KEY;
    else process.env.XAI_API_KEY = previousKey;
    if (previousAnthropic == null) delete process.env.ANTHROPIC_API_KEY;
    else process.env.ANTHROPIC_API_KEY = previousAnthropic;
  }
});

function sseBody(events) {
  const sse = events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join("");
  const bytes = new TextEncoder().encode(sse);
  return {
    ok: true,
    status: 200,
    async text() { return sse; },
    body: { getReader() { return { async read() { return { done: true, value: bytes }; } }; } },
  };
}

function textEvents(text) {
  return [
    { type: "message_start", message: { usage: { input_tokens: 20, output_tokens: 1 } } },
    { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
    { type: "content_block_delta", index: 0, delta: { type: "text_delta", text } },
    { type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 8 } },
  ];
}

function toolUseResponse() {
  const payload = {
    stop_reason: "tool_use",
    usage: { input_tokens: 12, output_tokens: 6 },
    content: [{
      type: "tool_use",
      id: "toolu_gate",
      name: "search_x",
      input: { query: "is the nyt jensen huang story real" },
    }],
  };
  const bytes = new TextEncoder().encode(JSON.stringify(payload));
  return {
    ok: true,
    status: 200,
    async text() { return JSON.stringify(payload); },
    body: { getReader() { return { async read() { return { done: true, value: bytes }; } }; } },
  };
}

test("the X gate speaks the first real sentence before the message ends", () => {
  const spoken = [];
  const gate = createXSpeechGate((line) => spoken.push(line));
  gate.onSentence("Yes, it's authentic.");
  assert.deepEqual(spoken, ["Yes, it's authentic."]);
  gate.onSentence("Coinotag is repeating it.");
  assert.deepEqual(spoken, ["Yes, it's authentic.", "Coinotag is repeating it."]);
  assert.equal(gate.finish("Yes, it's authentic. Coinotag is repeating it."), "answer");
  assert.deepEqual(spoken, ["Yes, it's authentic.", "Coinotag is repeating it."]);

  const held = [];
  const marker = createXSpeechGate((line) => held.push(line));
  marker.onSentence("[[NEEDS");
  assert.deepEqual(held, []);
  marker.onSentence(" WEB]].");
  assert.deepEqual(held, []);
  assert.equal(marker.finish(`${NEEDS_WEB_TOKEN}.`), "web");
  assert.deepEqual(held, []);
});

test("a marker streamed before the answer never reaches speech", () => {
  assert.equal(xGateDecision(NEEDS_WEB_TOKEN), "web");
  assert.equal(xGateDecision(`${NEEDS_WEB_TOKEN}.`), "web");
  assert.equal(xGateDecision("Yes, it's authentic."), "answer");
  assert.equal(webAfterXLog({ run: true }), "Web after X: run (Claude said needed)");
  assert.equal(webAfterXLog({ run: false, ms: 840 }), "Web after X: skipped (840 ms since X result)");
  const spoken = [];
  let reset = 0;
  const gate = createXSpeechGate((line) => spoken.push(line), () => { reset += 1; });
  gate.onSentence("[[NEEDS WEB]].");
  assert.deepEqual(spoken, []);
  assert.equal(gate.finish(`${NEEDS_WEB_TOKEN}.`), "web");
  assert.deepEqual(spoken, []);
  assert.equal(reset, 0);
  const answer = [];
  const pass = createXSpeechGate((line) => answer.push(line));
  pass.onSentence("Yes, it's authentic.");
  assert.deepEqual(answer, ["Yes, it's authentic."]);
  assert.equal(pass.finish("Yes, it's authentic."), "answer");
  assert.deepEqual(answer, ["Yes, it's authentic."]);
});

function continued(body) {
  const last = body.messages.at(-1);
  return Array.isArray(last?.content) && last.content.some((block) => block.type === "tool_result");
}

test("an X result that is enough does not send web search", async () => {
  const previousKey = process.env.XAI_API_KEY;
  const previousAnthropic = process.env.ANTHROPIC_API_KEY;
  const originalFetch = global.fetch;
  const originalLog = console.log;
  process.env.XAI_API_KEY = "xai-test-key";
  process.env.ANTHROPIC_API_KEY = "sk-ant-test";
  const calls = [];
  const lines = [];
  const spoken = [];
  console.log = (...args) => { lines.push(args.join(" ")); };
  global.fetch = async (url, init) => {
    const body = JSON.parse(init.body);
    calls.push({ url: String(url), body });
    if (String(url).includes("api.x.ai")) {
      return { ok: true, status: 200, json: async () => sampleResponse() };
    }
    if (!continued(body)) return toolUseResponse();
    return sseBody(textEvents("Yes, it's authentic."));
  };
  try {
    const settings = { ...mergeSettings({}).settings, tier: "hard", model: "claude-sonnet-5-5" };
    const result = await askClaude({
      question: "is the nyt jensen huang story real, that's all I want to know",
      images: [],
      history: [],
      settings,
      webSearch: true,
      onUsage: () => ({ usd: 0.01 }),
      onSentence: (sentence) => spoken.push(sentence),
    });
    const anthropic = calls.filter((call) => call.url.includes("anthropic"));
    assert.equal(anthropic.length, 2);
    assert.deepEqual(anthropic[0].body.tools.map((tool) => tool.name), ["web_search", "search_x"]);
    assert.equal(anthropic[1].body.tools, undefined);
    assert.match(anthropic[1].body.system, /web search is off/);
    assert.equal(JSON.stringify(anthropic[1].body.messages).includes(NEEDS_WEB_TOKEN), false);
    assert.equal(result.text, "Yes, it's authentic.");
    assert.deepEqual(spoken, ["Yes, it's authentic."]);
    assert.equal(spoken.some((line) => line.includes("NEEDS_WEB")), false);
    assert.equal(result.text.includes("NEEDS_WEB"), false);
    assert.ok(lines.some((line) => /Web after X: skipped \(\d+ ms since X result\)/.test(line)));
  } finally {
    global.fetch = originalFetch;
    console.log = originalLog;
    if (previousKey == null) delete process.env.XAI_API_KEY;
    else process.env.XAI_API_KEY = previousKey;
    if (previousAnthropic == null) delete process.env.ANTHROPIC_API_KEY;
    else process.env.ANTHROPIC_API_KEY = previousAnthropic;
  }
});

test("an X result that is not enough runs web search, and the marker is not spoken", async () => {
  const previousKey = process.env.XAI_API_KEY;
  const previousAnthropic = process.env.ANTHROPIC_API_KEY;
  const originalFetch = global.fetch;
  const originalLog = console.log;
  process.env.XAI_API_KEY = "xai-test-key";
  process.env.ANTHROPIC_API_KEY = "sk-ant-test";
  const calls = [];
  const lines = [];
  const spoken = [];
  console.log = (...args) => { lines.push(args.join(" ")); };
  global.fetch = async (url, init) => {
    const body = JSON.parse(init.body);
    calls.push({ url: String(url), body });
    if (String(url).includes("api.x.ai")) {
      return { ok: true, status: 200, json: async () => sampleResponse() };
    }
    if (!continued(body)) return toolUseResponse();
    const names = (body.tools || []).map((tool) => tool.name);
    if (!names.includes("web_search")) return sseBody(textEvents(`${NEEDS_WEB_TOKEN}.`));
    const events = textEvents("The NYT story is real.");
    events.at(-1).usage.server_tool_use = { web_search_requests: 1 };
    return sseBody(events);
  };
  try {
    const settings = { ...mergeSettings({}).settings, tier: "fast", model: "claude-haiku-5-5" };
    const result = await askClaude({
      question: "is the nyt story real",
      images: [],
      history: [],
      settings,
      webSearch: true,
      onUsage: () => ({ usd: 0 }),
      onSentence: (sentence) => spoken.push(sentence),
    });
    const anthropic = calls.filter((call) => call.url.includes("anthropic"));
    assert.equal(anthropic.length, 3);
    assert.equal(anthropic[1].body.tools, undefined);
    assert.deepEqual(anthropic[2].body.tools.map((tool) => tool.name), ["web_search"]);
    assert.equal(anthropic[0].body.tools.find((tool) => tool.name === "web_search").max_uses, settings.webSearch.maxUses);
    assert.equal(anthropic[2].body.tools[0].max_uses, 1);
    assert.match(anthropic[2].body.system, /Use one web search if one is enough/);
    assert.ok(lines.some((line) => /Timing: first call \d+ ms, web searches 0/.test(line)));
    assert.ok(lines.some((line) => /Timing: post-X gate \d+ ms, web searches 0/.test(line)));
    assert.ok(lines.some((line) => /Timing: web after X \d+ ms, web searches 1/.test(line)));
    assert.equal(JSON.stringify(anthropic[2].body.messages).includes(NEEDS_WEB_TOKEN), false);
    assert.equal(result.text, "The NYT story is real.");
    assert.deepEqual(spoken, ["The NYT story is real."]);
    assert.equal(spoken.some((line) => line.includes("NEEDS_WEB")), false);
    assert.equal(result.text.includes(NEEDS_WEB_TOKEN), false);
    assert.ok(lines.some((line) => line.includes("Web after X: run (Claude said needed)")));
    const step = nextAskStep({ tier: "fast", text: result.text });
    assert.equal(step.action, "answer");
    assert.equal(step.text, "The NYT story is real.");
  } finally {
    global.fetch = originalFetch;
    console.log = originalLog;
    if (previousKey == null) delete process.env.XAI_API_KEY;
    else process.env.XAI_API_KEY = previousKey;
    if (previousAnthropic == null) delete process.env.ANTHROPIC_API_KEY;
    else process.env.ANTHROPIC_API_KEY = previousAnthropic;
  }
});

test("a needs-web marker falls back to an answer when web search is unavailable", async () => {
  const previousKey = process.env.XAI_API_KEY;
  const previousAnthropic = process.env.ANTHROPIC_API_KEY;
  const originalFetch = global.fetch;
  process.env.XAI_API_KEY = "xai-test-key";
  process.env.ANTHROPIC_API_KEY = "sk-ant-test";
  const calls = [];
  const spoken = [];
  global.fetch = async (url, init) => {
    const body = JSON.parse(init.body);
    calls.push({ url: String(url), body });
    if (String(url).includes("api.x.ai")) {
      return { ok: true, status: 200, json: async () => sampleResponse() };
    }
    if (!continued(body)) return toolUseResponse();
    const names = (body.tools || []).map((tool) => tool.name);
    if (names.includes("web_search")) {
      const raw = JSON.stringify({ error: { message: "Web search is not available for this account" } });
      return { ok: false, status: 400, async text() { return raw; } };
    }
    if (String(body.system || "").includes("Web search is not available")) {
      return sseBody(textEvents("Yes, it's authentic."));
    }
    return sseBody(textEvents(`${NEEDS_WEB_TOKEN}.`));
  };
  try {
    const settings = { ...mergeSettings({}).settings, tier: "hard", model: "claude-sonnet-5-5" };
    const result = await askClaude({
      question: "is the nyt story real",
      images: [],
      history: [],
      settings,
      webSearch: true,
      onUsage: () => ({ usd: 0 }),
      onSentence: (sentence) => spoken.push(sentence),
    });
    assert.equal(result.text, "Yes, it's authentic.");
    assert.deepEqual(spoken, ["Yes, it's authentic."]);
    assert.equal(spoken.some((line) => line.includes("NEEDS_WEB")), false);
    const anthropic = calls.filter((call) => call.url.includes("anthropic"));
    assert.ok(anthropic.some((call) => (call.body.tools || []).some((tool) => tool.name === "web_search")));
    assert.equal(result.text.includes(NEEDS_WEB_TOKEN), false);
  } finally {
    global.fetch = originalFetch;
    if (previousKey == null) delete process.env.XAI_API_KEY;
    else process.env.XAI_API_KEY = previousKey;
    if (previousAnthropic == null) delete process.env.ANTHROPIC_API_KEY;
    else process.env.ANTHROPIC_API_KEY = previousAnthropic;
  }
});

test("a question that does not call search_x still sends web search", async () => {
  const previousKey = process.env.XAI_API_KEY;
  const previousAnthropic = process.env.ANTHROPIC_API_KEY;
  const originalFetch = global.fetch;
  const originalLog = console.log;
  process.env.XAI_API_KEY = "xai-test-key";
  process.env.ANTHROPIC_API_KEY = "sk-ant-test";
  const calls = [];
  const lines = [];
  console.log = (...args) => { lines.push(args.join(" ")); };
  global.fetch = async (url, init) => {
    const body = JSON.parse(init.body);
    calls.push({ url: String(url), body });
    if (String(url).includes("api.x.ai")) throw new Error("X was called");
    return sseBody(textEvents("The button is blue."));
  };
  try {
    const settings = { ...mergeSettings({}).settings, tier: "fast", model: "claude-haiku-5-5" };
    const result = await askClaude({
      question: "what color is the button",
      images: [],
      history: [],
      settings,
      webSearch: true,
      onUsage: () => ({ usd: 0 }),
    });
    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0].body.tools.map((tool) => tool.name), ["web_search", "search_x"]);
    assert.equal(result.text, "The button is blue.");
    assert.equal(lines.some((line) => line.includes("Web after X:")), false);
  } finally {
    global.fetch = originalFetch;
    console.log = originalLog;
    if (previousKey == null) delete process.env.XAI_API_KEY;
    else process.env.XAI_API_KEY = previousKey;
    if (previousAnthropic == null) delete process.env.ANTHROPIC_API_KEY;
    else process.env.ANTHROPIC_API_KEY = previousAnthropic;
  }
});

function danglingServerUses(content) {
  const results = new Set(
    (content || []).filter((block) => block?.type === "web_search_tool_result").map((block) => block.tool_use_id),
  );
  return (content || []).filter((block) => block?.type === "server_tool_use" && !results.has(block.id));
}

test("an unfinished web search next to search_x is dropped, and a finished one stays", () => {
  const finished = {
    type: "web_search_tool_result",
    tool_use_id: "srv_done",
    content: [{ type: "web_search_result", url: "https://example.com" }],
  };
  const orders = [
    ["server", "client"],
    ["client", "server"],
  ];
  for (const order of orders) {
    const server = {
      type: "server_tool_use",
      id: "srvtoolu_01MgCrzajugLabbTv593wDBZ",
      name: "web_search",
      input: { query: "nyt" },
      text: "",
      inputJson: "{\"query\":\"nyt\"}",
    };
    const client = { type: "tool_use", id: "toolu_x", name: "search_x", input: { query: "nyt" } };
    const content = [
      { type: "thinking", thinking: "First.", signature: "sig-1", text: "", inputJson: "" },
      order[0] === "server" ? server : client,
      { type: "thinking", thinking: "Second.", signature: "sig-2" },
      order[1] === "server" ? server : client,
      { type: "thinking", thinking: "", text: "", inputJson: "" },
      { type: "server_tool_use", id: "srv_done", name: "web_search", input: { query: "done" } },
      finished,
      { type: "redacted_thinking", data: "hidden" },
    ];
    const replayed = assistantContentAfterSearchX(content);
    assert.equal(danglingServerUses(replayed).length, 0, order.join("-"));
    assert.equal(replayed.some((block) => block.id === "srvtoolu_01MgCrzajugLabbTv593wDBZ"), false);
    assert.equal(replayed.find((block) => block.id === "srv_done").input.query, "done");
    assert.equal(replayed.find((block) => block.tool_use_id === "srv_done").type, "web_search_tool_result");
    assert.deepEqual(
      replayed.filter((block) => block.type === "thinking").map((block) => block.signature),
      ["sig-1", "sig-2"],
    );
    assert.equal(replayed.some((block) => block.type === "thinking" && !block.signature), false);
    assert.equal(replayed.find((block) => block.type === "redacted_thinking").data, "hidden");
    assert.equal(replayed.some((block) => block.inputJson !== undefined || block.text !== undefined), false);
    const x = replayed.find((block) => block.type === "tool_use");
    assert.equal(x.id, "toolu_x");
    assert.deepEqual(x.input, { query: "nyt" });
  }
});

function jsonMessage(payload) {
  const bytes = new TextEncoder().encode(JSON.stringify(payload));
  return {
    ok: true,
    status: 200,
    async text() { return JSON.stringify(payload); },
    body: { getReader() { return { async read() { return { done: true, value: bytes }; } }; } },
  };
}

function mixedToolStop({ serverFirst, thinking }) {
  const server = {
    type: "server_tool_use",
    id: "srvtoolu_0145MeJQY7qJifXfPRfRZvtW",
    name: "web_search",
    input: { query: "nyt jensen huang" },
    text: "",
    inputJson: "{\"query\":\"nyt jensen huang\"}",
  };
  const client = {
    type: "tool_use",
    id: "toolu_x",
    name: "search_x",
    input: { query: "is the nyt story real" },
  };
  const content = [{ type: "text", text: "Checking." }];
  const tools = serverFirst ? [server, client] : [client, server];
  if (thinking) {
    content.push({ type: "thinking", thinking: "First.", signature: "sig-1" });
    content.push(tools[0]);
    content.push({ type: "thinking", thinking: "Second.", signature: "sig-2" });
    content.push(tools[1]);
  } else {
    content.push(...tools);
  }
  return {
    stop_reason: "tool_use",
    usage: { output_tokens: 8 },
    content,
  };
}

function assertSearchXContinuation(body, { web, thinking }) {
  const assistant = body.messages.at(-2);
  assert.equal(assistant.role, "assistant");
  assert.equal(danglingServerUses(assistant.content).length, 0);
  assert.equal(assistant.content.some((block) => block.type === "server_tool_use"), false);
  assert.equal(assistant.content.find((block) => block.type === "tool_use").name, "search_x");
  const result = body.messages.at(-1).content[0];
  assert.equal(result.type, "tool_result");
  assert.equal(result.tool_use_id, "toolu_x");
  const names = (body.tools || []).map((tool) => tool.name);
  assert.equal(names.includes("web_search"), web);
  assert.equal(names.includes("search_x"), false);
  if (thinking) {
    assert.deepEqual(
      assistant.content.filter((block) => block.type === "thinking").map((block) => block.signature),
      ["sig-1", "sig-2"],
    );
  } else {
    assert.equal(assistant.content.some((block) => block.type === "thinking"), false);
  }
  assert.equal(JSON.stringify(body.messages).includes("srvtoolu_"), false);
}

test("fast and hard continuations drop a dangling web search on every X follow-up", async () => {
  const previousKey = process.env.XAI_API_KEY;
  const previousAnthropic = process.env.ANTHROPIC_API_KEY;
  const originalFetch = global.fetch;
  process.env.XAI_API_KEY = "xai-test-key";
  process.env.ANTHROPIC_API_KEY = "sk-ant-test";
  const base = mergeSettings({}).settings;
  const cases = [];
  for (const tier of ["fast", "hard"]) {
    for (const phase of ["judge", "web", "fallback"]) {
      for (const serverFirst of [false, true]) cases.push({ tier, phase, serverFirst });
    }
  }
  try {
    for (const item of cases) {
      const calls = [];
      const spoken = [];
      global.fetch = async (url, init) => {
        const body = JSON.parse(init.body);
        calls.push({ url: String(url), body });
        if (String(url).includes("api.x.ai")) {
          return { ok: true, status: 200, json: async () => sampleResponse() };
        }
        if (!continued(body)) {
          return jsonMessage(mixedToolStop({
            serverFirst: item.serverFirst,
            thinking: item.tier === "hard",
          }));
        }
        const names = (body.tools || []).map((tool) => tool.name);
        if (item.phase === "judge") return sseBody(textEvents("Yes, it's authentic."));
        if (names.includes("web_search")) {
          if (item.phase === "fallback") {
            const raw = JSON.stringify({ error: { message: "Web search is not available for this account" } });
            return { ok: false, status: 400, async text() { return raw; } };
          }
          return sseBody(textEvents("The NYT story is real."));
        }
        if (String(body.system || "").includes("Web search is not available")) {
          return sseBody(textEvents("Yes, it's authentic."));
        }
        return sseBody(textEvents(`${NEEDS_WEB_TOKEN}.`));
      };
      const settings = item.tier === "hard"
        ? { ...base, tier: "hard", model: "claude-sonnet-5-5" }
        : { ...base, tier: "fast", model: "claude-haiku-5-5" };
      const result = await askClaude({
        question: "is the nyt story real",
        images: [],
        history: [],
        settings,
        webSearch: true,
        onUsage: () => ({ usd: 0 }),
        onSentence: (sentence) => spoken.push(sentence),
      });
      const label = `${item.tier} ${item.phase} ${item.serverFirst ? "server-first" : "client-first"}`;
      const anthropic = calls.filter((call) => call.url.includes("anthropic"));
      const followUps = anthropic.filter((call) => continued(call.body));
      assert.ok(followUps.length >= 1, label);
      const judge = followUps[0];
      assertSearchXContinuation(judge.body, { web: false, thinking: item.tier === "hard" });
      if (item.phase === "judge") {
        assert.equal(followUps.length, 1, label);
        assert.equal(result.text, "Yes, it's authentic.");
      } else {
        const web = followUps.find((call) => (call.body.tools || []).some((tool) => tool.name === "web_search"));
        assert.ok(web, label);
        assertSearchXContinuation(web.body, { web: true, thinking: item.tier === "hard" });
        if (item.phase === "fallback") {
          const fallback = followUps.find((call) => String(call.body.system || "").includes("Web search is not available"));
          assert.ok(fallback, label);
          assertSearchXContinuation(fallback.body, { web: false, thinking: item.tier === "hard" });
          assert.equal(result.text, "Yes, it's authentic.");
        } else {
          assert.equal(result.text, "The NYT story is real.");
        }
      }
      assert.equal(spoken.some((line) => line.includes("NEEDS")), false, label);
      assert.equal(result.text.includes(NEEDS_WEB_TOKEN), false, label);
    }
  } finally {
    global.fetch = originalFetch;
    if (previousKey == null) delete process.env.XAI_API_KEY;
    else process.env.XAI_API_KEY = previousKey;
    if (previousAnthropic == null) delete process.env.ANTHROPIC_API_KEY;
    else process.env.ANTHROPIC_API_KEY = previousAnthropic;
  }
});

test("hop timing names each step, and only the web rerun is capped at one search", () => {
  assert.equal(hopTimingLine({ phase: "", ms: 2603, searches: 0 }), "Timing: first call 2603 ms, web searches 0");
  assert.equal(hopTimingLine({ phase: "judge", ms: 674, searches: 0 }), "Timing: post-X gate 674 ms, web searches 0");
  assert.equal(hopTimingLine({ phase: "web", ms: 7562, searches: 2 }), "Timing: web after X 7562 ms, web searches 2");
  assert.equal(hopTimingLine({ phase: "fallback", ms: 400, searches: 0 }), "Timing: fallback 400 ms, web searches 0");
  const body = buildRequestBody({
    model: "claude-sonnet-5-5",
    maxTokens: 2048,
    history: [],
    question: "is this real",
    images: [],
    webSearch: true,
    xSearch: true,
    maxSearchUses: 3,
    tier: "hard",
    thinking: "between_tools",
  });
  assert.equal(body.tools.find((tool) => tool.name === "web_search").max_uses, 3);
  assert.equal(body.thinking.type, "between_tools");
  const gate = afterXGateRequest(body);
  assert.equal((gate.tools || []).some((tool) => tool.name === "web_search"), false);
  const web = afterXWebRequest(body);
  assert.equal(web.tools.find((tool) => tool.name === "web_search").max_uses, 1);
  assert.equal(web.thinking.type, "between_tools");
  assert.match(web.system, /Use one web search if one is enough/);
  const fallback = afterXAnswerRequest(body);
  assert.equal((fallback.tools || []).some((tool) => tool.name === "web_search"), false);
  for (const line of [AFTER_X_GATE_LINE, AFTER_X_WEB_LINE, AFTER_X_ANSWER_LINE]) {
    assert.match(line, /at most one or two sentences/);
    assert.equal(line.includes("3-5"), false);
  }
});
