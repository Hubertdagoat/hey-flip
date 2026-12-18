import test from "node:test";
import assert from "node:assert/strict";
import { owwFireAction } from "../src/logic/wake.js";
import {
  OWW_FRAME_SAMPLES,
  OWW_MEL_CONTEXT,
  OWW_MEL_MAX_FRAMES,
  OWW_MEL_STRIDE,
  OWW_MEL_WINDOW,
  OWW_TENSORS,
  OWW_WARMUP_FRAMES,
  WAKEWORD_FILES,
  asScore,
  createEmbeddingBuffer,
  createFollowCapture,
  createMelBuffer,
  createScoreMeter,
  createScorePatience,
  createOwwSession,
  createOwwWakeMachine,
  createPreRoll,
  OWW_RESUME_IGNORE_MS,
  OWW_WAKE_PREROLL_MS,
  createUtteranceLock,
  WAKE_LOCK_STUCK_MS,
  describeSession,
  embeddingCountFromShape,
  framesFromMelOutput,
  loadWakeModels,
  owwSilenceRms,
  packMatrix,
  readOnnxInputShapes,
  resolveWakeEngine,
  scaleMel,
  stepWakeFrame,
  takeAudioFrames,
  createOwwState,
  wakeListeners,
} from "../src/logic/openwakeword.js";

function proto(chunks) {
  return Buffer.concat(chunks);
}

function varint(value) {
  const bytes = [];
  let rest = value;
  while (rest > 127) {
    bytes.push((rest & 0x7f) | 0x80);
    rest = Math.floor(rest / 128);
  }
  bytes.push(rest);
  return Buffer.from(bytes);
}

function field(number, wire, data) {
  const key = varint((number << 3) | wire);
  if (wire === 0) return proto([key, varint(data)]);
  return proto([key, varint(data.length), data]);
}

test("audio frames are 1280 samples and the tail is kept", () => {
  const first = takeAudioFrames(new Float32Array(0), new Float32Array(2000));
  assert.equal(first.frames.length, 1);
  assert.equal(first.frames[0].length, OWW_FRAME_SAMPLES);
  assert.equal(first.leftover.length, 2000 - OWW_FRAME_SAMPLES);
  const second = takeAudioFrames(first.leftover, new Float32Array(600));
  assert.equal(second.frames.length, 1);
  assert.equal(second.leftover.length, 40);
});

test("the mel buffer starts as ones, caps at 970, and steps the last 76 rows", () => {
  assert.equal(scaleMel(new Float32Array([10, 0]))[0], 3);
  assert.equal(scaleMel(new Float32Array([10, 0]))[1], 2);
  const buffer = createMelBuffer();
  assert.equal(buffer.length(), OWW_MEL_WINDOW);
  assert.equal(buffer.window()[0][0], 1);
  assert.equal(buffer.window().at(-1)[31], 1);
  const windows = [];
  for (let index = 0; index < 12; index += 1) {
    const rows = Array.from({ length: OWW_MEL_STRIDE }, (_, offset) => {
      const row = new Float32Array(32);
      row[0] = index * OWW_MEL_STRIDE + offset;
      return row;
    });
    buffer.push(rows);
    windows.push(buffer.window());
  }
  assert.equal(windows[0].length, OWW_MEL_WINDOW);
  assert.equal(windows[0][0][0], 1);
  assert.equal(windows[0].at(-1)[0], OWW_MEL_STRIDE - 1);
  assert.equal(windows[1][0][0], windows[0][OWW_MEL_STRIDE][0]);
  assert.equal(windows[10][0][0], windows[9][OWW_MEL_STRIDE][0]);
  assert.equal(windows[10][0][0], 12);
  const packed = createMelBuffer();
  const filler = Array.from({ length: OWW_MEL_MAX_FRAMES }, (_, index) => {
    const row = new Float32Array(32);
    row[0] = index + 10;
    return row;
  });
  packed.push(filler);
  assert.equal(packed.length(), OWW_MEL_MAX_FRAMES);
  assert.equal(packed.window()[0][0], filler.length + 10 - OWW_MEL_WINDOW);
  assert.equal(packed.window().at(-1)[0], filler.length + 9);
});

