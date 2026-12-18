/**
 * Draw Flip in a window that is only as big as he is.
 *
 * Dragging is owned by the main process. This page only says when the
 * button went down and up. It does not send a move on every pointer event.
 *
 * A click waits about 300ms. A second click in that window opens the
 * menu. A drag is never a click.
 */

import { createClickGate } from "../../logic/clicks.js";
import { menuActivityAction, pauseMarkState, singleClickAction } from "../../logic/modes.js";
import { createModelPick } from "../../logic/model-pick.js";
import { canCopyAnswer, COPY_CONFIRM_MS } from "../../logic/copy-answer.js";
import { createSpeechPlayer } from "./speech.js";
import { stopControlVisible } from "../../logic/speech-pipeline.js";
import { answerStopAppearance, showAnswerBubble, showListeningChrome } from "../../logic/character-chrome.js";
import { cloudPath } from "../../logic/cloud-shape.js";
import { spiderWeb } from "../../logic/spider-web.js";
import { answerWeb, ROPE_CREAM, ROPE_ORANGE } from "../../logic/answer-web.js";
import { answerWheelDelta } from "../../logic/answer-layout.js";
import {
  displayIndexAt,
  emptyFollow,
  followScroll,
  followShouldTick,
  noteScheduled,
  noteSpeechEnded,
  scrollGesture,
  userScrollIntent,
} from "../../logic/speech-follow.js";
import { wantsMouse } from "../../logic/window-hit.js";

const sprite = document.querySelector(".sprite");
const bubble = document.querySelector(".bubble");
const menu = document.querySelector("#menu");
const modelMenu = document.querySelector("#model-menu");
const copyButton = document.querySelector(".copy");
const followButton = document.querySelector(".follow");
const stopButton = document.querySelector(".stop-speech");
const copyIcon = document.querySelector(".copy-icon");
const checkIcon = document.querySelector(".check-icon");
const textEl = document.querySelector(".text");
const noteEl = document.querySelector(".note");
const voiceEl = document.querySelector(".voice-error");
const doneButton = document.querySelector(".done");
const closeButton = document.querySelector(".close");
const listenPanel = document.querySelector(".listen-panel");
const listenLabel = document.querySelector(".listen-label");
const answerScroll = document.querySelector(".answer-scroll");
const pauseBadge = document.querySelector("#pause-badge");
const recBadge = document.querySelector("#rec-badge");
const pauseToggle = document.querySelector("#pause-toggle");
const pauseIcon = pauseToggle.querySelector(".icon-pause");
const resumeIcon = pauseToggle.querySelector(".icon-resume");

const ANSWER_HIDE_MS = 20000;
const MENU_IDLE_MS = 6000;

let dragPointer = null;
let closedMenuOnPress = false;
let state = "idle";
let flipPaused = false;
let flipRecording = false;
let reportedSize = { width: 0, height: 0 };
let hideTimer = null;
let hideRemaining = 0;
let hideStartedAt = 0;
let hidePaused = false;
let menuTimer = null;
let copyTimer = null;
let askKind = "fresh";

const svgNS = "http://www.w3.org/2000/svg";

function paintWeb(group, { cx, cy, radius, strokeWidth }) {
  group.replaceChildren();
  const web = spiderWeb({ cx, cy, radius, spokes: 18, rings: 14, sag: 0.1 });
  for (const line of web.lines) {
    const node = document.createElementNS(svgNS, "line");
    node.setAttribute("x1", line.x1.toFixed(2));
    node.setAttribute("y1", line.y1.toFixed(2));
    node.setAttribute("x2", line.x2.toFixed(2));
    node.setAttribute("y2", line.y2.toFixed(2));
    node.setAttribute("stroke-width", String(strokeWidth));
    group.append(node);
  }
  for (const ring of web.rings) {
    const node = document.createElementNS(svgNS, "path");
    node.setAttribute("d", ring);
    node.setAttribute("stroke-width", String(strokeWidth));
    group.append(node);
  }
}

function paintListenWeb() {
  const group = document.querySelector(".listen-web .web-lines");
  if (!group) return;
  paintWeb(group, { cx: 100, cy: 100, radius: 99, strokeWidth: 1.2 });
}

