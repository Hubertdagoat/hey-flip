/**
 * Where Kokoro runs.
 *
 * WebGPU uses fp32. That is the build Kokoro can actually run on a GPU.
 * If the hidden window has no adapter, Flip stays on the CPU q8 model.
 */

export const KOKORO_GPU = { runtime: "webgpu", device: "webgpu", dtype: "fp32" };
export const KOKORO_CPU = { runtime: "helper", device: "cpu", dtype: "q8" };

export function kokoroDevicePlan(webgpu) {
  return webgpu ? { ...KOKORO_GPU } : { ...KOKORO_CPU };
}

/** A software adapter (SwiftShader) is slower than the CPU model. */
export function webGpuIsUsable(adapter) {
  return Boolean(adapter) && adapter.fallback !== true;
}

/** Shared hidden-window queue. Speech cuts in front of a warmup. */
export const GPU_JOB_PRIORITY = {
  kokoroGenerate: 10,
  whisperConfirm: 8,
  whisperTranscribe: 5,
  kokoroLoad: 2,
  whisperLoad: 1,
  whisperWarmup: 0,
};
