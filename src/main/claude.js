/**
 * Ask Claude. The key is ANTHROPIC_API_KEY from the .env file.
 * The model and the speed knobs come from settings.json.
 *
 * Web search is attached when the caller says so. Hard always asks for it.
 * If the account has web search turned off, we retry once without it.
 * If a model rejects the thinking/effort fields, we retry once without them.
 * A paused server-side search (stop_reason "pause_turn") is continued with
 * the assistant blocks unchanged, which is what the API requires.
 * search_x is a client tool. One call per question is run, then the same
 * turn continues with the tool result and web search turned off. If that
 * reply is only [[NEEDS_WEB]], the same turn is sent again with web search
 * on. The marker is never spoken. It does not escalate Fast to Hard.
 */

import {
  afterXAnswerRequest,
  afterXGateRequest,
  afterXWebRequest,
  billableUsage,
  buildRequestBody,
  continueAfterPause,
  createXSpeechGate,
  describeResponse,
  extractAnswer,
  hasWebSearch,
  hopTimingLine,
  modelMaxTokens,
  modelRequestKnobs,
  CLAUDE_FRIENDLY_ERROR,
  resolveSearchXTurn,
  shouldContinueTurn,
  stripEscalate,
  toolContentForApi,
  webAfterXLog,
  webSearchUnavailable,
  withoutSpeedKnobs,
  withoutWebSearch,
  xSearchEnabled,
} from "../logic/claude-messages.js";
import { searchX } from "./x-search.js";
import { searchUseCount } from "../logic/cost.js";
import { createAnswerAssembler, pushSse } from "../logic/answer-stream.js";
import { log } from "./log.js";

function explainFailure(status) {
  if (status === 401 || status === 403) {
    return "Anthropic rejected the API key. Open .env, check ANTHROPIC_API_KEY, save, and ask again.";
  }
  if (status === 404) {
    return 'That model was not found. In settings.json, set "model" to claude-sonnet-5-5 (or another current model id).';
  }
  if (status === 429) return "Anthropic is rate-limiting requests. Wait a few seconds and try again.";
  if (status >= 500) return "Anthropic had a server error. Try again in a moment.";
  return CLAUDE_FRIENDLY_ERROR;
}

function consumeStreamEvents(events, assembler, hooks, started) {
  for (const event of events) {
    if (!hooks.sawText && event?.type === "content_block_delta" && event.delta?.type === "text_delta") {
      hooks.sawText = true;
      log("info", `Claude: first text delta at ${Date.now() - started} ms.`);
    }
    const step = assembler.push(event);
    if (step.reset) hooks.onSpeechReset?.();
    for (const sentence of step.sentences) hooks.onSentence?.(sentence);
  }
}

async function readClaudeStream(reader, firstText, { tools, onSentence, onSpeechReset, started }) {
  const decoder = new TextDecoder();
  const sse = { buf: "" };
  const assembler = createAnswerAssembler({ tools });
  const hooks = { onSentence, onSpeechReset, sawText: false };
  const take = (text) => consumeStreamEvents(pushSse(sse, text), assembler, hooks, started);
  if (firstText) take(firstText);
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    take(decoder.decode(value, { stream: true }));
  }
  take(decoder.decode());
  const tail = assembler.finish();
  if (tail.reset) onSpeechReset?.();
  for (const sentence of tail.sentences || []) onSentence?.(sentence);
  return assembler.message();
}

async function readJsonBody(reader, firstText) {
  const decoder = new TextDecoder();
  let raw = firstText || "";
  if (reader) {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      raw += decoder.decode(value, { stream: true });
    }
    raw += decoder.decode();
  }
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function emptyReader() {
  return { async read() { return { done: true, value: undefined }; } };
}

