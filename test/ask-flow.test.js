import test from "node:test";
import assert from "node:assert/strict";
import { createAskFlow, shouldTranscribe } from "../src/logic/ask-flow.js";
import { CHECKING_X, CLAUDE_FRIENDLY_ERROR, askBubbleLabel, buildRequestBody } from "../src/logic/claude-messages.js";
import { mergeSettings } from "../src/logic/settings.js";

function monitors() {
  return [0, 1920, 3840].map((x, index) => ({
    number: index + 1,
    display: { id: index + 1, bounds: { x, y: 0, width: 1920, height: 1080 } },
  }));
}

function harness(overrides = {}) {
  const { tier, autoRoute, ...flowOverrides } = overrides;
  const states = [];
  const spoken = [];
  const captured = [];
  let hid = 0;
  const settings = mergeSettings({ qaProvider: "claude" }).settings;
  const flow = createAskFlow({
    transcribe: async () => "what is on this screen",
    capture: async (targets) => {
      captured.push(targets.map((item) => item.number));
      return targets.map((item) => ({ monitor: item.number, data: `img-${item.number}` }));
    },
    answer: async ({ question, webSearch, history }) => ({
      text: `answer:${question}`,
      sources: [],
      webSearch,
      history,
    }),
    speak: {
      async speak(text) {
        spoken.push(text);
      },
      async stop() {},
    },
    loadContext: () => ({
      settings: autoRoute ? { ...settings, autoRoute: true } : settings,
      numbered: monitors(),
      cursor: { x: 2000, y: 20 },
      ...(tier ? { tier } : {}),
      ...(autoRoute ? { autoRoute: true } : {}),
    }),
    onState: (payload) => states.push(payload),
    hideCharacter: async (work) => {
      hid += 1;
      return work();
    },
    ...flowOverrides,
  });
  return { flow, states, spoken, captured, settings, hid: () => hid };
}

const pcm = new Int16Array(8000).fill(1000);

test("a wake ask auto-routes a screen question to fast and a web question to hard", async () => {
  const seen = [];
  const logs = [];
  const screen = harness({
    autoRoute: true,
    log: (line) => logs.push(line),
    transcribe: async () => "what does this error say",
    answer: async (input) => {
      seen.push({ tier: input.settings.tier, webSearch: input.webSearch });
      return { text: "It says access denied." };
    },
  });
  await screen.flow.submit({ pcm, sampleRate: 16000, peakRms: 0.2 });
  assert.equal(seen[0].tier, "fast");
  assert.ok(logs.includes("Ask: auto-route fast (screen)."));

  const webSeen = [];
  const webLogs = [];
  const web = harness({
    autoRoute: true,
    log: (line) => webLogs.push(line),
    transcribe: async () => "what's the weather today",
    answer: async (input) => {
      webSeen.push({ tier: input.settings.tier, webSearch: input.webSearch });
      return { text: "It's sunny." };
    },
  });
  await web.flow.submit({ pcm, sampleRate: 16000, peakRms: 0.2 });
  assert.equal(webSeen[0].tier, "hard");
  assert.equal(webSeen[0].webSearch, true);
  assert.ok(webLogs.includes("Ask: auto-route hard (fresh)."));
});

test("a show question goes straight to hard, and needs-web escalates", async () => {
  const seen = [];
  const logs = [];
  const show = harness({
    tier: "fast",
    log: (line) => logs.push(line),
    transcribe: async () => "On Monitor 1, what TV show is this and what episode",
    answer: async (input) => {
      seen.push({ tier: input.settings.tier, webSearch: input.webSearch, maxTokens: input.settings.models.maxTokens.fast });
      return { text: "It's the pilot." };
    },
  });
  await show.flow.submit({ pcm, sampleRate: 16000, peakRms: 0.2 });
  assert.equal(seen[0].tier, "hard");
  assert.equal(seen[0].webSearch, true);
  assert.ok(logs.some((line) => line.startsWith("Ask: raw transcript: On Monitor 1")));
  assert.ok(logs.includes("Ask: mode hard (question needs web)."));

  const escalated = [];
  const token = harness({
    tier: "fast",
    transcribe: async () => "what does this error say",
    answer: async (input) => {
      escalated.push({ tier: input.settings.tier, webSearch: input.webSearch });
      if (input.settings.tier === "fast") return { text: "[[NEEDS_WEB]]" };
      return { text: "It is a known crash." };
    },
  });
  await token.flow.submit({ pcm, sampleRate: 16000, peakRms: 0.2 });
  assert.deepEqual(escalated, [
    { tier: "fast", webSearch: true },
    { tier: "hard", webSearch: true },
  ]);
});

