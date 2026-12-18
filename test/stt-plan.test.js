import test from "node:test";
import assert from "node:assert/strict";
import { mergeSettings } from "../src/logic/settings.js";
import {
  CPU_MODEL,
  GPU_MODEL,
  maxNewTokensFor,
  speechLoadPlan,
  transcribeOptions,
  whisperGenerateUsesPrompt,
} from "../src/logic/stt-plan.js";

test("speech defaults to the small English model and auto", () => {
  const { settings, warnings } = mergeSettings({});
  assert.equal(settings.stt.model, CPU_MODEL);
  assert.equal(settings.stt.device, "auto");
  assert.equal(settings.stt.language, "en");
  assert.equal(settings.models.maxTokens.fast, 2048);
  assert.equal(settings.models.maxTokens.hard, 1200);
  assert.equal(settings.models.thinking.fast, "off");
  assert.deepEqual(warnings, []);
});

test("auto uses WebGPU when it is available and never DirectML", () => {
  const withGpu = speechLoadPlan({ device: "auto", webgpu: true });
  assert.equal(withGpu.attempts[0].device, "webgpu");
  assert.equal(withGpu.attempts[0].model, GPU_MODEL);
  assert.equal(withGpu.attempts[0].dtype.encoder_model, "fp16");
  assert.equal(withGpu.attempts[0].dtype.decoder_model_merged, "fp16");
  assert.equal(withGpu.attempts[1].dtype.decoder_model_merged, "fp32");
  assert.equal(withGpu.attempts.some((item) => item.device === "dml"), false);
  assert.equal(withGpu.attempts.at(-1).model, CPU_MODEL);
  assert.equal(withGpu.attempts.at(-1).device, "cpu");
  const cpuOnly = speechLoadPlan({ device: "auto", webgpu: false, platform: "win32" });
  assert.deepEqual(cpuOnly.attempts.map((item) => item.device), ["cpu"]);
  assert.equal(cpuOnly.attempts[0].model, CPU_MODEL);
});

test("gpu still falls back to the CPU model", () => {
  const withGpu = speechLoadPlan({ device: "gpu", webgpu: true });
  assert.equal(withGpu.attempts[0].role, "gpu");
  assert.equal(withGpu.attempts.at(-1).role, "cpu");
  assert.equal(withGpu.attempts.at(-1).model, CPU_MODEL);
  const noGpu = speechLoadPlan({ device: "gpu", webgpu: false, platform: "win32" });
  assert.equal(noGpu.attempts.some((item) => item.device === "dml"), false);
  assert.equal(noGpu.attempts[0].model, CPU_MODEL);
});

test("cpu skips the GPU, and a computer without DirectML does too", () => {
  const cpu = speechLoadPlan({ device: "cpu", model: GPU_MODEL, platform: "win32" });
  assert.deepEqual(cpu.attempts.map((item) => item.device), ["cpu"]);
  assert.equal(cpu.attempts[0].model, CPU_MODEL);

  const linux = speechLoadPlan({ device: "auto", model: GPU_MODEL, platform: "linux" });
  assert.deepEqual(linux.attempts.map((item) => item.device), ["cpu"]);
  assert.equal(linux.attempts[0].model, CPU_MODEL);
});

test("an explicit CPU model is kept when the device is cpu", () => {
  const { attempts } = speechLoadPlan({
    device: "cpu",
    model: "Xenova/whisper-small.en",
    platform: "win32",
  });
  assert.equal(attempts.length, 1);
  assert.equal(attempts[0].model, "Xenova/whisper-small.en");
  assert.equal(attempts[0].device, "cpu");
});

test("a 6 second utterance gets a full 30 second window and enough tokens", () => {
  const samples = Math.round(16000 * 6.4);
  const options = transcribeOptions(CPU_MODEL, samples);
  assert.equal(options.chunk_length_s, 30);
  assert.equal(options.stride_length_s, 5);
  assert.equal(options.return_timestamps, false);
  assert.ok(options.max_new_tokens >= 128 && options.max_new_tokens <= 224);
  assert.equal(maxNewTokensFor(samples), options.max_new_tokens);
  const turbo = transcribeOptions(GPU_MODEL, samples);
  assert.equal(turbo.language, "english");
  assert.equal(turbo.task, "transcribe");
  assert.equal(turbo.max_new_tokens, options.max_new_tokens);
  assert.equal(transcribeOptions(CPU_MODEL).language, undefined);
  assert.equal(transcribeOptions(CPU_MODEL, samples, [1, 2]).prompt_ids.length, 2);
});

test("a commented prompt_ids field is not treated as support", () => {
  assert.equal(whisperGenerateUsesPrompt("async generate(){ // prompt_ids = null\n return init; }"), false);
  assert.equal(whisperGenerateUsesPrompt("if (generation_config.prompt_ids) use(generation_config.prompt_ids);"), true);
});
