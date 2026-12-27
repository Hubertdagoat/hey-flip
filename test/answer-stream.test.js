import test from "node:test";
import assert from "node:assert/strict";
import { createAskFlow } from "../src/logic/ask-flow.js";
import { mergeSettings } from "../src/logic/settings.js";
import {
  createAnswerAssembler,
  pushSse,
  speechPiecesSoFar,
} from "../src/logic/answer-stream.js";
import { capSpokenAnswer, prepareSpeechText, splitSentences } from "../src/logic/speech-text.js";
import { createXSpeechGate, stripCitationMarkup, stripEscalate } from "../src/logic/claude-messages.js";
import { warmElevenVoice } from "../src/logic/elevenlabs.js";

test("a complete sentence is ready before the reply finishes", () => {
  assert.deepEqual(speechPiecesSoFar("Hello there. How are"), ["Hello there."]);
  assert.deepEqual(speechPiecesSoFar("Hello there. How are you?"), ["Hello there.", "How are you?"]);
  assert.deepEqual(
    speechPiecesSoFar("Hello there. How are you?"),
    splitSentences("Hello there. How are you?"),
  );
});

test("a direct answer with tools on speaks its first sentence before the message ends", () => {
  const assembler = createAnswerAssembler({ tools: true });
  assembler.push({
    type: "content_block_start",
    index: 0,
    content_block: { type: "text", text: "" },
  });
  const first = assembler.push({
    type: "content_block_delta",
    index: 0,
    delta: { type: "text_delta", text: "Yes, it's authentic. " },
  });
  assert.deepEqual(first.sentences, []);
  const rest = assembler.push({
    type: "content_block_delta",
    index: 0,
    delta: { type: "text_delta", text: "Coinotag is repeating it" },
  });
  assert.deepEqual(rest.sentences, ["Yes, it's authentic."]);
  assembler.push({ type: "message_delta", delta: { stop_reason: "end_turn" } });
  const tail = assembler.finish();
  assert.deepEqual(tail.sentences, ["Coinotag is repeating it"]);
  assert.equal(tail.reset, false);
  const streamed = [...rest.sentences, ...tail.sentences];
  assert.deepEqual(streamed, splitSentences("Yes, it's authentic. Coinotag is repeating it"));
});

test("a one-sentence lead-in before a tool is never queued", () => {
  const assembler = createAnswerAssembler({ tools: true });
  const heard = [];
  function apply(step) {
    if (step.reset) heard.length = 0;
    heard.push(...step.sentences);
  }
  assembler.push({
    type: "content_block_start",
    index: 0,
    content_block: { type: "text", text: "" },
  });
  apply(assembler.push({
    type: "content_block_delta",
    index: 0,
    delta: { type: "text_delta", text: "Let me check. " },
  }));
  assert.deepEqual(heard, []);
  const tool = assembler.push({
    type: "content_block_start",
    index: 1,
    content_block: { type: "server_tool_use", name: "web_search" },
  });
  assert.equal(tool.reset, false);
  assert.deepEqual(tool.sentences, []);
  apply(tool);
  assert.deepEqual(heard, []);
  assembler.push({
    type: "content_block_start",
    index: 2,
    content_block: { type: "text", text: "" },
  });
  apply(assembler.push({
    type: "content_block_delta",
    index: 2,
    delta: { type: "text_delta", text: "The price is five dollars. More soon" },
  }));
  assembler.push({ type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 8 } });
  apply(assembler.finish());
  assert.deepEqual(heard, ["The price is five dollars.", "More soon"]);
  assert.equal(heard.includes("Let me check."), false);
  assert.deepEqual(heard, splitSentences("The price is five dollars. More soon"));
});

test("a lead-in between tools is still not queued", () => {
  const assembler = createAnswerAssembler({ tools: true });
  const heard = [];
  function apply(step) {
    if (step.reset) heard.length = 0;
    heard.push(...step.sentences);
  }
  assembler.push({
    type: "content_block_start",
    index: 0,
    content_block: { type: "text", text: "" },
  });
  apply(assembler.push({
    type: "content_block_delta",
    index: 0,
    delta: { type: "text_delta", text: "Let me check." },
  }));
  apply(assembler.push({
    type: "content_block_start",
    index: 1,
    content_block: { type: "server_tool_use", name: "web_search" },
  }));
  assembler.push({
    type: "content_block_start",
    index: 2,
    content_block: { type: "text", text: "" },
  });
  apply(assembler.push({
    type: "content_block_delta",
    index: 2,
    delta: { type: "text_delta", text: "Let me look that up." },
  }));
  assert.deepEqual(heard, []);
  apply(assembler.push({
    type: "content_block_start",
    index: 3,
    content_block: { type: "server_tool_use", name: "web_search" },
  }));
  assert.deepEqual(heard, []);
});