test("a fast answer that mentions a lookup is kept, and only the token asks hard", async () => {
  const seen = [];
  const logs = [];
  const refusal = "I can see a TikTok from The Founders Vision about Dave Portnoy, but the video itself and its comments don't give the full story. Details of his split and the ex-wife claims would need a web lookup to verify, so I can't give you a reliable summary from the screen alone.";
  const flow = harness({
    tier: "fast",
    log: (line) => logs.push(line),
    transcribe: async () => "what color is the button",
    answer: async (input) => {
      seen.push({ tier: input.settings.tier, webSearch: input.webSearch });
      return { text: refusal };
    },
  });
  await flow.flow.submit({ pcm, sampleRate: 16000, peakRms: 0.2 });
  assert.deepEqual(seen, [{ tier: "fast", webSearch: true }]);
  assert.equal(logs.some((line) => line.startsWith("Escalated to Hard")), false);
  assert.equal(flow.spoken.at(-1), refusal);

  const escalated = [];
  const token = harness({
    tier: "fast",
    log: (line) => escalated.push(line),
    transcribe: async () => "who won last night",
    answer: async (input) => {
      if (input.settings.tier === "fast") return { text: "[[NEEDS_WEB]]" };
      return { text: "The home team won." };
    },
  });
  await token.flow.submit({ pcm, sampleRate: 16000, peakRms: 0.2 });
  assert.ok(escalated.includes("Escalated to Hard: needs web"));
  assert.equal(token.spoken.at(-1), "The home team won.");
  assert.equal(token.spoken.some((line) => line.includes("NEEDS_WEB")), false);
});

test("a filler wake question is not sent to Claude", async () => {
  let calls = 0;
  const thin = harness({
    transcribe: async () => "like",
    answer: async () => {
      calls += 1;
      return { text: "no" };
    },
  });
  const kept = await thin.flow.submit({
    pcm,
    sampleRate: 16000,
    peakRms: 0.2,
    reviewTranscript: () => ({ action: "keep" }),
  });
  assert.equal(kept.action, "keep");
  assert.equal(calls, 0);
  assert.equal(thin.captured.length, 0);

  let question = "";
  const real = harness({
    transcribe: async () => "hard can you tell me",
    answer: async (input) => {
      question = input.question;
      return { text: "Yes." };
    },
  });
  const sent = await real.flow.submit({
    pcm,
    sampleRate: 16000,
    peakRms: 0.2,
    reviewTranscript: (text) => ({ action: "ask", question: text.replace(/^hard\s+/i, "") }),
  });
  assert.equal(sent?.action, "ask");
  assert.equal(question, "can you tell me");
});

test("a couple of seconds is transcribed even when the mic peak is quiet", () => {
  assert.equal(shouldTranscribe({ sampleCount: 39595, sampleRate: 16000 }), true);
  assert.equal(shouldTranscribe({ sampleCount: 1600, sampleRate: 16000 }), false);
});

test("silence never calls the speech model", async () => {
  let called = false;
  const { flow, states, spoken } = harness({
    transcribe: async () => {
      called = true;
      return "nope";
    },
  });
  await flow.submit({ pcm: new Int16Array(1600), sampleRate: 16000, peakRms: 0.001 });
  assert.equal(called, false);
  assert.equal(spoken.length, 0);
  assert.equal(states.at(-1).text, "Didn't catch that");
  assert.equal(states.at(-1).autoHideMs, 3000);
});