function paintStoryWeb(layer, frame) {
  layer.replaceChildren();
  const fill = document.createElementNS(svgNS, "path");
  fill.setAttribute("d", frame.fill);
  fill.setAttribute("fill", "#070708");
  layer.append(fill);
  for (const spoke of frame.spokes) {
    const line = document.createElementNS(svgNS, "line");
    line.setAttribute("x1", spoke.x1.toFixed(2));
    line.setAttribute("y1", spoke.y1.toFixed(2));
    line.setAttribute("x2", spoke.x2.toFixed(2));
    line.setAttribute("y2", spoke.y2.toFixed(2));
    line.setAttribute("stroke", ROPE_CREAM);
    line.setAttribute("stroke-opacity", spoke.dim ? "0.45" : "0.92");
    line.setAttribute("stroke-width", spoke.dim ? "1.4" : "2.8");
    line.setAttribute("stroke-linecap", "round");
    layer.append(line);
  }
  for (const ring of frame.rings) {
    const path = document.createElementNS(svgNS, "path");
    path.setAttribute("d", ring.d);
    path.setAttribute("fill", "none");
    path.setAttribute("stroke", ROPE_CREAM);
    path.setAttribute("stroke-opacity", ring.dim ? "0.4" : "0.9");
    path.setAttribute("stroke-width", String(ring.width));
    path.setAttribute("stroke-linecap", "round");
    layer.append(path);
  }
  for (const rope of frame.ropes) {
    const strand = document.createElementNS(svgNS, "path");
    strand.setAttribute("d", rope.d);
    strand.setAttribute("fill", "none");
    strand.setAttribute("stroke", rope.color);
    strand.setAttribute("stroke-width", String(rope.width));
    strand.setAttribute("stroke-linecap", "round");
    layer.append(strand);
  }
  const defs = document.createElementNS(svgNS, "defs");
  layer.append(defs);
  frame.knots.forEach((knot, index) => {
    const id = `story-knot-${index}`;
    const gradient = document.createElementNS(svgNS, "radialGradient");
    gradient.setAttribute("id", id);
    gradient.setAttribute("cx", "36%");
    gradient.setAttribute("cy", "32%");
    gradient.setAttribute("r", "70%");
    for (const stop of [
      ["0%", "#fffaf2"],
      ["45%", ROPE_CREAM],
      ["100%", "#b89a72"],
    ]) {
      const node = document.createElementNS(svgNS, "stop");
      node.setAttribute("offset", stop[0]);
      node.setAttribute("stop-color", stop[1]);
      gradient.append(node);
    }
    defs.append(gradient);
    if (knot.tail) return;
    const bulb = document.createElementNS(svgNS, "circle");
    bulb.setAttribute("cx", knot.x.toFixed(2));
    bulb.setAttribute("cy", knot.y.toFixed(2));
    bulb.setAttribute("r", "12");
    bulb.setAttribute("fill", `url(#${id})`);
    layer.append(bulb);
    const wrap = document.createElementNS(svgNS, "path");
    wrap.setAttribute("d", `M ${(knot.x - 8).toFixed(1)} ${(knot.y + 3).toFixed(1)} Q ${knot.x.toFixed(1)} ${(knot.y - 5).toFixed(1)} ${(knot.x + 8).toFixed(1)} ${(knot.y + 2).toFixed(1)}`);
    wrap.setAttribute("fill", "none");
    wrap.setAttribute("stroke", "#a88860");
    wrap.setAttribute("stroke-width", "2");
    wrap.setAttribute("stroke-linecap", "round");
    layer.append(wrap);
    const shine = document.createElementNS(svgNS, "circle");
    shine.setAttribute("cx", (knot.x - 3.5).toFixed(2));
    shine.setAttribute("cy", (knot.y - 3.5).toFixed(2));
    shine.setAttribute("r", "2.6");
    shine.setAttribute("fill", "#fff");
    shine.setAttribute("opacity", "0.9");
    layer.append(shine);
  });
  for (const strand of frame.tailStrands) {
    const dark = document.createElementNS(svgNS, "path");
    dark.setAttribute("d", strand);
    dark.setAttribute("fill", "none");
    dark.setAttribute("stroke", "#cbb892");
    dark.setAttribute("stroke-width", "6.8");
    dark.setAttribute("stroke-linecap", "round");
    layer.append(dark);
    const light = document.createElementNS(svgNS, "path");
    light.setAttribute("d", strand);
    light.setAttribute("fill", "none");
    light.setAttribute("stroke", ROPE_CREAM);
    light.setAttribute("stroke-width", "4");
    light.setAttribute("stroke-linecap", "round");
    layer.append(light);
  }
  const thread = document.createElementNS(svgNS, "path");
  thread.setAttribute("d", frame.tail);
  thread.setAttribute("fill", "none");
  thread.setAttribute("stroke", ROPE_CREAM);
  thread.setAttribute("stroke-width", "1.4");
  thread.setAttribute("stroke-linecap", "round");
  layer.append(thread);
}

