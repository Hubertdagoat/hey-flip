/**
 * Live X posts through xAI. The key stays in the main process.
 * Tests inject fetch and never call the network.
 */

/**
 * The user asked for X or Twitter by name. A lone "x" in xbox, x-ray,
 * math, or a monitor name does not count.
 */
export function asksForX(question) {
  const text = String(question || "")
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!text) return false;
  if (/\btwitter\b/.test(text)) return true;
  if (/\bx posts\b/.test(text)) return true;
  if (/\b(?:whats|what is) x saying\b/.test(text)) return true;
  if (/\bpeople on x\b/.test(text)) return true;
  if (/\b(?:check|search|see)\s+(?:on\s+)?x\b/.test(text)) return true;
  if (/\blook(?: up| on)? x\b/.test(text)) return true;
  if (/\bon x\b/.test(text) && !/\bmonitor x\b/.test(text)) return true;
  return false;
}

export const X_SEARCH_URL = "https://api.x.ai/v1/responses";
export const X_SEARCH_MODEL = "grok-4.7";
export const X_SEARCH_TIMEOUT_MS = 20000;
export const X_SEARCH_USED = "X search already used for this question; answer with what you have.";

export function xSearchInstructions(now = new Date()) {
  const today = (now instanceof Date ? now : new Date(now)).toISOString();
  return `You are a fast news checker for a voice assistant. Today is ${today}. Focus on posts from the last 12 hours. Call x_search exactly ONCE with limit 4 and mode Top (no follow-up searches), then answer from those results. Reply in under 80 words: a 1-sentence verdict (confirmed / unconfirmed / false) naming who reported it, then up to 4 cited posts as '@handle (followers if known): short snippet - url'. If several major accounts or outlets report the same thing and attribute it to a major outlet (NYT, Reuters, AP, Bloomberg, WSJ, BBC...), call it confirmed. If the query asks for a specific @handle's reply or quote-tweet, or for the original parent post, return that parent tweet and its author and thread context; do not drop the parent in favor of a generic news verdict.`;
}

/** UTC calendar date of twelve hours ago. xAI's from_date is a date, not a time. */
export function xSearchFromDate(now = new Date()) {
  const value = now instanceof Date ? now : new Date(now);
  return new Date(value.getTime() - 12 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

export function buildXSearchRequest(query, now = new Date()) {
  return {
    model: X_SEARCH_MODEL,
    reasoning: { effort: "low" },
    max_output_tokens: 1500,
    input: [
      { role: "system", content: xSearchInstructions(now) },
      { role: "user", content: String(query || "") },
    ],
    tools: [{ type: "x_search", from_date: xSearchFromDate(now) }],
  };
}

export function xSearchCostUsd(usage) {
  const ticks = Number(usage?.cost_in_usd_ticks);
  if (!Number.isFinite(ticks) || ticks < 0) return 0;
  return ticks / 1e10;
}

export function parseXSearchResponse(json) {
  const texts = [];
  const citations = [];
  const seen = new Set();
  for (const item of json?.output || []) {
    if (item?.type !== "message") continue;
    for (const part of item.content || []) {
      if (part?.text) texts.push(part.text);
      for (const note of part?.annotations || []) {
        if (note?.type !== "url_citation" || !note.url || seen.has(note.url)) continue;
        seen.add(note.url);
        if (citations.length < 6) citations.push(note.url);
      }
    }
  }
  const posts = Number(json?.usage?.server_side_tool_usage_details?.x_posts_fetched);
  return {
    text: texts.join("").trim(),
    citations,
    costUsd: xSearchCostUsd(json?.usage),
    posts: Number.isFinite(posts) && posts > 0 ? posts : 0,
  };
}

export function xSearchToolResult({ text, citations } = {}) {
  const lines = [String(text || "").trim() || "X search returned no summary."];
  if (citations?.length) {
    lines.push("Sources:");
    for (const url of citations.slice(0, 6)) lines.push(url);
  }
  return lines.join("\n");
}

/** At least two decimal places, and more when the amount is not a whole cent. */
export function formatDayUsd(amount) {
  const value = Number(amount) || 0;
  const precise = value.toFixed(4);
  const [whole, frac = ""] = precise.replace(/0+$/, "").split(".");
  return `${whole}.${frac.padEnd(2, "0")}`;
}

export function xSearchLogLine({ query, ms, costUsd, posts, dayUsd = 0 }) {
  const shown = String(query || "").replace(/\s+/g, " ").trim().slice(0, 60);
  const cost = Number(costUsd) || 0;
  return `XSearch: "${shown}" ${Math.max(0, Math.round(Number(ms) || 0))} ms $${cost.toFixed(4)} posts=${Number(posts) || 0} day=$${formatDayUsd(dayUsd)}`;
}

export function addSpend({ date = "", spentUsd = 0, costUsd = 0, today = "" } = {}) {
  const base = date === today ? (Number(spentUsd) || 0) : 0;
  return { date: today, spentUsd: base + (Number(costUsd) || 0) };
}

function failureReason(error, key) {
  if (error?.name === "AbortError") return "timeout";
  let reason = String(error?.message || "error");
  if (key && reason.includes(key)) reason = "error";
  if (/bearer\s+\S+/i.test(reason)) reason = "error";
  return reason.slice(0, 80);
}

async function readJson(response) {
  if (typeof response?.json !== "function") return null;
  try {
    return await response.json();
  } catch {
    return null;
  }
}

/**
 * One xAI call, or a short error string. An incomplete reply (the token
 * cap cut it off) still returns whatever text and citations it has.
 */
export async function runXSearch({
  query,
  fetchImpl,
  key,
  now = new Date(),
  timeoutMs = X_SEARCH_TIMEOUT_MS,
} = {}) {
  const started = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(X_SEARCH_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(buildXSearchRequest(query, now)),
      signal: controller.signal,
    });
    const json = await readJson(response);
    const incomplete = json?.status === "incomplete";
    if (!response?.ok && !incomplete) {
      return {
        ok: false,
        text: `X search failed: ${response?.status || "error"}`,
        costUsd: 0,
        posts: 0,
        ms: Date.now() - started,
      };
    }
    if (!json) {
      return {
        ok: false,
        text: `X search failed: ${response?.status || "empty"}`,
        costUsd: 0,
        posts: 0,
        ms: Date.now() - started,
      };
    }
    const parsed = parseXSearchResponse(json);
    return {
      ok: true,
      incomplete,
      ...parsed,
      resultText: xSearchToolResult(parsed),
      ms: Date.now() - started,
    };
  } catch (error) {
    return {
      ok: false,
      text: `X search failed: ${failureReason(error, key)}`,
      costUsd: 0,
      posts: 0,
      ms: Date.now() - started,
    };
  } finally {
    clearTimeout(timer);
  }
}

