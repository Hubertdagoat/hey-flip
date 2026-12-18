/**
 * openWakeWord Hey Flip detector, without the ONNX runtime.
 *
 * Audio is 16 kHz mono, as float32 in the int16 range (-32768..32767),
 * in 1280-sample frames (80 ms). Each frame is scored on the last 1760
 * samples (the new 1280 plus 480 of context). The mel model returns
 * [frames, 32] after squeezing, scaled by x/10 + 2. Those frames are
 * appended to a buffer that starts as 76 rows of ones and stops at 970.
 * The embedding model reads the last 76 rows, and the wake model reads
 * the last 16 embeddings. The first 5 frames after start or reset do not
 * score.
 */

export const OWW_RATE = 16000;
export const OWW_FRAME_SAMPLES = 1280;
export const OWW_MEL_CONTEXT = 480;
export const OWW_MEL_BINS = 32;
export const OWW_MEL_WINDOW = 76;
export const OWW_MEL_STRIDE = 8;
export const OWW_MEL_MAX_FRAMES = 970;
export const OWW_EMBEDDING_DIM = 96;
export const OWW_WARMUP_FRAMES = 5;
/** After listening ends, ignore scores for this long once scoring starts again. */
export const OWW_RESUME_IGNORE_MS = 1500;
export const OWW_INT16_SCALE = 32768;
export const OWW_PREROLL_MS = 300;
/** openWakeWord fires after the phrase, so the question clip keeps the words before the score. */
export const OWW_WAKE_PREROLL_MS = 2000;

/** The last few hundred milliseconds of mic audio, kept for the question. */
export function createPreRoll(limitMs = OWW_PREROLL_MS) {
  const chunks = [];
  let total = 0;
  const limit = Math.max(1, Number(limitMs) || OWW_PREROLL_MS);
  return {
    push(samples, dtMs) {
      const ms = Math.max(0, Number(dtMs) || 0);
      chunks.push({ samples: Float32Array.from(samples || []), ms });
      total += ms;
      while (total > limit && chunks.length > 1) {
        total -= chunks[0].ms;
        chunks.shift();
      }
    },
    take() {
      const copy = chunks.map((item) => item.samples);
      chunks.length = 0;
      total = 0;
      return copy;
    },
    ms() {
      return total;
    },
  };
}
export const OWW_PREROLL_SAMPLES = Math.round((OWW_RATE * OWW_PREROLL_MS) / 1000);
export const OWW_TENSORS = {
  mel: { input: "input", output: "output" },
  embedding: { input: "input_1", output: "conv2d_19" },
  wake: { input: "onnx::Flatten_0", output: "39" },
};
export const WAKEWORD_FILES = [
  "assets/wakeword/melspectrogram.onnx",
  "assets/wakeword/embedding_model.onnx",
  "assets/wakeword/hey_flip.onnx",
];

const WAKE_ENGINES = ["oww", "whisper", "both"];

export function scaleMel(values) {
  const output = new Float32Array(values.length);
  for (let index = 0; index < values.length; index += 1) {
    output[index] = values[index] / 10 + 2;
  }
  return output;
}

export function concatFloat(parts) {
  let total = 0;
  for (const part of parts) total += part.length;
  const output = new Float32Array(total);
  let offset = 0;
  for (const part of parts) {
    output.set(part, offset);
    offset += part.length;
  }
  return output;
}

/** Leftover samples stay under one frame. */
export function takeAudioFrames(leftover, samples, frameSize = OWW_FRAME_SAMPLES) {
  const joined = leftover?.length ? concatFloat([leftover, samples]) : Float32Array.from(samples);
  const frames = [];
  let offset = 0;
  while (joined.length - offset >= frameSize) {
    frames.push(joined.slice(offset, offset + frameSize));
    offset += frameSize;
  }
  return { frames, leftover: joined.slice(offset) };
}

/**
 * Mel rows kept for the embedding model. It starts as 76 ones, the same
 * placeholder openWakeWord uses, and the oldest rows fall off at 970.
 * The embedding reads the latest 76. A new 1280-sample frame appends about
 * 8 rows, so successive windows step forward by that many.
 */
