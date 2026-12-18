/**
 * Which speech model to load.
 *
 * DirectML is not used. It ran Whisper large-v3-turbo slowly and the words
 * came out repeated. auto tries WebGPU in a hidden window (fp16 encoder and
 * decoder). If that GPU is missing or the model will not load, Flip uses
 * whisper-small.en on the CPU. A junk transcript is heard again with
 * whisper-base.en.
 *
 * English-only model names end in ".en". Those must not be given a language
 * option. The turbo model is multilingual, so it is pinned to English.
 */

export const GPU_MODEL = "onnx-community/whisper-large-v3-turbo";
export const CPU_MODEL = "onnx-community/whisper-small.en";
export const FALLBACK_MODEL = "Xenova/whisper-base.en";
export const STT_DEVICES = ["auto", "gpu", "cpu"];

const WEBGPU_DTYPES = [
  { encoder_model: "fp16", decoder_model_merged: "fp16" },
  { encoder_model: "fp16", decoder_model_merged: "fp32" },
];

export function normalizeSpeechDevice(device) {
  const value = String(device || "").trim().toLowerCase();
  if (!value) return { device: "auto", mapped: false };
  if (value === "dml" || value === "cuda" || value === "webgpu") return { device: "gpu", mapped: true };
  if (STT_DEVICES.includes(value)) return { device: value, mapped: false };
  return { device: "auto", mapped: true };
}

/**
 * 128 tokens is enough for a normal 6 second question. 224 covers a full
 * 30 second chunk. A lower cap was cutting utterances off mid-sentence.
 */
export function maxNewTokensFor(sampleCount) {
  const seconds = Math.max(1, (Number(sampleCount) || 0) / 16000);
  return Math.max(128, Math.min(224, Math.ceil(seconds * 16)));
}

export const WHISPER_WAKE_PROMPT = "Hey Flip";
export const WHISPER_DISMISS_PROMPT = "Done. Stop.";

/**
 * True when this Whisper generate() actually reads prompt_ids.
 * The field exists on the config, but this transformers.js build only
 * mentions it in a comment and never applies it. Passing decoder ids
 * instead would print "Hey Flip" into every transcript.
 */
export function whisperGenerateUsesPrompt(generate) {
  const source = typeof generate === "function"
    ? Function.prototype.toString.call(generate)
    : String(generate || "");
  const code = source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
  return /\bprompt_ids\b/.test(code);
}

/**
 * Token ids for "Hey Flip" when the loaded pipeline will use them.
 * Returns null when the installed transformers.js would ignore them.
 */
export function promptIdsFor(pipeline, text) {
  try {
    if (!whisperGenerateUsesPrompt(pipeline?.model?.generate)) return null;
    const tokenizer = pipeline.processor?.tokenizer || pipeline.tokenizer;
    if (typeof tokenizer !== "function") return null;
    const encoded = tokenizer(String(text || ""), { add_special_tokens: false });
    const raw = encoded?.input_ids?.data ?? encoded?.input_ids ?? encoded;
    const ids = Array.from(raw || []).map((id) => Number(id)).filter((id) => Number.isInteger(id));
    return ids.length ? ids : null;
  } catch {
    return null;
  }
}

export function wakePromptIds(pipeline) {
  return promptIdsFor(pipeline, WHISPER_WAKE_PROMPT);
}

export function transcribeOptions(model, sampleCount = 0, promptIds = null) {
  const options = {
    return_timestamps: false,
    chunk_length_s: 30,
    stride_length_s: 5,
    max_new_tokens: maxNewTokensFor(sampleCount),
  };
  if (Array.isArray(promptIds) && promptIds.length) options.prompt_ids = promptIds;
  if (String(model || "").endsWith(".en")) return options;
  return { ...options, language: "english", task: "transcribe" };
}

/**
 * Ordered load attempts. WebGPU is optional. DirectML is never included.
 * The last attempt is the CPU model.
 */
export function speechLoadPlan({
  device = "auto",
  model = CPU_MODEL,
  webgpu = false,
} = {}) {
  const requested = normalizeSpeechDevice(device).device;
  const attempts = [];
  if (requested !== "cpu" && webgpu) {
    for (const dtype of WEBGPU_DTYPES) {
      attempts.push({
        model: GPU_MODEL,
        device: "webgpu",
        dtype,
        role: "gpu",
        runtime: "renderer",
      });
    }
  }
  const cpuModel = requested === "cpu" && model && model !== GPU_MODEL ? model : CPU_MODEL;
  attempts.push({
    model: cpuModel,
    device: "cpu",
    dtype: "q8",
    role: "cpu",
    runtime: "helper",
  });
  return { device: requested, attempts, fallback: FALLBACK_MODEL };
}

export function describeDtype(dtype) {
  if (typeof dtype === "string") return dtype;
  return Object.entries(dtype || {}).map(([name, value]) => `${name} ${value}`).join(", ");
}
