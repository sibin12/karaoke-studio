import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import type { Peaks } from '../lib/media/peaks';
import { clamp, formatTimecode } from '../lib/media/time';
import type { Range } from '../state/project';

interface Props {
  peaks: Peaks | null;
  duration: number;
  currentTime: number;
  clip: Range;
  selection: Range | null;
  onSeek: (time: number) => void;
  onSelect: (range: Range | null) => void;
  onClipChange: (range: Range) => void;
  height?: number;
  /** Removed parts inside the clip (shown struck out). */
  removed?: Range[];
  /** Section boundaries (shown as dashed lines). */
  marks?: number[];
  /** Waveform colour for the kept audio. */
  color?: string;
  /** Coloured bands marking parts with fixes. */
  bands?: { start: number; end: number; color: string }[];
  /** Song parts after splitting: drawn as coloured, labelled sections. */
  parts?: { start: number; end: number }[];
  /** Index of the selected part (highlighted). */
  activePart?: number | null;
  /** Clicking a part's label strip selects that part. */
  onPartClick?: (index: number) => void;
  label?: string;
}

type Drag =
  | { kind: 'pending'; x0: number; t0: number }
  | { kind: 'select'; t0: number }
  | { kind: 'in' }
  | { kind: 'out' };

const COLORS = {
  bg: 'rgba(0,0,0,0.28)',
  grid: 'rgba(255,255,255,0.05)',
  ruler: 'rgba(255,255,255,0.42)',
  waveIn: '#cdd1db',
  waveOut: 'rgba(255,255,255,0.12)',
  outside: 'rgba(6,7,11,0.6)',
  clip: '#4fd8c8',
  selection: 'rgba(255,92,154,0.16)',
  selectionEdge: '#ff6fa5',
  playhead: '#ffffff',
};

/** Pass `color="accent"` to paint the waveform with the brand gradient. */
export const ACCENT_WAVE = 'accent';

const RULER = 18;
/** Height of the coloured "Part N" strip at the top of the waveform. */
const PART_STRIP = 16;
const PART_COLORS = ['#4fd1c5', '#b794f6'];
const HANDLE_HIT = 8;

function niceStep(secondsPerPx: number): number {
  const target = secondsPerPx * 90; // aim for a label every ~90 px
  const steps = [0.1, 0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1800, 3600];
  return steps.find((s) => s >= target) ?? 3600;
}

/** "01:05" for whole-second steps, "01:05.2" below a second. */
function rulerLabel(t: number, step: number): string {
  const full = formatTimecode(t); // mm:ss.mmm
  return step < 1 ? full.slice(0, -2) : full.slice(0, -4);
}

