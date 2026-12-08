import { useEffect, useState, type ReactNode } from 'react';
import { CheckIcon, CloseIcon } from './icons';
import { Button } from './ui';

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

export interface Tip {
  /** Changes when the situation changes, so a dismissed tip can return later. */
  key: string;
  text: string;
  action?: { label: string; run: () => void };
}

/** A gentle "what to do next" tip that appears after a while without activity. */
export function NextStepTip({ tip }: { tip: Tip | null }) {
  const idle = useIdle(12_000);
  const [dismissed, setDismissed] = useState<string | null>(null);
  if (!tip || !idle || dismissed === tip.key) return null;
  return (
    <div
      role="status"
      className="fixed inset-x-3 bottom-3 z-40 mx-auto flex max-w-xl items-center gap-3 rounded-xl border border-ember-400/50 bg-ink-800 px-4 py-3 text-sm text-ink-100 shadow-2xl sm:bottom-5"
    >
      <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-ember-500/15 text-ember-300">?</span>
      <span className="min-w-0 flex-1">
        <span className="block text-xs text-ink-400">Not sure what to do next?</span>
        {tip.text}
      </span>
      {tip.action && (
        <Button
          variant="primary"
          onClick={() => {
            tip.action!.run();
            setDismissed(tip.key);
          }}
        >
          {tip.action.label}
        </Button>
      )}
      <button
        type="button"
        aria-label="Hide tip"
        onClick={() => setDismissed(tip.key)}
        className="grid h-7 w-7 shrink-0 place-items-center rounded text-ink-400 hover:text-ink-100"
      >
        <CloseIcon width={14} height={14} />
      </button>
    </div>
  );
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
            className={`flex items-center gap-1.5 rounded-full px-2.5 py-1 ${
              s.done ? 'bg-tide-500/15 text-tide-300' : i === current ? 'bg-ember-500 text-ink-950' : 'bg-ink-800 text-ink-400'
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
