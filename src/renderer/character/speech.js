/**
 * Play Kokoro chunks back to back. Each chunk is scheduled to start when
 * the previous one ends, so sentences do not overlap or leave a gap.
 * setSink sends that same context to the chosen output device.
 */

import { applySinkId } from "../../logic/audio-devices.js";

export function createSpeechPlayer({ onDrained, onScheduled }) {
  let context = null;
  let nextTime = 0;
  let sources = [];
  let generation = 0;
  let expected = null;
  let ended = 0;

  function audioContext() {
    if (!context) context = new AudioContext();
    if (context.state === "suspended") context.resume();
    return context;
  }

  function finishIfDone(id) {
    if (id !== generation) return;
    if (expected != null && ended >= expected) onDrained(id);
  }

  return {
    start(id) {
      this.stopPlayback();
      generation = id;
      expected = null;
      ended = 0;
      nextTime = 0;
      sources = [];
      audioContext();
    },

    enqueue(id, samples, sampleRate, meta = {}) {
      if (id !== generation || !samples?.length) return;
      const audio = audioContext();
      const rate = sampleRate || 24000;
      const buffer = audio.createBuffer(1, samples.length, rate);
      buffer.getChannelData(0).set(samples);
      const source = audio.createBufferSource();
      source.buffer = buffer;
      source.connect(audio.destination);
      const startAt = Math.max(audio.currentTime + 0.03, nextTime);
      source.start(startAt);
      nextTime = startAt + buffer.duration;
      sources.push(source);
      onScheduled?.({
        sentenceIndex: Number.isFinite(Number(meta.sentenceIndex)) ? Number(meta.sentenceIndex) : Number(meta.seq) || 0,
        sentence: meta.sentence || "",
        start: startAt,
        end: nextTime,
      });
      source.onended = () => {
        if (id !== generation) return;
        ended += 1;
        finishIfDone(id);
      };
    },

    finish(id, count) {
      if (id !== generation) return;
      expected = count;
      finishIfDone(id);
    },

    currentTime() {
      return context ? context.currentTime : 0;
    },

    setSink(deviceId) {
      return applySinkId(audioContext(), deviceId);
    },

    stopPlayback() {
      generation += 1;
      for (const source of sources) {
        try {
          source.stop();
        } catch {
          // Already finished.
        }
      }
      sources = [];
      nextTime = 0;
      expected = null;
      ended = 0;
    },
  };
}
