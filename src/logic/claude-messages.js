/**
 * Build and read Anthropic Messages API payloads.
 *
 * The system prompt leads with the verdict, then at most one or two
 * sentences of context. A cutoff phrase stays one sentence.
 *
 * Web search is a server-side tool. Fast attaches it when web-search.js
 * says the question needs outside information. Hard always attaches it.
 * A follow-up puts the chain's screenshot on the first history question
 * and leaves the new question as text. A fresh question puts its screenshot
 * on the current message. Search bookkeeping is not stored.
 */

import { splitSentences } from "./speech-text.js";
import { X_SEARCH_USED } from "./x-search.js";

export const CUTOFF_LINE = "When the user's question includes a cutoff phrase like \"that's all I want to know\", \"that's it\", \"just tell me yes or no\", \"stop there\", or similar, answer in one short sentence (the verdict or the answer only) and don't continue, restate, or add background.";

export const VERDICT_LINE = "Lead with the verdict, then add at most one or two sentences of context that meaningfully change how the user reads it, then stop. Don't rehash or add background unless the user asks for more.";

export const NEWS_FOLLOW_LINE = "For news answers, like ones based on an X search or about breaking news, any sentences after the verdict must be a quick reaction or one supporting fact, like \"driven by earnings\" or \"traders are calling it overdone\", never setup, background, or history.";

export const OPENING_LINE = "Make the opening sentence state the verdict so it still holds if the rest of the answer adds nuance.";

export const READ_BACK_LINE = "Don't read back or quote text the user can already see on screen, like a tweet, headline, or X post card in the screenshot; refer to it briefly instead.";

export const SCREEN_ASIDE_LINE = "Don't describe or comment on the user's screen or the screenshot unless the user explicitly asks about what's on screen.";

export const SYSTEM_PROMPT = [
  "You are Flip, a voice assistant looking at the user's screen.",
  "The screenshot is context, not the only source.",
  VERDICT_LINE,
  NEWS_FOLLOW_LINE,
  OPENING_LINE,
  READ_BACK_LINE,
  "Don't describe the screen or list what's visible unless asked.",
  SCREEN_ASIDE_LINE,
  "If the question seems cut off, make your best guess from what's on screen and answer that.",
  "For \"is this a good deal\" questions: give a verdict plus the key numbers (current price vs average/typical) in 2-3 sentences.",
  "Answers are spoken aloud, so no markdown, lists, or URLs.",
  "When the user asks for online, live, current, price comparison, or anything not visible on screen, use web search when it is available, cite the sources briefly in speech-friendly words, and combine that with what is on screen.",
  CUTOFF_LINE,
].join(" ");

export const NOTABLE_HANDLE_LINE = "When the user asks for context on a tweet or X post visible on screen, check the visible author and reply @handles, weighing bio, roles, company or org ties, and follower count, and briefly call out who they are if they are notable, such as founders, executives, researchers, or major accounts, instead of dismissing them as \"someone replying.\"";

export const PARENT_POST_LINE = "Only when the user asks for context on a reply or quote-tweet on screen, use the one search_x call with the visible @handles and quote snippet to find the original parent post and thread context. Do not do that just because a quote-tweet is visible during an unrelated question, and do not add a second search_x call.";

export const SEARCH_THEN_ANSWER = `Web search is available. You have internet access through it. Use it for background, facts, news articles, prices, and anything the screenshot does not show. When the user points at their screen (this tweet or post, on my screen, look at this tweet, a monitor), answer from the screenshot first, and search only if the screenshot cannot answer, such as whether it is true or the background. Do not search when the screenshot already answers. Accuracy is the top priority. Cite the sources briefly in speech-friendly words and combine them with what is on screen. Never say you lack internet access, can't look online, can't verify, that a web lookup is needed, or that you are handing this off. Never say you can't tell from this screen, and never tell the user to search or look it up. Search, then answer. ${NOTABLE_HANDLE_LINE}`;

