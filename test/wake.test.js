import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { transcriptProblems } from "../src/logic/transcript.js";
import {
  allowBargeIn,
  decideWake,
  enqueueWakeClip,
  keepWakeTranscript,
  listeningShownLine,
  owwFireAction,
  owwWakeVerdict,
  wakeEnergyOk,
  WAKE_CONFIRM_MS,
  owwUtterance,
  parseWake,
  questionSilenceAction,
  shouldShowListening,
  whisperClosedClipUi,
  whisperPeekAction,
  WHISPER_WAKE_MAX_MS,
  stripLeadingWake,
  wakeArmed,
  wakeOverlapChunks,
  wakeQuestionDecision,
  wakeSpotting,
  QUESTION_END_SILENCE_MS,
  WAKE_OVERLAP_MS,
  WAKE_QUESTION_WAIT_MS,
  WAKE_QUEUE_MAX,
} from "../src/logic/wake.js";

test("speech with no wake phrase never shows the listening UI", () => {
  assert.equal(shouldShowListening({ source: "whisper", transcript: "is punch the monkey dead" }), false);
  assert.equal(shouldShowListening({ source: "whisper", transcript: "what is the weather like today" }), false);
  assert.equal(shouldShowListening({ source: "whisper", transcript: "" }), false);
  assert.equal(shouldShowListening({ source: "whisper", transcript: "hey flip what is the boiling point of water" }), true);
  assert.equal(shouldShowListening({ source: "whisper", transcript: "they flip hard tell me about this" }), true);
  assert.equal(shouldShowListening({ source: "oww", transcript: "" }), true);
  assert.equal(shouldShowListening({ source: "follow-up", transcript: "" }), true);
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const recorder = readFileSync(path.join(root, "src/renderer/recorder/recorder.js"), "utf8");
  const session = readFileSync(path.join(root, "src/main/app-session.js"), "utf8");
  assert.equal(recorder.includes("wakeSpeech("), false);
  assert.equal(session.includes("flip:wake-speech"), false);
  assert.match(session, /whisperPeekAction/);
});

test("timeout keeps the wake", () => {
  const kept = owwWakeVerdict({
    score: 1,
    rms: 0.05,
    peak: 0.2,
    voicedMs: 480,
    samples: 30400,
    sampleRate: 16000,
    outcome: "timeout",
  });
  assert.equal(kept.action, "confirm");
  assert.equal(kept.reason, "timeout");
  assert.match(kept.log, /30400 samples at 16000 Hz, rms 0\.050, timeout/);
  assert.equal(WAKE_CONFIRM_MS, 1200);
});

test("empty keeps the wake", () => {
  const kept = owwWakeVerdict({
    score: 0.98,
    rms: 0.05,
    peak: 0.2,
    voicedMs: 480,
    samples: 30400,
    outcome: "empty",
    whisperText: "",
  });
  assert.equal(kept.action, "confirm");
  assert.equal(kept.reason, "empty");
  const failed = owwWakeVerdict({
    score: 0.98,
    rms: 0.05,
    peak: 0.2,
    voicedMs: 480,
    outcome: "error",
  });
  assert.equal(failed.action, "confirm");
  assert.equal(failed.reason, "error");
});

test("non-empty mismatch rejects", () => {
  const ahem = owwWakeVerdict({
    score: 0.98,
    rms: 0.05,
    peak: 0.2,
    voicedMs: 400,
    samples: 28000,
    outcome: "text",
    whisperText: "ahem",
  });
  assert.equal(ahem.action, "reject");
  assert.equal(ahem.reason, "mismatch");
  assert.match(ahem.log, /mismatch, whisper heard "ahem"/);
  const hey = owwWakeVerdict({
    score: 0.98,
    rms: 0.05,
    peak: 0.2,
    voicedMs: 480,
    outcome: "text",
    whisperText: "hey flip",
  });
  assert.equal(hey.action, "confirm");
  assert.equal(hey.mode, "fast");
  const hard = owwWakeVerdict({
    score: 0.91,
    rms: 0.06,
    peak: 0.25,
    voicedMs: 700,
    outcome: "text",
    whisperText: "hey flip hard what is this",
  });
  assert.equal(hard.action, "confirm");
  assert.equal(hard.mode, "fast");
});

