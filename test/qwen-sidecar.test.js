import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { createQwenSidecar, qwenOfflineEnv, resolveQwenFolder } from "../src/main/qwen-sidecar.js";

function tinyWav() {
  const bytes = new Uint8Array(46);
  const view = new DataView(bytes.buffer);
  bytes.set([82, 73, 70, 70], 0);
  view.setUint32(4, 38, true);
  bytes.set([87, 65, 86, 69, 102, 109, 116, 32], 8);
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, 24000, true);
  view.setUint32(28, 48000, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  bytes.set([100, 97, 116, 97], 36);
  view.setUint32(40, 2, true);
  return bytes.buffer;
}

function filesPresent(file) {
  const name = String(file);
  return name.endsWith("python.exe") || name.endsWith("Qwen3-TTS-12Hz-0.6B-CustomVoice");
}

function fetchImpl(url) {
  if (String(url).includes("/health")) {
    return { ok: true, json: async () => ({ ok: true, speakers: ["serena"] }) };
  }
  return { ok: true, arrayBuffer: async () => tinyWav() };
}

test("the sidecar stays on localhost and does not start without the venv", async () => {
  const logs = [];
  const spawns = [];
  const sidecar = createQwenSidecar({
    appRoot: path.join(os.tmpdir(), "flip-qwen-missing"),
    existsSync: () => false,
    spawnImpl: (...args) => {
      spawns.push(args);
      return { pid: 1, stderr: { on() {} }, on() {}, kill() {} };
    },
    fetchImpl,
    log: (line) => logs.push(line),
    getVoice: () => "serena",
    pollMs: 5,
    readyMs: 30,
  });
  const ready = await sidecar.start();
  assert.equal(ready, false);
  assert.equal(spawns.length, 0);
  assert.ok(logs.some((line) => line.includes("qwen-venv is missing")));
  assert.equal(qwenOfflineEnv("/app").HF_HUB_OFFLINE, "1");
  assert.equal(qwenOfflineEnv("/app").HF_HOME, path.join("/app", "qwen-cache", "hf"));
  sidecar.stop();
});

test("the sidecar spawns python for the parent pid and restarts three times", async () => {
  const spawns = [];
  const exits = [];
  const logs = [];
  const sidecar = createQwenSidecar({
    appRoot: "/flip",
    existsSync: filesPresent,
    platform: "linux",
    pid: 4242,
    pollMs: 5,
    readyMs: 1000,
    backoffs: [0, 0, 0],
    fetchImpl,
    log: (line) => logs.push(line),
    getVoice: () => "serena",
    spawnImpl: (cmd, args, options) => {
      const handlers = {};
      const child = {
        pid: spawns.length + 10,
        stderr: { on() {} },
        on(event, fn) {
          handlers[event] = fn;
        },
        kill() {
          handlers.exit?.();
        },
        fireExit() {
          handlers.exit?.();
        },
      };
      spawns.push({ cmd, args, options });
      exits.push(child);
      return child;
    },
  });
  assert.equal(await sidecar.start(), true);
  assert.equal(spawns.length, 1);
  assert.equal(spawns[0].args[1], "--parent-pid");
  assert.equal(spawns[0].args[2], "4242");
  assert.equal(spawns[0].args[3], "--model");
  assert.equal(spawns[0].args[4], "0.6B");
  assert.equal(spawns[0].options.windowsHide, true);
  assert.equal(spawns[0].options.cwd, "/flip");
  assert.equal(spawns[0].options.env.HF_HUB_OFFLINE, "1");
  assert.equal(String(spawns[0].args[0]).endsWith("qwen_server.py"), true);
  for (let restart = 0; restart < 3; restart += 1) {
    exits[restart].fireExit();
    await new Promise((resolve) => setTimeout(resolve, 40));
    assert.equal(spawns.length, restart + 2);
  }
  exits[3].fireExit();
  await new Promise((resolve) => setTimeout(resolve, 40));
  assert.equal(spawns.length, 4);
  assert.ok(logs.some((line) => line.includes("Staying on Kokoro")));
  assert.equal(await sidecar.start({ user: true }), true);
  assert.equal(spawns.length, 5);
  sidecar.stop();
});

