import { Mp3Encoder } from "@breezystack/lamejs";

const RATE = 44100;
const BLOCK = 1152; // samples per MP3 frame

/** Convert any audio the browser can decode into a mono MP3 blob. */
export async function toMp3(source) {
  const res = await fetch(source);
  if (!res.ok) throw new Error("Audio is no longer available. Generate it again.");
  // Decoding in an offline context also resamples to RATE.
  const audio = await new OfflineAudioContext(1, 1, RATE).decodeAudioData(await res.arrayBuffer());
  const input = audio.getChannelData(0);
  const pcm = new Int16Array(input.length);
  for (let i = 0; i < input.length; i++) pcm[i] = Math.max(-1, Math.min(1, input[i])) * 0x7fff;

  const encoder = new Mp3Encoder(1, RATE, 96);
  const parts = [];
  for (let i = 0; i < pcm.length; i += BLOCK) {
    parts.push(encoder.encodeBuffer(pcm.subarray(i, i + BLOCK)));
    // Let the page breathe during long narrations.
    if (i % (BLOCK * 200) === 0) await new Promise((r) => setTimeout(r));
  }
  parts.push(encoder.flush());
  return new Blob(parts, { type: "audio/mpeg" });
}
