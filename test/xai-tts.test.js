import test from "node:test";
import assert from "node:assert/strict";
import { mergeSettings } from "../src/logic/settings.js";
import { voiceChain, ttsConnectLog, createElevenWarm, elevenWarmEnabled } from "../src/logic/elevenlabs.js";
import { mp3FrameLength, takeMp3Frames } from "../src/logic/mp3-pcm.js";
import {
  XAI_TTS_URL,
  XAI_API,
  speakTiered,
  streamXaiSentence,
  voiceFailureReason,
  xaiKey,
  xaiTtsRequest,
} from "../src/logic/xai-tts.js";

const KEY = "xai-test-key";

function audioBody(chunks) {
  let index = 0;
  return {
    getReader() {
      return {
        async read() {
          if (index >= chunks.length) return { done: true, value: undefined };
          const value = chunks[index];
          index += 1;
          return { done: false, value };
        },
      };
    },
  };
}

function response({ status = 200, chunks = [new Uint8Array([1, 2, 3])] } = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    body: audioBody(chunks),
  };
}

test("the xAI request is Liora at 1.2 with a bearer token and no key in the log", async () => {
  assert.deepEqual(xaiTtsRequest("Hello there."), {
    text: "Hello there.",
    voice_id: "liora",
    language: "en",
    output_format: { codec: "mp3", sample_rate: 24000, bit_rate: 128000 },
    speed: 1.2,
    optimize_streaming_latency: 1,
  });
  const calls = [];
  const played = [];
  await streamXaiSentence({
    fetchImpl: async (url, init) => {
      calls.push({ url, init });
      return response({});
    },
    key: KEY,
    text: "Hello there.",
    warm: true,
    decodeChunk: () => new Float32Array([0.25, -0.25]),
    onChunk: (samples) => played.push(Array.from(samples)),
    onTiming: (info) => {
      assert.match(ttsConnectLog(info), /^Timing: TTS connect \(xai\/liora\) \d+ ms \(warm\), first audio \d+ ms$/);
      assert.equal(info.provider, "xai");
      assert.equal(info.voice, "liora");
      assert.equal(JSON.stringify(info).includes(KEY), false);
    },
  });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, XAI_TTS_URL);
  assert.equal(calls[0].init.method, "POST");
  assert.equal(calls[0].init.headers.Authorization, `Bearer ${KEY}`);
  assert.equal(calls[0].init.headers["Content-Type"], "application/json");
  assert.deepEqual(JSON.parse(calls[0].init.body), xaiTtsRequest("Hello there."));
  assert.deepEqual(played, [[0.25, -0.25]]);
  const leaked = new Error("status 500");
  leaked.failure = { reason: `status 500 ${KEY}` };
  assert.equal(voiceFailureReason(leaked, [KEY]), "status 500 [key]");
  assert.equal(voiceFailureReason(leaked, [KEY]).includes(KEY), false);
});

test("a missing xAI key does not call the network", async () => {
  let called = false;
  await assert.rejects(
    () => streamXaiSentence({
      fetchImpl: async () => {
        called = true;
        return response({});
      },
      key: "",
      text: "Hi.",
      decodeChunk: () => new Float32Array([1]),
    }),
    (error) => error?.failure?.reason === "missing_key",
  );
  assert.equal(called, false);
  assert.equal(xaiKey({}), "");
  assert.equal(xaiKey({ XAI_API_KEY: "  abc  " }), "abc");
});

function chainSpeak({ xai = "ok", eleven = "ok" } = {}) {
  const spoken = [];
  const logs = [];
  const speak = async (tier, text) => {
    if (tier === "xai" && xai !== "ok") {
      const error = new Error(xai);
      error.failure = { reason: xai };
      throw error;
    }
    if (tier === "elevenlabs" && eleven !== "ok") {
      const error = new Error(eleven);
      error.failure = { reason: eleven };
      throw error;
    }
    spoken.push([tier, text]);
    return true;
  };
  return { spoken, logs, speak, log: (line) => logs.push(line) };
}

const CHAIN = ["xai", "elevenlabs", "kokoro"];

test("xAI success does not call ElevenLabs or Kokoro", async () => {
  const run = chainSpeak();
  const result = await speakTiered({ text: "One.", chain: CHAIN, speak: run.speak, log: run.log });
  assert.equal(result.tier, "xai");
  assert.deepEqual(run.spoken, [["xai", "One."]]);
  assert.deepEqual(run.logs, []);
});

