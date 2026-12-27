/**
 * Ask Grok through the xAI Responses API. The key is XAI_API_KEY.
 * Fast uses grok-4.3 with reasoning effort none. The reply streams, and
 * each finished sentence is handed to speech while later text is arriving.
 */

import {
  GROK_MISSING_KEY,
  GROK_RESPONSES_URL,
  buildGrokRequestBody,
  createGrokAssembler,
  extractGrokAnswer,
  grokCostUsd,
  grokExplainFailure,
  grokKey,
  grokSearchCounts,
} from "../logic/grok-messages.js";
import { pushSse } from "../logic/answer-stream.js";
import { log } from "./log.js";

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

function consumeGrokEvents(events, assembler, hooks, started) {
  for (const event of events) {
    const step = assembler.push(event);
    if (step.search === "x") hooks.onXSearch?.();
    if (step.reset) hooks.onSpeechReset?.();
    if (!hooks.sawText && assembler.sawText) {
      hooks.sawText = true;
      log("info", `Grok: first text delta at ${Date.now() - started} ms.`);
    }
    for (const sentence of step.sentences) hooks.onSentence?.(sentence);
  }
}

async function readGrokStream(reader, firstText, { tools, onSentence, onSpeechReset, onXSearch, started }) {
  const decoder = new TextDecoder();
  const sse = { buf: "" };
  const assembler = createGrokAssembler({ tools });
  const hooks = { onSentence, onSpeechReset, onXSearch, sawText: false };
  const take = (text) => consumeGrokEvents(pushSse(sse, text), assembler, hooks, started);
  if (firstText) take(firstText);
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    take(decoder.decode(value, { stream: true }));
  }
  take(decoder.decode());
  const tail = assembler.finish(assembler.message());
  if (tail.reset) onSpeechReset?.();
  for (const sentence of tail.sentences || []) onSentence?.(sentence);
  return tail.response || assembler.message();
}

export async function askGrok({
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
  const apiKey = grokKey();
  if (!apiKey) throw new Error(GROK_MISSING_KEY);

  const body = buildGrokRequestBody({
    settings,
    question,
    images,
    history,
    webSearch,
    xSearch: Boolean(apiKey),
  });
  const knobsTier = settings?.tier === "fast" ? "fast" : "hard";
  log("info", `Grok model: ${body.model} (${knobsTier}, reasoning ${body.reasoning?.effort || "off"}).`);
  log("info", `Question: ${question}`);
  const searchWhy = webSearch ? (searchRule || (knobsTier === "hard" ? "hard" : "matched")) : "off";
  log("info", webSearch ? `Web search on (${searchWhy}).` : "Web search off.");
  log("info", "X search on.");
  log("info", `Grok max_output_tokens ${body.max_output_tokens}.`);
  log("info", "Grok: stream on.");

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 90_000);
  const started = Date.now();
  try {
    const response = await fetch(GROK_RESPONSES_URL, {
      method: "POST",
      signal: controller.signal,
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${apiKey}`,
        accept: "text/event-stream",
      },
      body: JSON.stringify(body),
    });
    if (!response.ok) {
      const text = await response.text();
      log("error", `xAI ${response.status}: ${String(text || "").slice(0, 300)}`);
      throw new Error(grokExplainFailure(response.status));
    }
    let json = null;
    if (!response.body?.getReader) {
      const text = await response.text();
      try {
        json = JSON.parse(text);
      } catch {
        json = null;
      }
    } else {
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      const first = await reader.read();
      const head = decoder.decode(first.value || new Uint8Array(), { stream: !first.done });
      if (head.trimStart().startsWith("{")) {
        log("info", `Grok: stream off, body was JSON at ${Date.now() - started} ms.`);
        json = await readJsonBody(first.done ? null : reader, head);
      } else {
        json = await readGrokStream(first.done ? emptyReader() : reader, head, {
          tools: Boolean(body.tools),
          onSentence,
          onSpeechReset,
          onXSearch,
          started,
        });
      }
    }
    if (!json) throw new Error("Grok sent back an empty answer. Try asking again.");
    const extracted = extractGrokAnswer(json);
    const searches = grokSearchCounts(json);
    const costUsd = grokCostUsd(json.usage);
    if (json.usage) onUsage?.(json.usage, body.model, { costUsd, provider: "grok" });
    log("info", `Grok response: status=${json.status || "none"} searches=${searches.total}.`);
    log("info", `Timing: first call ${Date.now() - started} ms, web searches ${searches.web}`);
    return {
      ...extracted,
      searchesUsed: searches.total,
      costUsd,
      xSearchMs: searches.x ? Date.now() - started : 0,
    };
  } catch (error) {
    if (error?.name === "AbortError") throw new Error("Grok took too long to answer. Try again.");
    if (error?.message && /Grok|xAI|API key|rate-limiting|empty answer/i.test(error.message)) throw error;
    throw new Error("Could not reach xAI. Check your internet connection and try again.");
  } finally {
    clearTimeout(timer);
  }
}
