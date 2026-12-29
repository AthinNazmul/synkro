/** Audio format shared by every source and listener. */
export const SAMPLE_RATE = 48000;
export const CHANNELS = 2;
export const BYTES_PER_FRAME = CHANNELS * 2; // signed 16-bit
export const PACKET_FRAMES = 960; // 20 ms
export const PACKET_MS = (PACKET_FRAMES / SAMPLE_RATE) * 1000;
export const PACKET_BYTES = PACKET_FRAMES * BYTES_PER_FRAME;
export const HEADER_BYTES = 16;

/** Header: u32 sequence, u32 stream id, f64 capture time (server clock, ms). Little endian. */
export function encodePacket(seq, streamId, captureTime, pcm) {
  const out = Buffer.allocUnsafe(HEADER_BYTES + pcm.length);
  out.writeUInt32LE(seq >>> 0, 0);
  out.writeUInt32LE(streamId >>> 0, 4);
  out.writeDoubleLE(captureTime, 8);
  pcm.copy(out, HEADER_BYTES);
  return out;
}
