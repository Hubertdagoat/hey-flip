import test from "node:test";
import assert from "node:assert/strict";
import { buildRequestBody } from "../src/logic/claude-messages.js";
import {
  chainHistory,
  followUpClickAction,
  rememberChain,
  sameMonitorTargets,
} from "../src/logic/follow-up.js";

function messages(chain, question) {
  return buildRequestBody({
    model: "claude-sonnet-5-5",
    maxTokens: 500,
    history: chainHistory(chain),
    question,
    images: [{ monitor: 9, data: "SHOULD-NOT-ATTACH" }],
    webSearch: false,
    tier: "hard",
  }).messages;
}

test("the first follow-up sends the opening turn once, with the screenshot on that message", () => {
  const chain = rememberChain(null, {
    question: "look at monitor 3",
    answer: "It is a monitor.",
    image: { monitor: 3, data: "ORIGINAL" },
  });
  const body = messages(chain, "is the stand included");
  assert.equal(body.length, 3);
  assert.equal(body[0].role, "user");
  assert.equal(body[0].content[0].source.data, "ORIGINAL");
  assert.match(body[0].content[1].text, /monitor 3/);
  assert.match(body[0].content[1].text, /look at monitor 3/);
  assert.deepEqual(body[1], { role: "assistant", content: "It is a monitor." });
  assert.deepEqual(body[2], { role: "user", content: "is the stand included" });
  assert.equal(JSON.stringify(body).includes("SHOULD-NOT-ATTACH"), false);
});

test("a later follow-up keeps the anchor and the previous turn, and drops the middle", () => {
  let chain = rememberChain(null, {
    question: "question 1",
    answer: "answer 1",
    image: { monitor: 3, data: "ORIGINAL" },
  });
  for (let turn = 2; turn <= 5; turn += 1) {
    chain = rememberChain(chain, {
      question: `question ${turn}`,
      answer: `answer ${turn}`,
      image: { monitor: 3, data: "NEW" },
    }, { replaceImage: false });
  }
  const body = messages(chain, "question 6");
  assert.deepEqual(body.map((message) => message.role), ["user", "assistant", "user", "assistant", "user"]);
  assert.equal(body[0].content[0].source.data, "ORIGINAL");
  assert.match(body[0].content[1].text, /question 1/);
  assert.equal(body[1].content, "answer 1");
  assert.equal(body[2].content, "question 5");
  assert.equal(body[3].content, "answer 5");
  assert.equal(body[4].content, "question 6");
  assert.equal(JSON.stringify(body).includes("question 2"), false);
  assert.equal(JSON.stringify(body).includes("question 3"), false);
  assert.equal(JSON.stringify(body).includes("question 4"), false);

  const switched = rememberChain(chain, {
    question: "now check monitor 2",
    answer: "That one is smaller.",
    image: { monitor: 2, data: "FRESH" },
  }, { replaceImage: true });
  const next = messages(switched, "is it cheaper");
  assert.equal(next[0].content[0].source.data, "FRESH");
  assert.match(next[0].content[1].text, /monitor 2/);
  assert.equal(next[2].content, "now check monitor 2");
  assert.equal(JSON.stringify(next).includes("ORIGINAL"), false);

  const monitors = sameMonitorTargets(
    [{ number: 1 }, { number: 2 }, { number: 3 }],
    [switched.image.monitor],
  );
  assert.deepEqual(monitors, [{ number: 2 }]);
  const click = followUpClickAction();
  assert.equal(click.closeBubble, false);
  assert.equal(click.resetAutoHide, false);
  assert.equal(click.openModelPick, true);
});
