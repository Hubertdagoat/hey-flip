import test from "node:test";
import assert from "node:assert/strict";
import { capSpokenAnswer } from "../src/logic/speech-text.js";
import {
  NOTABLE_HANDLE_LINE,
  PARENT_POST_LINE,
  SEARCH_THEN_ANSWER,
  SEARCH_X_DESCRIPTION,
  X_SEARCH_LINE,
  CUTOFF_LINE,
  NEWS_FOLLOW_LINE,
  OPENING_LINE,
  READ_BACK_LINE,
  SCREEN_ASIDE_LINE,
  SYSTEM_PROMPT,
  VERDICT_LINE,
  speechTimingLines,
  WEB_SEARCH_TOOL_TYPE,
  billableUsage,
  buildRequestBody,
  continueAfterPause,
  describeResponse,
  extractAnswer,
  modelMaxTokens,
  modelRequestKnobs,
  nextAskStep,
  shouldContinueTurn,
  systemPromptFor,
  thinkingLabel,
} from "../src/logic/claude-messages.js";

test("the system prompt asks for a short spoken answer", () => {
  assert.equal(SYSTEM_PROMPT.includes(VERDICT_LINE), true);
  assert.equal(SYSTEM_PROMPT.includes(NEWS_FOLLOW_LINE), true);
  assert.equal(SYSTEM_PROMPT.indexOf(NEWS_FOLLOW_LINE), SYSTEM_PROMPT.indexOf(VERDICT_LINE) + VERDICT_LINE.length + 1);
  assert.equal(SYSTEM_PROMPT.includes("3-5 sentences"), false);
  assert.equal(SYSTEM_PROMPT.includes("Simple yes/no or one-fact questions can stay shorter."), false);
  assert.match(SYSTEM_PROMPT, /no markdown, lists, or URLs/);
  assert.match(SYSTEM_PROMPT, /good deal/);
  assert.match(SYSTEM_PROMPT, /in 2-3 sentences/);
  assert.match(SYSTEM_PROMPT, /screenshot is context, not the only source/);
  assert.match(SYSTEM_PROMPT, /cite the sources briefly in speech-friendly words/);
  assert.equal(SYSTEM_PROMPT.includes("Never write more than 2 sentences"), false);
  assert.equal(SYSTEM_PROMPT.includes(CUTOFF_LINE), true);
  assert.equal(SYSTEM_PROMPT.includes(READ_BACK_LINE), true);
  assert.equal(SYSTEM_PROMPT.includes(SCREEN_ASIDE_LINE), true);
  assert.equal(SYSTEM_PROMPT.includes("Don't describe the screen or list what's visible unless asked."), true);
  for (const tier of ["fast", "hard"]) {
    const withSearch = systemPromptFor(tier, { webSearch: true, xSearch: true });
    const plain = systemPromptFor(tier);
    assert.equal(withSearch.includes(CUTOFF_LINE), true);
    assert.equal(plain.includes(CUTOFF_LINE), true);
    assert.equal(withSearch.includes(VERDICT_LINE), true);
    assert.equal(plain.includes(VERDICT_LINE), true);
    assert.equal(withSearch.includes(NEWS_FOLLOW_LINE), true);
    assert.equal(plain.includes(NEWS_FOLLOW_LINE), true);
    assert.equal(withSearch.indexOf(NEWS_FOLLOW_LINE), withSearch.indexOf(VERDICT_LINE) + VERDICT_LINE.length + 1);
    assert.equal(plain.indexOf(NEWS_FOLLOW_LINE), plain.indexOf(VERDICT_LINE) + VERDICT_LINE.length + 1);
    assert.equal(withSearch.includes(READ_BACK_LINE), true);
    assert.equal(plain.includes(READ_BACK_LINE), true);
    assert.equal(withSearch.includes(OPENING_LINE), true);
    assert.equal(plain.includes(OPENING_LINE), true);
    assert.equal(withSearch.includes(SCREEN_ASIDE_LINE), true);
    assert.equal(plain.includes(SCREEN_ASIDE_LINE), true);
  }
  assert.equal(
    speechTimingLines({ askAt: 1000, firstSpeechAt: 1800, fullAt: 4200 }).first,
    "Timing: first speech queued 800 ms after ask",
  );
  assert.equal(
    speechTimingLines({ askAt: 1000, firstSpeechAt: 1800, fullAt: 4200 }).full,
    "Timing: full answer 3200 ms after ask, saved 2400 ms",
  );
  assert.equal(thinkingLabel("hard"), "Thinking hard…");
  assert.equal(thinkingLabel("fast"), "Thinking fast…");
  assert.match(systemPromptFor("hard", { webSearch: true }), /Never say you can't tell from this screen/);
  assert.match(systemPromptFor("hard", { webSearch: true }), /Search, then answer/);
  assert.match(systemPromptFor("fast"), /instead of answering from the screenshot alone/);
  assert.equal(systemPromptFor("hard").includes(SEARCH_THEN_ANSWER), false);
});

test("tweet context names notable handles and looks up a parent only when asked", () => {
  assert.match(NOTABLE_HANDLE_LINE, /instead of dismissing them as "someone replying."/);
  assert.match(NOTABLE_HANDLE_LINE, /founders, executives, researchers, or major accounts/);
  assert.match(NOTABLE_HANDLE_LINE, /bio, roles, company or org ties, and follower count/);
  assert.match(PARENT_POST_LINE, /Only when the user asks for context on a reply or quote-tweet on screen/);
  assert.match(PARENT_POST_LINE, /Do not do that just because a quote-tweet is visible during an unrelated question/);
  assert.match(PARENT_POST_LINE, /do not add a second search_x call/);
  assert.equal(SEARCH_THEN_ANSWER.includes(NOTABLE_HANDLE_LINE), true);
  assert.equal(SEARCH_THEN_ANSWER.includes(PARENT_POST_LINE), false);
  assert.equal(X_SEARCH_LINE.includes(NOTABLE_HANDLE_LINE), true);
  assert.equal(X_SEARCH_LINE.includes(PARENT_POST_LINE), true);
  assert.match(SEARCH_X_DESCRIPTION, /At most one call per question/);
  assert.match(SEARCH_X_DESCRIPTION, /original parent post/);
  assert.match(SEARCH_X_DESCRIPTION, /Do not use it only because a quote-tweet is on screen/);
  const asked = systemPromptFor("hard", { webSearch: true, xSearch: true });
  const fast = systemPromptFor("fast", { webSearch: true, xSearch: true });
  assert.equal(asked.includes(NOTABLE_HANDLE_LINE), true);
  assert.equal(asked.includes(PARENT_POST_LINE), true);
  assert.equal(fast.includes(PARENT_POST_LINE), true);
  const webOnly = systemPromptFor("hard", { webSearch: true, xSearch: false });
  assert.equal(webOnly.includes(NOTABLE_HANDLE_LINE), true);
  assert.equal(webOnly.includes(PARENT_POST_LINE), false);
  const quiet = systemPromptFor("hard");
  const fastQuiet = systemPromptFor("fast");
  assert.equal(quiet.includes(NOTABLE_HANDLE_LINE), false);
  assert.equal(quiet.includes(PARENT_POST_LINE), false);
  assert.equal(fastQuiet.includes("someone replying"), false);
  assert.equal(fastQuiet.includes("quote-tweet"), false);
});

test("web search is attached only when asked, and images are labeled", () => {
  const quiet = buildRequestBody({
    model: "claude-sonnet-5-5",
    maxTokens: 1500,
    history: [{ question: "earlier", answer: "earlier answer" }],
    question: "what does this error say",
    images: [{ monitor: 2, mediaType: "image/jpeg", data: "abc" }],
    webSearch: false,
    thinking: "between_tools",
    effort: "low",
  });
  assert.equal(quiet.system, SYSTEM_PROMPT);
  assert.equal(quiet.tools, undefined);
  assert.equal(quiet.thinking.type, "between_tools");
  assert.equal(quiet.messages[0].content, "earlier");
  assert.equal(quiet.messages[1].content, "earlier answer");
  const current = quiet.messages[2].content;
  assert.equal(current[0].type, "image");
  assert.equal(current[0].source.data, "abc");
  assert.match(current[1].text, /monitor 2/);
  assert.match(current[1].text, /what does this error say/);
  const moved = buildRequestBody({
    model: "claude-sonnet-5-5",
    maxTokens: 200,
    history: [],
    question: "look at monitor 9",
    images: [{
      monitor: 2,
      data: "abc",
      captureNote: "Monitor 9 is not connected, so this is the screen under the mouse.",
    }],
  });
  assert.match(moved.messages[0].content.at(-1).text, /screenshot is monitor 2/);
  assert.match(moved.messages[0].content.at(-1).text, /Monitor 9 is not connected/);
  assert.match(moved.messages[0].content.at(-1).text, /look at monitor 9/);

  const searching = buildRequestBody({
    model: "claude-sonnet-5-5",
    maxTokens: 200,
    history: [],
    question: "is this tweet real",
    images: [
      { monitor: 1, data: "a" },
      { monitor: 2, data: "b" },
    ],
    webSearch: true,
    maxSearchUses: 3,
  });
  assert.equal(searching.tools[0].type, WEB_SEARCH_TOOL_TYPE);
  assert.equal(searching.tools[0].name, "web_search");
  assert.match(searching.system, /Search, then answer/);
  assert.match(searching.messages[0].content.at(-1).text, /monitors 1, 2/);
});

test("text before a web search is dropped and the answer is what follows the tool", () => {
  const extracted = extractAnswer({
    stop_reason: "end_turn",
    content: [
      { type: "text", text: "Let me check on her current condition." },
      { type: "server_tool_use", name: "web_search", input: { query: "woman hospital" } },
      { type: "web_search_tool_result", tool_use_id: "1", content: [] },
      { type: "text", text: "Yes, she's alive. She was taken to a hospital this morning. Doctors expect her to recover." },
    ],
  });
  assert.equal(extracted.text.includes("Let me check"), false);
  assert.equal(
    extracted.text,
    "Yes, she's alive. She was taken to a hospital this morning. Doctors expect her to recover.",
  );
  assert.equal(
    capSpokenAnswer(extracted.text),
    "Yes, she's alive. She was taken to a hospital this morning. Doctors expect her to recover.",
  );
});

test("answer text is joined and search bookkeeping is ignored", () => {
  const extracted = extractAnswer({
    content: [
      { type: "thinking", thinking: "hidden" },
      { type: "server_tool_use", name: "web_search" },
      { type: "text", text: "Yes. " },
      {
        type: "text",
        text: "It matches the article.",
        citations: [{ title: "Example", url: "https://example.com" }],
      },
    ],
    stop_reason: "end_turn",
  });
  assert.equal(extracted.text, "Yes. It matches the article.");
  assert.deepEqual(extracted.sources, [{ title: "Example", url: "https://example.com" }]);
  assert.equal(shouldContinueTurn("pause_turn"), true);
  assert.equal(shouldContinueTurn("end_turn"), false);
});

test("Fast does not send thinking, and a 400 is not billed", () => {
  const settings = {
    tier: "fast",
    model: "claude-haiku-5-5",
    thinking: "between_tools",
    effort: "low",
    models: {
      thinking: { fast: "off", hard: "between_tools" },
      effort: { fast: "off", hard: "low" },
    },
  };
  const knobs = modelRequestKnobs(settings);
  const fast = buildRequestBody({
    model: settings.model,
    maxTokens: 2048,
    history: [],
    question: "is this a good deal",
    images: [],
    webSearch: false,
    thinking: knobs.thinking,
    effort: knobs.effort,
    tier: "fast",
  });
  assert.equal(knobs.thinking, "disabled");
  assert.deepEqual(fast.thinking, { type: "disabled" });
  assert.equal(fast.max_tokens, 2048);
  assert.equal(fast.output_config, undefined);

  const hard = modelRequestKnobs({ ...settings, tier: "hard" });
  assert.equal(hard.thinking, "between_tools");
  assert.equal(hard.effort, "low");
  assert.equal(modelMaxTokens({ tier: "fast", models: { maxTokens: { fast: 200, hard: 500 } } }), 2048);
  assert.equal(modelMaxTokens({ tier: "hard", models: { maxTokens: { fast: 200, hard: 500 } } }), 500);
  assert.equal(modelMaxTokens({ tier: "fast" }), 2048);
  assert.equal(modelMaxTokens({
    tier: "fast",
    models: { maxTokensSearch: { fast: 2048, hard: 2048 } },
  }, { webSearch: true }), 2048);
  assert.equal(modelMaxTokens({
    tier: "hard",
    models: { maxTokensSearch: { fast: 1024, hard: 2048 } },
  }, { webSearch: true }), 2048);
  assert.equal(billableUsage({
    ok: false,
    status: 400,
    json: { usage: { input_tokens: 20, output_tokens: 0 } },
  }), null);
  assert.deepEqual(billableUsage({
    ok: true,
    json: { usage: { input_tokens: 20, output_tokens: 8 } },
  }), { input_tokens: 20, output_tokens: 8 });
});
