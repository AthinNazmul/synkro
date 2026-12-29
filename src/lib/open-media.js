const NATIVE = /\.(mp4|m4v|webm|mp3|m4a|aac|wav|ogg|oga|opus|flac)$/i;

/** Other formats may half-work in a browser (a picture with no sound), so they are converted. */
export const playsNatively = (file) => NATIVE.test(file.name);

const canShowHevc = () => document.createElement('video').canPlayType('video/mp4; codecs="hvc1.1.6.L120.90"') !== '';
const pause = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

async function status(id) {
  const res = await fetch(`/api/media/${id}`);
  const body = await res.json();
  if (!res.ok) throw new Error(body.error);
  return body;
}

/** Waits until a conversion is done. Resolves to null if cancelled. */
export async function waitForMedia(id, { onProgress, signal }) {
  while (!signal.aborted) {
    const media = await status(id);
    if (signal.aborted) return null;
    if (media.state === 'ready') return media;
    if (media.state === 'failed') throw new Error('This file could not be converted. It may be damaged. Try playing it in VLC.');
    onProgress({ phase: 'converting', progress: media.progress });
    await pause(400);
  }
  return null;
}

/** Hands the file to the server on this same computer, which has the tools to convert it. */
export async function importMedia(file, { onProgress, signal }) {
  const id = await new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest(); // fetch cannot report upload progress
    xhr.open('POST', `/api/media?hevc=${canShowHevc() ? 1 : 0}`);
    xhr.responseType = 'json';
    xhr.upload.onprogress = (e) => onProgress({ phase: 'reading', progress: e.total ? e.loaded / e.total : 0 });
    xhr.onload = () => (xhr.status === 200 ? resolve(xhr.response.id) : reject(new Error(xhr.response?.error ?? 'This file could not be opened.')));
    xhr.onerror = () => reject(new Error('This file could not be opened. There may not be enough disk space.'));
    xhr.onabort = () => resolve(null);
    signal.addEventListener('abort', () => xhr.abort());
    xhr.send(file);
  });
  if (!id) return null;
  const media = await waitForMedia(id, { onProgress, signal });
  if (!media) closeMedia(id);
  return media;
}

export const chooseAudio = (id, index) => fetch(`/api/media/${id}/audio/${index}`, { method: 'POST' });
export const closeMedia = (id) => fetch(`/api/media/${id}`, { method: 'DELETE' }).catch(() => {});
