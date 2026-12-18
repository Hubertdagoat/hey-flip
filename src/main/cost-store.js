/**
 * Daily Claude spend, under %LOCALAPPDATA%\Flip\data\costs.json.
 * The tray reads this on each refresh. Ninety days are kept.
 */

import fs from "node:fs";
import path from "node:path";
import { COSTS_PATH } from "./paths.js";
import { applyCostEvent, costOfUsage, dayTotals, emptyCosts, localDateKey, pruneCostDays } from "../logic/cost.js";
import { log } from "./log.js";

let memory = null;

function load() {
  if (memory) return memory;
  try {
    const raw = JSON.parse(fs.readFileSync(COSTS_PATH, "utf8"));
    memory = raw && typeof raw.days === "object" && raw.days ? raw : emptyCosts();
  } catch {
    memory = emptyCosts();
  }
  return memory;
}

function save(data) {
  memory = data;
  fs.mkdirSync(path.dirname(COSTS_PATH), { recursive: true });
  fs.writeFileSync(COSTS_PATH, `${JSON.stringify(data, null, 2)}\n`);
}

export function todayCost(at = new Date()) {
  const key = localDateKey(at);
  const days = pruneCostDays(load().days, key);
  return dayTotals({ days }, key);
}

export function recordAsk({ tier, at = new Date() } = {}) {
  const next = applyCostEvent(load(), { type: "ask", tier: tier === "fast" ? "fast" : "hard", at });
  save(next);
  return todayCost(at);
}

export function recordExtraUsd(usd, at = new Date()) {
  const amount = Number(usd) || 0;
  if (amount <= 0) return todayCost(at);
  const next = applyCostEvent(load(), { type: "usd", usd: amount, at });
  save(next);
  return todayCost(at);
}

export function recordUsage({ usage, prices, model, at = new Date() } = {}) {
  const cost = costOfUsage(usage, prices, model);
  if (!cost.known) log("info", `Cost: no token price for ${model}. Edit models.prices. Web search on this call was still counted.`);
  const next = applyCostEvent(load(), { type: "usd", usd: cost.usd, at });
  save(next);
  return { ...cost, today: todayCost(at) };
}
