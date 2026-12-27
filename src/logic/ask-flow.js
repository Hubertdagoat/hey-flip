/**
 * What happens after you finish talking.
 *
 * This file does not import Electron, so the steps can be tested on any
 * computer. index.js wires it to the real mic, screen capture, the selected
 * model, and the voice.
 *
 * Order:
 *   1. Ignore silence (Whisper will invent words if we send it nothing).
 *   2. Transcribe.
 *   3. Pick one monitor from the words, or the screen under the mouse.
 *   4. Screenshot that monitor. Flip stays on screen.
 *   5. Ask Grok or Claude. A wake ask routes Fast or Hard from the question.
 *      Fast attaches web search when the question needs it.
 *      Hard always attaches web search, including after Fast escalates.
 *   6. Show the answer and speak it. A follow-up keeps the chain.
 *      A normal click starts a fresh conversation.
 */

import { parseMonitorReferences, fallbackNote } from "./monitor-parse.js";
import { questionCaptureTargets, resolveTargets } from "./monitors.js";
import { captureTargetsRespectingHidden } from "./monitor-choices.js";
import { HARD_SEARCH_RULES, needsWebSearch } from "./web-search.js";
import { routeQuestion } from "./ask-route.js";
import { audioBelowSpeech, isNonSpeechTranscript, isSilenceHallucination, normalizeTranscript, transcriptProblems } from "./transcript.js";
import { isPromptCanceled } from "./prompt-cancel.js";
import { capSpokenAnswer, prepareSpeechText, splitSentences } from "./speech-text.js";
import { CHECKING_X, askBubbleLabel, nextAskStep, speechTimingLines, spokenAskError, stripEscalate, thinkingLabel } from "./claude-messages.js";
import { chainHistory, keepScreenshot, rememberChain, sameMonitorTargets } from "./follow-up.js";
import { QA_PROVIDER_OFF, qaProviderChosen, qaProviderLabel, resolveClaudeModel, resolveGrokModel, resolveQaProvider } from "./qa-provider.js";

const MISSED = "Didn't catch that";
const SORRY = "Sorry, I didn't catch that";

/** Anything shorter than this is treated as an accidental click, not a question. */
export const MIN_UTTERANCE_SECONDS = 0.25;

/**
 * A quiet mic used to be thrown away before Whisper ran, with no log line.
 * Duration is the gate. Peak level is only logged. A couple of seconds of
 * audio, including a manual Done click, is always transcribed.
 */
export function shouldTranscribe({ sampleCount, sampleRate }) {
  const count = Number(sampleCount) || 0;
  const rate = Number(sampleRate) || 0;
  if (count <= 0 || rate <= 0) return false;
  return count / rate >= MIN_UTTERANCE_SECONDS;
}

