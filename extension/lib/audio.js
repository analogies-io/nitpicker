// Microphone recorder with the product's settings (mono, Opus, BITRATE); returns what Chrome actually applied.
import { AUDIO_MIME, BITRATE } from './config.js';

export async function openMic() {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1 } });
  const rec = new MediaRecorder(stream, { mimeType: AUDIO_MIME, audioBitsPerSecond: BITRATE });
  const channelCount = stream.getAudioTracks()[0].getSettings().channelCount ?? null;
  return { stream, rec, channelCount };
}