test("a cited multi-block answer queues sentence 1 before later blocks finish", () => {
  const assembler = createAnswerAssembler({ tools: true });
  assembler.push({
    type: "content_block_start",
    index: 0,
    content_block: { type: "text", text: "" },
  });
  const opening = assembler.push({
    type: "content_block_delta",
    index: 0,
    delta: { type: "text_delta", text: "Nvidia is up 4%." },
  });
  assert.deepEqual(opening.sentences, []);
  const released = assembler.push({
    type: "content_block_start",
    index: 1,
    content_block: { type: "text", text: "", citations: [{ url: "https://example.com" }] },
  });
  assert.deepEqual(released.sentences, ["Nvidia is up 4%."]);
  const second = assembler.push({
    type: "content_block_delta",
    index: 1,
    delta: { type: "text_delta", text: " Driven by earnings." },
  });
  assert.deepEqual(second.sentences, ["Driven by earnings."]);
  assembler.push({
    type: "content_block_start",
    index: 2,
    content_block: { type: "text", text: "" },
  });
  const held = assembler.push({
    type: "content_block_delta",
    index: 2,
    delta: { type: "text_delta", text: " Traders are calling it overdone" },
  });
  assert.deepEqual(held.sentences, []);
  assembler.push({ type: "message_delta", delta: { stop_reason: "end_turn" } });
  const tail = assembler.finish();
  assert.deepEqual(tail.sentences, ["Traders are calling it overdone"]);
  assert.deepEqual(
    [...released.sentences, ...second.sentences, ...tail.sentences],
    splitSentences("Nvidia is up 4%. Driven by earnings. Traders are calling it overdone"),
  );
});

test("a sentence that ends in a later cited block queues at that boundary", () => {
  const assembler = createAnswerAssembler({ tools: true });
  assembler.push({
    type: "content_block_start",
    index: 0,
    content_block: { type: "text", text: "" },
  });
  const opening = assembler.push({
    type: "content_block_delta",
    index: 0,
    delta: { type: "text_delta", text: "Nvidia is up 4" },
  });
  assert.deepEqual(opening.sentences, []);
  assembler.push({
    type: "content_block_start",
    index: 1,
    content_block: { type: "text", text: "", citations: [{ url: "https://example.com" }] },
  });
  const boundary = assembler.push({
    type: "content_block_delta",
    index: 1,
    delta: { type: "text_delta", text: "% today. " },
  });
  assert.deepEqual(boundary.sentences, ["Nvidia is up 4% today."]);
  assembler.push({
    type: "content_block_start",
    index: 2,
    content_block: { type: "text", text: "" },
  });
  const later = assembler.push({
    type: "content_block_delta",
    index: 2,
    delta: { type: "text_delta", text: "Traders are calling it overdone." },
  });
  assert.deepEqual(later.sentences, ["Traders are calling it overdone."]);
});

test("a fast answer with no tools still speaks the first sentence at its boundary", () => {
  const assembler = createAnswerAssembler({ tools: false });
  assembler.push({
    type: "content_block_start",
    index: 0,
    content_block: { type: "text", text: "" },
  });
  const first = assembler.push({
    type: "content_block_delta",
    index: 0,
    delta: { type: "text_delta", text: "Yes, it's authentic. " },
  });
  assert.deepEqual(first.sentences, ["Yes, it's authentic."]);
  const rest = assembler.push({
    type: "content_block_delta",
    index: 0,
    delta: { type: "text_delta", text: "Coinotag is repeating it" },
  });
  assert.deepEqual(rest.sentences, []);
  assembler.push({ type: "message_delta", delta: { stop_reason: "end_turn" } });
  const tail = assembler.finish();
  assert.deepEqual(tail.sentences, ["Coinotag is repeating it"]);
  assert.deepEqual(
    [...first.sentences, ...tail.sentences],
    splitSentences("Yes, it's authentic. Coinotag is repeating it"),
  );
});

test("a marker-only reply stays silent when the assembler emits it", () => {
  const assembler = createAnswerAssembler({ tools: true });
  const spoken = [];
  const gate = createXSpeechGate((line) => spoken.push(line));
  assembler.push({
    type: "content_block_start",
    index: 0,
    content_block: { type: "text", text: "" },
  });
  const step = assembler.push({
    type: "content_block_delta",
    index: 0,
    delta: { type: "text_delta", text: "[[NEEDS_WEB]]." },
  });
  for (const sentence of step.sentences) gate.onSentence(sentence);
  assert.deepEqual(spoken, []);
  assembler.push({ type: "message_delta", delta: { stop_reason: "end_turn" } });
  const tail = assembler.finish();
  for (const sentence of tail.sentences) gate.onSentence(sentence);
  assert.equal(gate.finish("[[NEEDS_WEB]]."), "web");
  assert.deepEqual(spoken, []);
});

