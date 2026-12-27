/**
 * Build and read xAI Responses API payloads for Flip's questions.
 *
 * The spoken-answer rules stay the same as Claude: verdict first, short
 * context, no markdown. Grok uses grok-4.3 with reasoning effort none on
 * Fast so the first sentence comes back quickly. Hard uses effort low.
 * Only grok-4.3 accepts effort none; a later model that rejects none is
 * sent low instead.
 */

import {
  FAST_ESCALATE_LINE,
  FAST_REASON_LINE,
  NEEDS_WEB_LINE,
  SEARCH_THEN_ANSWER,
  SYSTEM_PROMPT,
  NOTABLE_HANDLE_LINE,
  PARENT_POST_LINE,
  stripCitationMarkup,
} from "./claude-messages.js";
import { speechPiecesSoFar } from "./answer-stream.js";
import { xSearchFromDate } from "./x-search.js";

export const GROK_RESPONSES_URL = "https://api.x.ai/v1/responses";
export const GROK_DEFAULT_MODEL = "grok-4.3";
export const GROK_FRIENDLY_ERROR = "Sorry, something went wrong getting that answer. Try again.";
export const GROK_MISSING_KEY = "No Grok API key yet. Open Settings, paste your xAI key after XAI_API_KEY, save, or switch Answer with to Claude.";

export const GROK_X_SEARCH_LINE = `You also have x_search for live posts on X (Twitter). Use x_search for what people are saying or posting on X or Twitter right now: reactions, sentiment, and breaking chatter. Use web_search for background, facts, news articles, and everything else. If the user explicitly says to search Twitter or X, or to check X, use x_search. When they point at a tweet or post on their screen, answer from the screenshot first, and call x_search only if they want what people are saying or whether it is real. Accuracy is the top priority: choosing the right search matters more than avoiding an extra X search. Do not search when it is not needed. For breaking news, if several major accounts or outlets report the same thing and attribute it to a major outlet (NYT, Reuters, etc.), treat it as confirmed and say who reported it, e.g. 'The NYT broke it; The Spectator Index and Insiderwave posted it.' Don't say you're unsure when multiple big sources agree. If x_search is available, never say you can't look it up or that you're handing this off; call the right search. ${NOTABLE_HANDLE_LINE} ${PARENT_POST_LINE.replaceAll("search_x", "x_search")}`;

const SEARCH_ITEM = new Set(["web_search_call", "x_search_call", "custom_tool_call"]);

export function grokKey(env = process.env) {
  return String(env?.XAI_API_KEY || "").trim();
}

export function grokModelFor(settings) {
  const tier = settings?.tier === "fast" ? "fast" : "hard";
  const named = String(settings?.grok?.[tier] || settings?.grok?.model || "").trim();
  return named || GROK_DEFAULT_MODEL;
}

/** grok-4.3 is the only model that accepts effort none. */
export function grokSupportsEffortNone(model) {
  return String(model || "").trim().toLowerCase() === GROK_DEFAULT_MODEL;
}

export function grokReasoningEffort(settings) {
  const tier = settings?.tier === "fast" ? "fast" : "hard";
  const model = grokModelFor(settings);
  const chosen = String(settings?.grok?.effort?.[tier] || "").trim().toLowerCase();
  const fallback = tier === "fast" ? "none" : "low";
  const effort = chosen || fallback;
  if (effort === "none" && grokSupportsEffortNone(model)) return "none";
  if (effort === "none") return "low";
  if (["low", "medium", "high", "xhigh"].includes(effort)) return effort;
  return grokSupportsEffortNone(model) && tier === "fast" ? "none" : "low";
}

export function grokSystemPrompt(tier, { webSearch = false, xSearch = false } = {}) {
  const parts = [];
  if (tier === "fast" && !webSearch) parts.push(NEEDS_WEB_LINE);
  parts.push(SYSTEM_PROMPT);
  if (webSearch) parts.push(SEARCH_THEN_ANSWER.replaceAll("web search", "web_search"));
  if (xSearch) parts.push(GROK_X_SEARCH_LINE);
  if (tier === "fast") parts.push(webSearch ? FAST_REASON_LINE : FAST_ESCALATE_LINE);
  return parts.join(" ");
}

