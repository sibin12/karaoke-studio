import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { CheckIcon } from './icons';

/** True once there has been no pointer/keyboard/touch activity for `ms`. */
export function useIdle(ms: number): boolean {
  const [idle, setIdle] = useState(false);
  useEffect(() => {
    let timer = setTimeout(() => setIdle(true), ms);
    const reset = () => {
      setIdle(false);
      clearTimeout(timer);
      timer = setTimeout(() => setIdle(true), ms);
    };
    const events = ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart'] as const;
    events.forEach((e) => window.addEventListener(e, reset, { passive: true }));
    return () => {
      clearTimeout(timer);
      events.forEach((e) => window.removeEventListener(e, reset));
    };
  }, [ms]);
  return idle;
}

/** The button that is the obvious next step right now. */
export type NudgeTarget = 'generate' | 'start-ai' | 'download' | 'edit' | 'prepared-download' | 'export';

const NudgeContext = createContext<NudgeTarget | null>(null);

/**
 * Highlights the next-step button with a coloured light running around its
 * border — only after a while without activity, so it never distracts
 * someone who knows what they are doing.
 */
export function NudgeProvider({ target, children }: { target: NudgeTarget | null; children: ReactNode }) {
  const idle = useIdle(12_000);
  return <NudgeContext.Provider value={idle ? target : null}>{children}</NudgeContext.Provider>;
}

/** `nudge('download')` → the running-border class when that button is the next step. */
export function useNudge(): (key: NudgeTarget) => string {
  const active = useContext(NudgeContext);
  return (key) => (active === key ? 'nudge' : '');
}

/** The three main steps: Upload → Make karaoke → Download. */
export function StepTracker({ made, downloaded }: { made: boolean; downloaded: boolean }) {
  const steps: { label: string; done: boolean }[] = [
    { label: 'Upload', done: true },
    { label: 'Make karaoke', done: made },
    { label: 'Download', done: downloaded },
  ];
  const current = steps.findIndex((s) => !s.done);
  return (
    <ol className="flex flex-wrap items-center gap-2 text-sm" aria-label="Your progress">
      {steps.map((s, i) => (
        <li key={s.label} className="flex items-center gap-2">
          {i > 0 && <span className="h-px w-5 bg-ink-600" aria-hidden="true" />}
          <span
            className={`flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[13px] font-medium ${
              s.done
                ? 'bg-tide-400/[0.1] text-tide-300 ring-1 ring-tide-400/25'
                : i === current
                  ? 'bg-accent text-white shadow-[var(--shadow-glow)]'
                  : 'bg-white/[0.05] text-ink-400 ring-1 ring-white/[0.06]'
            }`}
            aria-current={i === current ? 'step' : undefined}
          >
            {s.done ? <CheckIcon width={13} height={13} /> : <span className="font-mono text-xs">{i + 1}</span>}
            {s.label}
          </span>
        </li>
      ))}
    </ol>
  );
}

export function Choice({ children }: { children: ReactNode }) {
  return <div className="flex flex-wrap items-center gap-2">{children}</div>;
}