async function postMessages(body, apiKey, apiVersion, hooks) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 90_000);
  const started = Date.now();
  try {
    const response = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      signal: controller.signal,
      headers: {
        "content-type": "application/json",
        "x-api-key": apiKey,
        "anthropic-version": apiVersion || "2026-10-21",
        accept: "text/event-stream",
      },
      body: JSON.stringify({ ...body, stream: true }),
    });
    if (!response.ok || !response.body?.getReader) {
      const text = await response.text();
      let json = null;
      try {
        json = JSON.parse(text);
      } catch {
        json = null;
      }
      return { ok: response.ok, status: response.status, text, json };
    }
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    const first = await reader.read();
    const head = decoder.decode(first.value || new Uint8Array(), { stream: !first.done });
    if (head.trimStart().startsWith("{")) {
      log("info", `Claude: stream off, body was JSON at ${Date.now() - started} ms.`);
      const json = await readJsonBody(first.done ? null : reader, head);
      return { ok: true, status: response.status, text: head, json };
    }
    const json = await readClaudeStream(first.done ? emptyReader() : reader, head, {
      tools: Boolean(body.tools),
      onSentence: hooks?.onSentence,
      onSpeechReset: hooks?.onSpeechReset,
      started,
    });
    return { ok: true, status: response.status, text: "", json };
  } catch (error) {
    if (error?.name === "AbortError") throw new Error("Claude took too long to answer. Try again.");
    throw new Error("Could not reach Anthropic. Check your internet connection and try again.");
  } finally {
    clearTimeout(timer);
  }
}

async function sendWithFallbacks(body, apiKey, apiVersion, hooks) {
  let payload = body;
  let droppedSearch = false;
  let droppedKnobs = false;

  for (let attempt = 0; attempt < 3; attempt += 1) {
    const response = await postMessages(payload, apiKey, apiVersion, hooks);
    if (response.ok && response.json) return { response, payload };
    const raw = response.json?.error?.message || response.text || "";
    log("error", `Anthropic ${response.status}: ${raw.slice(0, 300)}`);

    if (response.status === 400 && !droppedSearch && payload.tools && webSearchUnavailable(raw)) {
      droppedSearch = true;
      payload = withoutWebSearch(payload);
      log("info", "Web search is not available for this key. Answering without it.");
      continue;
    }
    if (
      response.status === 400 &&
      !droppedKnobs &&
      (payload.thinking || payload.output_config) &&
      /thinking|effort|output_config/i.test(raw)
    ) {
      droppedKnobs = true;
      payload = withoutSpeedKnobs(payload);
      log("info", "This model rejected the speed settings. Retrying without them.");
      continue;
    }
    throw new Error(explainFailure(response.status));
  }
  throw new Error("Claude could not answer. Try again.");
}