export function createMelBuffer({
  window = OWW_MEL_WINDOW,
  bins = OWW_MEL_BINS,
  maxFrames = OWW_MEL_MAX_FRAMES,
} = {}) {
  const rows = [];
  for (let index = 0; index < window; index += 1) {
    rows.push(new Float32Array(bins).fill(1));
  }
  return {
    push(frames) {
      for (const frame of frames || []) {
        rows.push(frame instanceof Float32Array ? frame : Float32Array.from(frame));
      }
      if (rows.length > maxFrames) rows.splice(0, rows.length - maxFrames);
    },
    window() {
      if (rows.length < window) return null;
      return rows.slice(rows.length - window);
    },
    length() {
      return rows.length;
    },
  };
}

/** The mel model sees this frame plus the previous 480 samples. */
export function takeMelInput(state, frame) {
  const audio = state.context?.length ? concatFloat([state.context, frame]) : Float32Array.from(frame);
  const keep = Math.min(OWW_MEL_CONTEXT, audio.length);
  state.context = audio.slice(audio.length - keep);
  return audio;
}

/** Silence threshold for audio stored in the int16 range. */
export function owwSilenceRms(unitRms) {
  return (Number(unitRms) || 0) * OWW_INT16_SCALE;
}

export function createEmbeddingBuffer(count) {
  const rows = [];
  const width = Math.max(1, Number(count) || 1);
  return {
    push(vector) {
      rows.push(vector);
      if (rows.length > width) rows.splice(0, rows.length - width);
      if (rows.length < width) return null;
      return rows.slice();
    },
  };
}

export function createSampleRing(limit) {
  const chunks = [];
  let length = 0;
  const cap = Math.max(1, limit);
  return {
    push(samples) {
      chunks.push(Float32Array.from(samples));
      length += samples.length;
      while (length > cap && chunks.length > 1) {
        length -= chunks[0].length;
        chunks.shift();
      }
      if (length > cap && chunks.length === 1 && chunks[0].length > cap) {
        chunks[0] = chunks[0].slice(chunks[0].length - cap);
        length = cap;
      }
    },
    snapshot() {
      return concatFloat(chunks);
    },
  };
}

export function rmsOf(samples) {
  if (!samples?.length) return 0;
  let sum = 0;
  for (let index = 0; index < samples.length; index += 1) sum += samples[index] * samples[index];
  return Math.sqrt(sum / samples.length);
}

/**
 * Fire after `patience` scores in a row at or above the threshold.
 * Then stay quiet for the cooldown.
 */
export function createScorePatience({
  threshold = 0.9,
  patience = 1,
  cooldownMs = 2000,
} = {}) {
  let streak = 0;
  let quietUntil = 0;
  const need = Math.max(1, patience);
  return {
    push(score, now) {
      if (now < quietUntil) {
        streak = 0;
        return { fire: false, streak, score };
      }
      streak = score >= threshold ? streak + 1 : 0;
      if (streak < need) return { fire: false, streak, score };
      streak = 0;
      quietUntil = now + cooldownMs;
      return { fire: true, streak: need, score };
    },
    /** A rejected hit must not block the next real word. */
    cancelQuiet() {
      quietUntil = 0;
    },
  };
}

/** Peak score in each 1 second bucket. The caller logs it only above 0.2. */
export function createScoreMeter() {
  let started = null;
  let peak = 0;
  return {
    push(score, now) {
      if (started == null) started = now;
      if (score > peak) peak = score;
      if (now - started < 1000) return null;
      const report = peak;
      peak = 0;
      started = now;
      return report;
    },
  };
}

/**
 * One utterance may wake once, whichever engine hears it first.
 * `both` leaves the openWakeWord scorer and the Whisper clip listener on.
 * `oww` is only the scorer. `whisper` is only the clip listener.
 */
export function wakeListeners(engine) {
  return {
    oww: engine !== "whisper",
    whisper: engine !== "oww",
  };
}

/** How long a wake lock may sit while Flip is idle before it is dropped. */
export const WAKE_LOCK_STUCK_MS = 15000;

/**
 * The lock shared by openWakeWord and the Whisper clip listener.
 * The first engine to hear the phrase holds it until the ask is finished,
 * the follow clip is aborted, or it has been idle for too long.
 */