test("Qwen is not ready until the warmup line returns", async () => {
  let release;
  const held = new Promise((resolve) => {
    release = resolve;
  });
  const posts = [];
  const sidecar = createQwenSidecar({
    appRoot: "/flip",
    existsSync: filesPresent,
    platform: "linux",
    pid: 7,
    pollMs: 10,
    readyMs: 2000,
    fetchImpl: async (url, options) => {
      if (String(url).includes("/health")) {
        return { ok: true, json: async () => ({ ok: true, speakers: ["serena"] }) };
      }
      posts.push(JSON.parse(options.body).text);
      await held;
      return { ok: true, arrayBuffer: async () => tinyWav() };
    },
    log: () => {},
    getVoice: () => "serena",
    spawnImpl: () => ({
      pid: 11,
      stderr: { on() {} },
      on() {},
      kill() {},
    }),
  });
  const starting = sidecar.start();
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(sidecar.isReady(), false);
  assert.deepEqual(posts, ["Ready."]);
  release();
  assert.equal(await starting, true);
  assert.equal(sidecar.isReady(), true);
  sidecar.stop();
});

test("warmup and later requests use the selected Qwen speaker", async () => {
  const bodies = [];
  const sidecar = createQwenSidecar({
    appRoot: "/flip",
    existsSync: filesPresent,
    platform: "linux",
    pid: 9,
    pollMs: 5,
    readyMs: 1000,
    fetchImpl: async (url, options) => {
      if (String(url).includes("/health")) {
        return { ok: true, json: async () => ({ ok: true, speakers: ["Aiden"] }) };
      }
      bodies.push(JSON.parse(options.body));
      return { ok: true, arrayBuffer: async () => tinyWav() };
    },
    log: () => {},
    getVoice: () => "serena",
    getSpeaker: () => "Ryan",
    spawnImpl: () => ({ pid: 12, stderr: { on() {} }, on() {}, kill() {} }),
  });
  assert.equal(await sidecar.start(), true);
  assert.equal(bodies[0].text, "Ready.");
  assert.equal(bodies[0].speaker, "Ryan");
  assert.equal(bodies[0].language, "English");
  await sidecar.synthesize("Hello.");
  assert.equal(bodies[1].speaker, "Ryan");
  sidecar.stop();
});

test("a missing Serena model uses the other folder, and neither folder uses Kokoro", async () => {
  assert.deepEqual(resolveQwenFolder("0.6B", (folder) => folder.includes("1.7B")), {
    model: "1.7B",
    fallback: true,
    missing: "0.6B",
  });
  assert.equal(resolveQwenFolder("1.7B", () => false).model, "");
  const logs = [];
  const spawns = [];
  const sidecar = createQwenSidecar({
    appRoot: "/flip",
    existsSync: (file) => {
      const name = String(file);
      return name.endsWith("python.exe") || name.endsWith("Qwen3-TTS-12Hz-1.7B-CustomVoice");
    },
    platform: "linux",
    pid: 1,
    pollMs: 5,
    readyMs: 30,
    fetchImpl,
    log: (line) => logs.push(line),
    getVoice: () => "serena",
    getModel: () => "0.6B",
    spawnImpl: (cmd, args) => {
      spawns.push(args);
      return { pid: 3, stderr: { on() {} }, on() {}, kill() {} };
    },
  });
  await sidecar.start();
  assert.equal(spawns[0][4], "1.7B");
  assert.ok(logs.some((line) => line.includes("0.6B is missing. Using 1.7B.")));
  sidecar.stop();

  const quiet = [];
  const none = createQwenSidecar({
    appRoot: "/flip",
    existsSync: (file) => String(file).endsWith("python.exe"),
    platform: "linux",
    pid: 1,
    pollMs: 5,
    readyMs: 20,
    fetchImpl,
    log: (line) => quiet.push(line),
    getVoice: () => "serena",
    spawnImpl: () => {
      throw new Error("should not spawn");
    },
  });
  assert.equal(await none.start(), false);
  assert.ok(quiet.some((line) => line.includes("Using Kokoro")));
  none.stop();
});
