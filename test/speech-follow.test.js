import test from "node:test";
import assert from "node:assert/strict";
import {
  buildTimeline,
  displayIndexAt,
  displayWords,
  emptyFollow,
  followScroll,
  followShouldTick,
  isNewLine,
  mapSpokenToDisplay,
  noteScheduled,
  noteSpeechEnded,
  scrollGesture,
  scrollTarget,
  userScrollIntent,
  spokenWords,
  wordIndexAt,
  wordWeight,
} from "../src/logic/speech-follow.js";

test("a longer word and a period take more of the sentence", () => {
  assert.ok(wordWeight("hello.") > wordWeight("hello"));
  assert.ok(wordWeight("hello,") > wordWeight("hi"));
  const times = buildTimeline(noteSpeechEnded(noteScheduled(emptyFollow(), {
    sentenceIndex: 0,
    sentence: "Hi there.",
    start: 1,
    end: 3,
  }))).words;
  assert.equal(times.length, 2);
  assert.equal(times[0].start, 1);
  assert.ok(times[1].end - times[1].start > times[0].end - times[0].start);
  assert.equal(times[1].end, 3);
  assert.equal(wordIndexAt(times, 0.5), -1);
  assert.equal(wordIndexAt(times, 1), 0);
  assert.equal(wordIndexAt(times, times[1].start), 1);
  assert.equal(wordIndexAt(times, 4), 1);
});

test("spoken words map onto the bubble and skip citation marks", () => {
  const spoken = spokenWords("The NYT broke it.");
  const display = displayWords("The NYT broke it. [1]");
  const map = mapSpokenToDisplay(spoken, display);
  assert.deepEqual(map, [0, 1, 2, 3]);
  assert.equal(display[4].key, "1");
});

test("a sentence still playing uses the rate from the sentence before it", () => {
  let state = noteScheduled(emptyFollow(), {
    sentenceIndex: 0,
    sentence: "Hello there.",
    start: 0,
    end: 2,
  });
  state = noteScheduled(state, {
    sentenceIndex: 1,
    sentence: "More news today.",
    start: 2,
    end: 2.2,
  });
  const timeline = buildTimeline(state);
  const first = timeline.words.filter((word) => word.sentenceIndex === 0);
  const second = timeline.words.filter((word) => word.sentenceIndex === 1);
  assert.equal(first.at(-1).end, 2);
  assert.ok(second.at(-1).end > 2.2);
  assert.equal(displayIndexAt(state, "Hello there. More news today.", 0.05), 0);
});

test("a new line scrolls down and keeps the line above, and a manual scroll holds", () => {
  assert.equal(isNewLine(0, 28), true);
  assert.equal(isNewLine(28, 29), false);
  assert.equal(scrollTarget({
    lineTop: 84,
    lineHeight: 28,
    scrollTop: 0,
    clientHeight: 107,
    scrollHeight: 200,
  }), 56);
  assert.equal(scrollTarget({
    lineTop: 28,
    lineHeight: 28,
    scrollTop: 40,
    clientHeight: 107,
    scrollHeight: 200,
  }), 40);
  const held = followScroll({
    previousTop: 28,
    nextTop: 56,
    lineHeight: 28,
    scrollTop: 0,
    clientHeight: 107,
    scrollHeight: 400,
    userPaused: true,
  });
  assert.equal(held.scroll, false);
  const moved = followScroll({
    previousTop: 28,
    nextTop: 84,
    lineHeight: 28,
    scrollTop: 0,
    clientHeight: 107,
    scrollHeight: 400,
  });
  assert.equal(moved.scroll, true);
  assert.equal(moved.top, 56);
});

test("follow keeps ticking until playback drains, and a foreign scroll pauses", () => {
  const scheduled = noteScheduled(emptyFollow(), {
    sentenceIndex: 0,
    sentence: "Santiago is the name.",
    start: 0,
    end: 2,
  });
  assert.equal(followShouldTick({ drained: false, sentenceCount: scheduled.sentences.length }), true);
  assert.equal(followShouldTick({ drained: true, sentenceCount: scheduled.sentences.length }), false);
  assert.equal(followShouldTick({ drained: false, sentenceCount: 0 }), false);
  assert.deepEqual(scrollGesture({ scrollTop: 0, programmatic: true }), { manual: false, arrived: false });
  // A trailing event after the target was cleared is not a user scroll.
  assert.deepEqual(scrollGesture({ scrollTop: 35, programmedTop: null }), { manual: false, arrived: false });
  assert.deepEqual(scrollGesture({ scrollTop: 12, programmedTop: 35 }), { manual: false, arrived: false });
  assert.equal(scrollGesture({ scrollTop: 35, programmedTop: 35 }).arrived, true);
  assert.equal(userScrollIntent({ type: "wheel" }), true);
  assert.equal(userScrollIntent({ type: "pointerdown", offsetX: 120, clientWidth: 100 }), true);
  assert.equal(userScrollIntent({ type: "pointerdown", offsetX: 40, clientWidth: 100 }), false);
  assert.equal(userScrollIntent({ type: "keydown", key: "ArrowDown" }), true);
  assert.equal(userScrollIntent({ type: "keydown", key: "a" }), false);
  assert.equal(userScrollIntent({ type: "touchmove" }), true);
  assert.equal(userScrollIntent({ type: "scroll" }), false);
});
