/**
 * One live X search for a question. The key is read here and never logged.
 */

import fs from "node:fs";
import path from "node:path";
import { DATA } from "./paths.js";
import { log } from "./log.js";
import { localDateKey } from "../logic/cost.js";
import { recordExtraUsd } from "./cost-store.js";
import { addSpend, runXSearch, xSearchLogLine } from "../logic/x-search.js";

const SPEND_PATH = path.join(DATA, "xsearch-spend.json");

function readSpend(spendPath) {
  try {
    const raw = JSON.parse(fs.readFileSync(spendPath, "utf8"));
    return { date: String(raw?.date || ""), spentUsd: Number(raw?.spentUsd) || 0 };
  } catch {
    return { date: "", spentUsd: 0 };
  }
}

function writeSpend(spendPath, record) {
  fs.mkdirSync(path.dirname(spendPath), { recursive: true });
  fs.writeFileSync(spendPath, `${JSON.stringify(record)}\n`);
}

export async function searchX({
  query,
  now = new Date(),
  fetchImpl = globalThis.fetch,
  spendPath = SPEND_PATH,
} = {}) {
  const key = String(process.env.XAI_API_KEY || "").trim();
  if (!key) return { text: "X search failed: missing key", costUsd: 0 };
  const today = localDateKey(now);
  const current = readSpend(spendPath);
  const result = await runXSearch({ query, fetchImpl, key, now });
  if (!result.ok) {
    const reason = String(result.text || "").replace(/^X search failed:\s*/, "") || "error";
    log("info", `XSearch: failed ${reason}`);
    return { text: result.text, costUsd: 0, ms: result.ms };
  }
  const store = addSpend({
    date: current.date,
    spentUsd: current.spentUsd,
    costUsd: result.costUsd,
    today,
  });
  try {
    writeSpend(spendPath, store);
  } catch {
    log("info", "XSearch: failed spend file");
  }
  try {
    if (result.costUsd > 0) recordExtraUsd(result.costUsd, now);
  } catch {
    log("info", "XSearch: failed cost file");
  }
  log("info", xSearchLogLine({
    query,
    ms: result.ms,
    costUsd: result.costUsd,
    posts: result.posts,
    dayUsd: store.spentUsd,
  }));
  return { text: result.resultText, costUsd: result.costUsd, ms: result.ms };
}
