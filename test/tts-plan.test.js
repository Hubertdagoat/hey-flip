import test from "node:test";
import assert from "node:assert/strict";
import { GPU_JOB_PRIORITY, kokoroDevicePlan, webGpuIsUsable } from "../src/logic/tts-plan.js";
import { readFileSync } from "node:fs";

test("Kokoro uses WebGPU fp32 when an adapter exists, otherwise CPU q8", () => {
  assert.deepEqual(kokoroDevicePlan(true), { runtime: "webgpu", device: "webgpu", dtype: "fp32" });
  assert.deepEqual(kokoroDevicePlan(false), { runtime: "helper", device: "cpu", dtype: "q8" });
  assert.equal(webGpuIsUsable({ description: "NVIDIA GeForce RTX 5080", fallback: false }), true);
  assert.equal(webGpuIsUsable({ description: "SwiftShader", fallback: true }), false);
  assert.equal(webGpuIsUsable(null), false);
  assert.ok(GPU_JOB_PRIORITY.whisperConfirm > GPU_JOB_PRIORITY.whisperTranscribe);
  assert.ok(GPU_JOB_PRIORITY.kokoroGenerate > GPU_JOB_PRIORITY.whisperTranscribe);
  assert.ok(GPU_JOB_PRIORITY.whisperTranscribe > GPU_JOB_PRIORITY.whisperWarmup);
  assert.equal(GPU_JOB_PRIORITY.whisperWarmup, 0);
});

test("the speech page maps the onnxruntime bare specifiers", () => {
  const html = readFileSync(new URL("../src/renderer/stt/index.html", import.meta.url), "utf8");
  const page = readFileSync(new URL("../src/renderer/stt/stt.js", import.meta.url), "utf8");
  assert.match(html, /"onnxruntime-common"/);
  assert.match(html, /onnxruntime-web\/dist\/ort\.webgpu\.bundle\.min\.mjs/);
  assert.match(html, /"onnxruntime-web"/);
  assert.match(page, /kokoro\.web\.js/);
  assert.match(page, /device:\s*"webgpu"/);
  assert.match(page, /dtype/);
  assert.match(page, /priority:\s*GPU_JOB_PRIORITY\.kokoroGenerate/);
  assert.match(page, /priority:\s*GPU_JOB_PRIORITY\.whisperWarmup/);
});
