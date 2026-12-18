/**
 * One lane for ONNX Runtime.
 *
 * Kokoro and Whisper share one native library. Two session.run calls at
 * the same time abort the process, so only one job runs. A higher priority
 * job that is still waiting goes next. Speech uses that to start before a
 * Whisper warmup that has not started yet. A job that has already started
 * is left alone.
 */

export function createOrtQueue() {
  let running = false;
  let maxRunning = 0;
  let active = 0;
  let seq = 0;
  const labels = [];
  const pending = [];

  function pump() {
    if (running || pending.length === 0) return;
    let best = 0;
    for (let index = 1; index < pending.length; index += 1) {
      const candidate = pending[index];
      const current = pending[best];
      if (candidate.priority > current.priority || (candidate.priority === current.priority && candidate.seq < current.seq)) {
        best = index;
      }
    }
    const job = pending.splice(best, 1)[0];
    running = true;
    active = 1;
    if (active > maxRunning) maxRunning = active;
    labels.push(job.label);
    Promise.resolve()
      .then(() => job.fn())
      .then(job.resolve, job.reject)
      .finally(() => {
        active = 0;
        running = false;
        pump();
      });
  }

  return {
    get maxRunning() {
      return maxRunning;
    },
    get labels() {
      return labels;
    },
    run(label, fn, options = {}) {
      const priority = Number(options.priority) || 0;
      return new Promise((resolve, reject) => {
        pending.push({
          label,
          fn,
          priority,
          seq: seq += 1,
          resolve,
          reject,
        });
        pump();
      });
    },
    /** Drop queued work that has not started. The running job is left alone. */
    cancelPending(label) {
      for (let index = pending.length - 1; index >= 0; index -= 1) {
        if (pending[index].label !== label) continue;
        const [job] = pending.splice(index, 1);
        job.reject(new Error("stopped"));
      }
    },
  };
}

/** Kokoro finishes, including its warmup, before Whisper starts. */
export function ortStartupSteps(hear = true) {
  const steps = ["kokoro-load", "kokoro-warmup"];
  if (hear) steps.push("whisper-load", "whisper-warmup");
  return steps;
}

export function runInOrder(queue, steps, options = {}) {
  return queue.run(steps.map((step) => step.label).join("+"), async () => {
    const results = [];
    for (const step of steps) results.push(await step.run());
    return results;
  }, options);
}
