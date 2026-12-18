import test from "node:test";
import assert from "node:assert/strict";
import { mergeSettings } from "../src/logic/settings.js";
import {
  applyCostEvent,
  costOfUsage,
  dayTotals,
  emptyCosts,
  formatCostUsd,
  formatTrayCost,
  localDateKey,
} from "../src/logic/cost.js";

const haiku = "claude-haiku-5-5";
const sonnet = "claude-sonnet-5-5";

function prices() {
  return mergeSettings({}).settings.models.prices;
}

test("token, cache, and web search costs use the list prices", () => {
  const table = prices();
  const haikuBill = costOfUsage({
    input_tokens: 10_000,
    output_tokens: 10_000,
    cache_read_input_tokens: 10_000,
    cache_creation_input_tokens: 20_000,
    cache_creation: { ephemeral_5m_input_tokens: 10_000, ephemeral_1h_input_tokens: 10_000 },
    server_tool_use: { web_search_requests: 2 },
  }, table, haiku);
  const expectedHaiku = (10_000 * (0.1 + 0.5 + 0.01 + 0.125 + 0.2)) / 1_000_000 + 0.02;
  assert.ok(Math.abs(haikuBill.usd - expectedHaiku) < 1e-12);
  assert.equal(haikuBill.searches, 2);

  const sonnetBill = costOfUsage({
    input_tokens: 500_000,
    output_tokens: 100_000,
    cache_creation_input_tokens: 1_000_000,
  }, table, sonnet);
  assert.equal(sonnetBill.usd, 1 + 1 + 2.5);

  const longPrompt = costOfUsage({
    input_tokens: 80_000,
    cache_read_input_tokens: 30_000,
    output_tokens: 1_000_000,
  }, table, haiku);
  assert.equal(longPrompt.usd, (80_000 * 0.5 + 30_000 * 0.05 + 1_000_000 * 2.5) / 1_000_000);

  const atTheLine = costOfUsage({ input_tokens: 100_000, output_tokens: 0 }, table, haiku);
  assert.equal(atTheLine.usd, 0.01);
});

test("tiny totals say under one cent and the tray line names the day", () => {
  assert.equal(formatCostUsd(0), "$0.00");
  assert.equal(formatCostUsd(0.004), "<$0.01");
  assert.equal(formatCostUsd(0.01), "$0.01");
  assert.equal(formatCostUsd(0.14), "$0.14");
  assert.equal(formatTrayCost({ usd: 0.14, asks: 23 }), "Flip — Today: $0.14 · 23 asks");
  assert.equal(formatTrayCost({ usd: 0.004, asks: 1 }), "Flip — Today: <$0.01 · 1 ask");
});

test("a new local day starts fresh and days older than 90 are dropped", () => {
  const evening = new Date(2026, 6, 15, 23, 50, 0);
  const morning = new Date(2026, 6, 16, 0, 5, 0);
  let store = applyCostEvent(emptyCosts(), { type: "ask", tier: "fast", at: evening });
  store = applyCostEvent(store, { type: "usd", usd: 0.2, at: evening });
  store = applyCostEvent(store, { type: "ask", tier: "hard", at: morning });

  const yesterday = dayTotals(store, localDateKey(evening));
  const today = dayTotals(store, localDateKey(morning));
  assert.equal(yesterday.asks, 1);
  assert.equal(yesterday.fast, 1);
  assert.equal(yesterday.usd, 0.2);
  assert.equal(today.asks, 1);
  assert.equal(today.hard, 1);
  assert.equal(today.usd, 0);
  assert.equal(today.fast, 0);

  const now = new Date(2026, 5, 15, 12, 0, 0);
  const stale = new Date(2026, 5, 15, 12, 0, 0);
  stale.setDate(stale.getDate() - 100);
  store = applyCostEvent(emptyCosts(), { type: "usd", usd: 3, at: stale });
  store = applyCostEvent(store, { type: "ask", tier: "fast", at: now });
  assert.equal(store.days[localDateKey(stale)], undefined);
  assert.equal(dayTotals(store, localDateKey(now)).asks, 1);
  assert.equal(dayTotals(store, localDateKey(now)).usd, 0);
});
