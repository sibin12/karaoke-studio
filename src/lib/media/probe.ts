import type { MediaKind } from './formats';

export interface ProbeResult {
  duration: number;
  width: number;
  height: number;
  playable: boolean;
}

/**
 * Ask the browser for a file's duration and size by loading its metadata
 * into a detached media element. `playable: false` means the browser has no
 * decoder for it (common for HEVC MOV files); FFmpeg can still convert it.
 */
export function probeMedia(url: string, kind: MediaKind, timeoutMs = 15000): Promise<ProbeResult> {
  return new Promise((resolve) => {
    const el = document.createElement(kind);
    el.preload = 'metadata';
    el.muted = true;
    let done = false;

    const finish = (result: ProbeResult) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      el.removeAttribute('src');
      el.load();
      resolve(result);
    };

    const timer = setTimeout(() => finish({ duration: 0, width: 0, height: 0, playable: false }), timeoutMs);

    el.onloadedmetadata = () => {
      let duration = el.duration;
      // Some WebM/MediaRecorder files report Infinity until seeked to the end.
      if (!Number.isFinite(duration)) {
        el.ondurationchange = () => {
          if (Number.isFinite(el.duration)) finish(read(el, el.duration));
        };
        el.currentTime = Number.MAX_SAFE_INTEGER;
        return;
      }
      if (duration < 0) duration = 0;
      finish(read(el, duration));
    };
    el.onerror = () => finish({ duration: 0, width: 0, height: 0, playable: false });
    el.src = url;
  });
}

function read(el: HTMLMediaElement, duration: number): ProbeResult {
  const video = el instanceof HTMLVideoElement ? el : null;
  const width = video?.videoWidth ?? 0;
  const height = video?.videoHeight ?? 0;
  // A video element that loads metadata but has no picture can't be previewed.
  const playable = video ? width > 0 && height > 0 : true;
  return { duration, width, height, playable };
}