test("a one-sentence direct answer is spoken when the message ends", () => {
  const assembler = createAnswerAssembler({ tools: true });
  assembler.push({
    type: "content_block_start",
    index: 0,
    content_block: { type: "text", text: "" },
  });
  const early = assembler.push({
    type: "content_block_delta",
    index: 0,
    delta: { type: "text_delta", text: "Yes, it's authentic." },
  });
  assert.deepEqual(early.sentences, []);
  assembler.push({ type: "message_delta", delta: { stop_reason: "end_turn" } });
  const tail = assembler.finish();
  assert.equal(tail.reset, false);
  assert.deepEqual(tail.sentences, ["Yes, it's authentic."]);
});

test("streamed sentences line up with the final spoken split", () => {
  const raw = "Yes, it's <cite>Amazon</cite> a good deal at $200. [[ESCALATE]] Then it fell.";
  const assembler = createAnswerAssembler({ tools: true });
  assembler.push({
    type: "content_block_start",
    index: 0,
    content_block: { type: "text", text: "" },
  });
  const mid = assembler.push({
    type: "content_block_delta",
    index: 0,
    delta: { type: "text_delta", text: "Yes, it's <cite>Amazon</cite> a good deal at $200. " },
  });
  const rest = assembler.push({
    type: "content_block_delta",
    index: 0,
    delta: { type: "text_delta", text: "[[ESCALATE]] Then it fell." },
  });
  assembler.push({ type: "message_delta", delta: { stop_reason: "end_turn" } });
  const tail = assembler.finish();
  const streamed = [...mid.sentences, ...rest.sentences, ...tail.sentences]
    .map((sentence) => stripEscalate(sentence).trim())
    .filter((sentence) => sentence && !/^[.!?]+$/.test(sentence));
  const finalText = capSpokenAnswer(prepareSpeechText(stripEscalate(stripCitationMarkup(raw))));
  const pieces = splitSentences(finalText);
  assert.deepEqual(streamed, pieces);
  assert.equal(pieces[0], "Yes, it's a good deal at $200.");
});

test("a pause after a held sentence does not speak it", () => {
  const assembler = createAnswerAssembler({ tools: true });
  assembler.push({
    type: "content_block_start",
    index: 0,
    content_block: { type: "text", text: "" },
  });
  const step = assembler.push({
    type: "content_block_delta",
    index: 0,
    delta: { type: "text_delta", text: "Yes, it's authentic." },
  });
  assert.deepEqual(step.sentences, []);
  assembler.push({ type: "message_delta", delta: { stop_reason: "pause_turn" } });
  const tail = assembler.finish();
  assert.equal(tail.reset, false);
  assert.deepEqual(tail.sentences, []);
});

test("sse frames become events and a pause does not speak", () => {
  const sse = { buf: "" };
  const raw = [
    'event: content_block_delta',
    'data: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"Hi."}}',
    "",
    "",
  ].join("\n");
  const events = pushSse(sse, raw);
  assert.equal(events.length, 1);
  assert.equal(events[0].delta.text, "Hi.");
  const assembler = createAnswerAssembler({ tools: false });
  assembler.push({
    type: "content_block_start",
    index: 0,
    content_block: { type: "text", text: "" },
  });
  const step = assembler.push(events[0]);
  assert.deepEqual(step.sentences, ["Hi."]);
  assembler.push({ type: "message_delta", delta: { stop_reason: "pause_turn" } });
  const tail = assembler.finish();
  assert.equal(tail.reset, true);
  assert.deepEqual(tail.sentences, []);
});

test("whisper is dispatched before the screenshot starts", async () => {
  const order = [];
  const settings = mergeSettings({ qaProvider: "claude" }).settings;
  const flow = createAskFlow({
    prepareCapture: () => {
      order.push("warm");
    },
    transcribe: async (_pcm, _rate, _settings, hooks) => {
      order.push("dispatch");
      hooks.onDispatched();
      order.push("transcribing");
      await new Promise((resolve) => setTimeout(resolve, 15));
      order.push("transcribed");
      return "what is on monitor 1";
    },
    capture: async () => {
      order.push("capture");
      return [{ monitor: 1, data: "late" }];
    },
    answer: async () => ({ text: "A window." }),
    speak: { async speak() {}, async stop() {} },
    loadContext: () => ({
      settings,
      numbered: [{ number: 1, display: { id: 1, bounds: { x: 0, y: 0, width: 800, height: 600 } } }],
      cursor: { x: 10, y: 10 },
    }),
    onState: () => {},
  });
  await flow.submit({ pcm: new Int16Array(8000).fill(1000), sampleRate: 16000, peakRms: 0.2 });
  assert.deepEqual(order.slice(0, 4), ["dispatch", "warm", "transcribing", "transcribed"]);
  assert.ok(order.includes("capture"));
});

