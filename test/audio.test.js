import test from "node:test";
import assert from "node:assert/strict";
import { resampleLinear, floatToPcm16, intRangeToPcm16, encodeWavPcm16, asInt16 } from "../src/logic/audio.js";
import { normalizeTranscript, cleanWhisperOutput, isNonSpeechTranscript } from "../src/logic/transcript.js";
import { fitBox, pickWarmShot, questionThumbnail } from "../src/logic/capture-size.js";

test("48 kHz mono float audio becomes 16 kHz in the Whisper range", () => {
  const input = new Float32Array(48000);
  for (let index = 0; index < input.length; index += 1) input[index] = 0.5;
  const output = resampleLinear(input, 48000, 16000);
  assert.ok(output instanceof Float32Array);
  assert.equal(output.length, 16000);
  for (const sample of output) {
    assert.ok(sample >= -1 && sample <= 1);
    assert.ok(Math.abs(sample - 0.5) < 1e-6);
  }
});

test("resample and wav header", () => {
  const down = resampleLinear(new Float32Array([0, 1, 0, -1]), 4, 2);
  assert.equal(down.length, 2);
  const pcm = floatToPcm16(new Float32Array([0, 1, -1]));
  assert.equal(pcm[0], 0);
  assert.equal(pcm[1], 32767);
  assert.equal(pcm[2], -32768);
  const wav = encodeWavPcm16(pcm, 16000);
  assert.equal(wav.toString("ascii", 0, 4), "RIFF");
  assert.equal(wav.toString("ascii", 8, 12), "WAVE");
  assert.equal(wav.readUInt32LE(24), 16000);
  assert.equal(wav.readInt16LE(44), 0);
});

test("openWakeWord audio stays in the int16 range", () => {
  const pcm = new Int16Array([0, 16000, -32768, 32767]);
  const model = Float32Array.from(pcm);
  assert.deepEqual(Array.from(model), [0, 16000, -32768, 32767]);
  const back = intRangeToPcm16(model);
  assert.deepEqual(Array.from(back), [0, 16000, -32768, 32767]);
  assert.equal(floatToPcm16(new Float32Array([16000]))[0], 32767);
});

test("ipc buffers become int16 samples", () => {
  const original = new Int16Array([1, -2, 3]);
  const fromBuffer = asInt16(original.buffer.slice(0));
  assert.deepEqual(Array.from(fromBuffer), [1, -2, 3]);
  const view = new Uint8Array(original.buffer.slice(0));
  assert.deepEqual(Array.from(asInt16(view)), [1, -2, 3]);
});

test("blank whisper text is dropped and timestamps are stripped", () => {
  assert.equal(normalizeTranscript("  [BLANK_AUDIO] "), "");
  assert.equal(normalizeTranscript("  hello   there "), "hello there");
  assert.equal(cleanWhisperOutput("[00:00.000 --> 00:01.000]  hello\nwhisper_init\n"), "hello");
});

test("only non-speech tags are not questions", () => {
  for (const sample of ["", "(keyboard clicking)", "[BLANK_AUDIO]", "[Music]", "*sigh*", "(keyboard clicking) [Music] *sigh*"]) {
    assert.equal(isNonSpeechTranscript(sample), true, sample);
  }
  assert.equal(isNonSpeechTranscript("what does this error say"), false);
  assert.equal(isNonSpeechTranscript("*sigh* what is this"), false);
  assert.equal(isNonSpeechTranscript("hello (there)"), false);
});

test("screenshot long edge shrinks 4K and leaves 1080p alone", () => {
  assert.deepEqual(fitBox(1920, 1080, 1920), { width: 1920, height: 1080 });
  assert.deepEqual(fitBox(3840, 2160, 1920), { width: 1920, height: 1080 });
  assert.deepEqual(fitBox(1000, 2000, 1920), { width: 960, height: 1920 });
  assert.deepEqual(fitBox(3840, 2160, 1568), { width: 1568, height: 882 });
  assert.deepEqual(fitBox(1280, 720, 1568), { width: 1280, height: 720 });
  assert.deepEqual(questionThumbnail([{ bounds: { width: 1920, height: 1080 } }], 1568), { width: 1568, height: 882 });
  assert.equal(pickWarmShot([{ monitor: 1, data: "a" }, { monitor: 2, data: "b" }], 2).data, "b");
  assert.equal(pickWarmShot([{ monitor: 1, error: "empty" }], 1), null);
});