export function createOwwWakeMachine({ stuckMs = WAKE_LOCK_STUCK_MS } = {}) {
  const lock = createUtteranceLock();
  let follow = false;
  let idleSince = 0;

  function release() {
    lock.release();
    follow = false;
    idleSince = 0;
  }

  return {
    held() {
      return lock.held();
    },
    following() {
      return follow;
    },
    acquire() {
      return lock.acquire();
    },
    release,
    arm() {
      if (follow) return false;
      if (!lock.acquire()) return false;
      follow = true;
      idleSince = 0;
      return true;
    },
    followDone() {
      follow = false;
    },
    abortIfIdle({ phase, listening } = {}) {
      follow = false;
      if (lock.held() && phase === "idle" && !listening) release();
    },
    askSettled({ phase, listening } = {}) {
      if (phase === "idle" && !listening) release();
    },
    tick(now, { phase, listening, speaking = false } = {}) {
      const idle = phase === "idle" && !listening && !speaking;
      const quiet = !listening && !speaking && phase !== "listening" && phase !== "thinking";
      if (!lock.held() || (!idle && !quiet)) {
        idleSince = 0;
        return "";
      }
      if (!idleSince) idleSince = now;
      if (now - idleSince < stuckMs) return "";
      release();
      return "Wake lock held while idle. Releasing it.";
    },
  };
}

/** One utterance may wake once, whichever engine hears it first. */
export function createUtteranceLock() {
  let held = false;
  return {
    acquire() {
      if (held) return false;
      held = true;
      return true;
    },
    release() {
      held = false;
    },
    held() {
      return held;
    },
  };
}

export function resolveWakeEngine(requested, modelsReady) {
  const engine = WAKE_ENGINES.includes(requested) ? requested : "both";
  if (engine === "whisper" || !modelsReady) return "whisper";
  return engine;
}

export function embeddingCountFromShape(dims) {
  const known = (dims || []).map(Number).filter((dim) => Number.isInteger(dim) && dim > 1 && dim !== 96);
  return known[0] || 16;
}

export function scaleMelFrames(frames) {
  return frames.map((frame) => scaleMel(frame));
}

/**
 * melspectrogram.onnx returns [time, 1, frames, 32]. Drop the size-1 axes
 * and split the remainder into rows of 32.
 */
export function framesFromMelOutput(data, dims) {
  const values = data instanceof Float32Array ? data : Float32Array.from(data || []);
  const bins = OWW_MEL_BINS;
  if (!values.length || values.length % bins !== 0) return values.length ? [values] : [];
  const frames = values.length / bins;
  const output = [];
  for (let frame = 0; frame < frames; frame += 1) {
    output.push(values.slice(frame * bins, (frame + 1) * bins));
  }
  return output;
}

export function asScore(data) {
  const value = Number(data?.[0] ?? data);
  if (!Number.isFinite(value)) return 0;
  if (value >= 0 && value <= 1) return value;
  return 1 / (1 + Math.exp(-value));
}

export function packMatrix(rows, shape) {
  const count = rows.length;
  const width = rows[0]?.length || 0;
  const data = new Float32Array(count * width);
  const featureFirst = shape.indexOf(width) !== -1
    && shape.indexOf(count) !== -1
    && shape.indexOf(width) < shape.indexOf(count);
  if (!featureFirst) {
    let offset = 0;
    for (const row of rows) {
      data.set(row, offset);
      offset += row.length;
    }
    return data;
  }
  for (let feature = 0; feature < width; feature += 1) {
    for (let time = 0; time < count; time += 1) data[feature * count + time] = rows[time][feature];
  }
  return data;
}

function readVarint(buf, offset) {
  let value = 0;
  let shift = 0;
  let pos = offset;
  while (pos < buf.length && shift <= 28) {
    const byte = buf[pos];
    pos += 1;
    value += (byte & 0x7f) * (2 ** shift);
    if ((byte & 0x80) === 0) return { value, offset: pos };
    shift += 7;
  }
  return { value, offset: pos };
}

function walkProto(buf, start, end, onField) {
  let offset = start;
  while (offset < end) {
    const key = readVarint(buf, offset);
    if (key.offset <= offset) break;
    offset = key.offset;
    const field = key.value >>> 3;
    const wire = key.value & 7;
    if (wire === 0) {
      const body = readVarint(buf, offset);
      offset = body.offset;
      onField(field, wire, body.value, null);
    } else if (wire === 2) {
      const len = readVarint(buf, offset);
      offset = len.offset;
      const slice = buf.subarray(offset, offset + len.value);
      offset += len.value;
      onField(field, wire, null, slice);
    } else if (wire === 5) {
      offset += 4;
    } else if (wire === 1) {
      offset += 8;
    } else {
      break;
    }
  }
}

