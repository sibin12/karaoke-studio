import { formatTimecode } from '../lib/media/time';
import { PauseIcon, PlayIcon } from './icons';

/** Big play/pause button with a time readout, shared by the karaoke and prepare screens. */
export function PlayButton({ playing, onClick, disabled, size = 'lg' }: { playing: boolean; onClick: () => void; disabled?: boolean; size?: 'md' | 'lg' }) {
  const dim = size === 'lg' ? 'h-12 w-12' : 'h-9 w-9';
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={playing ? 'Pause' : 'Play'}
      title={playing ? 'Pause (Space)' : 'Play (Space)'}
      className={`bg-accent grid ${dim} shrink-0 place-items-center rounded-full text-white shadow-[var(--shadow-glow)] transition duration-200 hover:scale-105 hover:brightness-110 active:scale-95 disabled:bg-none disabled:bg-white/[0.08] disabled:text-ink-400 disabled:shadow-none`}
    >
      {playing ? <PauseIcon width={size === 'lg' ? 20 : 16} height={size === 'lg' ? 20 : 16} /> : <PlayIcon width={size === 'lg' ? 20 : 16} height={size === 'lg' ? 20 : 16} />}
    </button>
  );
}

export function TimeReadout({ time, duration }: { time: number; duration: number }) {
  return (
    <span className="font-mono text-sm tabular">
      <span className="text-ink-100">{formatTimecode(time)}</span>
      <span className="text-ink-500"> / {formatTimecode(duration)}</span>
    </span>
  );
}
