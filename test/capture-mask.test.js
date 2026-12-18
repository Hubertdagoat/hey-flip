import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { restoreAfterCapture, suspendForCapture } from "../src/logic/capture-chrome.js";
import { FLIP_MASK_BGRA, flipMaskRect, paintFlipMask } from "../src/logic/capture-mask.js";

test("content protection is never turned on during a capture", () => {
  const calls = [];
  const win = {
    isDestroyed() { return false; },
    isAlwaysOnTop() { return true; },
    setIgnoreMouseEvents(...args) { calls.push(["mouse", ...args]); },
    setContentProtection(value) { calls.push(["protect", value]); },
    setAlwaysOnTop(...args) { calls.push(["top", ...args]); },
  };
  assert.equal(suspendForCapture(win), true);
  restoreAfterCapture(win, { mousePassed: true, level: "floating" });
  assert.equal(calls.some((call) => call[0] === "protect"), false);
  assert.deepEqual(calls.filter((call) => call[0] === "top").map((call) => call[1]), [false, true]);
  const session = fs.readFileSync(new URL("../src/main/app-session.js", import.meta.url), "utf8");
  const capture = fs.readFileSync(new URL("../src/main/capture.js", import.meta.url), "utf8");
  assert.equal(session.includes("setContentProtection"), false);
  assert.equal(capture.includes("setContentProtection"), false);
});

test("the mask rectangle follows scale and which monitor Flip is on", () => {
  const full = { x: 0, y: 0, width: 1920, height: 1080 };
  assert.deepEqual(flipMaskRect({
    window: { x: 100, y: 200, width: 400, height: 300 },
    display: { bounds: full, scaleFactor: 1 },
    scaleFactor: 1,
    imageWidth: 1920,
    imageHeight: 1080,
  }), { x: 100, y: 200, width: 400, height: 300 });
  assert.deepEqual(flipMaskRect({
    window: { x: 100, y: 200, width: 400, height: 300 },
    display: { bounds: full },
    scaleFactor: 1,
    imageWidth: 960,
    imageHeight: 540,
  }), { x: 50, y: 100, width: 200, height: 150 });

  assert.deepEqual(flipMaskRect({
    window: { x: 160, y: 80, width: 400, height: 240 },
    display: { bounds: { x: 0, y: 0, width: 1536, height: 864 } },
    scaleFactor: 1.25,
    imageWidth: 1920,
    imageHeight: 1080,
  }), { x: 200, y: 100, width: 500, height: 300 });
  assert.deepEqual(flipMaskRect({
    window: { x: 160, y: 80, width: 400, height: 240 },
    display: { bounds: { x: 0, y: 0, width: 1536, height: 864 } },
    scaleFactor: 1.25,
    imageWidth: 960,
    imageHeight: 540,
  }), { x: 100, y: 50, width: 250, height: 150 });

  assert.deepEqual(flipMaskRect({
    window: { x: 100, y: 80, width: 320, height: 240 },
    display: { bounds: { x: 0, y: 0, width: 1280, height: 720 } },
    scaleFactor: 1.5,
    imageWidth: 1920,
    imageHeight: 1080,
  }), { x: 150, y: 120, width: 480, height: 360 });
  assert.deepEqual(flipMaskRect({
    window: { x: 90, y: 60, width: 300, height: 150 },
    display: { bounds: { x: 0, y: 0, width: 1280, height: 720 } },
    scaleFactor: 1.5,
    imageWidth: 1280,
    imageHeight: 720,
  }), { x: 90, y: 60, width: 300, height: 150 });

  const side = { x: 1920, y: -1080, width: 2560, height: 1440 };
  assert.deepEqual(flipMaskRect({
    window: { x: 2420, y: -980, width: 400, height: 200 },
    display: { bounds: side },
    scaleFactor: 1,
    imageWidth: 1280,
    imageHeight: 720,
  }), { x: 250, y: 50, width: 200, height: 100 });
  assert.equal(flipMaskRect({
    window: { x: 100, y: 100, width: 400, height: 300 },
    display: { bounds: side },
    scaleFactor: 1,
    imageWidth: 1280,
    imageHeight: 720,
  }), null);

  assert.deepEqual(flipMaskRect({
    window: { x: -1800, y: 40, width: 200, height: 100 },
    display: { bounds: { x: -1920, y: 0, width: 1280, height: 720 } },
    scaleFactor: 1.5,
    imageWidth: 1920,
    imageHeight: 1080,
  }), { x: 180, y: 60, width: 300, height: 150 });

  assert.deepEqual(flipMaskRect({
    window: { x: 100, y: -40, width: 200, height: 120 },
    display: { bounds: full },
    scaleFactor: 1,
    imageWidth: 1920,
    imageHeight: 1080,
  }), { x: 100, y: 0, width: 200, height: 80 });

  const bitmap = Buffer.alloc(4 * 2 * 4, 0);
  const painted = paintFlipMask(bitmap, 4, 2, { x: 1, y: 0, width: 2, height: 1 });
  assert.equal(painted[0], 0);
  assert.deepEqual([...painted.subarray(4, 8)], FLIP_MASK_BGRA);
  assert.deepEqual([...painted.subarray(8, 12)], FLIP_MASK_BGRA);
  assert.equal(painted[12], 0);
  assert.equal(painted[16], 0);
});