export function createAskFlow({
  transcribe,
  capture,
  prepareCapture,
  answer,
  speak,
  loadContext,
  onState,
  log = () => {},
  onAnswer,
  onAsk,
  onEscalate,
  onAnswerStart,
  onSpeechStart,
  onAnswerEnd,
  onSpoken,
}) {
  let generation = 0;
  let followUp = false;
  /** @type {null | { first: { question: string, answer: string }, previous: { question: string, answer: string } | null, image: object | null, depth: number }} */
  let chain = null;

  function publish(mine, payload) {
    if (mine !== generation) return false;
    onState(payload);
    return true;
  }

  async function say(mine, text, extra = {}) {
    if (!publish(mine, { state: "talking", text, ...extra })) return;
    log(`Ask: speaking (${text.length} characters).`);
    let voiceError = "";
    try {
      await speak.speak(text);
    } catch (error) {
      voiceError = error?.message || "The voice could not play.";
      log(`Ask: voice failed: ${voiceError}`);
    }
    if (mine !== generation) return;
    onState({
      state: "idle",
      text,
      ...extra,
      voiceError,
      // Answers stay up for 20s after speech ends. The renderer owns that clock.
      autoHideMs: extra.autoHideMs ?? 20000,
    });
  }

  function stopStream(streamed) {
    streamed.voice?.stop?.();
    streamed.voice = null;
    streamed.sentences = [];
  }

  async function speakAnswer(mine, text, extra, streamed) {
    const pieces = splitSentences(text);
    const aligned = streamed.sentences.length > 0
      && pieces.slice(0, streamed.sentences.length).every((piece, index) => piece === streamed.sentences[index]);
    if (!aligned || !streamed.voice) {
      stopStream(streamed);
      await say(mine, text, extra);
      return;
    }
    if (!publish(mine, { state: "talking", text, ...extra })) {
      stopStream(streamed);
      return;
    }
    log(`Ask: speaking (${text.length} characters).`);
    for (const piece of pieces.slice(streamed.sentences.length)) {
      streamed.voice.sentence(piece);
      streamed.sentences.push(piece);
    }
    let voiceError = "";
    try {
      await streamed.voice.finish();
    } catch (error) {
      voiceError = error?.message || "The voice could not play.";
      log(`Ask: voice failed: ${voiceError}`);
    }
    if (mine !== generation) return;
    onState({
      state: "idle",
      text,
      ...extra,
      voiceError,
      autoHideMs: extra.autoHideMs ?? 20000,
    });
  }

  function showMissed(mine) {
    log("Ask: no question to send.");
    publish(mine, { state: "idle", text: MISSED, autoHideMs: 3000 });
  }

  function closeQuietly(mine) {
    log("Ask: no speech. Listening closed.");
    publish(mine, { state: "idle", text: "" });
  }

  return {
    cancel() {
      generation += 1;
      return speak.stop?.();
    },

    /**
     * A follow-up keeps this chain and its screenshot. Anything else
     * forgets both, so the next question is a new topic.
     */
    start({ followUp: next = false } = {}) {
      followUp = Boolean(next) && Boolean(chain?.first);
      if (!next) chain = null;
    },

    history() {
      if (!chain?.first) return [];
      const monitors = chain.image?.monitor != null ? [chain.image.monitor] : [];
      const rows = [{
        question: chain.first.question,
        answer: chain.first.answer,
        monitors: [...monitors],
      }];
      if (chain.previous) {
        rows.push({
          question: chain.previous.question,
          answer: chain.previous.answer,
          monitors: [...monitors],
        });
      }
      return rows;
    },

    /**
     * @param {{ pcm: Int16Array, sampleRate: number, peakRms: number }} utterance
     */
    async submit(utterance) {
      generation += 1;
      const mine = generation;
      const continuingAsk = followUp;
      followUp = false;
      const reviewTranscript = utterance?.reviewTranscript;
      const reviewing = typeof reviewTranscript === "function";
      await speak.stop?.();

      let context;
      try {
        context = loadContext();
      } catch (error) {
        await say(mine, error?.message || "Flip could not read its settings.");
        return { action: "idle" };
      }
      if (mine !== generation) return { action: "idle" };

      let { settings, numbered, cursor, nearestNumber } = context;
      let autoRoute = Boolean(context.autoRoute || settings.autoRoute);
      let tier = autoRoute
        ? "fast"
        : (context.tier || (settings.model && settings.models?.fast === settings.model ? "fast" : "hard"));
      const provided = String(utterance?.transcript || "").trim();
      const pcm = utterance?.pcm;
      const sampleRate = Number(utterance?.sampleRate) || 0;
      const peak = Number(utterance?.peakRms) || 0;
      const reason = utterance?.reason || "unknown";
      const sampleCount = pcm?.length || 0;
      let transcript = provided;

      if (!provided) {
        log(`Ask: ${sampleCount} samples at ${sampleRate} Hz, peak ${peak.toFixed(4)}, stop=${reason}.`);
        if (!shouldTranscribe({ sampleCount, sampleRate })) {
          log("Ask: audio was too short to transcribe.");
          if (reviewing && reviewTranscript("")?.action === "keep") return { action: "keep" };
          if (reviewing) {
            closeQuietly(mine);
            return { action: "idle" };
          }
          showMissed(mine);
          return { action: "idle" };
        }
        if (reason === "nospeech" || audioBelowSpeech(peak, settings.vadThreshold)) {
          closeQuietly(mine);
          return { action: "idle" };
        }
        if (!reviewing) publish(mine, { state: "thinking", text: autoRoute ? "Thinking…" : thinkingLabel(tier) });
        log("Ask: transcribing.");
        try {
          // The screenshot's getSources call blocks this process. Whisper has
          // to be handed off first, or the transcript waits out the capture.
          let armed = false;
          let release = () => {};
          const gate = new Promise((resolve) => { release = resolve; });
          const heard = transcribe(pcm, sampleRate, settings, {
            onDispatched() {
              if (armed) return;
              armed = true;
              prepareCapture?.();
              release();
            },
          });
          await Promise.race([gate, heard.then(() => {}, () => {})]);
          if (!armed) {
            armed = true;
            prepareCapture?.();
          }
          transcript = await heard;
        } catch (error) {
          log(`Ask: transcription failed: ${error?.message || error}`);
          await say(mine, error?.message || "Speech recognition failed.");
          return;
        }
        if (mine !== generation) return { action: "idle" };
      } else if (!reviewing) {
        publish(mine, { state: "thinking", text: autoRoute ? "Thinking…" : thinkingLabel(tier) });
      }

      transcript = normalizeTranscript(transcript);
      if (reviewing && (isSilenceHallucination(transcript) || isNonSpeechTranscript(transcript))) {
        const thin = reviewTranscript(transcript) || { action: "idle" };
        if (thin.action === "keep") return { action: "keep" };
        closeQuietly(mine);
        return { action: "idle" };
      }
      if (isSilenceHallucination(transcript)) {
        closeQuietly(mine);
        return { action: "idle" };
      }
      if (isPromptCanceled(transcript)) {
        log("Prompt canceled by user");
        publish(mine, { state: "idle", text: "" });
        return { action: "idle" };
      }
      log(`Ask: raw transcript: ${transcript || "(empty)"}`);
      log(`Ask: transcript: ${transcript || "(empty)"}`);
      if (isNonSpeechTranscript(transcript)) {
        log("Ask: transcript is a non-speech tag, not a question.");
        showMissed(mine);
        return { action: "idle" };
      }
      if (reviewing) {
        const decision = reviewTranscript(transcript) || { action: "ask" };
        if (decision.action === "keep") return { action: "keep" };
        if (decision.action === "idle") {
          closeQuietly(mine);
          return { action: "idle" };
        }
        if (decision.question) transcript = decision.question;
        try {
          context = loadContext();
        } catch (error) {
          await say(mine, error?.message || "Flip could not read its settings.");
          return { action: "idle" };
        }
        if (mine !== generation) return { action: "idle" };
        settings = context.settings;
        numbered = context.numbered;
        cursor = context.cursor;
        nearestNumber = context.nearestNumber;
        autoRoute = Boolean(context.autoRoute || settings.autoRoute);
        tier = autoRoute
          ? "fast"
          : (context.tier || (settings.model && settings.models?.fast === settings.model ? "fast" : "hard"));
      }
      const problem = transcriptProblems(transcript);
      if (problem.junk) {
        log(`Ask: transcript still looks wrong (${problem.reasons.join(", ")}). Not asking the model.`);
        await say(mine, SORRY, { autoHideMs: 8000 });
        return { action: "idle" };
      }

      if (!qaProviderChosen(settings)) {
        log("Ask: no API provider is on.");
        await say(mine, QA_PROVIDER_OFF, { autoHideMs: 8000 });
        return { action: "idle" };
      }

      publish(mine, { state: "thinking", text: autoRoute ? "Thinking…" : thinkingLabel(tier) });
      onAnswerStart?.();
      try {
      const continuing = continuingAsk && Boolean(chain?.first);
      const parsed = parseMonitorReferences(transcript, numbered.length);
      const namesOne = parsed.mode === "listed" && parsed.monitors.length > 0;
      const missingOnly = Boolean(parsed.ignored?.length) && !namesOne;
      const priorImage = continuing ? keepScreenshot(chain.image) : null;
      const reused = continuing && !namesOne && !missingOnly
        ? sameMonitorTargets(numbered, priorImage ? [priorImage.monitor] : []).slice(0, 1)
        : [];
      const resolved = reused.length
        ? reused
        : resolveTargets(parsed, numbered, cursor, nearestNumber || settings.characterMonitor);
      const captureReason = reused.length ? "follow-up" : (namesOne ? "named" : "mouse");
      const choice = questionCaptureTargets({
        reason: captureReason,
        targets: resolved,
        numbered,
        skipMonitors: settings.recorder?.skipMonitors,
      });
      const hiddenChoice = captureTargetsRespectingHidden({
        targets: choice.targets,
        numbered,
        hiddenIds: settings.hiddenMonitorIds,
      });
      const targets = hiddenChoice.targets;
      if (choice.redirected) {
        log(`Ask: mouse is on skipped monitor ${choice.from}, using monitor ${choice.to}.`);
      }
      if (hiddenChoice.redirected) {
        log(`Ask: monitor ${hiddenChoice.from} is hidden, using monitor ${hiddenChoice.to}.`);
      }
      const note = continuing ? "" : fallbackNote(parsed);
      const reuseImage = Boolean(reused.length && priorImage);
      if (missingOnly) {
        log(`Ask: monitor ${parsed.ignored[0]} is not connected. Using monitor ${targets[0]?.number} under the mouse.`);
      }

      let images = [];
      if (reuseImage) {
        images = [priorImage];
      } else {
        log(`Ask: capturing monitor ${targets[0]?.number ?? "none"} (${captureReason}).`);
        try {
          images = await capture(targets, settings);
        } catch (error) {
          log(`Ask: capture failed: ${error?.message || error}`);
          await say(mine, error?.message || "I could not capture the screen.");
          return;
        }
      }
      if (mine !== generation) return;

      const good = (images || []).filter((image) => image && image.data).slice(0, 1);
      if (!good.length) {
        await say(mine, "I could not capture the screen. Try again in a moment.");
        return;
      }
      const shot = good[0];
      if (!reuseImage) {
        const size = shot.width && shot.height ? ` ${shot.width}x${shot.height}` : "";
        log(`Ask: captured monitor ${shot.monitor} (${captureReason})${size}.`);
        if (missingOnly) {
          shot.captureNote = `Monitor ${parsed.ignored[0]} is not connected, so this is the screen under the mouse.`;
        }
      }
      const history = continuing ? chainHistory({ ...chain, image: shot }) : [];
      if (continuing) {
        log(`Ask: follow-up turn ${chain.depth}, sending first turn plus previous turn, original screenshot from monitor ${shot.monitor}.`);
      }

      const search = needsWebSearch(transcript, { prior: history });
      if (autoRoute) {
        const routed = routeQuestion(transcript, { prior: history });
        tier = routed.tier;
        log(`Ask: auto-route ${tier} (${routed.reason}).`);
      } else if (tier === "fast" && HARD_SEARCH_RULES.has(search.rule)) {
        tier = "hard";
        log("Ask: mode hard (question needs web).");
      }
      publish(mine, { state: "thinking", text: thinkingLabel(tier) });
      let escalated = false;
      let retriedWithoutSearch = false;

      function settingsFor(nextTier) {
        const provider = resolveQaProvider(settings);
        const model = provider === "claude" ? resolveClaudeModel(settings) : resolveGrokModel(settings);
        return { ...settings, tier: nextTier, model, qaProvider: provider };
      }

      function searchChoice(nextTier, forceOff) {
        if (forceOff) return { on: false, rule: null };
        if (nextTier === "hard") return { on: true, rule: search.rule || "hard" };
        return { on: true, rule: search.rule || "fast" };
      }

      const streamed = { voice: null, sentences: [] };
      let askedAt = Date.now();
      let answerClock = 0;
      let firstSpeechAt = 0;
      let announcedSpeech = false;
      let queuedSentence = false;
      let statusText = thinkingLabel(tier);
      function noteFirstSpeech() {
        if (!firstSpeechAt) firstSpeechAt = Date.now();
        if (announcedSpeech || !answerClock) return;
        announcedSpeech = true;
        log(speechTimingLines({
          askAt: answerClock,
          firstSpeechAt,
          fullAt: firstSpeechAt,
        }).first);
        onSpeechStart?.();
      }
      const onXSearch = () => {
        statusText = askBubbleLabel(statusText, "search-x");
        publish(mine, { state: "thinking", text: statusText });
      };
      const onSentence = (sentence) => {
        const clean = stripEscalate(sentence).trim();
        if (mine !== generation || !clean || /^[.!?]+$/.test(clean) || !speak.stream) return;
        if (!queuedSentence) {
          queuedSentence = true;
          log(`Voice: first sentence queued at ${Date.now() - askedAt} ms (streaming).`);
        }
        noteFirstSpeech();
        if (!streamed.voice) streamed.voice = speak.stream();
        streamed.sentences.push(clean);
        streamed.voice.sentence(clean);
        if (statusText === CHECKING_X) {
          statusText = askBubbleLabel(statusText, "answer");
          publish(mine, { state: "talking", text: streamed.sentences.join(" ") });
        }
      };
      const onSpeechReset = () => {
        stopStream(streamed);
        firstSpeechAt = 0;
        announcedSpeech = false;
        queuedSentence = false;
        onAnswerStart?.();
      };

      async function runModel(nextTier, choice) {
        const nextSettings = settingsFor(nextTier);
        log(`Ask: asking ${qaProviderLabel(nextSettings.qaProvider)} ${nextSettings.model} (${nextTier}, web search ${choice.on ? "on" : "off"}).`);
        askedAt = Date.now();
        queuedSentence = false;
        const result = await answer({
          question: transcript,
          images: continuing ? [] : good,
          history,
          settings: nextSettings,
          webSearch: choice.on,
          searchRule: choice.rule,
          onSentence,
          onSpeechReset,
          onXSearch,
        });
        const used = Number(result?.searchesUsed);
        if (Number.isFinite(used)) {
          log(`Ask: searches used ${used} (${nextTier}, web search ${choice.on ? "on" : "off"}).`);
        }
        return result;
      }

      answerClock = Date.now();
      onAsk?.({ tier, model: settingsFor(tier).model });
      let costUsd = 0;
      const noteCost = (value) => {
        const usd = Number(value?.costUsd);
        if (Number.isFinite(usd)) costUsd += usd;
      };
      let result;
      try {
        result = await runModel(tier, searchChoice(tier));
        noteCost(result);
      } catch (error) {
        result = { text: "", error: error?.message || "The model could not answer." };
      }
      if (mine !== generation) return;

      let text = "";
      while (mine === generation) {
        const step = nextAskStep({
          tier,
          text: result?.text || "",
          error: result?.error || "",
          retriedWithoutSearch,
          escalated,
        });
        if (step.action === "answer") {
          text = capSpokenAnswer(prepareSpeechText(step.text));
          break;
        }
        if (step.action === "retry-without-search") {
          retriedWithoutSearch = true;
          onSpeechReset();
          log("Ask: empty answer. Retrying without web search.");
          try {
            result = await runModel(tier, searchChoice(tier, true));
            noteCost(result);
          } catch (error) {
            result = { text: "", error: error?.message || "The model could not answer." };
          }
          continue;
        }
        if (step.action === "escalate") {
          escalated = true;
          tier = "hard";
          onSpeechReset();
          log(`Escalated to Hard: ${step.reason}`);
          onEscalate?.({ reason: step.reason });
          statusText = "Thinking harder…";
          if (!publish(mine, { state: "thinking", text: statusText })) return;
          try {
            result = await runModel("hard", searchChoice("hard"));
            noteCost(result);
          } catch (error) {
            const raw = error?.message || "The model could not answer.";
            log(`Ask: ${qaProviderLabel(settings.qaProvider)} failed: ${raw}`);
            await say(mine, spokenAskError(raw));
            return;
          }
          continue;
        }
        log(`Ask: ${qaProviderLabel(settings.qaProvider)} failed: ${step.reason}`);
        await say(mine, step.reason === "empty answer"
          ? `${qaProviderLabel(settings.qaProvider)} sent back an empty answer. Try asking again.`
          : spokenAskError(step.reason));
        return;
      }
      if (mine !== generation) return;
      const fullAt = Date.now();
      if (!firstSpeechAt) {
        firstSpeechAt = fullAt;
        log(speechTimingLines({ askAt: answerClock, firstSpeechAt, fullAt }).first);
      }
      log(speechTimingLines({ askAt: answerClock, firstSpeechAt, fullAt }).full);
      log(`Ask: ${qaProviderLabel(settings.qaProvider)} replied (${text.length} characters).`);
      if (!text) {
        await say(mine, `${qaProviderLabel(settings.qaProvider)} sent back an empty answer. Try asking again.`);
        return;
      }

      chain = rememberChain(continuing ? chain : null, {
        question: transcript,
        answer: text,
        image: shot,
      }, { replaceImage: !continuing || !reuseImage });
      onAnswer?.({
        question: transcript,
        answer: text,
        at: Date.now(),
        tier,
        costUsd,
        image: shot,
        pcm,
        sampleRate,
      });

      await speakAnswer(mine, text, { note }, streamed);
      if (mine === generation && String(text || "").trim()) {
        onSpoken?.({
          question: transcript,
          answer: text,
          totalMs: Date.now() - (answerClock || Date.now()),
          xSearchMs: Number(result?.xSearchMs) || 0,
          timestamp: new Date().toISOString(),
        });
      }
      return { action: "ask" };
      } finally {
        onAnswerEnd?.();
      }
    },
  };
}