export const WEB_SEARCH_TOOL_TYPE = "web_search_20250305";
export const ESCALATE_TOKEN = "[[ESCALATE]]";
export const NEEDS_WEB_TOKEN = "[[NEEDS_WEB]]";
export const FAST_ESCALATE_LINE = "If web search is not available and the question needs online, live, current, price comparison, or anything not visible on screen, reply with exactly the token [[ESCALATE]] and nothing else instead of answering from the screenshot alone. Also reply with exactly [[ESCALATE]] and nothing else when the question needs multi-step research, careful reasoning, or you can't answer it confidently.";
export const FAST_REASON_LINE = "Reply with exactly the token [[ESCALATE]] and nothing else when the question needs multi-step research, careful reasoning, or you can't answer it confidently.";
export const NEEDS_WEB_LINE = "If web search is not available and answering well needs a web lookup, identifying a show, episode, product, person, or price, news, a situation, or anything current, reply with exactly [[NEEDS_WEB]] and nothing else. Example: [[NEEDS_WEB]]";

export const X_SEARCH_LINE = `You also have search_x for live posts on X (Twitter). Use search_x for what people are saying or posting on X or Twitter right now: reactions, sentiment, and breaking chatter. Use web search for background, facts, news articles, and everything else. If the user explicitly says to search Twitter or X, or to check X, use search_x. When they point at a tweet or post on their screen, answer from the screenshot first, and call search_x only if they want what people are saying or whether it is real. Accuracy is the top priority: choosing the right search matters more than avoiding an extra X search. Do not search when it is not needed. For breaking news, if several major accounts or outlets report the same thing and attribute it to a major outlet (NYT, Reuters, etc.), treat it as confirmed and say who reported it, e.g. 'The NYT broke it; The Spectator Index and Insiderwave posted it.' Don't say you're unsure when multiple big sources agree. If search_x is available, never say you can't look it up or that you're handing this off; call the right search. ${NOTABLE_HANDLE_LINE} ${PARENT_POST_LINE}`;

export const SEARCH_X_NAME = "search_x";

export const SEARCH_X_DESCRIPTION = "Search live posts on X (Twitter) from the last ~12 hours. Use it for what people are saying or posting on X right now: reactions, sentiment, and breaking chatter, and when the user explicitly says to search Twitter or X or to check X. Do not use it for background, facts, or news articles; those are web search. If the user is pointing at a tweet already on screen, skip this unless they want reactions or whether it is real. Also use this one call when they ask for context on a reply or quote-tweet on screen, with the visible @handles and quote snippet, to find the original parent post. Do not use it only because a quote-tweet is on screen. At most one call per question. Accuracy matters more than skipping a call.";

export function searchXTool() {
  return {
    name: SEARCH_X_NAME,
    description: SEARCH_X_DESCRIPTION,
    input_schema: {
      type: "object",
      properties: {
        query: { type: "string" },
      },
      required: ["query"],
    },
  };
}

export function xSearchEnabled(env = process.env) {
  return Boolean(String(env?.XAI_API_KEY || "").trim());
}

export function systemPromptFor(tier, { webSearch = false, xSearch = false } = {}) {
  const parts = [];
  if (tier === "fast" && !webSearch) parts.push(NEEDS_WEB_LINE);
  parts.push(SYSTEM_PROMPT);
  if (webSearch) parts.push(SEARCH_THEN_ANSWER);
  if (xSearch) parts.push(X_SEARCH_LINE);
  if (tier === "fast") parts.push(webSearch ? FAST_REASON_LINE : FAST_ESCALATE_LINE);
  return parts.join(" ");
}

/** Bubble text while Claude is working. Matches the tier actually used. */
export function thinkingLabel(tier) {
  return tier === "hard" ? "Thinking hard…" : "Thinking fast…";
}

/** Shown in the thinking bubble from the start of search_x until the answer text. */
export const CHECKING_X = "Checking X";

/**
 * Thinking fast/hard, then Checking X, then the answer.
 * search-x-done does not go back to Thinking. The label stays until "answer".
 */
export function askBubbleLabel(current, event) {
  if (event === "search-x" || event === "search-x-done") return CHECKING_X;
  if (event === "answer") return "";
  return current;
}

/**
 * Join the text blocks of a response and collect citation titles.
 * Thinking blocks and search bookkeeping are ignored on purpose.
 * When you send the reply on to the next API call inside one turn
 * (pause_turn), pass the original content array, not this summary.
 */