export async function askClaude({
  question,
  images,
  history,
  settings,
  webSearch,
  searchRule,
  onUsage,
  onSentence,
  onSpeechReset,
  onXSearch,
}) {
  const apiKey = String(process.env.ANTHROPIC_API_KEY || "").trim();
  if (!apiKey || apiKey.includes("your-key-here")) {
    throw new Error("No API key yet. Copy .env.example to .env, paste your key after ANTHROPIC_API_KEY=, save, and ask again.");
  }

  const knobs = modelRequestKnobs(settings);
  log("info", `Claude model: ${settings.model} (${knobs.tier}, thinking ${knobs.thinking || "off"}).`);
  log("info", `Question: ${question}`);
  const searchWhy = webSearch ? (searchRule || (knobs.tier === "hard" ? "hard" : "matched")) : "off";
  log("info", webSearch ? `Web search on (${searchWhy}).` : "Web search off.");
  const xSearch = xSearchEnabled();
  log("info", xSearch ? "X search on." : "X search off.");

  let body = buildRequestBody({
    model: settings.model,
    maxTokens: modelMaxTokens(settings, { webSearch }),
    history,
    question,
    images,
    webSearch,
    xSearch,
    maxSearchUses: settings.webSearch.maxUses,
    thinking: knobs.thinking,
    effort: knobs.effort,
    tier: knobs.tier,
  });
  log("info", `Claude max_tokens ${body.max_tokens}.`);
  log("info", "Claude: stream on.");

  let messages = body.messages;
  let base = body;
  let extracted = { text: "", sources: [] };
  let searchesUsed = 0;
  let costUsd = 0;
  let xUsed = false;
  let xCost = 0;
  let xSearchMs = 0;
  let xPhase = "";
  let xResultAt = 0;
  let webSearchOk = Boolean(webSearch);
  let hopLimit = 4;
  for (let hop = 0; hop < hopLimit; hop += 1) {
    let request = { ...base, messages };
    if (xPhase === "judge") request = afterXGateRequest(request);
    else if (xPhase === "web") request = afterXWebRequest(request);
    else if (xPhase === "fallback") request = afterXAnswerRequest(request);
    const gate = xPhase ? createXSpeechGate(onSentence, onSpeechReset) : null;
    const hopStarted = Date.now();
    const { response, payload } = await sendWithFallbacks(
      request,
      apiKey,
      settings.apiVersion,
      gate
        ? { onSentence: (sentence) => gate.onSentence(sentence), onSpeechReset }
        : { onSentence, onSpeechReset },
    );
    if (xPhase !== "judge") base = payload;
    if (hasWebSearch(request) && !hasWebSearch(payload)) webSearchOk = false;
    const usage = billableUsage(response);
    if (usage) {
      searchesUsed += searchUseCount(usage);
      const reported = onUsage?.(usage, payload.model);
      const usd = Number(reported?.usd);
      if (Number.isFinite(usd)) costUsd += usd;
    }
    const described = describeResponse(response.json);
    log("info", `Claude response: stop_reason=${described.stopReason} blocks=${described.types.join(", ") || "none"}.`);
    const hopSearches = usage ? searchUseCount(usage) : 0;
    log("info", hopTimingLine({ phase: xPhase, ms: Date.now() - hopStarted, searches: hopSearches }));
    extracted = extractAnswer(response.json);
    if (xPhase && described.stopReason !== "pause_turn") {
      const verdict = gate.finish(extracted.text);
      if (verdict === "web" && xPhase !== "fallback") {
        if (xPhase === "judge") log("info", webAfterXLog({ run: true }));
        xPhase = webSearchOk && xPhase === "judge" ? "web" : "fallback";
        hopLimit = Math.max(hopLimit, hop + 3);
        continue;
      }
      if (xPhase === "judge") {
        log("info", webAfterXLog({ run: false, ms: Date.now() - xResultAt }));
      }
      extracted = { ...extracted, text: stripEscalate(extracted.text) };
      break;
    }
    const xTurn = await resolveSearchXTurn({
      message: response.json,
      messages,
      alreadyUsed: xUsed,
      search: (query) => {
        onXSearch?.();
        return searchX({ query });
      },
    });
    if (xTurn && hop < hopLimit - 1) {
      xUsed = xTurn.alreadyUsed;
      xCost += xTurn.costUsd;
      xSearchMs += Math.max(0, Number(xTurn.xSearchMs) || 0);
      messages = xTurn.messages;
      xPhase = "judge";
      xResultAt = Date.now();
      hopLimit = Math.max(hopLimit, 6);
      log("info", "Claude asked for X. Continuing with the search result.");
      continue;
    }
    if (shouldContinueTurn(described.stopReason) && hop < hopLimit - 1 && Array.isArray(response.json?.content)) {
      messages = continueAfterPause(messages, toolContentForApi(response.json.content));
      log("info", "Claude paused for a server tool. Continuing the same turn.");
      continue;
    }
    break;
  }
  log("info", `Searches used: ${searchesUsed} (${knobs.tier}, web search ${webSearch ? "on" : "off"}).`);
  return { ...extracted, searchesUsed, costUsd: costUsd + xCost, xSearchMs };
}