test("a non-speech tag is not sent to Claude", async () => {
  let asked = false;
  const { flow, states } = harness({
    transcribe: async () => "(keyboard clicking)",
    answer: async () => {
      asked = true;
      return { text: "no", sources: [] };
    },
  });
  await flow.submit({ pcm, sampleRate: 16000, peakRms: 0.2, reason: "manual" });
  assert.equal(asked, false);
  assert.equal(states.at(-1).text, "Didn't catch that");
  assert.equal(states.at(-1).autoHideMs, 3000);
});

test("near-silent audio and a Whisper silence hallucination are not questions", async () => {
  let called = false;
  const quiet = harness({
    transcribe: async () => {
      called = true;
      return "Thank you.";
    },
  });
  const spoken = new Int16Array(39595);
  await quiet.flow.submit({ pcm: spoken, sampleRate: 16000, peakRms: 0.0019, reason: "manual" });
  assert.equal(called, false);
  assert.equal(quiet.states.at(-1).state, "idle");
  assert.equal(quiet.states.at(-1).text, "");

  const hallucinated = harness({
    transcribe: async () => "Thanks for watching.",
  });
  await hallucinated.flow.submit({ pcm: spoken, sampleRate: 16000, peakRms: 0.2, reason: "vad" });
  assert.equal(hallucinated.spoken.length, 0);
  assert.equal(hallucinated.states.at(-1).text, "");

  const you = harness({ transcribe: async () => "You." });
  await you.flow.submit({ pcm: spoken, sampleRate: 16000, peakRms: 0.2, reason: "vad" });
  assert.equal(you.states.at(-1).text, "");
  const none = harness();
  await none.flow.submit({ pcm: spoken, sampleRate: 16000, peakRms: 0.2, reason: "nospeech" });
  assert.equal(none.states.at(-1).text, "");
});

test("a question screenshot leaves Flip on screen", async () => {
  let hid = 0;
  const { flow, captured } = harness({
    hideCharacter: async (work) => {
      hid += 1;
      return work();
    },
  });
  await flow.submit({ pcm, sampleRate: 16000, peakRms: 0.1 });
  assert.equal(hid, 0);
  assert.equal(captured.length, 1);
});

test("no monitor name captures the screen under the cursor", async () => {
  const logs = [];
  const { flow, captured, spoken } = harness({ log: (line) => logs.push(line) });
  await flow.submit({ pcm, sampleRate: 16000, peakRms: 0.1 });
  assert.deepEqual(captured, [[1]]);
  assert.ok(logs.includes("Ask: mouse is on skipped monitor 2, using monitor 1."));
  assert.equal(spoken.at(-1), "answer:what is on this screen");
});

test("monitor 2 is the only capture, and web search follows the words", async () => {
  const seen = [];
  const { flow, captured, states } = harness({
    tier: "fast",
    transcribe: async () => "is this tweet real on monitor 2",
    answer: async (input) => {
      seen.push(input.webSearch);
      return { text: "yes", sources: [{ title: "Example", url: "https://example.com" }] };
    },
  });
  await flow.submit({ pcm, sampleRate: 16000, peakRms: 0.1 });
  assert.deepEqual(captured, [[2]]);
  assert.deepEqual(seen, [true]);
  assert.equal(states.at(-1).sources, undefined);
  assert.equal(states.at(-1).text, "yes");

  const local = [];
  const second = harness({
    tier: "fast",
    transcribe: async () => "what does this error say",
    answer: async (input) => {
      local.push(input.webSearch);
      return { text: "a missing semicolon", sources: [] };
    },
  });
  await second.flow.submit({ pcm, sampleRate: 16000, peakRms: 0.1 });
  assert.deepEqual(local, [true]);
});

