import { useLayoutEffect, useRef, useState, type ButtonHTMLAttributes, type CSSProperties, type ReactNode } from 'react';
import { AlertIcon, HelpIcon } from './icons';

/*
 * Shared UI primitives. Screens compose these instead of styling raw
 * elements, so the look stays consistent and can change in one place.
 * Surface utilities (glass, glass-strong, well, bg-accent, text-accent)
 * live in index.css.
 */

export function cx(...parts: (string | false | null | undefined)[]): string {
  return parts.filter(Boolean).join(' ');
}

// ---------- Buttons ----------

type Variant = 'primary' | 'secondary' | 'subtle' | 'ghost' | 'danger';
type Size = 'sm' | 'md' | 'lg';

const variants: Record<Variant, string> = {
  primary:
    'bg-accent text-white shadow-[var(--shadow-glow)] hover:brightness-110 active:brightness-95 disabled:bg-none disabled:bg-ink-700 disabled:text-ink-400 disabled:shadow-none',
  secondary:
    'glass text-ink-100 hover:border-white/20 hover:bg-white/[0.07] disabled:text-ink-500 disabled:hover:border-white/10',
  subtle: 'bg-white/[0.06] text-ink-100 hover:bg-white/[0.1] disabled:text-ink-500 disabled:hover:bg-white/[0.06]',
  ghost: 'text-ink-200 hover:bg-white/[0.06] hover:text-ink-100 disabled:text-ink-500 disabled:hover:bg-transparent',
  danger: 'bg-signal-red/12 text-signal-red ring-1 ring-signal-red/25 hover:bg-signal-red/20',
};

const sizes: Record<Size, string> = {
  sm: 'h-8 gap-1.5 rounded-[10px] px-3 text-[13px]',
  md: 'h-10 gap-2 rounded-[var(--radius-control)] px-4 text-sm',
  lg: 'h-12 gap-2.5 rounded-[14px] px-5 text-[15px]',
};

export function Button({
  variant = 'subtle',
  size = 'md',
  className = '',
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: Size }) {
  return (
    <button
      type="button"
      className={cx(
        'inline-flex shrink-0 select-none items-center justify-center font-medium tracking-[-0.005em] transition duration-200 ease-[var(--ease-out-soft)] disabled:cursor-not-allowed',
        sizes[size],
        variants[variant],
        className,
      )}
      {...rest}
    />
  );
}

// ---------- Surfaces ----------

/** An elevated card. `title` renders a quiet eyebrow header. */
export function Panel({
  title,
  actions,
  children,
  className = '',
  strong = false,
}: {
  title?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
  strong?: boolean;
}) {
  return (
    <section className={cx('flex min-h-0 flex-col rounded-[var(--radius-card)]', strong ? 'glass-strong' : 'glass', className)}>
      {title !== undefined && (
        <header className="flex items-center justify-between gap-3 px-5 pb-1 pt-4">
          <h2 className="text-[11px] font-semibold uppercase tracking-[0.16em] text-ink-400">{title}</h2>
          {actions}
        </header>
      )}
      {children}
    </section>
  );
}

/** Page heading: a gradient eyebrow, a large title and an optional description. */
export function PageHeading({
  eyebrow,
  title,
  description,
  aside,
}: {
  eyebrow: string;
  title: ReactNode;
  description?: ReactNode;
  aside?: ReactNode;
}) {
  return (
    <header className="flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        <p className="text-accent text-xs font-semibold uppercase tracking-[0.22em]">{eyebrow}</p>
        <h1 className="mt-2 text-[1.75rem] font-semibold leading-tight tracking-[-0.02em] text-ink-100 sm:text-[2rem]">{title}</h1>
        {description && <p className="mt-2 max-w-2xl text-[15px] leading-relaxed text-ink-300">{description}</p>}
      </div>
      {aside}
    </header>
  );
}

type BadgeTone = 'accent' | 'success' | 'neutral' | 'warn';
const badgeTones: Record<BadgeTone, string> = {
  accent: 'bg-orchid-400/12 text-ember-300 ring-orchid-400/25',
  success: 'bg-tide-400/12 text-tide-300 ring-tide-400/25',
  neutral: 'bg-white/[0.06] text-ink-300 ring-white/10',
  warn: 'bg-signal-amber/12 text-signal-amber ring-signal-amber/25',
};

export function Badge({ tone = 'neutral', children, className = '' }: { tone?: BadgeTone; children: ReactNode; className?: string }) {
  return (
    <span className={cx('inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-medium ring-1', badgeTones[tone], className)}>
      {children}
    </span>
  );
}

export function Notice({ tone = 'info', children }: { tone?: 'info' | 'warn' | 'error'; children: ReactNode }) {
  const styles = {
    info: 'bg-white/[0.04] text-ink-200 ring-white/10',
    warn: 'bg-signal-amber/[0.08] text-signal-amber ring-signal-amber/25',
    error: 'bg-signal-red/[0.08] text-signal-red ring-signal-red/25',
  }[tone];
  return (
    <div role={tone === 'error' ? 'alert' : 'status'} className={cx('flex gap-2.5 rounded-xl px-4 py-3 text-sm leading-relaxed ring-1', styles)}>
      {tone !== 'info' && <AlertIcon className="mt-0.5 shrink-0" />}
      <div className="min-w-0">{children}</div>
    </div>
  );
}

