import { useCallback, useEffect, useRef, useState } from 'react';
import type { Range } from './project';

/**
 * Drive an <audio>/<video> element as the transport, keeping playback
 * inside the trimmed clip (stop or loop at the out point).
 */
export function usePlayback(clip: Range) {
  const [element, setElement] = useState<HTMLMediaElement | null>(null);
  const [currentTime, setCurrentTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [loop, setLoop] = useState(false);
  const [volume, setVolumeState] = useState(1);
  const [muted, setMutedState] = useState(false);
  const clipRef = useRef(clip);
  const loopRef = useRef(loop);
  clipRef.current = clip;
  loopRef.current = loop;

  const ref = useCallback((el: HTMLMediaElement | null) => setElement(el), []);

  useEffect(() => {
    if (!element) return;
    element.volume = volume;
    element.muted = muted;
    let raf = 0;
    const tick = () => {
      const { start, end } = clipRef.current;
      if (!element.paused && element.currentTime >= end) {
        if (loopRef.current) element.currentTime = start;
        else {
          element.pause();
          element.currentTime = end;
        }
      }
      setCurrentTime(element.currentTime);
      raf = requestAnimationFrame(tick);
    };
    const onPlay = () => {
      setPlaying(true);
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(tick);
    };
    const onPause = () => {
      setPlaying(false);
      cancelAnimationFrame(raf);
      setCurrentTime(element.currentTime);
    };
    const onSeeked = () => setCurrentTime(element.currentTime);
    element.addEventListener('play', onPlay);
    element.addEventListener('pause', onPause);
    element.addEventListener('ended', onPause);
    element.addEventListener('seeked', onSeeked);
    setCurrentTime(element.currentTime);
    return () => {
      cancelAnimationFrame(raf);
      element.removeEventListener('play', onPlay);
      element.removeEventListener('pause', onPause);
      element.removeEventListener('ended', onPause);
      element.removeEventListener('seeked', onSeeked);
    };
    // volume/muted are applied by their own setters; only rebind on element change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [element]);

  const seek = useCallback(
    (t: number) => {
      if (!element) return;
      element.currentTime = t;
      setCurrentTime(t);
    },
    [element],
  );

  const toggle = useCallback(() => {
    if (!element) return;
    if (element.paused) {
      const { start, end } = clipRef.current;
      if (element.currentTime < start || element.currentTime >= end - 0.01) element.currentTime = start;
      element.play().catch(() => setPlaying(false));
    } else element.pause();
  }, [element]);

  const setVolume = useCallback(
    (v: number) => {
      setVolumeState(v);
      if (element) element.volume = v;
    },
    [element],
  );

  const setMuted = useCallback(
    (m: boolean) => {
      setMutedState(m);
      if (element) element.muted = m;
    },
    [element],
  );

  return { ref, element, currentTime, playing, toggle, seek, loop, setLoop, volume, setVolume, muted, setMuted };
}

export type Playback = ReturnType<typeof usePlayback>;
