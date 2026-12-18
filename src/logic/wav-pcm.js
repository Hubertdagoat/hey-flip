/**
 * Read a PCM16 WAV into the float samples the character player expects.
 * Qwen's sidecar returns this shape at 24 kHz.
 */

export function decodeWavPcm16(bytes) {
  const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || []);
  if (data.length < 44) throw new Error("short wav");
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  if (view.getUint32(0, false) !== 0x52494646 || view.getUint32(8, false) !== 0x57415645) {
    throw new Error("not wav");
  }
  let offset = 12;
  let sampleRate = 24000;
  let channels = 1;
  let bits = 16;
  let dataOffset = -1;
  let dataBytes = 0;
  while (offset + 8 <= data.length) {
    const id = view.getUint32(offset, false);
    const size = view.getUint32(offset + 4, true);
    const start = offset + 8;
    if (id === 0x666d7420 && size >= 16) {
      channels = view.getUint16(start + 2, true) || 1;
      sampleRate = view.getUint32(start + 4, true) || 24000;
      bits = view.getUint16(start + 14, true) || 16;
    } else if (id === 0x64617461) {
      dataOffset = start;
      dataBytes = size;
      break;
    }
    offset = start + size + (size % 2);
  }
  if (dataOffset < 0 || bits !== 16) throw new Error("wav is not pcm16");
  const available = Math.min(dataBytes, data.length - dataOffset);
  const frameCount = Math.floor(available / (2 * channels));
  const samples = new Float32Array(frameCount);
  for (let index = 0; index < frameCount; index += 1) {
    const sample = view.getInt16(dataOffset + index * 2 * channels, true);
    samples[index] = sample < 0 ? sample / 32768 : sample / 32767;
  }
  return { samples, sampleRate };
}