test("a reset drops the queued preamble and the verdict is not spoken twice", async () => {
  const settings = mergeSettings({ qaProvider: "claude" }).settings;
  const heard = [];
  const logs = [];
  const flow = createAskFlow({
    log: (line) => logs.push(line),
    transcribe: async () => "is this real",
    capture: async (targets) => targets.map((item) => ({ monitor: item.number, data: "img" })),
    answer: async ({ onSentence, onSpeechReset }) => {
      onSentence("Let me check.");
      onSpeechReset();
      onSentence("Yes, it's authentic.");
      return { text: "Yes, it's authentic. More detail." };
    },
    speak: {
      async speak(text) { heard.push(`SAY:${text}`); },
      async stop() {},
      stream() {
        return {
          sentence(text) { heard.push(text); },
          async finish() { heard.push("FINISH"); },
          stop() { heard.push("STOP"); },
        };
      },
    },
    loadContext: () => ({
      settings,
      numbered: [{ number: 1, display: { id: 1, bounds: { x: 0, y: 0, width: 800, height: 600 } } }],
      cursor: { x: 10, y: 10 },
    }),
    onState: () => {},
  });
  await flow.submit({ pcm: new Int16Array(8000).fill(1000), sampleRate: 16000, peakRms: 0.2 });
  const stopAt = heard.indexOf("STOP");
  assert.ok(stopAt > heard.indexOf("Let me check."));
  const after = heard.slice(stopAt + 1);
  assert.equal(after.includes("Let me check."), false);
  assert.ok(after.includes("Yes, it's authentic."));
  assert.ok(after.includes("More detail."));
  assert.equal(after.some((line) => line.startsWith("SAY:")), false);
  assert.equal(logs.filter((line) => line.startsWith("Timing: first speech queued")).length, 2);
  assert.equal(logs.filter((line) => line.startsWith("Timing: full answer")).length, 1);
});

test("the first spoken sentence starts before Claude's promise resolves", async () => {
  const settings = mergeSettings({ qaProvider: "claude" }).settings;
  const states = [];
  const started = [];
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  const logs = [];
  const flow = createAskFlow({
    log: (line) => logs.push(line),
    transcribe: async () => "what is on this screen",
    capture: async (targets) => targets.map((item) => ({ monitor: item.number, data: "img" })),
    answer: async ({ onSentence }) => {
      onSentence("Hello there.");
      started.push("sentence");
      await gate;
      started.push("done");
      return { text: "Hello there. How are you?" };
    },
    speak: {
      async speak() {
        throw new Error("the full reply should not be spoken again");
      },
      stream() {
        const sentences = [];
        return {
          sentence(text) {
            sentences.push(text);
            started.push(text);
          },
          async finish() {
            started.push("finish");
          },
          stop() {},
        };
      },
    },
    loadContext: () => ({
      settings,
      numbered: [{ number: 1, display: { id: 1, bounds: { x: 0, y: 0, width: 800, height: 600 } } }],
      cursor: { x: 10, y: 10 },
    }),
    onState: (payload) => states.push(payload),
  });
  const pending = flow.submit({ pcm: new Int16Array(8000).fill(1000), sampleRate: 16000, peakRms: 0.2 });
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(started[0], "Hello there.");
  assert.equal(started.includes("done"), false);
  assert.equal(logs.some((line) => /^Timing: first speech queued \d+ ms after ask$/.test(line)), true);
  assert.equal(logs.some((line) => line.startsWith("Timing: full answer")), false);
  release();
  await pending;
  const full = logs.find((line) => line.startsWith("Timing: full answer"));
  assert.match(full, /^Timing: full answer \d+ ms after ask, saved \d+ ms$/);
  assert.equal(logs.filter((line) => line.startsWith("Timing: first speech queued")).length, 1);
  assert.equal(full.includes("what is on this screen"), false);
  assert.ok(started.includes("How are you?"));
  const talking = states.filter((item) => item.state === "talking");
  assert.equal(talking.length, 1);
  assert.equal(talking[0].text, "Hello there. How are you?");
});

test("a voice warm-up is one short request and does not keep the audio", async () => {
  const calls = [];
  const result = await warmElevenVoice({
    fetchImpl: async (url, init) => {
      calls.push({ url: String(url), body: JSON.parse(init.body), key: init.headers["xi-api-key"] });
      return { ok: true, status: 200, body: { cancel: async () => {} } };
    },
    key: "test-key-not-real",
    voiceId: "ZF6FPAbjXT4488VcRRnw",
    model: "eleven_flash_v2_5",
  });
  assert.equal(result.ok, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].body.text, "Hi.");
  assert.equal(calls[0].url.includes("test-key-not-real"), false);
  assert.match(calls[0].url, /ZF6FPAbjXT4488VcRRnw/);
});