test("hard always searches, and escalating fast turns search on", async () => {
  const hardSeen = [];
  const hard = harness({
    tier: "hard",
    transcribe: async () => "what color is the button",
    answer: async (input) => {
      hardSeen.push({ tier: input.settings.tier, webSearch: input.webSearch, searchesUsed: 0 });
      return { text: "Blue.", searchesUsed: 0 };
    },
  });
  await hard.flow.submit({ pcm, sampleRate: 16000, peakRms: 0.1 });
  assert.deepEqual(hardSeen, [{ tier: "hard", webSearch: true, searchesUsed: 0 }]);

  const seen = [];
  let calls = 0;
  const fast = harness({
    tier: "fast",
    transcribe: async () => "what color is the button",
    answer: async (input) => {
      calls += 1;
      seen.push({ tier: input.settings.tier, webSearch: input.webSearch });
      if (calls === 1) return { text: "[[ESCALATE]]", searchesUsed: 0 };
      return { text: "It is blue.", searchesUsed: 1 };
    },
  });
  await fast.flow.submit({ pcm, sampleRate: 16000, peakRms: 0.1 });
  assert.deepEqual(seen, [
    { tier: "fast", webSearch: true },
    { tier: "hard", webSearch: true },
  ]);
  assert.equal(fast.spoken.at(-1), "It is blue.");
});

function requestMessages(input) {
  return buildRequestBody({
    model: "claude-haiku-5-5",
    maxTokens: 200,
    history: input.history,
    question: input.question,
    images: input.images,
    webSearch: false,
    tier: "fast",
  }).messages;
}

function imageMessage(monitor, data, question) {
  return {
    role: "user",
    content: [
      {
        type: "image",
        source: { type: "base64", media_type: "image/jpeg", data },
      },
      { type: "text", text: `The attached screenshot is monitor ${monitor}.\n\n${question}` },
    ],
  };
}

function textMessage(role, text) {
  return { role, content: text };
}

test("follow-ups 1, 2, 3, and 5 send the anchor, the previous turn, and one screenshot", async () => {
  const lines = [
    "look at monitor 3",
    "is the stand included",
    "what about the color",
    "how tall is it",
    "what is the weight",
    "does it have a warranty",
  ];
  let heard = 0;
  const seen = [];
  const logs = [];
  const { flow, captured, states } = harness({
    log: (line) => logs.push(line),
    transcribe: async () => lines[heard++],
    answer: async (input) => {
      const turn = seen.length + 1;
      seen.push(requestMessages(input));
      if (turn === lines.length) {
        return { text: "Answer 6. Sources: Amazon https://example.com/deal" };
      }
      return { text: `Answer ${turn}` };
    },
  });
  await flow.submit({ pcm, sampleRate: 16000, peakRms: 0.1 });
  for (let follow = 0; follow < 5; follow += 1) {
    flow.start({ followUp: true });
    await flow.submit({ pcm, sampleRate: 16000, peakRms: 0.1 });
  }

  assert.deepEqual(captured, [[3]]);
  assert.deepEqual(seen[0], [
    imageMessage(3, "img-3", "look at monitor 3"),
  ]);
  assert.deepEqual(seen[1], [
    imageMessage(3, "img-3", "look at monitor 3"),
    textMessage("assistant", "Answer 1"),
    textMessage("user", "is the stand included"),
  ]);
  assert.deepEqual(seen[2], [
    imageMessage(3, "img-3", "look at monitor 3"),
    textMessage("assistant", "Answer 1"),
    textMessage("user", "is the stand included"),
    textMessage("assistant", "Answer 2"),
    textMessage("user", "what about the color"),
  ]);
  assert.deepEqual(seen[3], [
    imageMessage(3, "img-3", "look at monitor 3"),
    textMessage("assistant", "Answer 1"),
    textMessage("user", "what about the color"),
    textMessage("assistant", "Answer 3"),
    textMessage("user", "how tall is it"),
  ]);
  assert.deepEqual(seen[5], [
    imageMessage(3, "img-3", "look at monitor 3"),
    textMessage("assistant", "Answer 1"),
    textMessage("user", "what is the weight"),
    textMessage("assistant", "Answer 5"),
    textMessage("user", "does it have a warranty"),
  ]);
  for (const messages of [seen[1], seen[2], seen[3], seen[5]]) {
    const roles = messages.map((message) => message.role);
    assert.equal(roles[0], "user");
    assert.equal(roles.at(-1), "user");
    assert.equal(roles.some((role, index) => index > 0 && role === roles[index - 1]), false);
    assert.equal(JSON.stringify(messages).split("img-3").length - 1, 1);
  }
  assert.equal(JSON.stringify(seen[3]).includes("is the stand included"), false);
  assert.equal(JSON.stringify(seen[5]).includes("what about the color"), false);
  assert.equal(JSON.stringify(seen[5]).includes("how tall is it"), false);
  assert.ok(logs.includes("Ask: follow-up turn 1, sending first turn plus previous turn, original screenshot from monitor 3."));
  assert.ok(logs.includes("Ask: follow-up turn 2, sending first turn plus previous turn, original screenshot from monitor 3."));
  assert.ok(logs.includes("Ask: follow-up turn 3, sending first turn plus previous turn, original screenshot from monitor 3."));
  assert.ok(logs.includes("Ask: follow-up turn 5, sending first turn plus previous turn, original screenshot from monitor 3."));
  assert.equal(states.at(-1).sources, undefined);
  assert.equal(String(states.at(-1).text).includes("Sources"), false);
  assert.equal(String(states.at(-1).text).includes("http"), false);
});