test("yawn with low voiced energy rejects", () => {
  assert.equal(wakeEnergyOk({ rms: 0.004, peak: 0.01, voicedMs: 400 }), false);
  const quiet = owwWakeVerdict({
    score: 0.98,
    rms: 0.004,
    peak: 0.02,
    voicedMs: 80,
    samples: 30400,
    outcome: "text",
    whisperText: "hey flip",
  });
  assert.equal(quiet.action, "reject");
  assert.equal(quiet.reason, "energy");
  const yawn = owwWakeVerdict({
    score: 0.98,
    rms: 0.04,
    peak: 0.2,
    voicedMs: 1500,
    samples: 30400,
    outcome: "empty",
  });
  assert.equal(yawn.action, "reject");
  assert.equal(yawn.reason, "energy");
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const recorder = readFileSync(path.join(root, "src/renderer/recorder/recorder.js"), "utf8");
  assert.match(recorder, /sendOwwAudio\(raw\)/);
});

test("openWakeWord takes over a whisper clip and a confirmed peek hands off", () => {
  assert.equal(owwFireAction({ listening: false, phase: "listening" }), "wake");
  assert.equal(owwFireAction({ listening: false, phase: "listening", whisperClip: true }), "wake");
  assert.equal(owwFireAction({ listening: true, phase: "listening", whisperClip: true }), "ignore");
  assert.equal(owwFireAction({ listening: false, phase: "idle", whisperClip: true }), "wake");
  assert.equal(owwFireAction({ phase: "thinking", speaking: false }), "ignore");
  assert.equal(whisperPeekAction("hey flip what is the boiling point of water"), "handoff");
  assert.equal(whisperPeekAction("they flip hard tell me about this"), "handoff");
  assert.equal(whisperPeekAction("is punch the monkey dead"), "continue");
  assert.equal(whisperPeekAction("what is the weather"), "continue");
  assert.equal(whisperClosedClipUi({ wakeConfirmed: true }), "thinking");
  assert.equal(whisperClosedClipUi({ wakeConfirmed: false }), "hold");
  assert.equal(WHISPER_WAKE_MAX_MS <= 5000, true);
  assert.equal(QUESTION_END_SILENCE_MS, 1750);
});

test("hey flip wakes, drops a leftover fast or hard, and keeps a question said in the same breath", () => {
  assert.deepEqual(parseWake("Hey Flip fast"), { mode: "fast", question: "" });
  assert.deepEqual(parseWake("Hey Flip hard"), { mode: "fast", question: "" });
  assert.deepEqual(parseWake("Hey Flip"), { mode: "fast", question: "" });
  assert.deepEqual(parseWake("hey flip"), { mode: "fast", question: "" });
  assert.deepEqual(parseWake("hay flip"), { mode: "fast", question: "" });
  assert.deepEqual(parseWake("hey, flip."), { mode: "fast", question: "" });
  assert.deepEqual(parseWake("a flip"), { mode: "fast", question: "" });
  assert.deepEqual(parseWake("hey phillip"), { mode: "fast", question: "" });
  assert.deepEqual(parseWake("Hey Flip hard, what's this error?"), {
    mode: "fast",
    question: "what's this error",
  });
  assert.deepEqual(parseWake("hey flip what's on monitor 2"), {
    mode: "fast",
    question: "what's on monitor 2",
  });
  assert.deepEqual(parseWake("hey fliphard"), { mode: "fast", question: "" });
  assert.deepEqual(parseWake("HEY FLIPHARD"), { mode: "fast", question: "" });
  assert.deepEqual(parseWake("hey flipfast what time is it"), { mode: "fast", question: "what time is it" });
  assert.deepEqual(parseWake("hey flip-hard"), { mode: "fast", question: "" });
  assert.deepEqual(parseWake("hey flip hard."), { mode: "fast", question: "" });
  assert.deepEqual(parseWake("hey fliphart"), { mode: "fast", question: "" });
  assert.deepEqual(parseWake("heyfliphard search twitter"), { mode: "fast", question: "search twitter" });
  assert.deepEqual(parseWake("hey flip hard drive is failing"), {
    mode: "fast",
    question: "hard drive is failing",
  });
  assert.equal(parseWake("hey flipper"), null);
  assert.deepEqual(
    wakeQuestionDecision("hey fliphard can you search on twitter and tell me if people like santiago abascal", { elapsedMs: 1000 }),
    {
      action: "ask",
      mode: "fast",
      modeSet: false,
      question: "can you search on twitter and tell me if people like santiago abascal",
    },
  );
  assert.equal(
    wakeQuestionDecision("hey flipfast can you search on twitter", { elapsedMs: 1000 }).mode,
    "fast",
  );
  assert.equal(
    wakeQuestionDecision("hey flipfast can you search on twitter", { elapsedMs: 1000 }).modeSet,
    false,
  );
});

