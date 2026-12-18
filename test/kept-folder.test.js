import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile, readFile, utimes, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { planKeptDelete, saveKeptAsk, sweepKeptFolders, DEFAULT_MAX_AGE_MS } from "../src/logic/kept-folder.js";
import { shouldTakeBackgroundShots } from "../src/logic/archive.js";

const HOUR = 60 * 60 * 1000;

test("a recorder tick does not take screenshots unless the setting is on", () => {
  assert.equal(shouldTakeBackgroundShots({ recorder: {} }, { paused: false }), false);
  assert.equal(shouldTakeBackgroundShots({ recorder: { screenshots: false } }), false);
  assert.equal(shouldTakeBackgroundShots({ recorder: { screenshots: true } }, { paused: true }), false);
  assert.equal(shouldTakeBackgroundShots({ recorder: { screenshots: true } }, { busy: true }), false);
  assert.equal(shouldTakeBackgroundShots({ recorder: { screenshots: true } }, { paused: false, busy: false }), true);
});

test("kept files older than 48 hours are deleted, and nothing else is", async () => {
  const now = 2_000_000_000_000;
  const age = 48 * HOUR;
  assert.deepEqual(planKeptDelete([
    { name: "fresh.wav", mtimeMs: now - age },
    { name: "old.wav", mtimeMs: now - age - 1 },
    { name: ".old.wav.partial", mtimeMs: now - age - 1 },
  ], now, age), ["old.wav"]);

  const root = await mkdtemp(path.join(tmpdir(), "flip-kept-"));
  const outside = await mkdtemp(path.join(tmpdir(), "flip-outside-"));
  try {
    await writeFile(path.join(root, "flip.log"), "log");
    await writeFile(path.join(root, "settings.json"), "{}");
    await writeFile(path.join(root, "Question history.md"), "history");
    await writeFile(path.join(outside, "secret.txt"), "no");
    const recordings = path.join(root, "Recordings");
    await writeFile(path.join(await ensure(recordings), "clip.webm"), "video");
    const audio = path.join(root, "audio");
    await ensure(audio);
    await writeFile(path.join(audio, "old.wav"), "old");
    await writeFile(path.join(audio, "fresh.wav"), "fresh");
    await writeFile(path.join(audio, ".ask.wav.partial"), "partial");
    const old = new Date(now - age - 5000);
    const exact = new Date(now - age + 5000);
    await utimes(path.join(audio, "old.wav"), old, old);
    await utimes(path.join(audio, "fresh.wav"), exact, exact);
    await utimes(path.join(audio, ".ask.wav.partial"), old, old);
    await utimes(path.join(root, "flip.log"), old, old);
    await utimes(path.join(outside, "secret.txt"), old, old);
    await utimes(path.join(recordings, "clip.webm"), old, old);

    const summary = await sweepKeptFolders({ root, now, maxAgeMs: age });
    assert.deepEqual(summary.deleted, ["audio/old.wav"]);
    assert.equal(await exists(path.join(audio, "fresh.wav")), true);
    assert.equal(await exists(path.join(audio, ".ask.wav.partial")), true);
    assert.equal(await exists(path.join(root, "flip.log")), true);
    assert.equal(await exists(path.join(root, "settings.json")), true);
    assert.equal(await exists(path.join(root, "Question history.md")), true);
    assert.equal(await exists(path.join(recordings, "clip.webm")), true);
    assert.equal(await exists(path.join(outside, "secret.txt")), true);
    assert.equal(DEFAULT_MAX_AGE_MS, age);
  } finally {
    await rm(root, { recursive: true, force: true });
    await rm(outside, { recursive: true, force: true });
  }
});

test("an ask saves the screenshot that was sent and a chat log with the same stamp", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "flip-ask-"));
  try {
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);
    const saved = await saveKeptAsk({
      root,
      stamp: "20261215T030000000-ab",
      at: Date.parse("2026-12-15T03:00:00Z"),
      mode: "hard",
      question: "what is this",
      answer: "It is a dialog.",
      costUsd: 0.02,
      image: { jpeg },
      pcm: new Int16Array([0, 1000, -1000]),
      sampleRate: 16000,
    });
    assert.equal(saved.screenshot, "screenshots/20261215T030000000-ab.jpg");
    assert.equal(saved.audio, "audio/ask-20261215T030000000-ab.wav");
    assert.equal(saved.mode, "hard");
    assert.equal(saved.costUsd, 0.02);
    const chat = JSON.parse(await readFile(path.join(root, "chats", "20261215T030000000-ab.json"), "utf8"));
    assert.equal(chat.question, "what is this");
    assert.equal(chat.answer, "It is a dialog.");
    assert.equal(chat.screenshot, saved.screenshot);
    const onDisk = await readFile(path.join(root, "screenshots", "20261215T030000000-ab.jpg"));
    assert.deepEqual(onDisk, jpeg);
    assert.equal(await exists(path.join(root, "chats", ".20261215T030000000-ab.json.partial")), false);
    assert.equal((await stat(path.join(root, "audio", "ask-20261215T030000000-ab.wav"))).isFile(), true);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

async function ensure(dir) {
  const { mkdir } = await import("node:fs/promises");
  await mkdir(dir, { recursive: true });
  return dir;
}

async function exists(file) {
  try {
    await stat(file);
    return true;
  } catch {
    return false;
  }
}
