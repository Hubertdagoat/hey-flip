/**
 * Kokoro is the default voice. If it failed to load, or the user picked
 * the Windows voice, speak with SAPI instead.
 * `tts.engine: windows-sapi` wins even when the tray voice is Qwen.
 */

export function selectSpeechEngine({ requested, kokoroReady }) {
  if (requested === "windows-sapi") return "windows-sapi";
  if (kokoroReady) return "kokoro";
  return "windows-sapi";
}

export function resolveSpokenEngine({ voice, engine, kokoroReady }) {
  if (engine === "windows-sapi") return "windows-sapi";
  if (voice === "kokoro") return kokoroReady ? "kokoro" : "windows-sapi";
  return "serena";
}

/** A stop is handled. Every other voice error speaks the rest with Windows. */
export function unhandledVoiceFallback(error, remainder) {
  if (!error || error.message === "stopped") return null;
  const rest = String(remainder || "").trim();
  if (error.message === "Kokoro still loading") return { remainder: rest, log: "" };
  const tail = rest ? " Using Windows voice for the rest." : " The answer is still in the bubble.";
  return { remainder: rest, log: `Kokoro failed (${error.message}).${tail}` };
}

export function kokoroEnsureResult({ state, timedOut }) {
  if (state === "ready") return { ready: true, log: "", error: "" };
  if (state === "failed") return { ready: false, log: "", error: "Kokoro failed to load" };
  if (timedOut) {
    return {
      ready: false,
      log: "Kokoro still loading after 20s; using Windows voice",
      error: "Kokoro still loading",
    };
  }
  return { ready: false, log: "", error: "Kokoro failed to load" };
}