function layoutAnswerCloud() {
  const art = document.querySelector(".cloud-art");
  const fill = document.getElementById("cloud-fill");
  const rim = document.getElementById("cloud-rim");
  const clip = document.getElementById("cloud-clip-path");
  const web = document.getElementById("cloud-web");
  const story = document.getElementById("story-layer");
  if (!art || bubble.classList.contains("hidden")) return;
  const width = Math.max(1, Math.round(bubble.getBoundingClientRect().width));
  const height = Math.max(1, Math.round(bubble.getBoundingClientRect().height));
  art.setAttribute("viewBox", `0 0 ${width} ${height}`);
  art.setAttribute("width", String(width));
  art.setAttribute("height", String(height));
  if (bubble.classList.contains("is-story") && story) {
    paintStoryWeb(story, answerWeb(width, height));
    return;
  }
  if (story) story.replaceChildren();
  const path = cloudPath(width, height);
  fill.setAttribute("d", path);
  rim.setAttribute("d", path);
  clip.setAttribute("d", path);
  const radius = Math.hypot(width, height - 16) * 0.5;
  paintWeb(web, { cx: width / 2, cy: (height - 16) / 2, radius, strokeWidth: 1.35 });
}

paintListenWeb();

let follow = emptyFollow();
let followPaused = false;
let followDrained = false;
let spokenWord = -1;
let spokenLine = null;
let followFrame = 0;
let programmedTop = null;
let programmaticScroll = 0;

function clearSpokenWord() {
  spokenWord = -1;
  spokenLine = null;
  for (const word of textEl.querySelectorAll(".word.is-spoken")) word.classList.remove("is-spoken");
}

function renderAnswerText(value) {
  textEl.replaceChildren();
  const source = String(value || "");
  const pattern = /\S+|\s+/g;
  let match = pattern.exec(source);
  let index = 0;
  while (match) {
    if (/^\s+$/.test(match[0])) textEl.append(match[0]);
    else {
      const span = document.createElement("span");
      span.className = "word";
      span.dataset.i = String(index);
      span.textContent = match[0];
      textEl.append(span);
      index += 1;
    }
    match = pattern.exec(source);
  }
}

function wordPlace(index) {
  const span = textEl.querySelector(`.word[data-i="${index}"]`);
  if (!span) return null;
  const wordBox = span.getBoundingClientRect();
  const scrollBox = answerScroll.getBoundingClientRect();
  return {
    top: wordBox.top - scrollBox.top + answerScroll.scrollTop,
    height: wordBox.height || 28,
    span,
  };
}

function pauseFollowForUser() {
  if (follow.sentences.length && !followDrained) followPaused = true;
  programmedTop = null;
}

function scrollToSpokenLine(top) {
  programmedTop = top;
  answerScroll.scrollTo({ top, behavior: "smooth" });
}

function paintSpokenWord() {
  if (followDrained || state !== "talking") return;
  const index = displayIndexAt(follow, textEl.textContent || "", speech.currentTime());
  if (index === spokenWord) return;
  const previousTop = spokenWord >= 0 ? wordPlace(spokenWord)?.top : spokenLine;
  if (spokenWord >= 0) {
    textEl.querySelector(`.word[data-i="${spokenWord}"]`)?.classList.remove("is-spoken");
  }
  spokenWord = index;
  if (index < 0) return;
  const place = wordPlace(index);
  if (!place) return;
  place.span.classList.add("is-spoken");
  const move = followScroll({
    previousTop,
    nextTop: place.top,
    lineHeight: place.height,
    scrollTop: answerScroll.scrollTop,
    clientHeight: answerScroll.clientHeight,
    scrollHeight: answerScroll.scrollHeight,
    userPaused: followPaused,
  });
  spokenLine = place.top;
  if (move.scroll) scrollToSpokenLine(move.top);
}

function trackSpeech() {
  followFrame = 0;
  if (!followDrained && state === "talking") paintSpokenWord();
  if (followShouldTick({ drained: followDrained, sentenceCount: follow.sentences.length })) {
    followFrame = requestAnimationFrame(trackSpeech);
  }
}