test("xAI failure or a missing key falls back to ElevenLabs for that sentence", async () => {
  for (const reason of ["status 500", "timeout", "network", "empty", "missing_key"]) {
    const run = chainSpeak({ xai: reason });
    const result = await speakTiered({
      text: "Still here.",
      chain: CHAIN,
      speak: run.speak,
      log: run.log,
      secrets: [KEY],
    });
    assert.equal(result.tier, "elevenlabs");
    assert.deepEqual(run.spoken, [["elevenlabs", "Still here."]]);
    assert.deepEqual(run.logs, [`Voice: xai failed (${reason}).`]);
  }
});

test("xAI and ElevenLabs failure falls back to Kokoro without dropping later sentences", async () => {
  const run = chainSpeak({ xai: "status 502", eleven: "timeout" });
  const queued = [];
  let pending = Promise.resolve();
  for (const text of ["First sentence.", "Second sentence."]) {
    pending = pending.then(async () => {
      const result = await speakTiered({ text, chain: CHAIN, speak: run.speak, log: run.log });
      queued.push(result.tier);
    });
  }
  await pending;
  assert.deepEqual(queued, ["kokoro", "kokoro"]);
  assert.deepEqual(run.spoken, [
    ["kokoro", "First sentence."],
    ["kokoro", "Second sentence."],
  ]);
  assert.equal(run.logs.length, 4);
  assert.match(run.logs[0], /Voice: xai failed \(status 502\)/);
  assert.match(run.logs[1], /Voice: elevenlabs failed \(timeout\)/);
});

test("a stop does not fall through to the next voice", async () => {
  const spoken = [];
  const result = await speakTiered({
    text: "Stop now.",
    chain: CHAIN,
    log: () => {},
    speak: async (tier) => {
      spoken.push(tier);
      const error = new Error("stopped");
      error.failure = { reason: "stopped" };
      throw error;
    },
  });
  assert.equal(result.cancelled, true);
  assert.deepEqual(spoken, ["xai"]);
});

test("an empty or failed xAI response is a fallback, and the payload is still Liora", async () => {
  const calls = [];
  const logs = [];
  const spoken = [];
  await speakTiered({
    text: "Quiet.",
    chain: CHAIN,
    log: (line) => logs.push(line),
    speak: async (tier, text) => {
      if (tier === "xai") {
        await streamXaiSentence({
          fetchImpl: async (url, init) => {
            calls.push({ url, body: JSON.parse(init.body), authorization: init.headers.Authorization });
            return response({ chunks: [new Uint8Array([9])] });
          },
          key: KEY,
          text,
          decodeChunk: () => new Float32Array(0),
        });
      }
      spoken.push(tier);
      return true;
    },
  });
  assert.equal(calls[0].url, "https://api.x.ai/v1/tts");
  assert.equal(calls[0].body.voice_id, "liora");
  assert.equal(calls[0].body.language, "en");
  assert.equal(calls[0].body.speed, 1.2);
  assert.equal(calls[0].body.optimize_streaming_latency, 1);
  assert.equal(calls[0].authorization, `Bearer ${KEY}`);
  assert.match(logs[0], /Voice: xai failed \(empty\)/);
  assert.deepEqual(spoken, ["elevenlabs"]);

  spoken.length = 0;
  logs.length = 0;
  await speakTiered({
    text: "Down.",
    chain: CHAIN,
    log: (line) => logs.push(line),
    speak: async (tier) => {
      if (tier === "xai") {
        await streamXaiSentence({
          fetchImpl: async () => response({ status: 503, chunks: [] }),
          key: KEY,
          text: "Down.",
          decodeChunk: () => new Float32Array([1]),
        });
      }
      if (tier === "elevenlabs") {
        const error = new Error("timeout");
        error.failure = { reason: "timeout" };
        throw error;
      }
      spoken.push(tier);
      return true;
    },
  });
  assert.match(logs.join(" "), /xai failed \(status 503\)/);
  assert.match(logs.join(" "), /elevenlabs failed \(timeout\)/);
  assert.deepEqual(spoken, ["kokoro"]);
});

