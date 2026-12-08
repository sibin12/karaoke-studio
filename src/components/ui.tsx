import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { AlertIcon, HelpIcon } from './icons';

type Variant = 'primary' | 'ghost' | 'subtle' | 'danger';

const variants: Record<Variant, string> = {
  primary: 'bg-ember-500 text-ink-950 hover:bg-ember-400 disabled:bg-ink-700 disabled:text-ink-400',
  ghost: 'text-ink-200 hover:bg-ink-750 hover:text-ink-100 disabled:text-ink-500',
  subtle: 'bg-ink-750 text-ink-100 hover:bg-ink-700 disabled:text-ink-500 disabled:hover:bg-ink-750',
  danger: 'bg-signal-red/15 text-signal-red hover:bg-signal-red/25',
};

export function Button({
  variant = 'subtle',
  className = '',
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant }) {
  return (
    <button
      type="button"
      className={`inline-flex items-center justify-center gap-2 rounded-md px-3 py-1.5 text-sm font-medium transition-colors disabled:cursor-not-allowed ${variants[variant]} ${className}`}
      {...rest}
    />
  );
}

export function Panel({ title, actions, children, className = '' }: { title?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`flex min-h-0 flex-col rounded-lg border border-ink-700/70 bg-ink-850 ${className}`}>
      {title !== undefined && (
        <header className="flex items-center justify-between gap-2 border-b border-ink-700/70 px-3 py-2">
          <h2 className="text-[11px] font-semibold uppercase tracking-[0.14em] text-ink-300">{title}</h2>
          {actions}
        </header>
      )}
      {children}
    </section>
  );
}

export function Notice({ tone = 'info', children }: { tone?: 'info' | 'warn' | 'error'; children: ReactNode }) {
  const styles = {
    info: 'border-ink-600 bg-ink-800 text-ink-200',
    warn: 'border-signal-amber/40 bg-signal-amber/10 text-signal-amber',
    error: 'border-signal-red/40 bg-signal-red/10 text-signal-red',
  }[tone];
  return (
    <div role={tone === 'error' ? 'alert' : 'status'} className={`flex gap-2 rounded-md border px-3 py-2 text-sm leading-relaxed ${styles}`}>
      {tone !== 'info' && <AlertIcon className="mt-0.5 shrink-0" />}
      <div className="min-w-0">{children}</div>
    </div>
  );
}

export function ProgressBar({ value }: { value: number | null }) {
  return (
    <div className="h-1.5 w-full overflow-hidden rounded-full bg-ink-700" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={value === null ? undefined : Math.round(value * 100)}>
      {value === null ? (
        <div className="h-full w-1/3 animate-pulse rounded-full bg-ember-500/70" />
      ) : (
        <div className="h-full rounded-full bg-ember-500 transition-[width] duration-200" style={{ width: `${Math.round(value * 100)}%` }} />
      )}
    </div>
  );
}

export function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <label className="flex flex-col gap-1.5">
      <span className="text-xs font-medium text-ink-300">{label}</span>
      {children}
      {hint && <span className="text-xs text-ink-400">{hint}</span>}
    </label>
  );
}

export const inputClass =
  'w-full rounded-md border border-ink-600 bg-ink-900 px-2.5 py-1.5 text-sm text-ink-100 placeholder:text-ink-500 focus:border-ember-400 focus:outline-none';

export function Segmented<T extends string>({
  value,
  options,
  onChange,
  label,
}: {
  value: T;
  options: { value: T; label: string; disabled?: boolean }[];
  onChange: (v: T) => void;
  label: string;
}) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex w-full rounded-md border border-ink-600 bg-ink-900 p-0.5">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          disabled={o.disabled}
          onClick={() => onChange(o.value)}
          className={`flex-1 rounded px-2.5 py-1 text-sm transition-colors disabled:cursor-not-allowed disabled:text-ink-500 ${
            value === o.value ? 'bg-ink-700 text-ink-100' : 'text-ink-300 hover:text-ink-100'
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** A small "?" that explains a control in plain words (hover, focus or tap). */
export function Hint({ text }: { text: string }) {
  return (
    <span className="group/hint relative inline-flex align-middle">
      <button
        type="button"
        aria-label={text}
        className="grid h-5 w-5 place-items-center rounded-full text-ink-400 hover:text-ink-100 focus:text-ink-100"
      >
        <HelpIcon width={14} height={14} />
      </button>
      <span
        role="tooltip"
        className="pointer-events-none absolute bottom-full left-1/2 z-20 mb-2 hidden w-60 -translate-x-1/2 rounded-md border border-ink-600 bg-ink-800 px-2.5 py-2 text-xs font-normal normal-case leading-relaxed tracking-normal text-ink-200 shadow-lg group-focus-within/hint:block group-hover/hint:block"
      >
        {text}
      </span>
    </span>
  );
}

/** Labelled slider with a value readout. */
export function SliderField({
  label,
  hint,
  value,
  min,
  max,
  step,
  format,
  onChange,
  onCommit,
  disabled,
}: {
  label: string;
  hint?: string;
  value: number;
  min: number;
  max: number;
  step: number;
  format: (v: number) => string;
  onChange: (v: number) => void;
  /** Called when the user lets go (for undo history). */
  onCommit?: (v: number) => void;
  disabled?: boolean;
}) {
  return (
    <label className="flex flex-col gap-2">
      <span className="flex items-center justify-between gap-2 text-sm text-ink-200">
        <span className="flex items-center gap-1">
          {label}
          {hint && <Hint text={hint} />}
        </span>
        <span className="font-mono text-xs tabular text-ink-300">{format(value)}</span>
      </span>
      <input
        type="range"
        className="slider w-full"
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(Number(e.target.value))}
        onPointerUp={(e) => onCommit?.(Number((e.target as HTMLInputElement).value))}
        onKeyUp={(e) => onCommit?.(Number((e.target as HTMLInputElement).value))}
      />
    </label>
  );
}
