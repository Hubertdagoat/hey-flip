/**
 * Load the openWakeWord models from assets/wakeword and score one frame.
 * A missing file or a bad model is reported and does not throw.
 */

import { createRequire } from "node:module";
import path from "node:path";
import { ASSETS, unpackedPath } from "./paths.js";
import {
  OWW_EMBEDDING_DIM,
  OWW_MEL_BINS,
  OWW_MEL_WINDOW,
  OWW_TENSORS,
  describeSession,
  loadWakeModels,
  stepWakeFrame,
} from "../logic/openwakeword.js";

const require = createRequire(import.meta.url);

export const WAKEWORD_DIR = unpackedPath(path.join(ASSETS, "wakeword"));
export const WAKEWORD_PATHS = {
  mel: path.join(WAKEWORD_DIR, "melspectrogram.onnx"),
  embedding: path.join(WAKEWORD_DIR, "embedding_model.onnx"),
  wake: path.join(WAKEWORD_DIR, "hey_flip.onnx"),
};
export const DISMISS_WORD_PATHS = {
  stop: path.join(WAKEWORD_DIR, "stop.onnx"),
  done: path.join(WAKEWORD_DIR, "done.onnx"),
};

function flattenRows(rows) {
  const width = rows[0]?.length || 0;
  const flat = new Float32Array(rows.length * width);
  let offset = 0;
  for (const row of rows) {
    flat.set(row, offset);
    offset += row.length;
  }
  return flat;
}

/**
 * Score one 1280-sample frame. The sessions are the loaded models.
 */
export function scoreWakeFrame(loaded, state, frame, options) {
  const { ort, sessions, io } = loaded;
  const tensor = (data, dims) => new ort.Tensor(
    "float32",
    data instanceof Float32Array ? data : Float32Array.from(data),
    dims,
  );
  const adapted = {
    mel: {
      async run(feeds) {
        const samples = feeds[io.mel.inputName];
        const result = await sessions.mel.run({
          [io.mel.inputName]: tensor(samples, [1, samples.length]),
        });
        return result;
      },
    },
    embedding: {
      async run(feeds) {
        const rows = feeds[io.embedding.inputName];
        const result = await sessions.embedding.run({
          [io.embedding.inputName]: tensor(
            flattenRows(rows),
            [1, OWW_MEL_WINDOW, OWW_MEL_BINS, 1],
          ),
        });
        return result;
      },
    },
    wake: {
      async run(feeds) {
        const rows = feeds[io.wake.inputName];
        const width = rows[0]?.length || OWW_EMBEDDING_DIM;
        const result = await sessions.wake.run({
          [io.wake.inputName]: tensor(flattenRows(rows), [1, rows.length, width]),
        });
        return result;
      },
    },
  };
  return stepWakeFrame(state, frame, adapted, io, options);
}

/** Score one already-computed embedding window with a stop or done head. */
export async function scoreDismissHead(loaded, rows, word) {
  const head = loaded?.dismiss?.[word];
  if (!head || !rows?.length) return null;
  const { ort } = loaded;
  const tensor = (data, dims) => new ort.Tensor(
    "float32",
    data instanceof Float32Array ? data : Float32Array.from(data),
    dims,
  );
  const width = rows[0]?.length || OWW_EMBEDDING_DIM;
  const result = await head.session.run({
    [head.io.inputName]: tensor(flattenRows(rows), [1, rows.length, width]),
  });
  const value = result[head.io.outputName];
  const data = value?.data || value;
  const score = Number(data?.[0] ?? data);
  return Number.isFinite(score) ? score : null;
}

export async function loadOpenWakeWord(fs) {
  let ort;
  try {
    ort = require("onnxruntime-node");
  } catch (error) {
    return { ok: false, reason: error?.message || "onnxruntime-node is not available" };
  }
  const loaded = await loadWakeModels({
    paths: WAKEWORD_PATHS,
    readFile: (file) => fs.readFile(file),
    createSession: (file) => ort.InferenceSession.create(file, {
      executionProviders: ["cpu"],
      graphOptimizationLevel: "all",
    }),
  });
  if (!loaded.ok) return loaded;
  const dismiss = {};
  for (const word of ["stop", "done"]) {
    const file = DISMISS_WORD_PATHS[word];
    try {
      const bytes = await fs.readFile(file);
      if (!bytes?.byteLength) continue;
      const session = await ort.InferenceSession.create(file, {
        executionProviders: ["cpu"],
        graphOptimizationLevel: "all",
      });
      dismiss[word] = { session, io: describeSession(session, bytes, OWW_TENSORS.wake) };
    } catch {
      // A missing dismiss head leaves that word to the Whisper clip.
    }
  }
  return { ...loaded, ort, dismiss };
}