export function ProgressBar({ value }: { value: number | null }) {
  return (
    <div
      className="relative h-2 w-full overflow-hidden rounded-full bg-white/[0.07]"
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={value === null ? undefined : Math.round(value * 100)}
    >
      {value === null ? (
        <div className="bg-accent absolute inset-y-0 left-0 w-1/3 rounded-full [animation:shimmer_1.4s_var(--ease-out-soft)_infinite]" />
      ) : (
        <div
          className="bg-accent h-full rounded-full shadow-[0_0_16px_rgb(255_92_154/0.5)] transition-[width] duration-300 ease-[var(--ease-out-soft)]"
          style={{ width: `${Math.max(2, Math.round(value * 100))}%` }}
        />
      )}
    </div>
  );
}

// ---------- Form controls ----------

export function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <label className="flex flex-col gap-2">
      <span className="text-[13px] font-medium text-ink-200">{label}</span>
      {children}
      {hint && <span className="text-xs leading-relaxed text-ink-400">{hint}</span>}
    </label>
  );
}

export const inputClass =
  'well h-10 w-full rounded-[var(--radius-control)] px-3 text-sm text-ink-100 placeholder:text-ink-500 transition focus:border-violet-400/60 focus:outline-none focus:ring-2 focus:ring-violet-400/25';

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
    <div role="radiogroup" aria-label={label} className="well inline-flex w-full gap-1 rounded-[var(--radius-control)] p-1">
      {options.map((o) => {
        const active = value === o.value;
        return (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={active}
            disabled={o.disabled}
            onClick={() => onChange(o.value)}
            className={cx(
              'flex-1 rounded-[9px] px-3 py-1.5 text-sm font-medium transition duration-200 disabled:cursor-not-allowed disabled:text-ink-500',
              active
                ? 'bg-white/[0.11] text-ink-100 shadow-[0_1px_0_rgb(255_255_255/0.08)_inset,0_6px_16px_-8px_rgb(0_0_0/0.8)]'
                : 'text-ink-300 hover:text-ink-100',
            )}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

/** Inline style that fills a `.slider` track up to the current value. */
export function sliderFill(value: number, min: number, max: number): CSSProperties {
  const pct = max > min ? ((value - min) / (max - min)) * 100 : 0;
  return {
    background: `linear-gradient(90deg, #ff7a59 0%, #ff4f8b ${pct}%, rgb(255 255 255 / 0.09) ${pct}%)`,
  };
}

/** A small "?" that explains a control in plain words (hover, focus or tap). */
export function Hint({ text }: { text: string }) {
  return (
    <span className="group/hint relative inline-flex align-middle">
      <button
        type="button"
        aria-label={text}
        className="grid h-5 w-5 place-items-center rounded-full text-ink-400 transition hover:text-ink-100 focus:text-ink-100"
      >
        <HelpIcon width={14} height={14} />
      </button>
      <span
        role="tooltip"
        className="popover pointer-events-none absolute bottom-full left-1/2 z-30 mb-2 hidden w-64 -translate-x-1/2 rounded-xl px-3 py-2.5 text-xs font-normal normal-case leading-relaxed tracking-normal text-ink-200 group-focus-within/hint:block group-hover/hint:block"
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
    <label className="flex flex-col gap-2.5">
      <span className="flex items-center justify-between gap-2 text-sm text-ink-200">
        <span className="flex items-center gap-1 font-medium">
          {label}
          {hint && <Hint text={hint} />}
        </span>
        <span className="rounded-md bg-white/[0.06] px-2 py-0.5 font-mono text-xs tabular text-ink-200">{format(value)}</span>
      </span>
      <input
        type="range"
        className="slider w-full"
        style={sliderFill(value, min, max)}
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

/**
 * Long help text, shortened: shows at most `lines` lines with a "more" link
 * (only when the text is actually cut off); "less" shrinks it again.
 */
export function MoreText({ children, lines = 2, className = '' }: { children: ReactNode; lines?: 1 | 2 | 3; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [overflows, setOverflows] = useState(false);
  const clamp = { 1: 'line-clamp-1', 2: 'line-clamp-2', 3: 'line-clamp-3' }[lines];

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => setOverflows(open || el.scrollHeight > el.clientHeight + 1);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [open, children]);

  return (
    <div className={className}>
      <div ref={ref} className={open ? '' : clamp}>
        {children}
      </div>
      {overflows && (
        <button
          type="button"
          onClick={() => setOpen(!open)}
          aria-expanded={open}
          className="mt-1 text-xs font-medium text-ember-300 transition hover:text-ember-400"
        >
          {open ? 'Less' : 'More…'}
        </button>
      )}
    </div>
  );
}
