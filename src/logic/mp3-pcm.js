/**
 * Pull complete MPEG frames out of a byte stream and decode them to mono
 * PCM. Partial frames stay buffered. Tests can pass their own decoder.
 */

const MPEG1_L3 = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 0];
const MPEG2_L3 = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160, 0];

/** Byte length of one MPEG audio frame, or 0 when the header is not one. */
export function mp3FrameLength(header) {
  if (!header || header.length < 4) return 0;
  if (header[0] !== 0xff || (header[1] & 0xe0) !== 0xe0) return 0;
  const version = (header[1] >> 3) & 3;
  const layer = (header[1] >> 1) & 3;
  const bitrateIndex = (header[2] >> 4) & 0xf;
  const sampleIndex = (header[2] >> 2) & 3;
  const padding = (header[2] >> 1) & 1;
  if (version === 1 || layer !== 1 || bitrateIndex === 0 || bitrateIndex === 15 || sampleIndex === 3) return 0;
  const mpeg1 = version === 3;
  const bitrate = (mpeg1 ? MPEG1_L3 : MPEG2_L3)[bitrateIndex] * 1000;
  const rates = mpeg1 ? [44100, 48000, 32000] : version === 2 ? [22050, 24000, 16000] : [11025, 12000, 8000];
  const sampleRate = rates[sampleIndex];
  if (!bitrate || !sampleRate) return 0;
  const samplesPerFrame = mpeg1 ? 1152 : 576;
  return Math.floor((samplesPerFrame / 8) * bitrate / sampleRate) + padding;
}

function id3Size(bytes) {
  if (bytes.length < 10 || bytes[0] !== 0x49 || bytes[1] !== 0x44 || bytes[2] !== 0x33) return 0;
  const size = ((bytes[6] & 0x7f) << 21) | ((bytes[7] & 0x7f) << 14) | ((bytes[8] & 0x7f) << 7) | (bytes[9] & 0x7f);
  return 10 + size;
}

/** Split a buffer into complete frames. The unparsed tail is returned. */
export function takeMp3Frames(buffer) {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer || []);
  const frames = [];
  const tag = id3Size(bytes);
  if (bytes.length >= 3 && bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33) {
    if (bytes.length < 10 || tag > bytes.length) return { frames, rest: bytes };
  }
  let offset = tag;
  while (offset + 4 <= bytes.length) {
    if (bytes[offset] !== 0xff || (bytes[offset + 1] & 0xe0) !== 0xe0) {
      offset += 1;
      continue;
    }
    const length = mp3FrameLength(bytes.subarray(offset, offset + 4));
    if (!length) {
      offset += 1;
      continue;
    }
    if (offset + length > bytes.length) break;
    frames.push(bytes.subarray(offset, offset + length));
    offset += length;
  }
  return { frames, rest: bytes.subarray(offset) };
}

function mixMono(channelData) {
  const left = channelData?.[0];
  if (!left?.length) return new Float32Array(0);
  const right = channelData[1];
  if (!right || right.length !== left.length) return left;
  const mixed = new Float32Array(left.length);
  for (let i = 0; i < left.length; i += 1) mixed[i] = (left[i] + right[i]) * 0.5;
  return mixed;
}

let decoderReady = null;

async function mpegDecoder() {
  if (!decoderReady) {
    decoderReady = import("mpg123-decoder").then(async ({ MPEGDecoder }) => {
      const decoder = new MPEGDecoder();
      await decoder.ready;
      return decoder;
    });
  }
  return decoderReady;
}

export async function resetMp3Decoder() {
  const decoder = await mpegDecoder();
  decoder.reset?.();
}

/** Decode complete MP3 frames to mono float samples. */
export async function decodeMp3Frames(frames) {
  if (!frames?.length) return new Float32Array(0);
  const decoder = await mpegDecoder();
  const pieces = [];
  let total = 0;
  for (const frame of frames) {
    let decoded;
    try {
      decoded = decoder.decodeFrame(frame);
    } catch {
      continue;
    }
    const samples = mixMono(decoded?.channelData);
    if (!samples.length) continue;
    pieces.push(samples);
    total += samples.length;
  }
  if (!pieces.length) return new Float32Array(0);
  const joined = new Float32Array(total);
  let offset = 0;
  for (const piece of pieces) {
    joined.set(piece, offset);
    offset += piece.length;
  }
  return joined;
}
