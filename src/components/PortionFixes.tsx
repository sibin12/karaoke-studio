import { useState, type ReactNode } from 'react';
import type { EditDecision } from '../lib/dsp/edit';
import { describeFix, newFixId, type FixKind, type PortionFix } from '../lib/dsp/fixes';
import { formatTimecode } from '../lib/media/time';
import type { ProjectState, Range } from '../state/project';
import { fixProblem } from '../state/renderPrepared';
import { CloseIcon, SparkIcon } from './icons';
import { Button, Hint, Panel, ProgressBar } from './ui';

export const FIX_COLORS: Record<FixKind, string> = {
  volume: '#f5b942',
  mute: '#ff5d6c',
  version: '#4fd1c5',
  clean: '#b794f6',
  guide: '#63b3ed',
};

const short = (t: number) => formatTimecode(t).slice(0, 7);

export interface CleanState {
  busy: boolean;
  label: string;
  progress: number | null;
}

interface Props {
  state: ProjectState;
  edit: EditDecision;
  selection: Range | null;
  apply: (edit: EditDecision) => void;
  /** Run the extra voice removal for the selection (async, adds its own fix). */
  onRemoveMoreVoice: (range: Range) => void;
  cleanState: CleanState;
  /** Whether "remove more voice" will use AI (false = Basic processing fallback). */
  aiForClean: boolean;
  onSelectFix: (fix: PortionFix) => void;
}

/** "Fix this part" tools for the selected portion, plus the list of fixes made. */
export function PortionFixes({ state, edit, selection, apply, onRemoveMoreVoice, cleanState, aiForClean, onSelectFix }: Props) {
  const [volumeDb, setVolumeDb] = useState(-6);
  const [guideDb, setGuideDb] = useState(-12);
  const { stems, results, prep } = state;

  const add = (kind: FixKind, extra: Partial<PortionFix> = {}) => {
    if (!selection) return;
    apply({ ...edit, fixes: [...edit.fixes, { id: newFixId(), kind, start: selection.start, end: selection.end, ...extra }] });
  };
  const remove = (id: string) => apply({ ...edit, fixes: edit.fixes.filter((f) => f.id !== id) });

  // The version the track already uses can't be "swapped in".
  const current = prep.track === 'original' ? 'original' : prep.track === 'karaoke' ? stems?.method : null;
  const versions: { key: 'ai' | 'basic' | 'original'; label: string; available: boolean }[] = [
    { key: 'ai', label: 'AI karaoke', available: results.ai !== null },
    { key: 'basic', label: 'Basic karaoke', available: results.basic !== null },
    { key: 'original', label: 'Original song', available: state.audio.status === 'ready' },
  ];

  return (
    <Panel
      title={selection ? `Fix this part · ${short(selection.start)}–${short(selection.end)}` : 'Fix a part of the song'}
      actions={<Hint text="Select a part on the waveform, try a fix, then press Play selection with “After” on to hear it. Every fix can be undone or removed." />}
    >
      <div className="flex flex-col gap-4 p-4">
        {!selection ? (
          <p className="text-sm text-ink-400">
            Hear a problem somewhere — a bit of leftover singing, a part that’s too loud? Drag across that part of the waveform to
            select it, and the fixes appear here.
          </p>
        ) : (
          <div className="grid gap-4 md:grid-cols-2">
            <Group title="Leftover singing?">
              <Button
                variant="primary"
                onClick={() => onRemoveMoreVoice(selection)}
                disabled={cleanState.busy || selection.end - selection.start < 0.3}
                title="Runs the voice removal again on just this part"
              >
                <SparkIcon /> Remove more voice here{aiForClean ? '' : ' (Basic)'}
              </Button>
              {cleanState.busy && (
                <div className="space-y-1">
                  <p className="text-xs text-ink-300">{cleanState.label}</p>
                  <ProgressBar value={cleanState.progress} />
                </div>
              )}
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs text-ink-400">Or use another version here:</span>
                {versions.map((v) => (
                  <Button
                    key={v.key}
                    onClick={() => add('version', { version: v.key })}
                    disabled={!v.available || v.key === current}
                    title={!v.available ? 'Not made yet' : v.key === current ? 'This part already uses it' : undefined}
                  >
                    {v.label}
                  </Button>
                ))}
              </div>
            </Group>

            <Group title="Volume of this part">
              <div className="flex items-center gap-3">
                <input
                  type="range"
                  className="slider flex-1"
                  min={-24}
                  max={12}
                  step={1}
                  value={volumeDb}
                  onChange={(e) => setVolumeDb(Number(e.target.value))}
                  aria-label="Volume change for this part"
                />
                <span className="w-14 text-right font-mono text-xs tabular text-ink-300">{volumeDb > 0 ? '+' : ''}{volumeDb} dB</span>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button onClick={() => add('volume', { gainDb: volumeDb })} disabled={volumeDb === 0}>Apply volume</Button>
                <Button variant="danger" onClick={() => add('mute')}>Mute this part</Button>
              </div>
            </Group>

            <Group title="Bring back some voice (guide vocal)">
              <p className="-mt-1 text-xs text-ink-400">Handy for practice: a quiet hint of the singer in a tricky part.</p>
              <div className="flex items-center gap-3">
                <input
                  type="range"
                  className="slider flex-1"
                  min={-30}
                  max={0}
                  step={1}
                  value={guideDb}
                  onChange={(e) => setGuideDb(Number(e.target.value))}
                  aria-label="Level of the voice brought back"
                  disabled={!stems}
                />
                <span className="w-14 text-right font-mono text-xs tabular text-ink-300">{guideDb} dB</span>
              </div>
              <Button onClick={() => add('guide', { gainDb: guideDb })} disabled={!stems || prep.track === 'original'}>
                Add voice back
              </Button>
            </Group>
          </div>
        )}

        {edit.fixes.length > 0 && (
          <div className="flex flex-col gap-2 border-t border-white/[0.07] pt-3">
            <span className="text-xs font-medium text-ink-300">Fixes on parts of the song</span>
            <ul className="flex flex-col gap-1.5">
              {edit.fixes.map((fix) => {
                const problem = fixProblem(state, fix);
                return (
                  <li key={fix.id} className="flex items-center gap-2 rounded-lg bg-black/20 py-1 pl-2 pr-1 text-sm">
                    <span className="h-3 w-3 shrink-0 rounded-sm" style={{ background: FIX_COLORS[fix.kind] }} />
                    <button type="button" className="min-w-0 flex-1 truncate text-left text-ink-200 hover:text-ink-100" onClick={() => onSelectFix(fix)}>
                      <span className="font-mono text-xs tabular text-ink-400">{short(fix.start)}–{short(fix.end)}</span> {describeFix(fix)}
                      {problem && <span className="text-xs text-signal-amber"> · {problem}</span>}
                    </button>
                    <button
                      type="button"
                      onClick={() => remove(fix.id)}
                      aria-label={`Remove fix: ${describeFix(fix)}`}
                      title="Remove this fix"
                      className="grid h-7 w-7 place-items-center rounded text-ink-400 hover:bg-signal-red/15 hover:text-signal-red"
                    >
                      <CloseIcon width={14} height={14} />
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        )}
      </div>
    </Panel>
  );
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-2 rounded-xl border border-white/[0.08] bg-white/[0.03] p-3">
      <span className="text-sm font-medium text-ink-100">{title}</span>
      {children}
    </div>
  );
}