test("a named monitor replaces the chain screenshot, and a fresh question resets it", async () => {
  const lines = [
    "look at monitor 3",
    "is the stand included",
    "now check monitor 2",
    "is it cheaper",
    "what is on monitor 1",
    "and the cable",
  ];
  let heard = 0;
  const seen = [];
  const logs = [];
  const { flow, captured } = harness({
    log: (line) => logs.push(line),
    transcribe: async () => lines[heard++],
    answer: async (input) => {
      seen.push(requestMessages(input));
      return { text: `Answer ${seen.length}` };
    },
  });
  await flow.submit({ pcm, sampleRate: 16000, peakRms: 0.1 });
  flow.start({ followUp: true });
  await flow.submit({ pcm, sampleRate: 16000, peakRms: 0.1 });
  flow.start({ followUp: true });
  await flow.submit({ pcm, sampleRate: 16000, peakRms: 0.1 });
  flow.start({ followUp: true });
  await flow.submit({ pcm, sampleRate: 16000, peakRms: 0.1 });
  flow.start({ followUp: false });
  await flow.submit({ pcm, sampleRate: 16000, peakRms: 0.1 });
  flow.start({ followUp: true });
  await flow.submit({ pcm, sampleRate: 16000, peakRms: 0.1 });

  assert.deepEqual(captured, [[3], [2], [1]]);
  assert.deepEqual(seen[2], [
    imageMessage(2, "img-2", "look at monitor 3"),
    textMessage("assistant", "Answer 1"),
    textMessage("user", "is the stand included"),
    textMessage("assistant", "Answer 2"),
    textMessage("user", "now check monitor 2"),
  ]);
  assert.deepEqual(seen[3], [
    imageMessage(2, "img-2", "look at monitor 3"),
    textMessage("assistant", "Answer 1"),
    textMessage("user", "now check monitor 2"),
    textMessage("assistant", "Answer 3"),
    textMessage("user", "is it cheaper"),
  ]);
  assert.equal(JSON.stringify(seen[3]).includes("img-3"), false);
  assert.equal(JSON.stringify(seen[3]).includes("is the stand included"), false);
  assert.deepEqual(seen[4], [
    imageMessage(1, "img-1", "what is on monitor 1"),
  ]);
  assert.deepEqual(seen[5], [
    imageMessage(1, "img-1", "what is on monitor 1"),
    textMessage("assistant", "Answer 5"),
    textMessage("user", "and the cable"),
  ]);
  assert.equal(JSON.stringify(seen[5]).includes("look at monitor 3"), false);
  assert.equal(JSON.stringify(seen[5]).includes("img-2"), false);
  assert.ok(logs.includes("Ask: follow-up turn 2, sending first turn plus previous turn, original screenshot from monitor 2."));
  assert.ok(logs.includes("Ask: follow-up turn 1, sending first turn plus previous turn, original screenshot from monitor 1."));
});