function armSpeechFollow() {
  if (followDrained) return;
  if (!followFrame) followFrame = requestAnimationFrame(trackSpeech);
}

function stopSpeechFollow() {
  followDrained = true;
  if (followFrame) cancelAnimationFrame(followFrame);
  followFrame = 0;
  clearSpokenWord();
}

const speech = createSpeechPlayer({
  onDrained(id) {
    window.flip.speechDrained(id);
    // Playback finished. Do not paint the last word back while the bubble
    // is still "talking". The next "start" clears followDrained.
    stopSpeechFollow();
  },
  onScheduled(info) {
    follow = noteScheduled(follow, info);
    armSpeechFollow();
  },
});

window.flip.audioOutput?.().then((payload) => {
  speech.setSink(payload?.deviceId || "");
}).catch(() => {});
window.flip.onAudioOutput?.((payload) => {
  speech.setSink(payload?.deviceId || "");
});

window.flip.onSpeech((payload) => {
  if (payload.type === "start") {
    follow = emptyFollow();
    followPaused = false;
    followDrained = false;
    programmedTop = null;
    clearSpokenWord();
    speech.start(payload.id);
    armSpeechFollow();
  } else if (payload.type === "chunk") {
    speech.enqueue(payload.id, payload.samples, payload.sampleRate, payload);
  } else if (payload.type === "end") {
    follow = noteSpeechEnded(follow);
    speech.finish(payload.id, payload.count);
  } else if (payload.type === "stop") {
    follow = emptyFollow();
    stopSpeechFollow();
    speech.stopPlayback();
  }
});

const modelPick = createModelPick({
  onFast: () => startAsk("fast"),
  onHard: () => startAsk("hard"),
});

const clicks = createClickGate({
  doubleMs: 300,
  onSingle: () => handleSingle(),
  onDouble: () => openMenu(),
});

let spiderNudge = 0;

function applySpiderNudge(requested) {
  const slot = document.querySelector(".sprite-slot");
  const want = Math.round(Number(requested) || 0);
  if (!want) {
    spiderNudge = 0;
    slot.style.alignSelf = "";
    slot.style.marginLeft = "";
    return;
  }
  slot.style.alignSelf = "flex-start";
  const contentW = !bubble.classList.contains("hidden") && bubble.offsetWidth
    ? bubble.offsetWidth
    : slot.parentElement.clientWidth;
  const slotW = slot.offsetWidth || imgWidth(slot);
  const centered = Math.max(0, (contentW - slotW) / 2);
  const maxLeft = Math.max(0, contentW - slotW);
  const appliedLeft = Math.min(maxLeft, Math.max(0, centered + want));
  slot.style.marginLeft = `${Math.round(appliedLeft)}px`;
  spiderNudge = Math.round(appliedLeft - centered);
}

function imgWidth(slot) {
  const img = slot.querySelector(".sprite");
  return img ? img.offsetWidth : slot.offsetWidth;
}

let sizingTimer = null;

function applyContentFit(fit) {
  if (!fit) return;
  if (Number.isFinite(fit.nudgeX)) applySpiderNudge(fit.nudgeX);
  bubble.classList.remove("is-sizing");
  clearTimeout(sizingTimer);
}

function reportSize() {
  if (dragPointer) return;
  const stage = document.querySelector(".stage");
  const width = stage.offsetWidth;
  const height = stage.offsetHeight;
  if (width < 40 || height < 40) return;
  const sameSize = Math.abs(width - reportedSize.width) < 2 && Math.abs(height - reportedSize.height) < 2;
  if (sameSize) return;
  reportedSize = { width, height };
  window.flip.setContentSize(width, height);
}

function reportViewport(reason) {
  window.flip.frameEvent?.({
    reason,
    width: window.innerWidth,
    height: window.innerHeight,
    dpr: window.devicePixelRatio,
  });
}

window.addEventListener("resize", () => reportViewport("resize"));
if (window.visualViewport) window.visualViewport.addEventListener("resize", () => reportViewport("viewport"));

if (window.flip.onContentFit) window.flip.onContentFit(applyContentFit);

new ResizeObserver(() => reportSize()).observe(document.body);
requestAnimationFrame(reportSize);