test("the wake model scores the last N embeddings from its input shape", () => {
  assert.equal(embeddingCountFromShape([1, 16, 96]), 16);
  assert.equal(embeddingCountFromShape([1, 96, 16]), 16);
  const buffer = createEmbeddingBuffer(16);
  let ready = null;
  for (let index = 0; index < 15; index += 1) ready = buffer.push([index]);
  assert.equal(ready, null);
  ready = buffer.push([15]);
  assert.equal(ready.length, 16);
  assert.equal(ready[0][0], 0);
  ready = buffer.push([16]);
  assert.equal(ready.length, 16);
  assert.equal(ready[0][0], 1);
  assert.equal(ready.at(-1)[0], 16);
  const rows = [Float32Array.from([1, 2, 3]), Float32Array.from([4, 5, 6])];
  assert.deepEqual([...packMatrix(rows, [1, 2, 3])], [1, 2, 3, 4, 5, 6]);
  assert.deepEqual([...packMatrix(rows, [1, 3, 2])], [1, 4, 2, 5, 3, 6]);
});

test("patience fires on consecutive scores and then waits out the cooldown", () => {
  const gate = createScorePatience({ threshold: 0.5, patience: 2, cooldownMs: 2000 });
  assert.equal(gate.push(0.6, 0).fire, false);
  assert.equal(gate.push(0.2, 80).fire, false);
  assert.equal(gate.push(0.7, 160).fire, false);
  assert.equal(gate.push(0.8, 240).fire, true);
  assert.equal(gate.push(0.9, 320).fire, false);
  assert.equal(gate.push(0.9, 2400).fire, false);
  assert.equal(gate.push(0.9, 2480).fire, true);
  const once = createScorePatience();
  assert.equal(once.push(0.9, 0).fire, true);
  assert.equal(once.push(0.95, 80).fire, false);
  once.cancelQuiet();
  assert.equal(once.push(0.95, 160).fire, true);
});

test("an openWakeWord question keeps about two seconds from before the score", () => {
  assert.equal(OWW_WAKE_PREROLL_MS, 2000);
  const roll = createPreRoll(OWW_WAKE_PREROLL_MS);
  for (let index = 0; index < 40; index += 1) roll.push(new Float32Array([index]), 80);
  assert.ok(roll.ms() <= 2000);
  assert.ok(roll.ms() >= 2000 - 80);
  assert.equal(roll.take().at(-1)[0], 39);
});

test("the question keeps about 300 ms from before the wake", () => {
  const roll = createPreRoll(300);
  for (let index = 0; index < 8; index += 1) roll.push(new Float32Array([index]), 80);
  assert.ok(roll.ms() <= 300);
  assert.ok(roll.ms() >= 300 - 80);
  const taken = roll.take();
  assert.ok(taken.length >= 3);
  assert.equal(taken.at(-1)[0], 7);
  assert.equal(roll.take().length, 0);
});

test("the hey flip tail left in the buffers does not cancel the ask", async () => {
  assert.equal(OWW_RESUME_IGNORE_MS, 1500);
  const scorer = createOwwSession({
    embeddingCount: 16,
    threshold: 0.5,
    patience: 1,
    cooldownMs: 0,
    ignoreMs: OWW_RESUME_IGNORE_MS,
  });
  const sessions = {
    mel: {
      async run() {
        return { output: { data: new Float32Array(8 * 32).fill(0), dims: [1, 1, 8, 32] } };
      },
    },
    embedding: {
      async run() {
        return { conv2d_19: { data: new Float32Array(96).fill(1), dims: [1, 1, 1, 96] } };
      },
    },
    wake: {
      async run() {
        return { 39: { data: new Float32Array([0.99]), dims: [1, 1] } };
      },
    },
  };
  const io = {
    mel: { inputName: "input", outputName: "output" },
    embedding: { inputName: "input_1", outputName: "conv2d_19" },
    wake: { inputName: "onnx::Flatten_0", outputName: "39" },
  };
  const frame = new Float32Array(OWW_FRAME_SAMPLES);
  frame[0] = 20000;
  const fires = [];
  async function pump(now) {
    for (const chunk of scorer.takeFrames()) {
      const score = await stepWakeFrame(scorer.model(), chunk, sessions, io);
      if (score == null) continue;
      const decision = scorer.consider(score, now);
      if (decision.fire) fires.push(now);
    }
  }
  for (let index = 0; index < 24; index += 1) {
    scorer.queue(frame);
    await pump(index * 80);
  }
  assert.ok(fires.length >= 1);

  scorer.queue(frame);
  scorer.queue(frame);
  assert.ok(scorer.pendingLength() > 0);
  scorer.reset();
  assert.equal(scorer.pendingLength(), 0);
  assert.equal(scorer.model().frames, 0);

  const resumed = 20000;
  assert.equal(scorer.resume(resumed), true);
  fires.length = 0;
  for (let index = 0; index < 24; index += 1) {
    scorer.queue(frame);
    await pump(resumed + 200);
  }
  assert.equal(fires.length, 0);
  scorer.queue(frame);
  await pump(resumed + OWW_RESUME_IGNORE_MS + 80);
  assert.equal(fires.length, 1);
  assert.equal(owwFireAction({ phase: "thinking", speaking: false, listening: false }), "ignore");
  assert.equal(owwFireAction({ phase: "talking", speaking: true }), "barge");
});