export function Waveform({ peaks, duration, currentTime, clip, selection, onSeek, onSelect, onClipChange, height = 140, removed = [], marks = [], color, label, bands = [], parts = [], activePart = null, onPartClick }: Props) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const dragRef = useRef<Drag | null>(null);
  const [width, setWidth] = useState(0);
  const [hoverHandle, setHoverHandle] = useState<'in' | 'out' | null>(null);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => setWidth(Math.floor(entry?.contentRect.width ?? 0)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const timeAt = useCallback(
    (clientX: number) => {
      const rect = wrapRef.current?.getBoundingClientRect();
      if (!rect || duration <= 0) return 0;
      return clamp(((clientX - rect.left) / rect.width) * duration, 0, duration);
    },
    [duration],
  );

  // Draw.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || width === 0) return;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = width * dpr;
    canvas.height = height * dpr;
    const g = canvas.getContext('2d');
    if (!g) return;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, width, height);
    g.fillStyle = COLORS.bg;
    g.fillRect(0, 0, width, height);
    if (duration <= 0) return;

    const xOf = (t: number) => (t / duration) * width;
    const waveTop = RULER;
    const waveH = height - RULER;
    const mid = waveTop + waveH / 2;

    // Ruler.
    const step = niceStep(duration / width);
    g.font = '10px ui-monospace, Menlo, monospace';
    g.textBaseline = 'top';
    for (let t = 0; t <= duration + 1e-6; t += step) {
      const x = Math.round(xOf(t)) + 0.5;
      g.fillStyle = COLORS.grid;
      g.fillRect(x, waveTop, 1, waveH);
      g.fillStyle = COLORS.ruler;
      g.fillRect(x, RULER - 5, 1, 5);
      if (x < width - 40) g.fillText(rulerLabel(t, step), x + 3, 3);
    }
    g.fillStyle = COLORS.grid;
    g.fillRect(0, RULER - 0.5, width, 1);
    g.fillRect(0, Math.round(mid), width, 1);

    // Waveform, one column per pixel.
    let keptFill: string | CanvasGradient = color ?? COLORS.waveIn;
    if (color === ACCENT_WAVE) {
      const grad = g.createLinearGradient(0, 0, width, 0);
      grad.addColorStop(0, '#ff7a59');
      grad.addColorStop(0.5, '#ff4f8b');
      grad.addColorStop(1, '#8b5cf6');
      keptFill = grad;
    }
    if (peaks && peaks.max.length > 0) {
      const n = peaks.max.length;
      const inX0 = xOf(clip.start);
      const inX1 = xOf(clip.end);
      for (let x = 0; x < width; x += 1) {
        const b0 = Math.floor((x / width) * n);
        const b1 = Math.max(b0 + 1, Math.floor(((x + 1) / width) * n));
        let lo = 0;
        let hi = 0;
        for (let b = b0; b < b1 && b < n; b += 1) {
          if (peaks.min[b]! < lo) lo = peaks.min[b]!;
          if (peaks.max[b]! > hi) hi = peaks.max[b]!;
        }
        const y0 = mid - hi * (waveH / 2) * 0.95;
        const y1 = mid - lo * (waveH / 2) * 0.95;
        const t = (x / width) * duration;
        const kept = x >= inX0 && x <= inX1 && !removed.some((r) => t >= r.start && t <= r.end);
        g.fillStyle = kept ? keptFill : COLORS.waveOut;
        g.fillRect(x, y0, 1, Math.max(1, y1 - y0));
      }
    }

    // Dim outside the clip.
    g.fillStyle = COLORS.outside;
    g.fillRect(0, waveTop, xOf(clip.start), waveH);
    g.fillRect(xOf(clip.end), waveTop, width - xOf(clip.end), waveH);

    // Removed sections: dimmed and struck through.
    for (const r of removed) {
      const rx = xOf(r.start);
      const rw = xOf(r.end) - rx;
      g.fillStyle = COLORS.outside;
      g.fillRect(rx, waveTop, rw, waveH);
      g.strokeStyle = 'rgba(255,93,108,0.55)';
      g.lineWidth = 1;
      g.save();
      g.beginPath();
      g.rect(rx, waveTop, rw, waveH);
      g.clip();
      g.beginPath();
      for (let hx = -waveH; hx < rw + waveH; hx += 10) {
        g.moveTo(rx + hx, waveTop + waveH);
        g.lineTo(rx + hx + waveH, waveTop);
      }
      g.stroke();
      g.restore();
    }

    // Song parts: alternating tints, a labelled strip on top, the selected part outlined.
    if (parts.length > 1) {
      parts.forEach((p, i) => {
        const px = xOf(p.start);
        const pw = Math.max(2, xOf(p.end) - px);
        const c = PART_COLORS[i % 2]!;
        const active = i === activePart;
        g.globalAlpha = active ? 0.16 : 0.07;
        g.fillStyle = c;
        g.fillRect(px, waveTop, pw, waveH);
        g.globalAlpha = active ? 1 : 0.55;
        g.fillRect(px + 1, waveTop, pw - 2, PART_STRIP);
        g.globalAlpha = 1;
        if (pw > 46) {
          g.fillStyle = '#0d0f12';
          g.font = '600 10px ui-sans-serif, system-ui, sans-serif';
          g.textBaseline = 'middle';
          g.fillText(`Part ${i + 1}`, px + 6, waveTop + PART_STRIP / 2 + 1);
        }
        if (active) {
          g.strokeStyle = '#ff8a6a';
          g.lineWidth = 2;
          g.strokeRect(px + 1, waveTop + 1, pw - 2, waveH - 2);
        }
      });
    }

    // Fix bands: a light tint plus a solid strip along the bottom.
    for (const band of bands) {
      const bx = xOf(band.start);
      const bw = Math.max(2, xOf(band.end) - bx);
      g.globalAlpha = 0.12;
      g.fillStyle = band.color;
      g.fillRect(bx, waveTop, bw, waveH);
      g.globalAlpha = 1;
      g.fillRect(bx, waveTop + waveH - 4, bw, 4);
    }

    // Section boundaries.
    g.strokeStyle = 'rgba(232,234,238,0.45)';
    g.setLineDash([3, 3]);
    for (const m of marks) {
      const mx = Math.round(xOf(m)) + 0.5;
      g.beginPath();
      g.moveTo(mx, waveTop);
      g.lineTo(mx, waveTop + waveH);
      g.stroke();
    }
    g.setLineDash([]);

    // Selection.
    if (selection && selection.end > selection.start) {
      const sx = xOf(selection.start);
      const sw = xOf(selection.end) - sx;
      g.fillStyle = COLORS.selection;
      g.fillRect(sx, waveTop, sw, waveH);
      g.fillStyle = COLORS.selectionEdge;
      g.fillRect(sx, waveTop, 1, waveH);
      g.fillRect(sx + sw - 1, waveTop, 1, waveH);
    }

    // Clip handles.
    for (const [t, side] of [[clip.start, 1], [clip.end, -1]] as const) {
      const x = Math.round(xOf(t));
      g.fillStyle = COLORS.clip;
      g.fillRect(side === 1 ? x : x - 2, waveTop, 2, waveH);
      g.beginPath();
      g.moveTo(x, waveTop);
      g.lineTo(x + side * 9, waveTop);
      g.lineTo(x, waveTop + 9);
      g.closePath();
      g.fill();
    }

    // Playhead.
    const px = Math.round(xOf(currentTime)) + 0.5;
    g.fillStyle = COLORS.playhead;
    g.fillRect(px - 0.5, 0, 1.5, height);
    g.beginPath();
    g.moveTo(px - 5, 0);
    g.lineTo(px + 5, 0);
    g.lineTo(px, 7);
    g.closePath();
    g.fill();
  }, [peaks, duration, currentTime, clip, selection, width, height, removed, marks, color, bands, parts, activePart]);

  function handleAt(clientX: number, pointerType = 'mouse'): 'in' | 'out' | null {
    const rect = wrapRef.current?.getBoundingClientRect();
    if (!rect || duration <= 0) return null;
    const x = clientX - rect.left;
    const inX = (clip.start / duration) * rect.width;
    const outX = (clip.end / duration) * rect.width;
    // Fingers need a bigger target than a mouse pointer.
    const hit = pointerType === 'mouse' ? HANDLE_HIT : HANDLE_HIT * 2.5;
    const dIn = Math.abs(x - inX);
    const dOut = Math.abs(x - outX);
    if (dIn <= hit && dIn <= dOut) return 'in';
    if (dOut <= hit) return 'out';
    return null;
  }

  function onPointerDown(e: PointerEvent<HTMLDivElement>) {
    if (duration <= 0 || e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const handle = handleAt(e.clientX, e.pointerType);
    dragRef.current = handle ? { kind: handle } : { kind: 'pending', x0: e.clientX, t0: timeAt(e.clientX) };
  }

  function onPointerMove(e: PointerEvent<HTMLDivElement>) {
    const drag = dragRef.current;
    if (!drag) {
      setHoverHandle(handleAt(e.clientX, e.pointerType));
      return;
    }
    const t = timeAt(e.clientX);
    if (drag.kind === 'in') onClipChange({ start: Math.min(t, clip.end - 0.05), end: clip.end });
    else if (drag.kind === 'out') onClipChange({ start: clip.start, end: Math.max(t, clip.start + 0.05) });
    else if (drag.kind === 'pending' && Math.abs(e.clientX - drag.x0) > 3) {
      dragRef.current = { kind: 'select', t0: drag.t0 };
      onSelect({ start: drag.t0, end: t });
    } else if (drag.kind === 'select') onSelect({ start: drag.t0, end: t });
  }

  function onPointerUp(e: PointerEvent<HTMLDivElement>) {
    const drag = dragRef.current;
    dragRef.current = null;
    if (drag?.kind === 'pending') {
      // A click on a part's label strip selects that whole part.
      const rect = wrapRef.current?.getBoundingClientRect();
      const y = rect ? e.clientY - rect.top : Infinity;
      if (onPartClick && parts.length > 1 && y >= RULER && y <= RULER + PART_STRIP) {
        const t = timeAt(e.clientX);
        const idx = parts.findIndex((p) => t >= p.start && t <= p.end);
        if (idx >= 0) {
          onPartClick(idx);
          return;
        }
      }
      onSelect(null);
      onSeek(timeAt(e.clientX));
    }
  }

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    const step = e.shiftKey ? 5 : 1;
    if (e.key === 'ArrowLeft') onSeek(clamp(currentTime - step, 0, duration));
    else if (e.key === 'ArrowRight') onSeek(clamp(currentTime + step, 0, duration));
    else if (e.key === 'Home') onSeek(clip.start);
    else if (e.key === 'End') onSeek(clip.end);
    else return;
    e.preventDefault();
  }

  return (
    <div
      ref={wrapRef}
      role="slider"
      tabIndex={0}
      aria-label={label ?? 'Timeline. Click to seek, drag to select, drag the teal markers to trim.'}
      aria-valuemin={0}
      aria-valuemax={Math.round(duration)}
      aria-valuenow={Math.round(currentTime)}
      aria-valuetext={formatTimecode(currentTime)}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerLeave={() => !dragRef.current && setHoverHandle(null)}
      onKeyDown={onKeyDown}
      className="relative w-full touch-none select-none overflow-hidden rounded-xl ring-1 ring-white/[0.06]"
      style={{ height, cursor: hoverHandle ? 'ew-resize' : 'crosshair' }}
    >
      <canvas ref={canvasRef} style={{ width: '100%', height }} className="block" />
    </div>
  );
}