function nodeWantsMouse(node) {
  let current = node;
  while (current && current !== document.documentElement) {
    if (current.hidden || current.classList?.contains("hidden")) {
      current = current.parentElement;
      continue;
    }
    const tokens = [...(current.classList || [])];
    if (current.tagName === "BUTTON") tokens.push("button");
    if (wantsMouse(tokens)) return true;
    current = current.parentElement;
  }
  return false;
}

let mousePassed = true;
window.addEventListener("mousemove", (event) => {
  if (dragPointer) return;
  const hit = document.elementFromPoint(event.clientX, event.clientY);
  const pass = !nodeWantsMouse(hit);
  if (pass === mousePassed) return;
  mousePassed = pass;
  window.flip.setMousePassThrough?.(pass);
});

function clearHideTimer() {
  clearTimeout(hideTimer);
  hideTimer = null;
}

function armHide(ms) {
  clearHideTimer();
  hideRemaining = ms;
  if (hidePaused || bubble.classList.contains("hidden")) return;
  hideStartedAt = Date.now();
  hideTimer = setTimeout(() => dismissBubble(), hideRemaining);
}

function pauseHide() {
  if (hidePaused) return;
  hidePaused = true;
  if (!hideTimer) return;
  clearHideTimer();
  hideRemaining -= Date.now() - hideStartedAt;
  if (hideRemaining < 0) hideRemaining = 0;
}

function resumeHide() {
  if (!hidePaused) return;
  hidePaused = false;
  if (bubble.classList.contains("hidden") || state !== "idle" || hideRemaining <= 0) {
    if (hideRemaining <= 0 && !bubble.classList.contains("hidden") && state === "idle") dismissBubble();
    return;
  }
  hideStartedAt = Date.now();
  hideTimer = setTimeout(() => dismissBubble(), hideRemaining);
}

function dismissBubble() {
  clearHideTimer();
  hideRemaining = 0;
  bubble.classList.add("hidden");
  window.flip.dismiss();
}

function hideModelMenu() {
  modelMenu.hidden = true;
}

function menusOpen() {
  return !modelMenu.hidden || !menu.hidden;
}

function syncPauseMark() {
  const mark = pauseMarkState(flipPaused, { menuOpen: menusOpen() });
  pauseBadge.hidden = !mark.visible;
  pauseBadge.classList.toggle("is-on", mark.visible);
}

function openMenu() {
  modelPick.cancel();
  hideModelMenu();
  menu.hidden = false;
  syncPauseMark();
  armMenuIdle();
  requestAnimationFrame(reportSize);
}

function closeMenu() {
  if (menu.hidden) return;
  menu.hidden = true;
  clearTimeout(menuTimer);
  menuTimer = null;
  syncPauseMark();
  requestAnimationFrame(reportSize);
}

function armMenuIdle() {
  clearTimeout(menuTimer);
  menuTimer = setTimeout(closeMenu, MENU_IDLE_MS);
}

function restartCountdown() {
  const bar = modelMenu.querySelector(".count-bar");
  bar.classList.remove("run");
  void bar.offsetWidth;
  bar.classList.add("run");
}

function openModelMenu(kind = "fresh") {
  askKind = kind === "follow-up" ? "follow-up" : "fresh";
  modelPick.cancel();
  menu.hidden = true;
  clearTimeout(menuTimer);
  menuTimer = null;
  modelMenu.hidden = false;
  syncPauseMark();
  restartCountdown();
  modelPick.open();
  requestAnimationFrame(reportSize);
}

function closeModelMenu() {
  askKind = "fresh";
  modelPick.cancel();
  if (modelMenu.hidden) return;
  hideModelMenu();
  syncPauseMark();
  requestAnimationFrame(reportSize);
}

function startAsk(choice) {
  const followUp = askKind === "follow-up";
  askKind = "fresh";
  modelPick.cancel();
  hideModelMenu();
  requestAnimationFrame(reportSize);
  window.flip.askStart(choice, followUp);
}

async function handleSingle() {
  if (!modelMenu.hidden) {
    closeModelMenu();
    return;
  }
  if (!menu.hidden) {
    closeMenu();
    return;
  }
  const result = await window.flip.singleClick();
  if (result?.handled) return;
  const action = singleClickAction({
    paused: flipPaused,
    recording: flipRecording,
    listening: state === "listening",
    bubbleOpen: !bubble.classList.contains("hidden"),
    modelPickerOpen: !modelMenu.hidden,
  });
  if (action === "ignore" || action === "stop-recording" || action === "cancel-model") return;
  if (action === "dismiss") {
    dismissBubble();
    return;
  }
  if (action === "pick-model") openModelMenu();
}

