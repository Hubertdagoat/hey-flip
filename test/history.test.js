import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { formatDenver, formatHistoryEntry, historyQuestion, pruneHistory, renderHistory } from "../src/logic/history.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const DAY = 24 * 60 * 60 * 1000;

test("history keeps 7 days, newest first, in Denver time", () => {
  const now = Date.parse("2026-07-15T18:00:00Z");
  const kept = pruneHistory([
    { at: now - 8 * DAY, transcript: "old question", answer: "old answer" },
    { at: now - 2 * DAY, transcript: "earlier", answer: "earlier answer" },
    { at: now - 60 * 1000, transcript: "what is this error", answer: "A missing semicolon." },
  ], now);
  assert.deepEqual(kept.map((entry) => entry.transcript), ["what is this error", "earlier"]);
  const markdown = renderHistory(kept);
  assert.match(markdown, /^# Flip question history/);
  assert.ok(markdown.indexOf("what is this error") < markdown.indexOf("earlier"));
  assert.match(markdown, /\*\*You:\*\* what is this error/);
  assert.match(markdown, /\*\*Flip:\*\* A missing semicolon\./);
  assert.equal(markdown.includes("old question"), false);
  assert.equal(formatDenver(now), "2026-07-15 12:00:00");
  assert.match(formatHistoryEntry(kept[0]), /2026-07-15 11:59:00/);
});

test("an empty week still writes a readable file", () => {
  assert.match(renderHistory([]), /No questions in the last 7 days/);
});

test("a question saved under question is the You line, not a blank transcript", () => {
  const asked = { question: "what is this error", answer: "A missing semicolon." };
  assert.equal(historyQuestion(asked), "what is this error");
  assert.equal(historyQuestion({ transcript: "older wording" }), "older wording");
  assert.equal(historyQuestion({ question: "  ", transcript: "kept" }), "kept");
  assert.match(formatHistoryEntry({
    at: Date.parse("2026-07-15T18:00:00Z"),
    question: "what is this error",
    answer: "A missing semicolon.",
  }), /\*\*You:\*\* what is this error/);
  const store = readFileSync(path.join(root, "src/main/history-store.js"), "utf8");
  assert.match(store, /historyQuestion\(entry\)/);
});
