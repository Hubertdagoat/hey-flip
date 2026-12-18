import test from "node:test";
import assert from "node:assert/strict";
import {
  ESCALATE_TOKEN,
  NEEDS_WEB_TOKEN,
  continueAfterPause,
  describeResponse,
  extractAnswer,
  fastReplyNeedsWeb,
  nextAskStep,
  systemPromptFor,
} from "../src/logic/claude-messages.js";

const toolOnly = {
  stop_reason: "max_tokens",
  content: [
    { type: "server_tool_use", id: "1", name: "web_search", input: { query: "gaming monitor price" } },
    { type: "web_search_tool_result", tool_use_id: "1", content: [] },
  ],
};

const paused = {
  stop_reason: "pause_turn",
  content: [
    { type: "server_tool_use", id: "1", name: "web_search", input: { query: "price" } },
  ],
};

const cited = {
  stop_reason: "end_turn",
  content: [
    { type: "server_tool_use", name: "web_search" },
    { type: "text", text: "Yes, it's " },
    {
      type: "text",
      text: "a good deal<cite>Amazon</cite> at $200 versus about $280.",
      citations: [{ title: "Amazon", url: "https://amazon.example/deal" }],
    },
  ],
};

test("tool-only and max_tokens responses have no answer text", () => {
  const described = describeResponse(toolOnly);
  assert.equal(described.stopReason, "max_tokens");
  assert.deepEqual(described.types, ["server_tool_use", "web_search_tool_result"]);
  assert.equal(extractAnswer(toolOnly).text, "");
  assert.equal(nextAskStep({ tier: "fast", text: "" }).action, "retry-without-search");
  assert.equal(nextAskStep({
    tier: "fast",
    text: "",
    retriedWithoutSearch: true,
  }).action, "escalate");
});

test("pause_turn keeps the assistant blocks and is continued", () => {
  assert.equal(shouldContinue(paused.stop_reason), true);
  const messages = [{ role: "user", content: "is it a good deal" }];
  const next = continueAfterPause(messages, paused.content);
  assert.equal(next[1].role, "assistant");
  assert.equal(next[1].content, paused.content);
  assert.equal(describeResponse(paused).stopReason, "pause_turn");
});

function shouldContinue(reason) {
  return reason === "pause_turn";
}

test("citation blocks are joined and the markup is removed", () => {
  const extracted = extractAnswer(cited);
  assert.equal(extracted.text, "Yes, it's a good deal at $200 versus about $280.");
  assert.equal(extracted.text.includes("<cite>"), false);
  assert.deepEqual(extracted.sources, [{ title: "Amazon", url: "https://amazon.example/deal" }]);
});

test("Fast escalates once and the token is never part of the answer", () => {
  assert.match(systemPromptFor("fast"), /\[\[ESCALATE\]\]/);
  assert.match(systemPromptFor("fast"), /\[\[NEEDS_WEB\]\]/);
  assert.equal(systemPromptFor("hard").includes(ESCALATE_TOKEN), false);
  assert.equal(systemPromptFor("hard").includes(NEEDS_WEB_TOKEN), false);
  const needsWeb = nextAskStep({ tier: "fast", text: NEEDS_WEB_TOKEN });
  assert.equal(needsWeb.action, "escalate");
  assert.equal(needsWeb.reason, "needs web");
  const refusal = "I can see a TikTok from The Founders Vision about Dave Portnoy, but the video itself and its comments don't give the full story. Details of his split and the ex-wife claims would need a web lookup to verify, so I can't give you a reliable summary from the screen alone.";
  assert.equal(fastReplyNeedsWeb(refusal), true);
  const guarded = nextAskStep({ tier: "fast", text: refusal });
  assert.equal(guarded.action, "answer");
  assert.match(guarded.text, /web lookup/);
  assert.equal(nextAskStep({ tier: "fast", text: "The button is blue." }).action, "answer");
  assert.equal(fastReplyNeedsWeb("The button is blue."), false);
  const fastPrompt = systemPromptFor("fast");
  assert.ok(fastPrompt.startsWith("If web search is not available"));
  assert.match(fastPrompt, /Example: \[\[NEEDS_WEB\]\]/);
  assert.match(systemPromptFor("hard", { webSearch: true }), /You have internet access/);
  assert.match(systemPromptFor("hard", { webSearch: true }), /Never say you lack internet access/);
  const asked = nextAskStep({ tier: "fast", text: `Look it up. ${ESCALATE_TOKEN}` });
  assert.equal(asked.action, "answer");
  assert.equal(asked.text.includes(ESCALATE_TOKEN), false);
  assert.match(asked.text, /Look it up/);
  const only = nextAskStep({ tier: "fast", text: ESCALATE_TOKEN });
  assert.equal(only.action, "escalate");
  const failed = nextAskStep({ tier: "fast", error: "Claude could not answer." });
  assert.equal(failed.action, "escalate");
  const hard = nextAskStep({
    tier: "hard",
    text: `Yes, about $80 under typical. ${ESCALATE_TOKEN}`,
    escalated: true,
  });
  assert.equal(hard.action, "answer");
  assert.equal(hard.text.includes(ESCALATE_TOKEN), false);
  assert.match(hard.text, /\$80 under typical/);
  assert.equal(nextAskStep({ tier: "hard", error: "nope", escalated: true }).action, "fail");
});
