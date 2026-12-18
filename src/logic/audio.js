/**
 * Small audio helpers shared by the recorder window and the main process.
 * Whisper wants 16 kHz mono. The mic usually delivers 48 kHz, so we
 * resample before saving or transcribing. Files are plain WAV so you can
 * open them in any player.
 */

function clampSample(value) {
  if (value > 1) return 1;
  if (value < -1) return -1;
  return value;
}

/**
 * Mono float32. A 48 kHz mic buffer becomes 16 kHz for Whisper.
 * Values stay in -1..1, which is the range Whisper expects.
 */
export function resampleLinear(input, fromRate, toRate) {
  if (!input || input.length === 0) return new Float32Array(0);
  if (fromRate === toRate) {
    const same = input instanceof Float32Array ? new Float32Array(input) : Float32Array.from(input);
    for (let index = 0; index < same.length; index += 1) same[index] = clampSample(same[index]);
    return same;
  }
  const ratio = fromRate / toRate;
  const outLength = Math.max(1, Math.round(input.length / ratio));
  const output = new Float32Array(outLength);
  const last = input.length - 1;
  for (let index = 0; index < outLength; index += 1) {
    const position = index * ratio;
    const left = Math.floor(position);
    const right = Math.min(left + 1, last);
    const mix = position - left;
    output[index] = clampSample(input[left] * (1 - mix) + input[right] * mix);
  }
  return output;
}

export function floatToPcm16(samples) {
  const output = new Int16Array(samples.length);
  for (let index = 0; index < samples.length; index += 1) {
    const clamped = Math.max(-1, Math.min(1, samples[index]));
    output[index] = clamped < 0 ? Math.round(clamped * 0x8000) : Math.round(clamped * 0x7fff);
  }
  return output;
}

/** Float samples already in the int16 range, back to 16-bit PCM. */
export function intRangeToPcm16(samples) {
  const output = new Int16Array(samples.length);
  for (let index = 0; index < samples.length; index += 1) {
    const rounded = Math.round(samples[index]);
    if (rounded > 32767) output[index] = 32767;
    else if (rounded < -32768) output[index] = -32768;
    else output[index] = rounded;
  }
  return output;
}

export function pcm16ToFloat32(samples) {
  const output = new Float32Array(samples.length);
  for (let index = 0; index < samples.length; index += 1) {
    const value = samples[index];
    output[index] = value < 0 ? value / 0x8000 : value / 0x7fff;
  }
  return output;
}

/** Accept the several shapes Electron's IPC may deliver a byte buffer as. */
export function asInt16(pcm) {
  if (!pcm) return null;
  if (pcm instanceof Int16Array) return pcm;
  if (pcm instanceof ArrayBuffer) return new Int16Array(pcm.slice(0));
  if (ArrayBuffer.isView(pcm)) {
    const bytes = pcm.byteLength - (pcm.byteLength % 2);
    const copy = new ArrayBuffer(bytes);
    new Uint8Array(copy).set(new Uint8Array(pcm.buffer, pcm.byteOffset, bytes));
    return new Int16Array(copy);
  }
  return null;
}

export function concatFloat32(parts) {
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

/**
 * 16-bit mono PCM WAV. `samples` is an Int16Array.
 */
export function encodeWavPcm16(samples, sampleRate) {
  const dataBytes = samples.length * 2;
  const buffer = Buffer.alloc(44 + dataBytes);
  buffer.write("RIFF", 0);
  buffer.writeUInt32LE(36 + dataBytes, 4);
  buffer.write("WAVE", 8);
  buffer.write("fmt ", 12);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write("data", 36);
  buffer.writeUInt32LE(dataBytes, 40);
  for (let index = 0; index < samples.length; index += 1) {
    buffer.writeInt16LE(samples[index], 44 + index * 2);
  }
  return buffer;
}
