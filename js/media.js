// Photos + voice notes, stored privately in the Supabase Storage bucket "chat-media".
// Path format: <conversation_id>/<uuid>[_<w>x<h>].<ext>  (storage RLS checks the first folder)
import { sb } from './supabase.js';

const BUCKET = 'chat-media';

// ------------------------------------------------------------------ photos
/** Resize to max 1280 px and re-encode as JPEG (~100-250 KB) before upload. */
export async function compressImage(file, maxDim = 1280, quality = 0.7) {
  const bmp = await createImageBitmap(file);
  const scale = Math.min(1, maxDim / Math.max(bmp.width, bmp.height));
  const w = Math.round(bmp.width * scale), h = Math.round(bmp.height * scale);
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  canvas.getContext('2d').drawImage(bmp, 0, 0, w, h);
  bmp.close?.();
  const blob = await new Promise((res) => canvas.toBlob(res, 'image/jpeg', quality));
  if (!blob) throw new Error('Could not process this image');
  return { blob, w, h };
}

/** Width/height are kept in the file name so the bubble reserves space before the photo loads. */
export function dimsFromPath(path) {
  const m = /_(\d+)x(\d+)\.\w+$/.exec(path || '');
  return m ? { w: Number(m[1]), h: Number(m[2]) } : null;
}

// ------------------------------------------------------------------ upload + signed URLs
export async function uploadMedia(convId, blob, ext, contentType, suffix = '') {
  const path = `${convId}/${crypto.randomUUID()}${suffix}.${ext}`;
  const { error } = await sb.storage.from(BUCKET).upload(path, blob, { contentType, upsert: false });
  if (error) {
    throw new Error(/row-level security|unauthorized|403/i.test(error.message)
      ? 'Upload blocked: media uploads may be switched off by the admin.'
      : `Upload failed: ${error.message}`);
  }
  return path;
}

const urls = new Map(); // path -> { url, exp }
export function cachedUrl(path) {
  const c = urls.get(path);
  return c && c.exp > Date.now() ? c.url : null;
}
/** Private bucket → temporary links valid for 1 hour (cached for 50 min). */
export async function signedUrl(path) {
  const hit = cachedUrl(path);
  if (hit) return hit;
  const { data, error } = await sb.storage.from(BUCKET).createSignedUrl(path, 3600);
  if (error) return null;
  urls.set(path, { url: data.signedUrl, exp: Date.now() + 50 * 60_000 });
  return data.signedUrl;
}

// ------------------------------------------------------------------ voice notes
let rec = null;
export const canRecord = () => !!(navigator.mediaDevices?.getUserMedia && window.MediaRecorder);
export const isRecording = () => !!rec;

export async function startRecording(onTick) {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  // Android Chrome → webm/opus, iPhone Safari → mp4/aac
  const mime = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/ogg;codecs=opus', 'audio/webm']
    .find((t) => MediaRecorder.isTypeSupported(t)) || '';
  const recorder = new MediaRecorder(stream, mime ? { mimeType: mime, audioBitsPerSecond: 32000 } : undefined);
  const chunks = [];
  recorder.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
  recorder.start(1000);
  const start = Date.now();
  rec = { recorder, chunks, stream, start, timer: setInterval(() => onTick(Date.now() - start), 250) };
}

/** Stops recording. Resolves to { blob, type, ext, ms } or null. */
export function stopRecording() {
  if (!rec) return Promise.resolve(null);
  const r = rec;
  rec = null;
  clearInterval(r.timer);
  return new Promise((resolve) => {
    r.recorder.onstop = () => {
      r.stream.getTracks().forEach((t) => t.stop());
      const type = (r.recorder.mimeType || 'audio/webm').split(';')[0];
      const ext = type.includes('mp4') ? 'm4a' : type.includes('ogg') ? 'ogg' : 'webm';
      resolve({ blob: new Blob(r.chunks, { type }), type, ext, ms: Date.now() - r.start });
    };
    r.recorder.stop();
  });
}

export async function cancelRecording() {
  await stopRecording();
}
