import test from "node:test";
import assert from "node:assert/strict";
import {
  DISCORD_EMBED_COLOR,
  DISCORD_TEST_MESSAGE,
  buildDiscordQaEmbed,
  sendDiscordQaWebhook,
  sendDiscordWebhookTest,
  truncateWithEllipsis,
  validateDiscordWebhookUrl,
} from "../src/logic/discord-webhook.js";

const TOKEN = "super-secret-webhook-token";
const GOOD = `https://discord.com/api/webhooks/123456/${TOKEN}`;

test("only a real Discord webhook URL is accepted", () => {
  assert.equal(validateDiscordWebhookUrl("").ok, false);
  assert.match(validateDiscordWebhookUrl("").error, /Add a Discord webhook URL first/);
  assert.equal(validateDiscordWebhookUrl(`http://discord.com/api/webhooks/123/${TOKEN}`).ok, false);
  assert.equal(validateDiscordWebhookUrl(`https://example.com/api/webhooks/123/${TOKEN}`).ok, false);
  assert.equal(validateDiscordWebhookUrl("https://discord.com/api/webhooks/123").ok, false);
  assert.equal(validateDiscordWebhookUrl("https://discord.com/api/webhooks//token").ok, false);
  assert.equal(validateDiscordWebhookUrl(`https://discord.com.evil.com/api/webhooks/123/${TOKEN}`).ok, false);
  for (const host of ["discord.com", "ptb.discord.com", "canary.discord.com", "discordapp.com"]) {
    const checked = validateDiscordWebhookUrl(`https://${host}/api/webhooks/99/${TOKEN}`);
    assert.equal(checked.ok, true, host);
    assert.equal(String(checked.error || "").includes(TOKEN), false);
  }
});

test("a successful test posts Flip's message and hides the token", async () => {
  const calls = [];
  const result = await sendDiscordWebhookTest(GOOD, {
    fetchImpl: async (url, init) => {
      calls.push({ url, init });
      return { ok: true, status: 204 };
    },
  });
  assert.deepEqual(result, { ok: true, message: "Discord test sent!" });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].init.method, "POST");
  assert.deepEqual(JSON.parse(calls[0].init.body), {
    username: "Flip",
    content: DISCORD_TEST_MESSAGE,
  });
  assert.equal(calls[0].url, GOOD);
  assert.equal(JSON.stringify(result).includes(TOKEN), false);

  const denied = await sendDiscordWebhookTest(GOOD, {
    fetchImpl: async () => ({ ok: false, status: 401 }),
  });
  assert.equal(denied.ok, false);
  assert.equal(denied.status, 401);
  assert.match(denied.error, /HTTP 401/);
  assert.equal(denied.error.includes(TOKEN), false);
  assert.equal(denied.error.includes("discord.com"), false);

  const down = await sendDiscordWebhookTest(GOOD, {
    fetchImpl: async () => {
      const error = new Error(`connect ${GOOD} failed`);
      error.name = "TypeError";
      throw error;
    },
  });
  assert.equal(down.ok, false);
  assert.equal(down.error, "Could not reach Discord.");
  assert.equal(down.error.includes(TOKEN), false);

  const timed = await sendDiscordWebhookTest(GOOD, {
    fetchImpl: async () => {
      const error = new Error("The operation was aborted");
      error.name = "TimeoutError";
      throw error;
    },
  });
  assert.equal(timed.error, "Discord webhook test timed out.");
  assert.equal(timed.error.includes(TOKEN), false);
});

test("ellipsis keeps short text and caps long text at the exact limit", () => {
  assert.equal(truncateWithEllipsis("Hi", 10), "Hi");
  assert.equal(truncateWithEllipsis("12345", 5), "12345");
  const long = "a".repeat(20);
  const cut = truncateWithEllipsis(long, 10);
  assert.equal(cut.length, 10);
  assert.equal(cut.endsWith("..."), true);
  assert.equal(cut, `${"a".repeat(7)}...`);
});

test("the Q&A embed truncates and names X search only when it ran", () => {
  const plain = buildDiscordQaEmbed({
    question: "Is it real?",
    answer: "Yes.",
    totalMs: 3400,
    xSearchMs: 0,
    timestamp: "2026-12-18T02:00:00.000Z",
  });
  assert.equal(plain.title, "Is it real?");
  assert.equal(plain.description, "Yes.");
  assert.equal(plain.color, DISCORD_EMBED_COLOR);
  assert.equal(plain.footer.text, "Total 3.4s");
  assert.equal(plain.timestamp, "2026-12-18T02:00:00.000Z");

  const withX = buildDiscordQaEmbed({
    question: "What is X saying?",
    answer: "They confirmed it.",
    totalMs: 4200,
    xSearchMs: 1100,
    timestamp: "2026-12-18T02:00:00.000Z",
  });
  assert.equal(withX.footer.text, "Total 4.2s · X search 1.1s");

  const empty = buildDiscordQaEmbed({ question: "   ", answer: "", totalMs: 0 });
  assert.equal(empty.title, "Flip Q&A");

  const question = "Q".repeat(300);
  const answer = "A".repeat(2500);
  const huge = buildDiscordQaEmbed({ question, answer, totalMs: 1000 });
  assert.equal(huge.title.length, 256);
  assert.equal(huge.title.endsWith("..."), true);
  assert.equal(huge.description.length, 2000);
  assert.equal(huge.description.endsWith("..."), true);
});

test("a Q&A post skips a blank URL and never leaks the token", async () => {
  let called = false;
  const skipped = await sendDiscordQaWebhook("  ", { title: "Hi" }, {
    fetchImpl: async () => {
      called = true;
      return { ok: true, status: 204 };
    },
  });
  assert.deepEqual(skipped, { ok: false, skipped: true });
  assert.equal(called, false);

  const embed = buildDiscordQaEmbed({
    question: "Is it real?",
    answer: "Yes.",
    totalMs: 3400,
    timestamp: "2026-12-18T02:00:00.000Z",
  });
  const calls = [];
  const sent = await sendDiscordQaWebhook(GOOD, embed, {
    fetchImpl: async (url, init) => {
      calls.push({ url, body: JSON.parse(init.body) });
      return { ok: true, status: 204 };
    },
  });
  assert.deepEqual(sent, { ok: true });
  assert.deepEqual(calls[0].body, { username: "Flip", embeds: [embed] });
  assert.equal(JSON.stringify(sent).includes(TOKEN), false);

  const denied = await sendDiscordQaWebhook(GOOD, embed, {
    fetchImpl: async () => {
      throw new Error(`nope ${TOKEN}`);
    },
  });
  assert.equal(denied.ok, false);
  assert.equal(denied.error, "Could not reach Discord.");
  assert.equal(JSON.stringify(denied).includes(TOKEN), false);

  const http = await sendDiscordQaWebhook(GOOD, embed, {
    fetchImpl: async () => ({ ok: false, status: 500 }),
  });
  assert.equal(http.status, 500);
  assert.match(http.error, /HTTP 500/);
  assert.equal(http.error.includes(TOKEN), false);
});
