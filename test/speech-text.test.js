import test from "node:test";
import assert from "node:assert/strict";
import { capSpokenAnswer, prepareSpeechText, splitSentences } from "../src/logic/speech-text.js";

test("speech text drops markdown and links but keeps numbers", () => {
  const spoken = prepareSpeechText([
    "# Title",
    "See **bold** and *italic* and `code`.",
    "- first bullet",
    "1. second item",
    "Read https://example.com/docs and www.test.com/a for more.",
    "Version 2 costs $12.50 and pi is 3.14.",
  ].join("\n"));
  assert.equal(spoken.includes("*"), false);
  assert.equal(spoken.includes("#"), false);
  assert.equal(spoken.includes("`"), false);
  assert.equal(spoken.includes("http"), false);
  assert.equal(spoken.includes("www."), false);
  assert.equal(spoken.includes(" link "), false);
  assert.match(spoken, /bold/);
  assert.match(spoken, /Version 2/);
  assert.match(spoken, /\$12\.50/);
  assert.match(spoken, /3\.14/);
  assert.equal(spoken.includes("first bullet"), true);
});

test("sentences split on endings and keep decimals together", () => {
  assert.deepEqual(splitSentences("Hello there. How are you? Fine!"), [
    "Hello there.",
    "How are you?",
    "Fine!",
  ]);
  assert.deepEqual(splitSentences("Pi is 3.14. Next sentence."), [
    "Pi is 3.14.",
    "Next sentence.",
  ]);
  assert.deepEqual(splitSentences("  "), []);
  const long = `${"word ".repeat(80).trim()}, then more.`;
  const pieces = splitSentences(long);
  assert.ok(pieces.length >= 2);
  assert.ok(pieces.every((piece) => piece.length <= 150));
});

test("answers drop sources, links, and citation markers", () => {
  const spoken = prepareSpeechText([
    "Yes, about $200 [1].",
    "It is a good deal <cite>Amazon</cite>.",
    "Sources: Amazon https://example.com/deal",
    "Source: Best Buy",
  ].join("\n"));
  assert.equal(spoken.includes("http"), false);
  assert.equal(spoken.includes("[1]"), false);
  assert.equal(spoken.includes("cite"), false);
  assert.equal(spoken.includes("Sources"), false);
  assert.equal(spoken.includes("Source"), false);
  assert.match(spoken, /\$200/);
  assert.match(spoken, /good deal/);
});

test("spoken answers keep the first five sentences", () => {
  const seven = [
    "Samsung is down hard today.",
    "Traders are calling it a wipeout.",
    "The drop started this morning.",
    "Nobody has a clean cause yet.",
    "Volume is far above normal.",
    "After-hours quotes are still moving.",
    "Check again in an hour.",
  ].join(" ");
  const capped = capSpokenAnswer(prepareSpeechText(seven));
  assert.equal(capped, "Samsung is down hard today. Traders are calling it a wipeout. The drop started this morning. Nobody has a clean cause yet. Volume is far above normal.");
  assert.equal(capSpokenAnswer("Yes, about $12.50. That is the whole answer."), "Yes, about $12.50. That is the whole answer.");
  assert.equal(capped.includes("Sources"), false);
});

test("a long sentence splits at a comma near 150 characters", () => {
  const clause = "alpha beta gamma delta epsilon";
  const sentence = `${Array.from({ length: 8 }, () => clause).join(", ")}.`;
  const pieces = splitSentences(sentence);
  assert.ok(pieces.length >= 2);
  assert.ok(pieces[0].length <= 150);
  assert.ok(pieces.every((piece) => piece.length <= 150));
  assert.equal(splitSentences("Yes, it's fine.").length, 1);
});