bubble.addEventListener("pointerenter", pauseHide);
bubble.addEventListener("pointerleave", resumeHide);
answerScroll.addEventListener("scroll", () => {
  pauseHide();
  clearTimeout(bubble._scrollTimer);
  bubble._scrollTimer = setTimeout(() => {
    if (!bubble.matches(":hover")) resumeHide();
  }, 200);
});
menu.addEventListener("pointermove", armMenuIdle);

closeButton.addEventListener("pointerdown", (event) => {
  event.stopPropagation();
  event.preventDefault();
});
closeButton.addEventListener("click", (event) => {
  event.stopPropagation();
  dismissBubble();
});

doneButton.addEventListener("pointerdown", (event) => {
  event.stopPropagation();
  event.preventDefault();
});
doneButton.addEventListener("click", (event) => {
  event.stopPropagation();
  window.flip.askStop();
});

menu.addEventListener("click", (event) => {
  const button = event.target.closest("[data-action]");
  if (!button) return;
  closeMenu();
  window.flip.menuAction(button.dataset.action);
});

modelMenu.addEventListener("click", (event) => {
  const button = event.target.closest("[data-model]");
  if (!button) return;
  event.stopPropagation();
  modelPick.choose(button.dataset.model === "hard" ? "hard" : "fast");
});

window.addEventListener("keydown", (event) => {
  if (event.key !== "Escape") return;
  if (stopControlVisible(state)) {
    window.flip.stopSpeech();
    return;
  }
  if (!modelMenu.hidden) {
    closeModelMenu();
    return;
  }
  if (!menu.hidden) {
    closeMenu();
    return;
  }
  if (!bubble.classList.contains("hidden")) dismissBubble();
});
window.addEventListener("blur", () => closeMenu());

sprite.addEventListener("animationend", (event) => {
  if (event.animationName === "nod") sprite.classList.remove("is-nod");
});

sprite.addEventListener("pointerdown", (event) => {
  if (event.button !== 0) return;
  closedMenuOnPress = !menu.hidden;
  if (closedMenuOnPress) closeMenu();
  if (!modelMenu.hidden) modelPick.cancel();
  sprite.setPointerCapture(event.pointerId);
  dragPointer = { id: event.pointerId };
  window.flip.dragStart();
});

sprite.addEventListener("pointerup", async (event) => {
  if (!dragPointer || event.pointerId !== dragPointer.id) return;
  dragPointer = null;
  if (sprite.hasPointerCapture(event.pointerId)) sprite.releasePointerCapture(event.pointerId);
  const result = await window.flip.dragEnd();
  if (result?.moved) {
    closedMenuOnPress = false;
    clicks.cancel();
    closeModelMenu();
    return;
  }
  if (closedMenuOnPress) {
    closedMenuOnPress = false;
    clicks.cancel();
    return;
  }
  clicks.pointerUp({ at: Date.now(), dragged: false });
});

sprite.addEventListener("pointercancel", async () => {
  if (!dragPointer) return;
  dragPointer = null;
  clicks.cancel();
  closeModelMenu();
  await window.flip.dragEnd();
});

function showCopyMark() {
  copyIcon.hidden = true;
  checkIcon.hidden = false;
  clearTimeout(copyTimer);
  copyTimer = setTimeout(() => {
    copyIcon.hidden = false;
    checkIcon.hidden = true;
  }, COPY_CONFIRM_MS);
}

stopButton.addEventListener("pointerdown", (event) => {
  event.stopPropagation();
  event.preventDefault();
});
stopButton.addEventListener("click", (event) => {
  event.stopPropagation();
  window.flip.stopSpeech();
});