test("an existing auto settings file upgrades to xAI Liora and keeps the saved voices", () => {
  const saved = {
    tts: {
      provider: "auto",
      voice: "af_heart",
      speed: 1.1,
      elevenlabs: {
        voiceId: "3Drdg7QWqr45nZmYpXRP",
        playbackRate: 1,
        speed: 1,
      },
    },
  };
  const { settings, warnings } = mergeSettings(saved);
  assert.equal(warnings.length, 0);
  assert.equal(settings.tts.provider, "auto");
  assert.equal(settings.tts.xai.voiceId, "liora");
  assert.equal(settings.tts.xai.language, "en");
  assert.equal(settings.tts.xai.speed, 1.2);
  assert.equal(settings.tts.xai.sampleRate, 24000);
  assert.equal(settings.tts.xai.bitRate, 128000);
  assert.equal(settings.tts.xai.optimizeStreamingLatency, 1);
  assert.equal(settings.tts.elevenlabs.voiceId, "3Drdg7QWqr45nZmYpXRP");
  assert.equal(settings.tts.elevenlabs.playbackRate, 1);
  assert.equal(settings.tts.speed, 1.1);
  assert.deepEqual(
    voiceChain(settings, { xaiKey: "present", elevenKey: "present" }),
    ["xai", "elevenlabs", "kokoro"],
  );
  assert.deepEqual(
    voiceChain(settings, { xaiKey: "", elevenKey: "present" }),
    ["elevenlabs", "kokoro"],
  );
  assert.deepEqual(
    voiceChain(settings, { xaiKey: "", elevenKey: "" }),
    ["kokoro"],
  );
  const kokoroSaved = mergeSettings({ tts: { provider: "kokoro", elevenlabs: { voiceId: "nPczCjzI2devNBz1zQrb" } } });
  assert.equal(kokoroSaved.settings.tts.provider, "kokoro");
  assert.equal(kokoroSaved.settings.tts.xai.voiceId, "liora");
  assert.deepEqual(
    voiceChain(kokoroSaved.settings, { xaiKey: "present", elevenKey: "present" }),
    ["kokoro"],
  );
  const elevenSaved = mergeSettings({ tts: { provider: "elevenlabs" } });
  assert.deepEqual(
    voiceChain(elevenSaved.settings, { xaiKey: "present", elevenKey: "present" }),
    ["elevenlabs", "kokoro"],
  );
});

test("ElevenLabs warm-up stays off while xAI is the voice, and comes back otherwise", () => {
  const auto = mergeSettings({ tts: { provider: "auto", xai: { voiceId: "liora" } } }).settings;
  assert.equal(elevenWarmEnabled(auto, { xaiKey: "present" }), false);
  assert.equal(elevenWarmEnabled(auto, { xaiKey: "  " }), true);
  assert.equal(elevenWarmEnabled(auto, { xaiKey: "" }), true);
  const eleven = mergeSettings({ tts: { provider: "elevenlabs", xai: { voiceId: "liora" } } }).settings;
  assert.equal(elevenWarmEnabled(eleven, { xaiKey: "present" }), true);
  const kokoro = mergeSettings({ tts: { provider: "kokoro" } }).settings;
  assert.equal(elevenWarmEnabled(kokoro, { xaiKey: "" }), false);
  assert.equal(elevenWarmEnabled(auto, { xaiKey: "", spokenEngine: "windows-sapi" }), false);
});

test("the xAI host is warmed with a keyless GET", async () => {
  const urls = [];
  const warm = createElevenWarm({
    intervalMs: 60000,
    url: `${XAI_API}/`,
    fetchImpl: async (url) => {
      urls.push(url);
      return { ok: true, status: 200, text: async () => "" };
    },
  });
  warm.start();
  await new Promise((resolve) => setTimeout(resolve, 20));
  await warm.handoff();
  assert.deepEqual(urls, ["https://api.x.ai/"]);
});

test("an MPEG-2 layer III frame at 24 kHz is 384 bytes", () => {
  const header = new Uint8Array(384);
  header[0] = 0xff;
  header[1] = 0xf3;
  header[2] = 0xc4;
  assert.equal(mp3FrameLength(header), 384);
  const split = takeMp3Frames(header);
  assert.equal(split.frames.length, 1);
  assert.equal(split.rest.length, 0);
  const partial = takeMp3Frames(header.subarray(0, 100));
  assert.equal(partial.frames.length, 0);
  assert.equal(partial.rest.length, 100);
});