test("an openWakeWord wake can fire again after the ask goes idle", () => {
  const wake = createOwwWakeMachine();
  assert.equal(WAKE_LOCK_STUCK_MS, 15000);
  assert.equal(wake.arm(), true);
  assert.equal(wake.arm(), false);
  wake.followDone();
  assert.equal(wake.held(), true);
  wake.askSettled({ phase: "thinking", listening: false });
  assert.equal(wake.held(), true);
  wake.askSettled({ phase: "idle", listening: false });
  assert.equal(wake.held(), false);
  assert.equal(wake.arm(), true);

  const stuck = createOwwWakeMachine({ stuckMs: 15000 });
  assert.equal(stuck.arm(), true);
  assert.equal(stuck.tick(1000, { phase: "idle", listening: false }), "");
  assert.equal(stuck.held(), true);
  assert.equal(stuck.tick(1000 + 15000, { phase: "idle", listening: false }), "Wake lock held while idle. Releasing it.");
  assert.equal(stuck.held(), false);
  assert.equal(stuck.arm(), true);
  stuck.askSettled({ phase: "idle", listening: false });
  assert.equal(stuck.acquire(), true);
  assert.equal(stuck.acquire(), false);
  stuck.release();
  assert.equal(stuck.acquire(), true);
});

test("both engines stay on, and one utterance wakes once", () => {
  const lock = createUtteranceLock();
  assert.equal(lock.acquire(), true);
  assert.equal(lock.acquire(), false);
  lock.release();
  assert.equal(lock.acquire(), true);
  assert.deepEqual(wakeListeners("both"), { oww: true, whisper: true });
  assert.deepEqual(wakeListeners("oww"), { oww: true, whisper: false });
  assert.deepEqual(wakeListeners("whisper"), { oww: false, whisper: true });
  assert.equal(resolveWakeEngine("both", true), "both");
  assert.equal(resolveWakeEngine("both", false), "whisper");
  assert.equal(resolveWakeEngine("oww", false), "whisper");
  assert.equal(resolveWakeEngine("oww", true), "oww");
  assert.equal(resolveWakeEngine("whisper", true), "whisper");
  assert.equal(resolveWakeEngine("nope", false), "whisper");
  assert.equal(owwSilenceRms(0.012), 0.012 * 32768);
});

test("a follow capture keeps about 300 ms before the trigger", () => {
  const capture = createFollowCapture({ preRollSamples: 4, silenceMs: 160, frameMs: 80, silenceRms: 0.5, maxSamples: 20 });
  capture.push(Float32Array.from([1, 1, 1, 1, 1]), 80);
  assert.equal(capture.arm(), true);
  assert.equal(capture.push(Float32Array.from([1, 1]), 80), null);
  assert.equal(capture.push(Float32Array.from([0, 0]), 80), null);
  const done = capture.push(Float32Array.from([0, 0]), 80);
  assert.deepEqual([...done], [1, 1, 1, 1, 1, 1, 0, 0, 0, 0]);
});

test("missing wake models fall back without throwing", async () => {
  const missing = await loadWakeModels({
    paths: { mel: WAKEWORD_FILES[0], embedding: WAKEWORD_FILES[1], wake: WAKEWORD_FILES[2] },
    readFile: async () => {
      throw new Error("ENOENT");
    },
    createSession: async () => {
      throw new Error("should not run");
    },
  });
  assert.equal(missing.ok, false);
  assert.match(missing.reason, /ENOENT/);

  const shape = proto([
    field(1, 2, Buffer.from("input")),
    field(2, 2, field(1, 2, proto([
      field(2, 2, proto([
        field(1, 2, field(1, 0, 1)),
        field(1, 2, field(1, 0, 16)),
        field(1, 2, field(1, 0, 96)),
      ])),
    ]))),
  ]);
  const model = field(7, 2, field(11, 2, shape));
  const found = readOnnxInputShapes(model);
  assert.equal(found[0].name, "input");
  assert.deepEqual(found[0].dims, [1, 16, 96]);

  let created = 0;
  const ready = await loadWakeModels({
    paths: { mel: "mel", embedding: "embedding", wake: "wake" },
    readFile: async () => model,
    createSession: async () => {
      created += 1;
      return { inputNames: ["input"], outputNames: ["score"], inputShape: [1, 16, 96] };
    },
  });
  assert.equal(ready.ok, true);
  assert.equal(created, 3);
  assert.equal(ready.embeddingCount, 16);
});