test("a second question cancels the first", async () => {
  let releaseFirst;
  let calls = 0;
  const { flow, states } = harness({
    transcribe: () => {
      calls += 1;
      if (calls === 1) return new Promise((resolve) => {
        releaseFirst = resolve;
      });
      return Promise.resolve("what is on monitor 1");
    },
  });
  const first = flow.submit({ pcm, sampleRate: 16000, peakRms: 0.1 });
  await new Promise((resolve) => setTimeout(resolve, 20));
  const second = flow.submit({ pcm, sampleRate: 16000, peakRms: 0.1 });
  releaseFirst("what is on monitor 2");
  await first;
  await second;
  assert.equal(states.at(-1).text, "answer:what is on monitor 1");
  assert.equal(flow.history().some((item) => item.question.includes("monitor 2")), false);
});

test("never mind ends the turn without Claude or speech", async () => {
  const logs = [];
  let asked = false;
  const { flow, states, spoken } = harness({
    log: (line) => logs.push(line),
    answer: async () => {
      asked = true;
      return { text: "no" };
    },
  });
  await flow.submit({ transcript: "Hey Flip hard, never mind.", reason: "wake" });
  assert.equal(asked, false);
  assert.equal(spoken.length, 0);
  assert.equal(states.at(-1).state, "idle");
  assert.equal(states.at(-1).text, "");
  assert.ok(logs.includes("Prompt canceled by user"));
});

test("Checking X stays up after the search until the first answer text", async () => {
  assert.equal(askBubbleLabel("Thinking fast…", "search-x"), CHECKING_X);
  assert.equal(askBubbleLabel(CHECKING_X, "search-x-done"), CHECKING_X);
  assert.equal(askBubbleLabel(CHECKING_X, "answer"), "");
  assert.equal(CHECKING_X, "Checking X");

  const { flow, states } = harness({
    tier: "fast",
    transcribe: async () => "what color is the button",
    speak: {
      stream() {
        return { sentence() {}, async finish() {}, stop() {} };
      },
      async speak() {},
      async stop() {},
    },
    answer: async (input) => {
      input.onXSearch();
      assert.deepEqual(states.at(-1), { state: "thinking", text: "Checking X" });
      assert.equal(askBubbleLabel(states.at(-1).text, "search-x-done"), "Checking X");
      input.onSentence("The NYT broke it.");
      return { text: "The NYT broke it." };
    },
  });
  await flow.submit({ pcm, sampleRate: 16000, peakRms: 0.2 });
  const texts = states.map((item) => item.text);
  const checking = texts.indexOf("Checking X");
  const answer = texts.indexOf("The NYT broke it.");
  assert.ok(checking > texts.indexOf("Thinking fast…"));
  assert.ok(answer > checking);
  assert.equal(texts.slice(checking + 1, answer).some((text) => String(text).startsWith("Thinking")), false);
  assert.equal(states[answer].state, "talking");
});

test("a raw Claude error is logged and spoken as a short apology", async () => {
  const raw = "Anthropic returned an error (400). messages.1.content.1.server_tool_use.text: Extra inputs are not permitted";
  const logs = [];
  const { flow, states, spoken } = harness({
    tier: "hard",
    log: (line) => logs.push(line),
    transcribe: async () => "what color is the button",
    answer: async () => {
      throw new Error(raw);
    },
  });
  await flow.submit({ pcm, sampleRate: 16000, peakRms: 0.2 });
  assert.equal(spoken.at(-1), CLAUDE_FRIENDLY_ERROR);
  assert.equal(states.some((item) => /Extra inputs|\(400\)|server_tool_use/.test(item.text || "")), false);
  assert.equal(logs.some((line) => line.includes(raw)), true);
});