function readShape(slice) {
  const dims = [];
  walkProto(slice, 0, slice.length, (field, wire, value, body) => {
    if (field !== 1) return;
    if (wire === 0) dims.push(value);
    if (wire === 2) {
      walkProto(body, 0, body.length, (inner, innerWire, innerValue) => {
        if (inner === 1 && innerWire === 0) dims.push(innerValue);
      });
    }
  });
  return dims;
}

function readTensorShape(slice) {
  let dims = [];
  walkProto(slice, 0, slice.length, (field, wire, _value, body) => {
    if (field === 2 && wire === 2) dims = readShape(body);
  });
  return dims;
}

function readTypeShape(slice) {
  let dims = [];
  walkProto(slice, 0, slice.length, (field, wire, _value, body) => {
    if (field === 1 && wire === 2) dims = readTensorShape(body);
  });
  return dims;
}

function readValueInfo(slice) {
  let name = "";
  let dims = [];
  walkProto(slice, 0, slice.length, (field, wire, _value, body) => {
    if (field === 1 && wire === 2) name = Buffer.from(body).toString("utf8");
    if (field === 2 && wire === 2) dims = readTypeShape(body);
  });
  return { name, dims };
}

/** Input shapes stored on an ONNX file. Dynamic dims are omitted. */
export function readOnnxInputShapes(bytes) {
  const buf = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || []);
  const inputs = [];
  walkProto(buf, 0, buf.length, (field, wire, _value, body) => {
    if (field !== 7 || wire !== 2) return;
    walkProto(body, 0, body.length, (graphField, graphWire, _graphValue, graphBody) => {
      if (graphField === 11 && graphWire === 2) inputs.push(readValueInfo(graphBody));
    });
  });
  return inputs;
}

function preferName(names, expected, fallback) {
  if (expected && names?.includes(expected)) return expected;
  return names?.[0] || expected || fallback;
}

export function describeSession(session, bytes, expected = {}) {
  const inputName = preferName(session.inputNames, expected.input, "input");
  const outputName = preferName(session.outputNames, expected.output, "output");
  const listed = readOnnxInputShapes(bytes).find((item) => item.name === inputName);
  const shape = listed?.dims?.length ? listed.dims : (session.inputShape || []);
  return { inputName, outputName, shape };
}

export async function loadWakeModels({ paths, readFile, createSession }) {
  try {
    const sessions = {};
    const io = {};
    for (const key of ["mel", "embedding", "wake"]) {
      const file = paths[key];
      const bytes = await readFile(file);
      if (!bytes || bytes.byteLength === 0) throw new Error(`missing ${file}`);
      const session = await createSession(file, bytes);
      if (!session?.inputNames?.length || !session?.outputNames?.length) {
        throw new Error(`unreadable ${file}`);
      }
      sessions[key] = session;
      io[key] = describeSession(session, bytes, OWW_TENSORS[key]);
    }
    const embeddingCount = embeddingCountFromShape(io.wake.shape);
    if (!embeddingCount) throw new Error("wake model has no embedding count");
    return { ok: true, sessions, io, embeddingCount };
  } catch (error) {
    return { ok: false, reason: error?.message || String(error) };
  }
}

function tensorData(result, name) {
  const value = result?.[name];
  return {
    data: value?.data || value,
    dims: value?.dims || [],
  };
}

function embeddingVector(data) {
  const values = data instanceof Float32Array ? data : Float32Array.from(data || []);
  if (values.length <= OWW_EMBEDDING_DIM) return values;
  return values.slice(values.length - OWW_EMBEDDING_DIM);
}

/**
 * One 80 ms frame through the three models.
 * Sessions are the real runtime or a test double with run().
 * `frame` is float32 audio in the int16 range.
 * The first five frames after start or reset return 0.
 */
export async function stepWakeFrame(state, frame, sessions, io, { classify = true } = {}) {
  const audio = takeMelInput(state, frame);
  const melResult = await sessions.mel.run({ [io.mel.inputName]: audio });
  const melTensor = tensorData(melResult, io.mel.outputName);
  const rawFrames = framesFromMelOutput(melTensor.data, melTensor.dims);
  state.mels.push(scaleMelFrames(rawFrames));
  const window = state.mels.window();
  let ready = null;
  if (window) {
    const embeddingResult = await sessions.embedding.run({ [io.embedding.inputName]: window });
    const embeddingTensor = tensorData(embeddingResult, io.embedding.outputName);
    ready = state.embeddings.push(embeddingVector(embeddingTensor.data));
  }
  state.frames += 1;
  state.lastEmbeddings = ready || null;
  if (state.frames <= OWW_WARMUP_FRAMES) return 0;
  if (!ready || !classify) return ready ? 0 : null;
  const wakeResult = await sessions.wake.run({ [io.wake.inputName]: ready });
  return asScore(tensorData(wakeResult, io.wake.outputName).data);
}