test("a frame uses the model names, the 480-sample overlap, and skips the first five scores", async () => {
  const raw = new Float32Array(8 * 32);
  raw[0] = 10;
  const squeezed = framesFromMelOutput(raw, [1, 1, 8, 32]);
  assert.equal(squeezed.length, 8);
  assert.equal(squeezed[0].length, 32);
  assert.equal(squeezed[0][0], 10);
  const melLengths = [];
  const windows = [];
  let wakeCalls = 0;
  const sessions = {
    mel: {
      async run(feeds) {
        const samples = feeds[OWW_TENSORS.mel.input];
        melLengths.push(samples.length);
        const count = samples.length === OWW_FRAME_SAMPLES ? 5 : 8;
        return { [OWW_TENSORS.mel.output]: { data: new Float32Array(count * 32).fill(0), dims: [1, 1, count, 32] } };
      },
    },
    embedding: {
      async run(feeds) {
        const rows = feeds[OWW_TENSORS.embedding.input];
        windows.push(rows);
        assert.equal(rows.length, OWW_MEL_WINDOW);
        assert.equal(rows[0].length, 32);
        const data = new Float32Array(96).fill(0.25);
        return { [OWW_TENSORS.embedding.output]: { data, dims: [1, 1, 1, 96] } };
      },
    },
    wake: {
      async run(feeds) {
        wakeCalls += 1;
        const rows = feeds[OWW_TENSORS.wake.input];
        assert.equal(rows.length, 16);
        assert.equal(rows[0].length, 96);
        return { [OWW_TENSORS.wake.output]: { data: new Float32Array([0.83]), dims: [1, 1] } };
      },
    },
  };
  const io = {
    mel: { inputName: OWW_TENSORS.mel.input, outputName: OWW_TENSORS.mel.output, shape: [1, OWW_FRAME_SAMPLES] },
    embedding: { inputName: OWW_TENSORS.embedding.input, outputName: OWW_TENSORS.embedding.output, shape: [1, 76, 32, 1] },
    wake: { inputName: OWW_TENSORS.wake.input, outputName: OWW_TENSORS.wake.output, shape: [1, 16, 96] },
  };
  const frame = new Float32Array(OWW_FRAME_SAMPLES);
  frame[0] = 16000;
  const state = createOwwState(16);
  const scores = [];
  for (let index = 0; index < 30; index += 1) {
    scores.push(await stepWakeFrame(state, frame, sessions, io));
  }
  assert.equal(melLengths[0], OWW_FRAME_SAMPLES);
  assert.equal(melLengths[1], OWW_FRAME_SAMPLES + OWW_MEL_CONTEXT);
  assert.equal(melLengths[2], OWW_FRAME_SAMPLES + OWW_MEL_CONTEXT);
  assert.equal(windows[0][0][0], 1);
  assert.equal(windows[0].at(-1)[0], 2);
  assert.equal(windows[1][0][0], 1);
  for (let index = 0; index < OWW_WARMUP_FRAMES; index += 1) assert.equal(scores[index], 0);
  assert.equal(scores[OWW_WARMUP_FRAMES], null);
  assert.equal(wakeCalls, 15);
  assert.ok(Math.abs(scores[15] - 0.83) < 1e-5);
  assert.ok(Math.abs(scores.at(-1) - 0.83) < 1e-5);
  state.reset();
  const again = await stepWakeFrame(state, frame, sessions, io);
  assert.equal(again, 0);
  assert.equal(state.mels.length(), OWW_MEL_WINDOW + 5);
  assert.equal(asScore(new Float32Array([0.83])), new Float32Array([0.83])[0]);
  assert.equal(asScore(new Float32Array([2])), 1 / (1 + Math.exp(-2)));
  const named = describeSession({
    inputNames: ["other", OWW_TENSORS.wake.input],
    outputNames: ["unused", OWW_TENSORS.wake.output],
    inputShape: [1, 16, 96],
  }, new Uint8Array(), OWW_TENSORS.wake);
  assert.equal(named.inputName, "onnx::Flatten_0");
  assert.equal(named.outputName, "39");
  const meter = createScoreMeter();
  assert.equal(meter.push(0.1, 0), null);
  assert.equal(meter.push(0.4, 1000), 0.4);
});
