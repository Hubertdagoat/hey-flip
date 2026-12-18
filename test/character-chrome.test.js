import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { answerStopAppearance, showAnswerBubble, showListeningChrome } from "../src/logic/character-chrome.js";
import { answerWheelDelta, storyScrollport } from "../src/logic/answer-layout.js";
import { wantsMouse } from "../src/logic/window-hit.js";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");

test("listening shows the web, and answering shows the cloud", () => {
  assert.equal(showListeningChrome("listening"), true);
  assert.equal(showListeningChrome("talking"), false);
  assert.equal(showListeningChrome("idle"), false);
  assert.equal(showAnswerBubble("listening", "Listening…"), false);
  assert.equal(showAnswerBubble("talking", "The weather is warm."), true);
  assert.equal(showAnswerBubble("idle", "The weather is warm."), true);
  assert.equal(showAnswerBubble("thinking", "Thinking fast…"), true);
  assert.equal(showAnswerBubble("idle", ""), false);
  assert.deepEqual(answerStopAppearance("talking", "An answer."), { visible: true, dimmed: false });
  assert.deepEqual(answerStopAppearance("idle", "An answer."), { visible: true, dimmed: true });
  assert.deepEqual(answerStopAppearance("listening", "Listening…"), { visible: false, dimmed: false });
});

test("thinking uses the story web, and listening keeps its own web", () => {
  const js = readFileSync(path.join(root, "src/renderer/character/character.js"), "utf8");
  const css = readFileSync(path.join(root, "src/renderer/character/character.css"), "utf8");
  assert.match(js, /toggle\("is-story", showBubble\)/);
  assert.match(js, /toggle\("is-thinking", showBubble && state === "thinking"\)/);
  assert.equal(js.includes('is-story", showBubble && state !== "thinking"'), false);
  assert.match(css, /\.bubble\.is-story,\s*\n\.bubble\.is-story\.is-thinking/);
  assert.match(css, /height:\s*420px/);
  assert.match(css, /width:\s*550px/);
  assert.match(css, /\.state-listening \.listen-web/);
  assert.match(js, /bubble\.addEventListener\("wheel"/);
  const session = readFileSync(path.join(root, "src/main/app-session.js"), "utf8");
  assert.match(session, /placeAtAnchor/);
  assert.match(session, /spiderPoint/);
  assert.equal(session.includes("width > 520"), false);
  assert.equal(session.includes("height > 720"), false);
});

test("transparent page pixels pass the click through, and Flip keeps it", () => {
  assert.equal(wantsMouse(["stage"]), false);
  assert.equal(wantsMouse([]), false);
  assert.equal(wantsMouse(["sprite"]), true);
  assert.equal(wantsMouse(["bubble"]), true);
  assert.equal(wantsMouse(["listen-panel"]), true);
  assert.equal(wantsMouse(["menu-btn"]), true);
  const css = readFileSync(path.join(root, "src/renderer/character/character.css"), "utf8");
  assert.match(css, /width:\s*562px/);
  assert.match(css, /height:\s*705px/);
  assert.match(css, /justify-content:\s*flex-end/);
});

test("the story scrollport keeps whole lines inside the web", () => {
  const frame = storyScrollport();
  const css = readFileSync(path.join(root, "src/renderer/character/character.css"), "utf8");
  assert.ok(frame.height <= frame.available);
  assert.ok(frame.lines >= 3);
  assert.equal(frame.padBottom, 18);
  const content = frame.height - frame.padTop - frame.padBottom;
  assert.ok(content + 0.01 >= frame.lines * frame.line);
  assert.ok(content < (frame.lines + 1) * frame.line);
  assert.match(css, new RegExp(`max-height:\\s*${frame.height}px`));
  assert.equal(css.includes("mask-image"), false);
  assert.equal(answerWheelDelta({ deltaY: 40, deltaMode: 0 }), 40);
  assert.equal(answerWheelDelta({ deltaY: 1, deltaMode: 1 }), frame.line);
});

test("the listening web and the answer cloud are inline SVG", () => {
  const html = readFileSync(path.join(root, "src/renderer/character/index.html"), "utf8");
  const css = readFileSync(path.join(root, "src/renderer/character/character.css"), "utf8");
  assert.match(html, /class="listen-web"/);
  assert.match(html, /class="cloud-art"/);
  assert.match(html, /id="cloud-clip"/);
  assert.match(html, /class="done"/);
  assert.match(html, /class="stop-speech"/);
  assert.match(css, /\.state-listening \.listen-web/);
  assert.match(css, /prefers-reduced-motion/);
  assert.match(css, /#E8641E|#e8641e/i);
});