export function stripCitationMarkup(text) {
  return String(text || "")
    .replace(/<cite\b[^>]*>[\s\S]*?<\/cite>/gi, " ")
    .replace(/<\/?cite\b[^>]*>/gi, " ")
    .replace(/\[\^\d+\]/g, " ")
    .replace(/【[^】]*】/g, " ")
    .replace(/\[\d+\]/g, " ");
}

export function containsEscalate(text) {
  return String(text || "").includes(ESCALATE_TOKEN);
}

export function containsNeedsWeb(text) {
  return String(text || "").includes(NEEDS_WEB_TOKEN);
}

/** A Fast answer that admits it cannot look something up, even without the token. */
export function fastReplyNeedsWeb(text) {
  const normalized = String(text || "").toLowerCase();
  if (!normalized || containsNeedsWeb(text)) return false;
  return /\bweb lookup\b|\blook (?:it|this|that) up\b|\bonline\b|\binternet\b|\bsearch for\b|\bcan'?t verify\b|\bcannot verify\b|\bcan'?t confirm\b|\bcannot confirm\b|\bnot able to browse\b|\bfrom the screen alone\b|\bdon'?t have access\b|\bdo not have access\b/.test(normalized);
}

export function stripEscalate(text) {
  return String(text || "")
    .split(ESCALATE_TOKEN).join(" ")
    .split(NEEDS_WEB_TOKEN).join(" ")
    .replace(/\s+/g, " ")
    .trim();
}

export function describeResponse(message) {
  const types = (message?.content || []).map((block) => block?.type || "unknown");
  return {
    stopReason: message?.stop_reason || "none",
    types,
  };
}

const TOOL_BLOCK = new Set([
  "server_tool_use",
  "web_search_tool_result",
  "tool_use",
  "tool_result",
]);

/**
 * Text before a web search is the model's "let me check" line, not the
 * answer. Keep only the text that follows the last tool block. With no
 * tool, every text block is the answer.
 */
export function extractAnswer(message) {
  const content = message?.content || [];
  let start = 0;
  for (let index = 0; index < content.length; index += 1) {
    if (TOOL_BLOCK.has(content[index]?.type)) start = index + 1;
  }
  const texts = [];
  const sources = [];
  const seen = new Set();
  for (const block of content.slice(start)) {
    if (block?.type !== "text" || !block.text) continue;
    texts.push(stripCitationMarkup(block.text));
    for (const citation of block.citations || []) {
      const title = citation?.title || citation?.url || "";
      const url = citation?.url || "";
      const key = `${title}|${url}`;
      if (!title || seen.has(key)) continue;
      seen.add(key);
      sources.push({ title, url });
    }
  }
  return { text: texts.join("").replace(/[ \t]{2,}/g, " ").trim(), sources };
}

/** The assistant blocks from a pause_turn go back unchanged. */
export function continueAfterPause(messages, assistantContent) {
  return [...(messages || []), { role: "assistant", content: assistantContent }];
}

/**
 * What to do after one Fast or Hard reply.
 * Hard never escalates. Fast escalates at most once, after one no-search retry
 * when the text is empty.
 */
export function nextAskStep({
  tier = "fast",
  text = "",
  error = "",
  retriedWithoutSearch = false,
  escalated = false,
} = {}) {
  const visible = stripEscalate(text);
  const fast = tier === "fast" && !escalated;
  if (!fast) {
    if (error) return { action: "fail", reason: error };
    if (!visible) return { action: "fail", reason: "empty answer" };
    return { action: "answer", text: visible };
  }
  if (error) return { action: "escalate", reason: error };
  // A finished Fast answer is the answer. A second Hard call only happens
  // when Fast replies with the escalate token and no other text, so the
  // first call stays a short signal instead of a spoken answer.
  if (containsNeedsWeb(text) && !visible) return { action: "escalate", reason: "needs web" };
  if (containsEscalate(text) && !visible) return { action: "escalate", reason: "the model asked to escalate" };
  if (!visible) {
    if (!retriedWithoutSearch) return { action: "retry-without-search", reason: "empty answer" };
    return { action: "escalate", reason: "empty answer" };
  }
  return { action: "answer", text: visible };
}

export function shouldContinueTurn(stopReason) {
  return stopReason === "pause_turn";
}

