import { randomUUID } from 'node:crypto';
import { PassThrough } from 'node:stream';
import { once } from 'node:events';
import { knowledgeTranscriptionConstants as audio } from './original/knowledge-transcriber.mjs';
import { knowledgeVideoConstants as video } from './original/knowledge-video.mjs';

const partBytes = 256 * 1024;
export function mediaOptions(status, menu) {
  const speech = status?.speechTranscription;
  const film = status?.videoProcessing;
  return {
    partBytes,
    audio: speech?.available ? {
      maxBytes: Math.min(audio.MAX_AUDIO_BYTES, speech.maxBytes || audio.MAX_AUDIO_BYTES),
      maxDurationMs: Math.min(audio.MAX_AUDIO_DURATION_MS, speech.maxDurationMs || audio.MAX_AUDIO_DURATION_MS),
    } : null,
    video: film?.available && menu ? {
      upload: Boolean(film.uploadAvailable), link: Boolean(film.linkAvailable),
      maxBytes: Math.min(video.DEFAULT_MAX_UPLOAD_BYTES, film.maxUploadBytes || video.DEFAULT_MAX_UPLOAD_BYTES),
      maxSeconds: film.maxDurationSeconds || video.DEFAULT_MAX_DURATION_SECONDS,
      outputs: (film.outputs || []).map(({ id, label }) => ({ id, label })),
      models: menu.rows.flatMap((row, index) => film.visionModelIds?.includes(row.model) ? [index] : []),
    } : null,
  };
}

// Only known video platforms, in addition to the processor's public URL checks.
// A device can never supply a local path or an upload id belonging to another job.
export function platformVideo(value) {
  if (typeof value !== 'string' || value.length > 2048) return;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password || url.port) return;
    if ([...video.PLATFORM_HOSTS].some(host => url.hostname === host || url.hostname.endsWith('.' + host))) {
      return url.href;
    }
  } catch { /* Invalid link. */ }
}

function fail(code) { throw Object.assign(new Error(code), { code }); }

// Each transfer is single-use. The encrypted channel provides ordering, and the
// offset check also catches duplicate chunks after a client network interruption.
export function receiveMedia(manager, userId, options, input, signal) {
  const { kind, bytes, durationMs = 0 } = input;
  const limits = options[kind];
  if (!['audio', 'video'].includes(kind) || !limits || (kind === 'video' && !limits.upload)) fail('MEDIA_UNAVAILABLE');
  if (!Number.isSafeInteger(bytes) || bytes <= 0 || bytes > limits.maxBytes) fail('MEDIA_SIZE');
  const type = typeof input.type === 'string' ? input.type.split(';')[0].trim().toLowerCase() : '';
  const name = typeof input.name === 'string' ? input.name : '';
  if (kind === 'audio') {
    if (!audio.AUDIO_TYPES.has(type)) fail('MEDIA_FORMAT');
    if (!Number.isFinite(durationMs) || durationMs < 0 || durationMs > limits.maxDurationMs) fail('MEDIA_SIZE');
  } else if (!/^[^/\\\u0000-\u001f]{1,240}\.(mp4|mov|webm|mkv|avi|flv|wmv|m4v)$/i.test(name)) fail('MEDIA_FORMAT');

  const id = randomUUID();
  let offset = 0;
  let stopped = false;
  let upload;
  const parts = [];
  const stream = kind === 'video' ? new PassThrough({ highWaterMark: partBytes }) : null;
  stream?.on('error', () => {}); // A cancelled stream may not yet have a reader.
  const done = stream && Promise.resolve().then(() => manager.uploadVideo(userId, stream, { name, type }))
    .then(result => {
      upload = result;
      if (stopped) void remove();
      return result;
    }, () => {
      stream.destroy(new Error('TRANSFER'));
      return null;
    });
  async function remove() {
    if (!upload) return;
    const { id: uploadId } = upload;
    upload = null;
    await manager.deleteVideoUpload(userId, uploadId).catch(() => {});
  }
  function stop() {
    stopped = true;
    parts.length = 0;
    if (stream && !stream.destroyed) stream.destroy(new Error('TRANSFER'));
    void remove();
  }
  signal.addEventListener('abort', stop, { once: true });
  async function write(message) {
    if (stopped || message.upload !== id || message.offset !== offset ||
        typeof message.data !== 'string' || message.data.length > Math.ceil(partBytes / 3) * 4) fail('TRANSFER');
    const chunk = Buffer.from(message.data, 'base64');
    if (!chunk.length || chunk.length > partBytes || offset + chunk.length > bytes ||
        chunk.toString('base64') !== message.data) fail('TRANSFER');
    if (stream) {
      if (stream.destroyed) fail('TRANSFER');
      if (!stream.write(chunk)) await once(stream, 'drain', { signal });
    } else parts.push(chunk);
    offset += chunk.length;
    return offset;
  }
  async function finish() {
    if (stopped || offset !== bytes) fail('TRANSFER');
    if (stream) {
      stream.end();
      const result = await done;
      if (stopped || !result || result.bytes !== bytes) fail('TRANSFER');
      return { uploadId: result.id };
    }
    const data = Buffer.concat(parts).toString('base64');
    parts.length = 0;
    return manager.transcribeAudio(userId, { type, data, durationMs }, signal);
  }
  return { id, write, finish, stop, complete: () => offset === bytes };
}