test("ordinary speech is not a wake phrase", () => {
  const misses = [
    "",
    "flip",
    "hey",
    "hey google",
    "hey siri",
    "flip the switch",
    "the flip side",
    "hey flipper",
    "a flip chart",
    "a flipping pancake",
    "please get a flip chart",
    "we talked about the flip side of it",
  ];
  for (const sample of misses) {
    assert.equal(parseWake(sample), null, sample);
  }
});

test("Hey Flip is spotted after other speech, and the last one wins", () => {
  assert.deepEqual(parseWake("we were just talking and then hey flip"), { mode: "fast", question: "" });
  assert.deepEqual(parseWake("so the weather is nice hey flip what's the stock price"), {
    mode: "fast",
    question: "what's the stock price",
  });
  assert.deepEqual(parseWake("anyway hey, flip."), { mode: "fast", question: "" });
  assert.deepEqual(parseWake("ok hey flip"), { mode: "fast", question: "" });
  assert.deepEqual(parseWake("I said hey flip yesterday"), { mode: "fast", question: "yesterday" });
  assert.deepEqual(parseWake("hey flip fast open the door hey flip hard what time is it"), {
    mode: "fast",
    question: "what time is it",
  });
  assert.deepEqual(parseWake("blah blah hey flip hard check the screen"), {
    mode: "fast",
    question: "check the screen",
  });
  assert.deepEqual(parseWake("hey flip look at a flip chart"), {
    mode: "fast",
    question: "look at a flip chart",
  });
  assert.equal(parseWake("sayhey flip"), null);
  assert.equal(parseWake("see a flip chart on the wall"), null);
});