function historyMessages(history) {
  const messages = [];
  for (const turn of history || []) {
    if (!turn?.question || !turn?.answer) continue;
    const images = turn.image?.data ? [turn.image] : [];
    messages.push({
      role: "user",
      content: images.length ? currentUserContent(turn.question, images) : turn.question,
    });
    messages.push({ role: "assistant", content: turn.answer });
  }
  return messages;
}

function currentUserContent(question, images) {
  const content = [];
  const labels = [];
  for (const image of images || []) {
    content.push({
      type: "image",
      source: {
        type: "base64",
        media_type: image.mediaType || "image/jpeg",
        data: image.data,
      },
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
  content.push({ type: "text", text });
  return content;
}

/**
 * @param {{
 *   model: string,
 *   maxTokens: number,
 *   history: Array<{ question: string, answer: string }>,
 *   question: string,
 *   images: Array<{ monitor?: number, mediaType?: string, data: string }>,
 *   webSearch: boolean,
 *   maxSearchUses?: number,
 *   thinking?: string,
 *   effort?: string,
 * }} input
 */
export function buildRequestBody(input) {
  const history = input.history || [];
  const historyHasImage = history.some((turn) => turn?.image?.data);
  const images = historyHasImage ? [] : (input.images || []);
  const current = images.length ? currentUserContent(input.question, images) : input.question;
  const body = {
    model: input.model,
    max_tokens: input.maxTokens,
    system: systemPromptFor(input.tier, {
      webSearch: Boolean(input.webSearch),
      xSearch: Boolean(input.xSearch),
    }),
    messages: [
      ...historyMessages(history),
      { role: "user", content: current },
    ],
  };

  if (input.thinking === "between_tools") body.thinking = { type: "between_tools" };
  else if (input.thinking === "adaptive") body.thinking = { type: "adaptive" };
  else if (input.thinking === "disabled" || input.tier === "fast") body.thinking = { type: "disabled" };

  if (input.effort && input.effort !== "off") body.output_config = { effort: input.effort };

  const tools = [];
  if (input.webSearch) {
    tools.push({
      type: WEB_SEARCH_TOOL_TYPE,
      name: "web_search",
      max_uses: input.maxSearchUses || 3,
    });
  }
  if (input.xSearch) tools.push(searchXTool());
  if (tools.length) body.tools = tools;

  return body;
}

/** Drop fields that some models reject, so one bad setting doesn't block the answer. */
export function withoutSpeedKnobs(body) {
  const copy = { ...body };
  delete copy.thinking;
  delete copy.output_config;
  return copy;
}

/**
 * Fast (Haiku) must not think. "off" sends thinking.type disabled, because
 * leaving the field out lets the model think anyway and a thinking block
 * can spend the whole max_tokens budget. Effort stays off. A 400 response
 * is not a billable call.
 */
export function modelRequestKnobs(settings) {
  const tier = settings?.tier === "fast" ? "fast" : "hard";
  const models = settings?.models || {};
  const thinkingChoice = models.thinking?.[tier];
  const effortChoice = models.effort?.[tier];
  const thinking = thinkingChoice === "off" || (tier === "fast" && !thinkingChoice)
    ? "disabled"
    : (thinkingChoice || (tier === "fast" ? "disabled" : settings?.thinking || ""));
  const effort = effortChoice === "off"
    ? ""
    : (effortChoice || (tier === "fast" ? "" : settings?.effort || ""));
  return { tier, thinking, effort };
}

export const FAST_MIN_TOKENS = 1024;

export function modelMaxTokens(settings, { webSearch = false } = {}) {
  const tier = settings?.tier === "fast" ? "fast" : "hard";
  const table = webSearch ? settings?.models?.maxTokensSearch : settings?.models?.maxTokens;
  const value = Number(table?.[tier]);
  const fallback = tier === "fast" ? 2048 : (webSearch ? 2048 : 1200);
  if (!Number.isInteger(value) || value < 64 || value > 8192) return fallback;
  if (tier === "fast" && value < FAST_MIN_TOKENS) return fallback;
  return value;
}

export function billableUsage(response) {
  if (!response?.ok || !response.json?.usage) return null;
  return response.json.usage;
}

export function withoutWebSearch(body) {
  const copy = { ...body };
  const tools = (body.tools || []).filter((tool) => tool?.name !== "web_search" && tool?.type !== WEB_SEARCH_TOOL_TYPE);
  if (tools.length) copy.tools = tools;
  else delete copy.tools;
  return copy;
}

export function hasWebSearch(body) {
  return (body?.tools || []).some((tool) => tool?.name === "web_search" || tool?.type === WEB_SEARCH_TOOL_TYPE);
}

function withoutSearchX(body) {
  const copy = { ...body };
  const tools = (body?.tools || []).filter((tool) => tool?.name !== SEARCH_X_NAME);
  if (tools.length) copy.tools = tools;
  else delete copy.tools;
  return copy;
}

function withSystemNote(system, note) {
  const text = String(system || "");
  if (!note || text.includes(note)) return text;
  return `${text}\n\n${note}`.trim();
}

/**
 * After search_x, web search is a server tool, so a prompt cannot reliably
 * keep it off. This reply is sent with the tool removed. The marker is the
 * only signal that the X result was not enough.
 */
export const AFTER_X_GATE_LINE = "For this reply only, web search is off and search_x is already done. Ignore the earlier instruction to search. If the search_x result already answers the question well enough, answer from it now. A light polish is fine if you keep the verdict and at most one or two sentences. If it does not answer the question well enough, reply with exactly [[NEEDS_WEB]] and nothing else. Do not start the spoken answer. Example: [[NEEDS_WEB]]";

export const AFTER_X_WEB_LINE = "The search_x result was not enough. Use web search now, then answer. Use one web search if one is enough. Keep the verdict and at most one or two sentences. Do not reply with [[NEEDS_WEB]].";

export const AFTER_X_ANSWER_LINE = "Web search is not available. Answer now from the search_x result. Keep the verdict and at most one or two sentences. Do not reply with [[NEEDS_WEB]].";

export function afterXGateRequest(body) {
  const copy = withoutSearchX(withoutWebSearch(body));
  copy.system = withSystemNote(body?.system, AFTER_X_GATE_LINE);
  return copy;
}

export function afterXWebRequest(body) {
  const copy = withoutSearchX(body);
  if (copy.tools) {
    copy.tools = copy.tools.map((tool) => {
      if (tool?.name !== "web_search" && tool?.type !== WEB_SEARCH_TOOL_TYPE) return tool;
      return { ...tool, max_uses: 1 };
    });
  }
  copy.system = withSystemNote(body?.system, AFTER_X_WEB_LINE);
  return copy;
}

/** One Claude request, from send to the response we kept. */
/** Two lines, numbers only, so the log can show how early the first sentence started. */
export function speechTimingLines({ askAt = 0, firstSpeechAt = 0, fullAt = 0 } = {}) {
  const ask = Number(askAt) || 0;
  const full = Number(fullAt) || ask;
  const first = Number(firstSpeechAt) || full;
  const queued = Math.max(0, Math.round(first - ask));
  const arrived = Math.max(0, Math.round(full - ask));
  const saved = Math.max(0, Math.round(full - first));
  return {
    first: `Timing: first speech queued ${queued} ms after ask`,
    full: `Timing: full answer ${arrived} ms after ask, saved ${saved} ms`,
  };
}

export function hopTimingLine({ phase = "", ms = 0, searches = 0 } = {}) {
  const label = phase === "judge" ? "post-X gate"
    : phase === "web" ? "web after X"
    : phase === "fallback" ? "fallback"
    : "first call";
  const rounded = Math.max(0, Math.round(Number(ms) || 0));
  const count = Math.max(0, Math.round(Number(searches) || 0));
  return `Timing: ${label} ${rounded} ms, web searches ${count}`;
}

export function afterXAnswerRequest(body) {
  const copy = withoutSearchX(withoutWebSearch(body));
  copy.system = withSystemNote(body?.system, AFTER_X_ANSWER_LINE);
  return copy;
}

/** Speech prep turns the underscore into a space before a sentence is spoken. */
function spokenNeedsWeb() {
  return NEEDS_WEB_TOKEN.split("_").join(" ");
}

function asNeedsWeb(text) {
  return String(text || "").split(spokenNeedsWeb()).join(NEEDS_WEB_TOKEN);
}

/** Marker alone (plus punctuation) means the X result was not enough. */
export function xGateDecision(text) {
  const raw = asNeedsWeb(text);
  if (!containsNeedsWeb(raw)) return "answer";
  const visible = stripEscalate(raw).replace(/[.!?,;:]+/g, " ").replace(/\s+/g, " ").trim();
  return visible ? "answer" : "web";
}

export function webAfterXLog({ run = false, ms = 0 } = {}) {
  if (run) return "Web after X: run (Claude said needed)";
  return `Web after X: skipped (${Math.max(0, Math.round(Number(ms) || 0))} ms since X result)`;
}

function heldAsMarker(text) {
  const compact = String(text || "").replace(/\s+/g, "").replace(/[.!?]+$/g, "");
  if (!compact) return true;
  const raw = NEEDS_WEB_TOKEN;
  const spoken = spokenNeedsWeb().replace(/\s+/g, "");
  return raw.startsWith(compact) || spoken.startsWith(compact);
}

function emitClean(onSentence, text) {
  const clean = stripEscalate(asNeedsWeb(text));
  if (!clean) return;
  const pieces = splitSentences(clean);
  const list = pieces.length ? pieces : [clean];
  for (const piece of list) onSentence?.(piece);
}

/**
 * Hold streamed sentences while they could still be [[NEEDS_WEB]].
 * A marker-only reply is dropped. Any real answer is released with the
 * marker removed, so TTS and the bubble never see it.
 */
export function createXSpeechGate(onSentence, onSpeechReset) {
  let pending = "";
  let released = false;
  return {
    onSentence(sentence) {
      if (!sentence) return;
      if (released) {
        emitClean(onSentence, sentence);
        return;
      }
      pending += sentence;
      if (heldAsMarker(pending)) return;
      released = true;
      const buffered = pending;
      pending = "";
      emitClean(onSentence, buffered);
    },
    finish(fullText) {
      if (xGateDecision(fullText) === "web") {
        if (released) onSpeechReset?.();
        pending = "";
        released = true;
        return "web";
      }
      if (!released && pending) {
        released = true;
        const buffered = pending;
        pending = "";
        emitClean(onSentence, buffered);
      }
      return "answer";
    },
  };
}

function toolInput(block) {
  if (block?.inputJson) {
    try {
      const parsed = JSON.parse(block.inputJson);
      if (parsed && typeof parsed === "object") return parsed;
    } catch {
      // A partial JSON delta is not a query.
    }
  }
  return block?.input && typeof block.input === "object" ? block.input : {};
}

/** Client tool calls in one assembled message. Server web_search blocks are not included. */
export function clientToolUses(message, name = SEARCH_X_NAME) {
  const uses = [];
  for (const block of message?.content || []) {
    if (block?.type !== "tool_use" || block.name !== name) continue;
    uses.push({ id: block.id, name: block.name, input: toolInput(block) });
  }
  return uses;
}

/**
 * The stream assembler adds text and inputJson onto every block. The
 * Messages API rejects those on server tools ("Extra inputs are not permitted").
 * Send back only the fields each block type allows.
 */
export function toolContentForApi(content) {
  return (content || []).map((block) => {
    if (block?.type === "server_tool_use") {
      return {
        type: "server_tool_use",
        id: block.id,
        name: block.name,
        input: toolInput(block),
      };
    }
    if (block?.type === "web_search_tool_result") {
      return {
        type: "web_search_tool_result",
        tool_use_id: block.tool_use_id,
        content: block.content,
      };
    }
    if (block?.type === "tool_use") {
      return {
        type: "tool_use",
        id: block.id,
        name: block.name,
        input: toolInput(block),
      };
    }
    if (block?.type === "thinking") {
      const thinking = typeof block.thinking === "string" ? block.thinking : "";
      const signature = typeof block.signature === "string" ? block.signature : "";
      const kept = { type: "thinking", thinking };
      if (signature) kept.signature = signature;
      return kept;
    }
    if (block?.type === "redacted_thinking") {
      return { type: "redacted_thinking", data: block.data || "" };
    }
    if (block?.type === "text") {
      const text = { type: "text", text: block.text || "" };
      if (block.citations) text.citations = block.citations;
      return text;
    }
    const copy = { ...block };
    delete copy.inputJson;
    if (copy.type !== "text") delete copy.text;
    return copy;
  });
}

/** A 400 that means this key cannot use web search. A schema error is not that. */
export function webSearchUnavailable(message) {
  const text = String(message || "").toLowerCase();
  if (!text) return false;
  if (/extra inputs are not permitted/.test(text)) return false;
  if (/messages\.\d/.test(text)) return false;
  const aboutSearch = text.includes("web search") || text.includes("web_search");
  if (!aboutSearch) return false;
  return /disabled|not enabled|not available|unsupported|unavailable/.test(text);
}

export const CLAUDE_FRIENDLY_ERROR = "Sorry, something went wrong getting that answer. Try again.";

/** What Flip may say. Raw API paths and status snippets stay in the log. */
export function spokenAskError(message) {
  const text = String(message || "").trim();
  if (!text) return CLAUDE_FRIENDLY_ERROR;
  if (/anthropic returned an error/i.test(text)) return CLAUDE_FRIENDLY_ERROR;
  if (/extra inputs are not permitted/i.test(text)) return CLAUDE_FRIENDLY_ERROR;
  if (/messages\.\d/i.test(text)) return CLAUDE_FRIENDLY_ERROR;
  if (/server_tool_use/i.test(text)) return CLAUDE_FRIENDLY_ERROR;
  if (/xai returned an error/i.test(text)) return CLAUDE_FRIENDLY_ERROR;
  return text;
}

/**
 * search_x can stop the turn while a server web_search in the same message
 * has not produced a result. Sending that server_tool_use back without the
 * web_search tool is a 400. Drop only those unfinished uses. A finished
 * search (the use and its result) stays. Thinking blocks stay in their
 * original order, signature included, so between_tools pairing still holds.
 * An unsigned empty thinking shell from the stream assembler is not a block
 * the API will accept, so it is left out.
 */
export function assistantContentAfterSearchX(content) {
  const blocks = toolContentForApi(content);
  const useIds = new Set();
  const resultIds = new Set();
  for (const block of blocks) {
    if (block?.type === "server_tool_use" && block.id) useIds.add(block.id);
    if (block?.type === "web_search_tool_result" && block.tool_use_id) resultIds.add(block.tool_use_id);
  }
  const paired = new Set([...useIds].filter((id) => resultIds.has(id)));
  return blocks.filter((block) => {
    if (block?.type === "server_tool_use") return paired.has(block.id);
    if (block?.type === "web_search_tool_result") return paired.has(block.tool_use_id);
    if (block?.type === "thinking" && !block.signature) return false;
    return true;
  });
}

export function continueAfterTools(messages, assistantContent, toolResults) {
  return [
    ...(messages || []),
    { role: "assistant", content: assistantContentAfterSearchX(assistantContent) },
    { role: "user", content: toolResults },
  ];
}

/**
 * A search_x stop is a client tool, not an escalation and not a pause_turn.
 * The first call runs. Another call in the same question gets an error
 * result and does not call xAI again. The spoken answer is the next hop.
 */
export async function resolveSearchXTurn({
  message,
  messages,
  alreadyUsed = false,
  search,
} = {}) {
  if (message?.stop_reason !== "tool_use") return null;
  const uses = clientToolUses(message);
  if (!uses.length) return null;
  const results = [];
  let used = Boolean(alreadyUsed);
  let costUsd = 0;
  let xSearchMs = 0;
  for (const use of uses) {
    if (used) {
      results.push({
        type: "tool_result",
        tool_use_id: use.id,
        is_error: true,
        content: X_SEARCH_USED,
      });
      continue;
    }
    used = true;
    let found;
    try {
      found = await search(String(use.input?.query || ""));
    } catch (error) {
      found = { text: `X search failed: ${error?.message || "error"}`, costUsd: 0 };
    }
    costUsd += Number(found?.costUsd) || 0;
    xSearchMs += Math.max(0, Number(found?.ms) || 0);
    results.push({
      type: "tool_result",
      tool_use_id: use.id,
      content: String(found?.text || "X search failed: empty"),
    });
  }
  return {
    alreadyUsed: used,
    costUsd,
    xSearchMs,
    messages: continueAfterTools(messages, message.content, results),
  };
}
