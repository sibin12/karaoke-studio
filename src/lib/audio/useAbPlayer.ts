import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { AbPlayer } from './abPlayer';

/** Owns an AbPlayer for a component's lifetime and re-renders on changes. */
export function useAbPlayer() {
  const ref = useRef<AbPlayer | null>(null);
  if (!ref.current) ref.current = new AbPlayer();
  const player = ref.current;

  const version = useSyncExternalStore(
    (cb) => player.subscribe(cb),
    () => player.revision,
  );
  const [time, setTime] = useState(0);

  useEffect(() => {
    let raf = 0;
    const tick = () => {
      setTime(player.currentTime);
      if (player.playing) raf = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(raf);
  }, [player, version]);

  useEffect(() => () => player.dispose(), [player]);

  return { player, time, playing: player.playing, active: player.active };
}