followButton.addEventListener("pointerdown", (event) => {
  event.stopPropagation();
  event.preventDefault();
});
followButton.addEventListener("pointerenter", pauseHide);
followButton.addEventListener("pointerleave", () => {
  if (!bubble.matches(":hover")) resumeHide();
});
bubble.addEventListener("wheel", (event) => {
  if (bubble.classList.contains("hidden")) return;
  if (answerScroll.scrollHeight <= answerScroll.clientHeight + 1) return;
  if (userScrollIntent({ type: "wheel" })) pauseFollowForUser();
  answerScroll.scrollTop += answerWheelDelta(event);
  event.preventDefault();
  event.stopPropagation();
}, { passive: false });
answerScroll.addEventListener("pointerdown", (event) => {
  if (userScrollIntent({
    type: "pointerdown",
    offsetX: event.offsetX,
    clientWidth: answerScroll.clientWidth,
  })) pauseFollowForUser();
});
answerScroll.addEventListener("touchstart", () => {
  if (userScrollIntent({ type: "touchstart" })) pauseFollowForUser();
}, { passive: true });
answerScroll.addEventListener("keydown", (event) => {
  if (userScrollIntent({ type: "keydown", key: event.key })) pauseFollowForUser();
});
answerScroll.addEventListener("scroll", () => {
  const gesture = scrollGesture({
    scrollTop: answerScroll.scrollTop,
    programmedTop,
    programmatic: programmaticScroll > 0,
  });
  if (gesture.arrived) programmedTop = null;
});
answerScroll.addEventListener("scrollend", () => {
  programmedTop = null;
});

followButton.addEventListener("click", (event) => {
  event.stopPropagation();
  openModelMenu("follow-up");
});

copyButton.addEventListener("pointerdown", (event) => {
  event.stopPropagation();
  event.preventDefault();
});
copyButton.addEventListener("pointerenter", pauseHide);
copyButton.addEventListener("pointerleave", () => {
  if (!bubble.matches(":hover")) resumeHide();
});
copyButton.addEventListener("click", (event) => {
  event.stopPropagation();
  const answer = textEl.textContent || "";
  window.flip.copyAnswer(answer);
  showCopyMark();
});

function setLine(element, value) {
  const text = value ? String(value) : "";
  element.hidden = !text;
  element.textContent = text;
}

function syncPauseToggle(paused) {
  pauseToggle.dataset.action = menuActivityAction(paused);
  pauseToggle.setAttribute("aria-label", paused ? "Resume" : "Pause");
  pauseIcon.hidden = paused;
  resumeIcon.hidden = !paused;
}

window.flip.onMode((payload) => {
  flipPaused = Boolean(payload?.paused);
  flipRecording = Boolean(payload?.recording);
  syncPauseMark();
  syncPauseToggle(flipPaused);
  recBadge.hidden = !flipRecording;
  reportSize();
});

window.flip.onState((payload) => {
  state = payload.state || "idle";
  document.body.className = `state-${state}`;
  const showBubble = showAnswerBubble(state, payload.text);
  bubble.classList.toggle("hidden", !showBubble);
  bubble.classList.toggle("is-story", showBubble);
  bubble.classList.toggle("is-thinking", showBubble && state === "thinking");
  listenPanel.hidden = !showListeningChrome(state);
  if (state === "listening") listenLabel.textContent = payload.text || "Listening...";
  if (state === "talking") {
    renderAnswerText(payload.text || "");
    spokenWord = -1;
    spokenLine = null;
    armSpeechFollow();
  } else {
    clearSpokenWord();
    textEl.textContent = payload.text || "";
  }
  programmaticScroll += 1;
  answerScroll.scrollTop = 0;
  programmaticScroll -= 1;
  const showAnswerTools = canCopyAnswer(state, payload.text);
  copyButton.hidden = !showAnswerTools;
  followButton.hidden = !showAnswerTools;
  const stop = answerStopAppearance(state, payload.text);
  stopButton.hidden = !stop.visible;
  stopButton.classList.toggle("is-dim", stop.dimmed);
  stopButton.disabled = stop.dimmed;
  if (copyButton.hidden) {
    clearTimeout(copyTimer);
    copyIcon.hidden = false;
    checkIcon.hidden = true;
  }
  setLine(noteEl, payload.note || "");
  setLine(voiceEl, payload.voiceError || "");
  doneButton.hidden = state !== "listening";
  closeButton.hidden = state === "listening";
  if (state === "idle" && payload.text) armHide(payload.autoHideMs || ANSWER_HIDE_MS);
  else clearHideTimer();
  if (payload.nod) {
    sprite.classList.remove("is-nod");
    void sprite.offsetWidth;
    sprite.classList.add("is-nod");
  }
  requestAnimationFrame(() => {
    layoutAnswerCloud();
    answerScroll.classList.toggle("is-overflow", answerScroll.scrollHeight > answerScroll.clientHeight + 4);
    reportSize();
    if (state === "talking") paintSpokenWord();
  });
});