function grokUserContent(question, images) {
  const content = [];
  const labels = [];
  for (const image of images || []) {
    if (!image?.data) continue;
    const media = image.mediaType || "image/jpeg";
    content.push({
      type: "input_image",
      image_url: `data:${media};base64,${image.data}`,
    });
    if (image.monitor != null) labels.push(String(image.monitor));
  }
  let text = question;
  if (labels.length === 1) {
    const note = images[0]?.captureNote ? ` ${images[0].captureNote}` : "";
    text = `The attached screenshot is monitor ${labels[0]}.${note}\n\n${question}`;
  } else if (labels.length > 1) {
    text = `The attached screenshots are monitors ${labels.join(", ")} in that order.\n\n${question}`;
  }
  content.push({ type: "input_text", text });
  return content;
}

function grokHistory(history) {
  const items = [];
  for (const turn of history || []) {
    if (!turn?.question || !turn?.answer) continue;
    const images = turn.image?.data ? [turn.image] : [];
    items.push({
      role: "user",
      content: images.length ? grokUserContent(turn.question, images) : turn.question,
    });
    items.push({ role: "assistant", content: turn.answer });
  }
  return items;
}

export function grokMaxTokens(settings, { webSearch = false } = {}) {
  const tier = settings?.tier === "fast" ? "fast" : "hard";
  const table = webSearch ? settings?.models?.maxTokensSearch : settings?.models?.maxTokens;
  const value = Number(table?.[tier]);
  const fallback = tier === "fast" ? 2048 : (webSearch ? 2048 : 1200);
  if (!Number.isInteger(value) || value < 64 || value > 8192) return fallback;
  if (tier === "fast" && value < 1024) return fallback;
  return value;
}

/**
 * @param {{
 *   settings: object,
 *   question: string,
 *   images?: Array<{ monitor?: number, mediaType?: string, data: string, captureNote?: string }>,
 *   history?: Array<{ question: string, answer: string, image?: object }>,
 *   webSearch?: boolean,
 *   xSearch?: boolean,
 *   now?: Date,
 * }} input
 */
export function buildGrokRequestBody(input) {
  const settings = input.settings || {};
  const tier = settings.tier === "fast" ? "fast" : "hard";
  const history = input.history || [];
  const historyHasImage = history.some((turn) => turn?.image?.data);
  const images = historyHasImage ? [] : (input.images || []);
  const current = images.length ? grokUserContent(input.question, images) : input.question;
  const tools = [];
  if (input.webSearch) tools.push({ type: "web_search" });
  if (input.xSearch) tools.push({ type: "x_search", from_date: xSearchFromDate(input.now) });
  const body = {
    model: grokModelFor(settings),
    stream: true,
    store: false,
    reasoning: { effort: grokReasoningEffort(settings) },
    max_output_tokens: grokMaxTokens(settings, { webSearch: Boolean(input.webSearch) }),
    instructions: grokSystemPrompt(tier, {
      webSearch: Boolean(input.webSearch),
      xSearch: Boolean(input.xSearch),
    }),
    input: [
      ...grokHistory(history),
      { role: "user", content: current },
    ],
  };
  if (tools.length) body.tools = tools;
  return body;
}

function outputText(item) {
  const texts = [];
  const sources = [];
  const seen = new Set();
  for (const part of item?.content || []) {
    if (part?.text) texts.push(stripCitationMarkup(part.text));
    for (const note of part?.annotations || []) {
      const title = note?.title || note?.url || "";
      const url = note?.url || "";
      const key = `${title}|${url}`;
      if (!url || seen.has(key)) continue;
      seen.add(key);
      sources.push({ title: title || url, url });
    }
  }
  return { text: texts.join(""), sources };
}