test("whisper's they flip is a wake, and a repeated transcript wakes once", () => {
  assert.deepEqual(parseWake("they flip"), { mode: "fast", question: "" });
  assert.deepEqual(parseWake("they flip they flip they flip"), { mode: "fast", question: "" });
  assert.deepEqual(parseWake("they flip hard"), { mode: "fast", question: "" });
  assert.deepEqual(parseWake("hey flip hart"), { mode: "fast", question: "" });
  assert.deepEqual(parseWake("hey flip heart what is this"), { mode: "fast", question: "what is this" });
  assert.equal(parseWake("go to the next one . i sad lip"), null);
  assert.deepEqual(owwUtterance("Hard. Can you tell me?"), { mode: "fast", question: "can you tell me" });
  assert.deepEqual(owwUtterance("hart, look at monitor 2"), { mode: "fast", question: "look at monitor 2" });
  assert.deepEqual(owwUtterance("can you tell me"), { mode: "fast", question: "can you tell me" });
  assert.equal(WAKE_QUESTION_WAIT_MS, 6000);
  assert.deepEqual(wakeQuestionDecision("like", { elapsedMs: 800 }), {
    action: "keep", mode: "fast", question: "like", modeSet: false,
  });
  assert.deepEqual(wakeQuestionDecision("um", { elapsedMs: 1000 }).action, "keep");
  assert.deepEqual(wakeQuestionDecision("You.", { elapsedMs: 1000 }).action, "keep");
  assert.deepEqual(wakeQuestionDecision("", { elapsedMs: 7000 }).action, "idle");
  assert.deepEqual(wakeQuestionDecision("so okay", { elapsedMs: 6000 }).action, "idle");
  assert.deepEqual(wakeQuestionDecision("what is this", { elapsedMs: 1200 }), {
    action: "ask", mode: "fast", question: "what is this", modeSet: false,
  });
  assert.deepEqual(wakeQuestionDecision("Hard. Can you tell me?", { elapsedMs: 900 }), {
    action: "ask", mode: "fast", question: "can you tell me", modeSet: false,
  });
  assert.deepEqual(
    wakeQuestionDecision("hard, on monitor 1 what TV show is this and what episode", { elapsedMs: 1000 }),
    {
      action: "ask",
      mode: "fast",
      question: "on monitor 1 what tv show is this and what episode",
      modeSet: false,
    },
  );
  assert.equal(wakeQuestionDecision("hart", { elapsedMs: 200 }).action, "keep");
  assert.equal(wakeQuestionDecision("hart", { elapsedMs: 200 }).mode, "fast");
  assert.equal(allowBargeIn({ score: 0.91, speaking: true, echoCancellation: false }), false);
  assert.equal(allowBargeIn({ score: 0.95, speaking: true, echoCancellation: false }), true);
  assert.equal(allowBargeIn({ score: 0.9, speaking: true, echoCancellation: true }), true);
  assert.equal(allowBargeIn({ score: 0.9, speaking: false, echoCancellation: false }), true);
  assert.equal(owwFireAction({ phase: "thinking", speaking: false }), "ignore");
  assert.equal(owwFireAction({ phase: "talking", speaking: false }), "ignore");
  assert.equal(owwFireAction({ phase: "talking", speaking: true }), "barge");
  assert.equal(owwFireAction({ phase: "idle", speaking: false }), "wake");
  assert.equal(owwFireAction({ listening: true, phase: "idle" }), "ignore");
  assert.equal(listeningShownLine(12, "oww"), "Wake: listening shown 12 ms after trigger (source=oww)");
  assert.equal(listeningShownLine(4, "whisper"), "Wake: listening shown 4 ms after trigger (source=whisper)");
  assert.equal(listeningShownLine(3, "follow-up"), "Wake: listening shown 3 ms after trigger (source=follow-up)");
  assert.equal(questionSilenceAction({ speechHeard: false, silenceMs: 5000 }), "wait");
  assert.equal(questionSilenceAction({ speechHeard: true, silenceMs: 1750 }), "finalize");
  assert.equal(questionSilenceAction({
    speechHeard: true,
    silenceMs: 3000,
    endMs: 4000,
  }), "placeholder");
  assert.equal(questionSilenceAction({
    speechHeard: true,
    silenceMs: 1000,
    endMs: 4000,
    placeholderShown: false,
  }), "listen");
  assert.equal(stripLeadingWake("hey flip hard, on monitor one"), "on monitor one");
  assert.equal(stripLeadingWake("hey philip hard, look"), "look");
  assert.equal(stripLeadingWake("hey flick hard"), "");
  assert.equal(stripLeadingWake("a flip chart"), "a flip chart");
  const spokenHard = wakeQuestionDecision(
    "hey flip hard, on monitor one, can you tell me a little bit about this Dave Portnoy situation",
    { elapsedMs: 1000 },
  );
  assert.equal(spokenHard.action, "ask");
  assert.equal(spokenHard.mode, "fast");
  assert.equal(spokenHard.modeSet, false);
  assert.equal(spokenHard.question.includes("hey"), false);
  assert.equal(spokenHard.question.includes("flip"), false);
  assert.match(spokenHard.question, /^on monitor one/);
  assert.deepEqual(parseWake("they flip fast what time is it"), {
    mode: "fast",
    question: "what time is it",
  });
  assert.equal(parseWake("they flip burgers in the middle of a sentence"), null);
  assert.deepEqual(parseWake("the flip"), { mode: "fast", question: "" });
  assert.deepEqual(parseWake("Hello. The flip"), { mode: "fast", question: "" });
  assert.equal(parseWake("look at the flip"), null);
  assert.equal(parseWake("the flip side"), null);
  assert.equal(parseWake("a flip chart"), null);
  assert.equal(parseWake("flip the switch"), null);
  for (const sample of [
    "hey flips",
    "hey flipped",
    "hey phil",
    "eh flip",
    "ay flip",
    "hi flip",
    "okay flip",
    "hey slip",
    "hey clip",
    "hey flit",
    "he flip",
  ]) {
    assert.deepEqual(parseWake(sample), { mode: "fast", question: "" }, sample);
  }
});

