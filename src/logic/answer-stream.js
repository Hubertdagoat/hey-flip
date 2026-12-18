/**
 * Turn a streaming Claude reply into the same sentences the voice already
 * speaks. The splitter is splitSentences. A finished sentence is handed
 * off while later text is still arriving. A one-line lead-in stays held
 * until that same text block continues into a second sentence, so it is
 * not spoken before or between tools. A later text block is the answer
 * continuing, which is how cited web answers arrive, so a sentence that
 * already ended is handed off then. A pause_turn does not speak.
 */

import { capSpokenAnswer, prepareSpeechText, splitSentences } from "./speech-text.js";

const TOOL_BLOCK = new Set([
  "server_tool_use",
  "web_search_tool_result",
  "tool_use",
  "tool_result",
]);

/** Sentences the splitter has closed. The trailing fragment stays put. */
export function speechPiecesSoFar(text, { flush = false } = {}) {
  const spoken = capSpokenAnswer(prepareSpeechText(text));
  const pieces = splitSentences(spoken);
  if (!pieces.length) return [];
  if (flush) return pieces;
  const trimmed = spoken.trimEnd();
  if (/[.!?]["')\]]*$/.test(trimmed)) return pieces;
  return pieces.slice(0, -1);
}

export function pushSse(state, chunk) {
  state.buf = `${state.buf || ""}${chunk}`;
  const events = [];
  let split = state.buf.indexOf("\n\n");
  while (split !== -1) {
    const raw = state.buf.slice(0, split);
    state.buf = state.buf.slice(split + 2);
    const data = raw
      .split("\n")
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice(5).trim())
      .join("\n");
    if (data && data !== "[DONE]") {
      try {
        events.push(JSON.parse(data));
      } catch {
        // A partial or keepalive frame is not an answer.
      }
    }
    split = state.buf.indexOf("\n\n");
  }
  return events;
}

function freshPieces(answer, emitted, flush) {
  const pieces = speechPiecesSoFar(answer, { flush });
  return pieces.slice(emitted);
}

/**
 * Assemble one Claude stream. `tools` means a later block may be a search.
 * The first closed sentence is held while it might still be a one-line
 * lead-in. It is released when that same text block continues into the
 * next sentence, or when another text block starts. A tool block drops
 * anything still held, and resets speech that was already released.
 */
export function createAnswerAssembler({ tools = false } = {}) {
  const content = [];
  let stopReason = null;
  let usage = null;
  let sawTool = false;
  let answer = "";
  let emitted = 0;
  let spokenAny = false;
  let holdIndex = null;
  let leadInReleased = false;

  function take(flush) {
    const pieces = freshPieces(answer, emitted, flush);
    emitted += pieces.length;
    if (pieces.length) spokenAny = true;
    return pieces;
  }

  /** True while a one-line lead-in might still be followed by a tool. */
  function holdLeadIn(index) {
    if (!tools || leadInReleased) return false;
    if (holdIndex == null) holdIndex = index;
    // Citations split one answer across text blocks. A new text block is
    // the answer continuing, not a reason to keep the first sentence.
    if (index !== holdIndex) return false;
    return speechPiecesSoFar(answer, { flush: true }).length < 2;
  }

  function releaseHeldAnswer() {
    if (!tools || leadInReleased || holdIndex == null) return null;
    leadInReleased = true;
    return take(false);
  }

  return {
    push(event) {
      if (!event || typeof event !== "object") return { sentences: [], reset: false };
      if (event.type === "message_start" && event.message?.usage) usage = { ...event.message.usage };
      if (event.type === "content_block_start") {
        const block = {
          ...(event.content_block || {}),
          text: event.content_block?.text || "",
          inputJson: "",
        };
        content[event.index ?? content.length] = block;
        if (TOOL_BLOCK.has(block.type)) {
          const reset = spokenAny;
          sawTool = true;
          answer = "";
          emitted = 0;
          spokenAny = false;
          holdIndex = null;
          leadInReleased = false;
          return { sentences: [], reset };
        }
        if (block.type === "text" && (event.index ?? 0) !== holdIndex) {
          const released = releaseHeldAnswer();
          if (released) return { sentences: released, reset: false };
        }
        return { sentences: [], reset: false };
      }
      if (event.type === "content_block_delta" && event.delta?.type === "input_json_delta") {
        const block = content[event.index];
        if (block) block.inputJson = `${block.inputJson || ""}${event.delta.partial_json || ""}`;
        return { sentences: [], reset: false };
      }
      if (event.type === "content_block_delta" && event.delta?.type === "thinking_delta") {
        const block = content[event.index];
        if (block) block.thinking = `${block.thinking || ""}${event.delta.thinking || ""}`;
        return { sentences: [], reset: false };
      }
      if (event.type === "content_block_delta" && event.delta?.type === "signature_delta") {
        const block = content[event.index];
        if (block) block.signature = `${block.signature || ""}${event.delta.signature || ""}`;
        return { sentences: [], reset: false };
      }
      if (event.type === "content_block_delta" && event.delta?.type === "text_delta") {
        const block = content[event.index];
        if (block) block.text = `${block.text || ""}${event.delta.text || ""}`;
        if (block?.type === "text") {
          answer += event.delta.text || "";
          if (holdLeadIn(event.index)) return { sentences: [], reset: false };
          leadInReleased = leadInReleased || (tools && !sawTool);
          return { sentences: take(false), reset: false };
        }
        return { sentences: [], reset: false };
      }
      if (event.type === "message_delta") {
        stopReason = event.delta?.stop_reason || stopReason;
        if (event.usage) usage = { ...(usage || {}), ...event.usage };
      }
      return { sentences: [], reset: false };
    },
    finish() {
      if (stopReason === "pause_turn") {
        return { sentences: [], reset: spokenAny };
      }
      if (!answer && !sawTool) {
        const texts = [];
        for (const block of content) {
          if (block?.type === "text" && block.text) texts.push(block.text);
        }
        answer = texts.join("");
      }
      return { sentences: take(true), reset: false };
    },
    message() {
      return {
        content: content.filter(Boolean),
        stop_reason: stopReason,
        usage,
      };
    },
  };
}