export function extractGrokAnswer(json) {
  const output = json?.output || [];
  let start = 0;
  for (let index = 0; index < output.length; index += 1) {
    if (SEARCH_ITEM.has(output[index]?.type)) start = index + 1;
  }
  const texts = [];
  const sources = [];
  const seen = new Set();
  for (const item of output.slice(start)) {
    if (item?.type !== "message") continue;
    const parsed = outputText(item);
    if (parsed.text) texts.push(parsed.text);
    for (const source of parsed.sources) {
      const key = `${source.title}|${source.url}`;
      if (seen.has(key)) continue;
      seen.add(key);
      sources.push(source);
    }
  }
  if (!texts.length && typeof json?.output_text === "string") {
    texts.push(stripCitationMarkup(json.output_text));
  }
  return {
    text: texts.join("").replace(/[ \t]{2,}/g, " ").trim(),
    sources,
  };
}

export function grokSearchCounts(json) {
  let web = 0;
  let x = 0;
  for (const item of json?.output || []) {
    if (item?.type === "web_search_call") web += 1;
    if (item?.type === "x_search_call" || item?.type === "custom_tool_call") x += 1;
  }
  const details = json?.usage?.server_side_tool_usage_details || {};
  if (!web) web = Number(details.web_search_calls || details.web_searches) || 0;
  if (!x) x = Number(details.x_search_calls || details.x_searches) || 0;
  return { web, x, total: web + x };
}

export function grokCostUsd(usage) {
  const ticks = Number(usage?.cost_in_usd_ticks);
  if (!Number.isFinite(ticks) || ticks < 0) return 0;
  return ticks / 1e10;
}

export function grokExplainFailure(status) {
  if (status === 401 || status === 403) {
    return "xAI rejected the API key. Open Settings, check the Grok / xAI key, save, and ask again.";
  }
  if (status === 404) return "That Grok model was not found. Flip uses grok-4.3 by default.";
  if (status === 429) return "xAI is rate-limiting requests. Wait a few seconds and try again.";
  if (status >= 500) return "xAI had a server error. Try again in a moment.";
  return GROK_FRIENDLY_ERROR;
}

/**
 * Turn Responses API stream events into spoken sentences.
 * Search calls drop a lead-in the same way Claude tool blocks do.
 */
export function createGrokAssembler({ tools = false } = {}) {
  let answer = "";
  let emitted = 0;
  let spokenAny = false;
  let sawTool = false;
  let leadInReleased = false;
  let completed = null;
  let sawText = false;

  function take(flush) {
    const pieces = speechPiecesSoFar(answer, { flush });
    const fresh = pieces.slice(emitted);
    emitted += fresh.length;
    if (fresh.length) spokenAny = true;
    return fresh;
  }

  function holdLeadIn() {
    if (!tools || leadInReleased || sawTool) return false;
    return speechPiecesSoFar(answer, { flush: true }).length < 2;
  }

  return {
    get sawText() {
      return sawText;
    },
    push(event) {
      if (!event || typeof event !== "object") return { sentences: [], reset: false, search: "" };
      const type = String(event.type || "");
      if (type === "response.completed" && event.response) {
        completed = event.response;
        return { sentences: [], reset: false, search: "" };
      }
      if (
        type === "response.web_search_call.in_progress"
        || type === "response.web_search_call.searching"
        || type === "response.x_search_call.in_progress"
        || type === "response.x_search_call.searching"
        || (type === "response.output_item.added" && SEARCH_ITEM.has(event.item?.type))
      ) {
        const reset = spokenAny;
        sawTool = true;
        answer = "";
        emitted = 0;
        spokenAny = false;
        leadInReleased = false;
        const search = type.includes("x_search") || event.item?.type === "x_search_call" || event.item?.type === "custom_tool_call"
          ? "x"
          : "web";
        return { sentences: [], reset, search };
      }
      if (type === "response.output_text.delta" && event.delta) {
        sawText = true;
        answer += event.delta;
        if (holdLeadIn()) return { sentences: [], reset: false, search: "" };
        leadInReleased = leadInReleased || (tools && !sawTool);
        return { sentences: take(false), reset: false, search: "" };
      }
      return { sentences: [], reset: false, search: "" };
    },
    finish(json) {
      const source = json || completed;
      if (source) {
        const extracted = extractGrokAnswer(source);
        if (extracted.text) answer = extracted.text;
      }
      return { sentences: take(true), reset: false, response: source };
    },
    message() {
      return completed;
    },
  };
}