test("a max-length wake clip keeps a short tail", () => {
  const chunks = Array.from({ length: 10 }, (_, index) => new Float32Array([index]));
  const rate = 1000;
  const kept = wakeOverlapChunks(chunks, rate, 4);
  assert.equal(WAKE_OVERLAP_MS, 1000);
  assert.deepEqual([...kept.map((chunk) => chunk[0])], [6, 7, 8, 9]);
  assert.deepEqual(wakeOverlapChunks([], rate, 4), []);
});

test("wake spotting returns when speech ends, including while the answer is still up", () => {
  const idle = { enabled: true, paused: false, listening: false, thinking: false, speaking: false, recording: false };
  assert.equal(wakeSpotting(idle), true);
  assert.equal(wakeSpotting({ ...idle, speaking: true }), false);
  assert.equal(wakeSpotting({ ...idle, thinking: true }), false);
  assert.equal(wakeSpotting({ ...idle, listening: true }), false);
  assert.equal(wakeSpotting({ ...idle, recording: true }), false);
  assert.equal(wakeSpotting({ ...idle, paused: true }), false);
  assert.equal(wakeSpotting({ ...idle, enabled: false }), false);
  assert.equal(wakeSpotting({ ...idle, speaking: false }), true);
});

test("the dog-walk ramble wakes on hey flip, including a leftover hard, a split, and a second try", () => {
  const ramble = "i was walking my dog and eating fruit roll ups and oh that looks good hey flip hard";
  assert.deepEqual(parseWake(ramble), { mode: "fast", question: "" });
  assert.deepEqual(parseWake("Hey, Flip."), { mode: "fast", question: "" });
  assert.deepEqual(parseWake("hey flick"), { mode: "fast", question: "" });
  assert.deepEqual(parseWake("heyflip"), { mode: "fast", question: "" });
  assert.deepEqual(parseWake("hey philip fast what is this"), { mode: "fast", question: "what is this" });
  assert.deepEqual(parseWake("hay flip"), { mode: "fast", question: "" });
  assert.deepEqual(parseWake("hey flipp"), { mode: "fast", question: "" });

  const head = decideWake({
    transcript: "i was walking my dog and eating fruit roll ups and oh that looks good hey",
  });
  assert.equal(head.heard, null);
  assert.equal(head.reason, "no wake phrase");
  const tail = decideWake({ carry: head.carry, woke: head.woke, transcript: "flip hard" });
  assert.deepEqual(tail.heard, { mode: "fast", question: "" });

  const again = decideWake({ carry: tail.carry, woke: tail.woke, transcript: "hey flip what time is it" });
  assert.deepEqual(again.heard, { mode: "fast", question: "what time is it" });
});

test("a compression-flagged transcript that already says hey flip is kept", () => {
  const repeated = `${"thank you ".repeat(40)}hey flip hard`;
  const problem = transcriptProblems(repeated);
  assert.equal(problem.junk, true);
  assert.ok(problem.reasons.includes("compression"));
  assert.equal(keepWakeTranscript(repeated), true);
  assert.equal(parseWake(repeated)?.mode, "fast");
  assert.equal(keepWakeTranscript("thank you ".repeat(40)), false);
});

test("back-to-back clips are queued and the oldest is dropped when the queue is full", () => {
  let queue = [];
  for (let index = 0; index < WAKE_QUEUE_MAX + 2; index += 1) {
    const queued = enqueueWakeClip(queue, { id: index }, WAKE_QUEUE_MAX);
    queue = queued.queue;
  }
  assert.equal(queue.length, WAKE_QUEUE_MAX);
  assert.deepEqual(queue.map((item) => item.id), [2, 3, 4]);
  const first = decideWake({ transcript: "hey flip" });
  const second = decideWake({ transcript: "hey flip hard look at monitor 3" });
  assert.equal(first.heard.mode, "fast");
  assert.deepEqual(second.heard, { mode: "fast", question: "look at monitor 3" });
});

test("wake listening is off while paused, busy, or disabled", () => {
  assert.equal(wakeArmed({}), true);
  assert.equal(wakeArmed({ paused: true }), false);
  assert.equal(wakeArmed({ listening: true }), false);
  assert.equal(wakeArmed({ busy: true }), false);
  assert.equal(wakeArmed({ enabled: false }), false);
  assert.equal(wakeArmed({ enabled: true, paused: false, listening: false, busy: false }), true);
});