export function createOwwState(embeddingCount = 16) {
  const count = Math.max(1, Number(embeddingCount) || 16);
  const state = {
    leftover: new Float32Array(0),
    context: new Float32Array(0),
    mels: createMelBuffer(),
    embeddings: createEmbeddingBuffer(count),
    frames: 0,
    embeddingCount: count,
    lastEmbeddings: null,
  };
  state.reset = () => {
    state.context = new Float32Array(0);
    state.mels = createMelBuffer();
    state.embeddings = createEmbeddingBuffer(count);
    state.frames = 0;
    state.lastEmbeddings = null;
  };
  return state;
}

/**
 * Pending audio, the mel and embedding windows, patience, and the meter.
 * A reset drops whatever was heard while Flip was listening, and the next
 * time scoring starts it stays quiet for 1.5 s on top of the warmup.
 */
export function createOwwSession({
  embeddingCount = 16,
  threshold = 0.9,
  patience = 1,
  cooldownMs = 2000,
  ignoreMs = OWW_RESUME_IGNORE_MS,
} = {}) {
  const count = Math.max(1, Number(embeddingCount) || 16);
  const patienceOptions = { threshold, patience, cooldownMs };
  let model = createOwwState(count);
  let patienceGate = createScorePatience(patienceOptions);
  let meter = createScoreMeter();
  let pending = new Float32Array(0);
  let ignoreUntil = 0;
  let holdIgnore = false;

  function reset() {
    model.reset();
    patienceGate = createScorePatience(patienceOptions);
    meter = createScoreMeter();
    pending = new Float32Array(0);
    holdIgnore = true;
  }

  return {
    reset,
    model() {
      return model;
    },
    pendingLength() {
      return pending.length;
    },
    queue(samples) {
      const cap = OWW_RATE * 3;
      const joined = pending.length ? concatFloat([pending, samples]) : Float32Array.from(samples || []);
      pending = joined.length > cap ? joined.slice(joined.length - cap) : joined;
    },
    takeFrames() {
      const taken = takeAudioFrames(pending, new Float32Array(0));
      pending = taken.leftover;
      return taken.frames;
    },
    resume(now) {
      if (!holdIgnore) return false;
      holdIgnore = false;
      ignoreUntil = now + ignoreMs;
      return true;
    },
    consider(score, now) {
      const peak = meter.push(score, now);
      if (now < ignoreUntil) {
        return { fire: false, suppressed: true, score, peak };
      }
      const decision = patienceGate.push(score, now);
      return { fire: Boolean(decision.fire), suppressed: false, score: decision.score, peak };
    },
  };
}

/**
 * After a trigger, keep the 300 ms before it and the speech that follows
 * until a short silence. The buffer cannot grow past maxSamples.
 */
export function createFollowCapture({
  preRollSamples = OWW_PREROLL_SAMPLES,
  silenceMs = 600,
  frameMs = 80,
  silenceRms = 0.012,
  maxSamples = OWW_RATE * 8,
} = {}) {
  const pre = createSampleRing(preRollSamples);
  let active = false;
  let chunks = [];
  let length = 0;
  let silence = 0;
  return {
    push(samples, durationMs = frameMs) {
      const audio = Float32Array.from(samples);
      if (!active) {
        pre.push(audio);
        return null;
      }
      chunks.push(audio);
      length += audio.length;
      silence = rmsOf(audio) < silenceRms ? silence + durationMs : 0;
      const tooLong = length >= maxSamples;
      if (silence < silenceMs && !tooLong) return null;
      const done = concatFloat(chunks);
      active = false;
      chunks = [];
      length = 0;
      silence = 0;
      return done;
    },
    arm() {
      if (active) return false;
      active = true;
      const snap = pre.snapshot();
      const start = Math.max(0, snap.length - preRollSamples);
      chunks = [snap.slice(start)];
      length = chunks[0].length;
      silence = 0;
      return true;
    },
    active() {
      return active;
    },
    abort() {
      active = false;
      chunks = [];
      length = 0;
      silence = 0;
    },
  };
}
