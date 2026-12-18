import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { allowedWhilePaused, menuActivityAction, nextActivity, pauseMarkState, singleClickAction } from "../src/logic/modes.js";
import { commitSize } from "../src/logic/monitors.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("pause blocks captures, the mic, and asks", () => {
  assert.deepEqual(allowedWhilePaused(true), {
    backgroundCapture: false,
    mic: false,
    asks: false,
  });
  assert.deepEqual(allowedWhilePaused(false), {
    backgroundCapture: true,
    mic: true,
    asks: true,
  });
});

test("pause stops a recording, and only resume clears pause", () => {
  assert.deepEqual(nextActivity({ paused: false, recording: false, action: "pause" }), {
    paused: true,
    recording: false,
  });
  assert.deepEqual(nextActivity({ paused: true, recording: false, action: "record" }), {
    paused: true,
    recording: true,
  });
  assert.deepEqual(nextActivity({ paused: true, recording: false, action: "resume" }), {
    paused: false,
    recording: false,
  });
  assert.deepEqual(nextActivity({ paused: false, recording: true, action: "pause" }), {
    paused: true,
    recording: false,
  });
  assert.deepEqual(nextActivity({ paused: false, recording: true, action: "stop-recording" }), {
    paused: false,
    recording: false,
  });
  assert.equal(menuActivityAction(true), "resume");
  assert.equal(menuActivityAction(false), "pause");
});

test("the pause mark shows only while Flip is paused and ignores clicks", () => {
  assert.deepEqual(pauseMarkState(true), {
    visible: true,
    pointerEvents: "none",
    sizePx: 40,
    gapPx: 6,
  });
  assert.equal(pauseMarkState(false).visible, false);
  assert.equal(pauseMarkState(true, { menuOpen: true }).visible, false);
  assert.equal(pauseMarkState(false, { menuOpen: true }).visible, false);
});

test("the pause mark is the two-bar logo just above Flip", () => {
  const html = readFileSync(path.join(root, "src/renderer/character/index.html"), "utf8");
  const css = readFileSync(path.join(root, "src/renderer/character/character.css"), "utf8");
  const mark = pauseMarkState(true);
  const badge = html.slice(html.indexOf('id="pause-badge"'), html.indexOf('class="sprite"'));
  assert.match(badge, /aria-label="Paused"/);
  assert.match(badge, /<rect x="6" y="5" width="4" height="14" rx="1"><\/rect><rect x="14" y="5" width="4" height="14" rx="1"><\/rect>/);
  const rule = css.slice(css.indexOf(".pause-badge {"), css.indexOf(".pause-badge svg"));
  assert.match(rule, /pointer-events:\s*none/);
  assert.match(rule, new RegExp(`width:\\s*${mark.sizePx}px`));
  assert.match(rule, new RegExp(`height:\\s*${mark.sizePx}px`));
  assert.match(rule, new RegExp(`margin-bottom:\\s*${mark.gapPx}px`));
});

test("mixed DPI keeps the paused window size that includes the mark", () => {
  const mark = pauseMarkState(true);
  const paused = { width: 272, height: 229 + mark.sizePx + mark.gapPx };
  const scales = [1, 1.5, 1.25];
  let observed = { ...paused };
  for (let index = 0; index < scales.length; index += 1) {
    const from = scales[index === 0 ? 0 : index - 1];
    const ratio = scales[index] / from;
    observed = {
      width: Math.round(observed.width * ratio),
      height: Math.round(observed.height * ratio),
    };
    const committed = commitSize(paused, observed);
    assert.equal(committed.width, paused.width);
    assert.equal(committed.height, paused.height);
    observed = { width: committed.width, height: committed.height };
  }
});

test("Done ends listening, and resume is only the menu or the tray", () => {
  const js = readFileSync(path.join(root, "src/renderer/character/character.js"), "utf8");
  const html = readFileSync(path.join(root, "src/renderer/character/index.html"), "utf8");
  const session = readFileSync(path.join(root, "src/main/app-session.js"), "utf8");
  assert.match(html, /class="done"/);
  assert.match(js, /doneButton\.addEventListener\("click"[\s\S]*askStop\(\)/);
  assert.match(js, /menuActivityAction/);
  const single = session.slice(session.indexOf('ipcMain.handle("flip:single-click"'), session.indexOf('ipcMain.on("flip:menu"'));
  assert.equal(single.includes("setFlipPaused"), false);
  const menu = session.slice(session.indexOf('ipcMain.on("flip:menu"'), session.indexOf('ipcMain.on("flip:video-chunk"'));
  assert.match(menu, /action === "resume"/);
  assert.match(menu, /setFlipPaused\(false\)/);
  const startRec = session.slice(session.indexOf("async function startScreenRecording"), session.indexOf("async function openSavedFolder"));
  assert.equal(startRec.includes("setFlipPaused"), false);
  assert.match(session, /onFlipPauseToggle: \(\) => setFlipPaused\(!flipPaused\)/);
});

test("a single click does not resume, and stops a recording before it asks", () => {
  assert.equal(singleClickAction({ paused: false, recording: true, listening: false, bubbleOpen: true }), "stop-recording");
  assert.equal(singleClickAction({ paused: true, recording: false, listening: false, bubbleOpen: false }), "ignore");
  assert.equal(singleClickAction({ paused: true, recording: true, listening: false, bubbleOpen: false }), "stop-recording");
  assert.equal(singleClickAction({ paused: false, recording: false, listening: true, bubbleOpen: true }), "ignore");
  assert.equal(singleClickAction({ paused: false, recording: false, listening: false, bubbleOpen: true }), "dismiss");
  assert.equal(singleClickAction({ paused: false, recording: false, listening: false, bubbleOpen: false }), "pick-model");
  assert.equal(singleClickAction({ paused: false, recording: false, listening: false, bubbleOpen: false, modelPickerOpen: true }), "cancel-model");
});
