import { useCallback, useEffect, useMemo, useState, type Dispatch, type ReactNode } from 'react';
import { CheckIcon, DownloadIcon, RedoIcon, ScissorsIcon, TrashIcon, UndoIcon } from '../components/icons';
import { PlayButton, TimeReadout } from '../components/Transport';
import { Button, Hint, Notice, Panel, Segmented, SliderField } from '../components/ui';
import { FIX_COLORS, PortionFixes, type CleanState } from '../components/PortionFixes';
import { Waveform } from '../components/Waveform';
import { useAbPlayer } from '../lib/audio/useAbPlayer';
import {
  deleteRange, deleteSegment, editedDuration, extendEnd, extendStart, isUnchanged, keepOnly, outputToSource,
  setEnd, setStart, sourceToOutput, splitAt, type EditDecision,
} from '../lib/dsp/edit';
import { formatTimecode } from '../lib/media/time';
import type { TrackReport } from '../lib/workers/dspProtocol';
import { DEFAULT_BASIC_OPTIONS } from '../lib/dsp/basicKaraoke';
import { newFixId } from '../lib/dsp/fixes';
import { analyseInWorker, basicKaraokeInWorker, toAudioBuffer } from '../lib/workers/dspClient';
import { renderPrepared, trackBasis, trackBuffer } from '../state/renderPrepared';
import type { AiKaraoke } from '../state/useAiKaraoke';
import type { Action, ProjectState, Range, Screen, TrackKey } from '../state/project';
import { usePeaks } from '../state/usePeaks';
import { useNudge } from '../components/NextStep';

interface Props {
  state: ProjectState;
  dispatch: Dispatch<Action>;
  go: (s: Screen) => void;
  ai: AiKaraoke;
}

/** Extra audio on each side of a re-processed part, so the model hears context. */
const CLEAN_MARGIN = 2;

type Version = 'before' | 'after';

const TRACK_COLOR: Record<TrackKey, string> = { karaoke: '#ff8a6a', original: '#c6cbd2', vocals: '#8ce8dc' };


/** Parts of [0, duration] that the edit removes, for drawing. */
function removedRanges(edit: EditDecision): Range[] {
  const out: Range[] = [];
  for (let i = 1; i < edit.segments.length; i += 1) {
    const a = edit.segments[i - 1]!;
    const b = edit.segments[i]!;
    if (b.start - a.end > 1e-3) out.push({ start: a.end, end: b.start });
  }
  return out;
}

function splitMarks(edit: EditDecision): number[] {
  const out: number[] = [];
  for (let i = 1; i < edit.segments.length; i += 1) {
    if (Math.abs(edit.segments[i]!.start - edit.segments[i - 1]!.end) <= 1e-3) out.push(edit.segments[i]!.start);
  }
  return out;
}

export function PrepareScreen({ state, dispatch, go, ai }: Props) {
  const nudge = useNudge();
  const { prep, stems } = state;
  const { edit } = prep;
  const buffer = trackBuffer(state, prep.track);
  const duration = buffer?.duration ?? state.source?.duration ?? 0;
  const peaks = usePeaks(buffer);

  const [rendered, setRendered] = useState<AudioBuffer | null>(null);
  const [limited, setLimited] = useState(false);
  const [report, setReport] = useState<TrackReport | null>(null);
  const [rendering, setRendering] = useState(false);
  const [selection, setSelection] = useState<Range | null>(null);
  const { player, time, playing, active } = useAbPlayer();
  /** The version the user picked; the player may lag while "after" is still rendering. */
  const [wanted, setWanted] = useState<Version>('after');
  const version = (player.hasTrack(wanted) ? wanted : active || 'before') as Version;

  const apply = useCallback(
    (next: EditDecision, coalesce?: string) => dispatch({ type: 'prep-edit', edit: next, coalesce, at: performance.now() }),
    [dispatch],
  );

  // Re-render the edited track (debounced) whenever the edit or the track changes.
  useEffect(() => {
    if (!buffer) return;
    let live = true;
    setRendering(true);
    const timer = setTimeout(async () => {
      try {
        const r = await renderPrepared(state, edit);
        if (!live || !r) return;
        setRendered(r.buffer);
        // Only worth flagging when the overshoot is audible (> 1 dB) or caused by a boost.
        const boosted = edit.gainDb > 0 || edit.fixes.some((f) => (f.kind === 'volume' && (f.gainDb ?? 0) > 0) || f.kind === 'guide');
        setLimited(r.limited && (boosted || r.peakBeforeLimit > 1.122));
        const rep = await analyseInWorker(r.buffer);
        if (live) setReport(rep);
      } catch {
        // A failed preview render leaves the previous preview in place.
      } finally {
        if (live) setRendering(false);
      }
    }, 180);
    return () => {
      live = false;
      clearTimeout(timer);
    };
    // `state` is read for the fix inputs; these are the parts that change the audio.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [buffer, edit, state.fixAudio, state.results]);

  useEffect(() => {
    player.setTracks({ before: buffer, after: rendered }, wanted);
    // `wanted` is applied by switchVersion; only re-sync when the audio changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [player, buffer, rendered]);

  // Playhead on the source timeline.
  const sourceTime = version === 'after' ? outputToSource(edit, time) : time;

  const seekSource = useCallback(
    (t: number) => {
      if (version === 'before') {
        player.seek(t);
        return;
      }
      let out = sourceToOutput(edit, t);
      if (out === null) {
        const next = edit.segments.find((s) => s.start >= t) ?? edit.segments[edit.segments.length - 1]!;
        out = sourceToOutput(edit, next.start) ?? 0;
      }
      player.seek(out);
    },
    [player, version, edit],
  );

  const switchVersion = (v: Version) => {
    setWanted(v);
    if (v === version) return;
    const at = v === 'before' ? outputToSource(edit, time) : sourceToOutput(edit, time) ?? edit.introSilence;
    player.setActive(v, at);
  };

  const clip = { start: edit.segments[0]?.start ?? 0, end: edit.segments[edit.segments.length - 1]?.end ?? duration };
  const removed = useMemo(() => removedRanges(edit), [edit]);
  const marks = useMemo(() => splitMarks(edit), [edit]);
  const finalLength = editedDuration(edit);
  const unchanged = isUnchanged(edit, duration);

  const actions = {
    removeSelection: () => selection && (apply(deleteRange(edit, selection.start, selection.end)), setSelection(null)),
    keepSelection: () => selection && (apply(keepOnly(edit, selection.start, selection.end)), setSelection(null)),
    split: () => apply(splitAt(edit, sourceTime)),
    // Plays the selected part as it sounds in the current Before/After mode,
    // so a fix can be heard right after applying it.
    playSelection: () => {
      if (!selection) return;
      if (version === 'after') {
        const a = sourceToOutput(edit, selection.start);
        const b = sourceToOutput(edit, selection.end);
        if (a !== null && b !== null && b > a) {
          player.play(a, b);
          return;
        }
      }
      setWanted('before');
      player.setActive('before', selection.start);
      player.play(selection.start, selection.end);
    },
  };

  /** The part whose range matches the selection exactly (after clicking a part). */
  const activePart =
    selection && edit.segments.length > 1
      ? edit.segments.findIndex((s) => Math.abs(s.start - selection.start) < 1e-3 && Math.abs(s.end - selection.end) < 1e-3)
      : -1;
  function selectPart(i: number) {
    const part = edit.segments[i];
    if (!part) return;
    setSelection({ start: part.start, end: part.end });
    seekSource(part.start);
  }

  const [clean, setClean] = useState<CleanState>({ busy: false, label: '', progress: null });
  const aiForClean = ai.status.step !== 'unavailable';

  // "Remove more voice here": run the separation again on just this part
  // (with a little context either side) and use the result for that part.
  async function removeMoreVoice(range: Range) {
    if (!buffer) return;
    const sr = buffer.sampleRate;
    const s0 = Math.max(0, range.start - CLEAN_MARGIN);
    const e0 = Math.min(buffer.duration, range.end + CLEAN_MARGIN);
    const a = Math.round(s0 * sr);
    const b = Math.round(e0 * sr);
    const part = toAudioBuffer(
      Array.from({ length: buffer.numberOfChannels }, (_, c) => buffer.getChannelData(c).slice(a, b)),
      sr,
    );
    setClean({ busy: true, label: aiForClean ? 'Loading the AI…' : 'Processing…', progress: null });
    try {
      let cleaned: AudioBuffer | null;
      if (aiForClean) {
        const res = await ai.run(part);
        cleaned = res?.instrumental ?? null;
      } else {
        cleaned = (await basicKaraokeInWorker(part, DEFAULT_BASIC_OPTIONS)).instrumental;
      }
      if (!cleaned) {
        setClean({ busy: false, label: '', progress: null });
        return;
      }
      const from = Math.round((range.start - s0) * sr);
      const to = from + Math.round((range.end - range.start) * sr);
      const channels = Array.from({ length: cleaned.numberOfChannels }, (_, c) => cleaned!.getChannelData(c).slice(from, to));
      const id = newFixId();
      dispatch({ type: 'fix-audio', id, channels });
      dispatch({ type: 'prep-add-fix', fix: { id, kind: 'clean', start: range.start, end: range.end, basis: trackBasis(state) } });
    } finally {
      setClean({ busy: false, label: '', progress: null });
    }
  }

  // Mirror the AI progress while a part is being cleaned.
  useEffect(() => {
    if (!clean.busy) return;
    const st = ai.status;
    if (st.step === 'downloading') setClean({ busy: true, label: 'Downloading the AI model…', progress: st.total ? st.loaded / st.total : null });
    else if (st.step === 'testing') setClean({ busy: true, label: st.detail, progress: null });
    else if (st.step === 'processing') setClean({ busy: true, label: 'Removing more voice from this part…', progress: st.total ? st.done / st.total : null });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ai.status]);

  // Keyboard shortcuts.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        dispatch({ type: e.shiftKey ? 'prep-redo' : 'prep-undo' });
      } else if (mod && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        dispatch({ type: 'prep-redo' });
      } else if (!mod && e.code === 'Space' && tag !== 'BUTTON') {
        e.preventDefault();
        player.toggle();
      } else if (!mod && (e.key === 'Delete' || e.key === 'Backspace') && selection) {
        e.preventDefault();
        actions.removeSelection();
      } else if (!mod && e.key.toLowerCase() === 's') {
        actions.split();
      } else if (e.key === 'Escape') setSelection(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  if (!buffer) {
    return (
      <div className="mx-auto w-full max-w-3xl p-4 sm:p-8">
        <Notice>{state.audio.status === 'decoding' ? 'Getting your song ready…' : 'This file has no audio to prepare.'}</Notice>
      </div>
    );
  }

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-4 p-3 sm:p-5">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="font-mono text-xs uppercase tracking-[0.2em] text-ember-400">Prepare for competition</p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight text-ink-100">Get your track performance-ready</h1>
          <p className="mt-1 text-sm text-ink-400">
            Nothing changes your file. Every change can be heard first and undone. Your original stays untouched.
          </p>
        </div>
        <div className="flex items-center gap-1">
          <IconBtn label="Undo (Ctrl+Z)" onClick={() => dispatch({ type: 'prep-undo' })} disabled={prep.past.length === 0}><UndoIcon /></IconBtn>
          <IconBtn label="Redo (Ctrl+Shift+Z)" onClick={() => dispatch({ type: 'prep-redo' })} disabled={prep.future.length === 0}><RedoIcon /></IconBtn>
          <Button variant="ghost" onClick={() => dispatch({ type: 'prep-reset' })} disabled={unchanged}>Start over</Button>
        </div>
      </header>

      <div className="flex flex-wrap items-center gap-3">
        <span className="flex items-center gap-1 text-sm text-ink-300">
          Track <Hint text="Which version of the song you are preparing. Your trims and fades apply to whichever you pick." />
        </span>
        <div className="w-full max-w-md">
          <Segmented<TrackKey>
            label="Track to prepare"
            value={prep.track}
            onChange={(track) => dispatch({ type: 'prep-track', track })}
            options={[
              { value: 'karaoke', label: stems ? `Karaoke (${stems.method === 'ai' ? 'AI' : 'Basic'})` : 'Karaoke', disabled: !stems },
              { value: 'original', label: 'Original' },
              { value: 'vocals', label: 'Vocals', disabled: !stems },
            ]}
          />
        </div>
        {!stems && (
          <button type="button" className="text-sm text-ember-300 underline underline-offset-2" onClick={() => go('karaoke')}>
            Make the karaoke version first
          </button>
        )}
      </div>

      <Panel>
        <div className="flex flex-wrap items-center gap-3 border-b border-ink-700/70 p-3">
          <PlayButton playing={playing} onClick={() => player.toggle()} />
          <div className="w-56">
            <Segmented<Version>
              label="Hear before or after your changes"
              value={version}
              onChange={switchVersion}
              options={[{ value: 'before', label: 'Before' }, { value: 'after', label: 'After' }]}
            />
          </div>
          <TimeReadout time={time} duration={version === 'after' ? rendered?.duration ?? finalLength : duration} />
          <span className="ml-auto text-xs text-ink-400">
            {rendering ? 'Updating preview…' : `Final length ${formatTimecode(finalLength)}${unchanged ? '' : ` (was ${formatTimecode(duration)})`}`}
          </span>
        </div>
        <div className="p-3">
          <Waveform
            peaks={peaks}
            duration={duration}
            currentTime={sourceTime}
            clip={clip}
            selection={selection}
            removed={removed}
            marks={marks}
            color={TRACK_COLOR[prep.track]}
            onSeek={seekSource}
            onSelect={setSelection}
            onClipChange={(c) => {
              if (Math.abs(c.start - clip.start) > 1e-6) apply(extendStart(edit, c.start), 'start');
              else if (Math.abs(c.end - clip.end) > 1e-6) apply(extendEnd(edit, c.end, duration), 'end');
            }}
            height={150}
            bands={edit.fixes.map((f) => ({ start: f.start, end: f.end, color: FIX_COLORS[f.kind] }))}
            parts={edit.segments}
            activePart={activePart}
            onPartClick={(i) => selectPart(i)}
            label="Song timeline. Click to jump, drag across to select, drag the teal start and end markers to cut the beginning or end."
          />
          <p className="mt-2 text-xs text-ink-400">
            Drag the <span className="text-tide-300">teal markers</span> to cut the beginning or end. Drag across the waveform to select a part.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 border-t border-ink-700/70 p-3">
          <Button onClick={() => apply(setStart(edit, sourceTime))} title="Remove everything before the playhead">Start here</Button>
          <Button onClick={() => apply(setEnd(edit, sourceTime))} title="Remove everything after the playhead">End here</Button>
          <Button onClick={actions.split} title="Split into two parts at the playhead (S)"><ScissorsIcon /> Split here</Button>
          <span className="mx-1 hidden h-6 w-px bg-ink-700 sm:block" />
          <Button onClick={actions.playSelection} disabled={!selection} title="Play only the selected part">Play selection</Button>
          <Button variant={selection ? 'danger' : 'subtle'} onClick={actions.removeSelection} disabled={!selection} title="Delete the selected part (Delete)">
            <TrashIcon /> Remove selection
          </Button>
          <Button onClick={actions.keepSelection} disabled={!selection} title="Keep only the selected part">Keep only selection</Button>
          {selection && (
            <span className="text-xs text-ink-400">
              Selected <span className="font-mono tabular text-ember-300">{formatTimecode(selection.start)}–{formatTimecode(selection.end)}</span>
            </span>
          )}
        </div>
        {edit.segments.length > 1 && (
          <div className="flex flex-col gap-2 border-t border-ink-700/70 p-3">
            <p className="text-xs text-ink-400">
              Your song is in {edit.segments.length} parts. Tap a part (here or its coloured strip on the waveform) to select it — then play, remove or fix just that part.
            </p>
            <div className="flex flex-wrap gap-2">
            {edit.segments.map((s, i) => (
              <span
                key={`${s.start}-${s.end}`}
                className={`flex items-center gap-2 rounded-md py-1 pl-2.5 pr-1 text-xs ${
                  i === activePart ? 'bg-ember-500/15 text-ink-100 ring-1 ring-ember-400' : 'bg-ink-800 text-ink-200'
                }`}
              >
                <span className="h-2.5 w-2.5 rounded-sm" style={{ background: i % 2 ? '#b794f6' : '#4fd1c5' }} />
                <button type="button" className="hover:text-ink-100" onClick={() => selectPart(i)} aria-pressed={i === activePart}>
                  Part {i + 1} · <span className="font-mono tabular">{formatTimecode(s.start)}–{formatTimecode(s.end)}</span>
                </button>
                <button
                  type="button"
                  aria-label={`Remove part ${i + 1}`}
                  title="Remove this part"
                  onClick={() => apply(deleteSegment(edit, i))}
                  className="grid h-6 w-6 place-items-center rounded text-ink-400 hover:bg-signal-red/15 hover:text-signal-red"
                >
                  <TrashIcon width={13} height={13} />
                </button>
              </span>
            ))}
            </div>
          </div>
        )}
      </Panel>

      <PortionFixes
        state={state}
        edit={edit}
        selection={selection}
        apply={(e) => apply(e)}
        onRemoveMoreVoice={(r) => void removeMoreVoice(r)}
        cleanState={clean}
        aiForClean={aiForClean}
        onSelectFix={(f) => {
          setSelection({ start: f.start, end: f.end });
          seekSource(f.start);
        }}
      />

      <div className="grid gap-4 lg:grid-cols-2">
        <Panel title="Sound">
          <div className="flex flex-col gap-5 p-4">
            <SliderField
              label="Volume"
              hint="Make the whole track louder or quieter. If it gets too loud, it is automatically held back to avoid distortion."
              value={edit.gainDb}
              min={-12}
              max={12}
              step={0.5}
              format={(v) => (v === 0 ? 'No change' : `${v > 0 ? '+' : ''}${v} dB`)}
              onChange={(gainDb) => apply({ ...edit, gainDb }, 'gain')}
            />
            <label className="flex items-start gap-3 text-sm text-ink-200">
              <input type="checkbox" className="mt-1 accent-ember-500" checked={edit.normalize} onChange={(e) => apply({ ...edit, normalize: e.target.checked })} />
              <span>
                Make it as loud as possible without distortion
                <span className="block text-xs text-ink-400">Normalize: raises the volume so the loudest moment sits just below the maximum.</span>
              </span>
            </label>
            <SliderField
              label="Fade in"
              hint="Start the music gently from silence instead of suddenly."
              value={edit.fadeIn}
              min={0}
              max={10}
              step={0.5}
              format={(v) => (v === 0 ? 'Off' : `${v} s`)}
              onChange={(fadeIn) => apply({ ...edit, fadeIn }, 'fadeIn')}
            />
            <SliderField
              label="Fade out"
              hint="End the music smoothly. Useful when you cut the song short."
              value={edit.fadeOut}
              min={0}
              max={15}
              step={0.5}
              format={(v) => (v === 0 ? 'Off' : `${v} s`)}
              onChange={(fadeOut) => apply({ ...edit, fadeOut }, 'fadeOut')}
            />
            <SliderField
              label="Silence before the music"
              hint="Some competitions ask for a few seconds of silence at the start so you can get ready after the track is started."
              value={edit.introSilence}
              min={0}
              max={10}
              step={0.5}
              format={(v) => (v === 0 ? 'None' : `${v} s`)}
              onChange={(introSilence) => apply({ ...edit, introSilence }, 'intro')}
            />
          </div>
        </Panel>

        <ChecksPanel edit={edit} report={report} limited={limited} rendering={rendering} apply={apply} />
      </div>

      <button
        type="button"
        onClick={() => go('export')}
        className={`flex items-center justify-center gap-3 rounded-xl bg-ember-500 px-5 py-4 text-lg font-semibold text-ink-950 transition-colors hover:bg-ember-400 ${nudge('prepared-download')}`}
      >
        <DownloadIcon width={22} height={22} /> Download my {prep.track === 'karaoke' ? 'karaoke' : 'track'}
      </button>
    </div>
  );
}

function IconBtn({ label, onClick, disabled, children }: { label: string; onClick: () => void; disabled?: boolean; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      disabled={disabled}
      className="grid h-9 w-9 place-items-center rounded-md text-ink-200 hover:bg-ink-750 disabled:text-ink-600 disabled:hover:bg-transparent"
    >
      {children}
    </button>
  );
}

interface Check {
  id: string;
  text: string;
  fix?: { label: string; edit: EditDecision };
}

/** Suggestions only — nothing is applied until the user clicks a fix. */
function ChecksPanel({
  edit, report, limited, rendering, apply,
}: {
  edit: EditDecision;
  report: TrackReport | null;
  limited: boolean;
  rendering: boolean;
  apply: (e: EditDecision) => void;
}) {
  const checks: Check[] = [];
  const silent = report !== null && report.peak < 0.0005;
  if (report && silent) {
    checks.push({ id: 'silent', text: 'This track is silent. Check that you picked the right track above.' });
  } else if (report) {
    const first = edit.segments[0]!;
    const last = edit.segments[edit.segments.length - 1]!;
    // Intro silence and the quiet parts of fades are intentional, not accidental.
    const accidentalLead = Math.max(0, report.leadingSilence - edit.introSilence - edit.fadeIn);
    const accidentalTrail = Math.max(0, report.trailingSilence - edit.fadeOut);
    if (accidentalLead > 0.75) {
      checks.push({
        id: 'lead',
        text: `There are ${accidentalLead.toFixed(1)} s of silence before the music starts.`,
        fix: { label: 'Cut the silence', edit: setStart(edit, first.start + accidentalLead - 0.1) },
      });
    }
    if (accidentalTrail > 1) {
      checks.push({
        id: 'trail',
        text: `The track ends with ${accidentalTrail.toFixed(1)} s of silence.`,
        fix: { label: 'Cut the silence', edit: setEnd(edit, last.end - accidentalTrail + 0.3) },
      });
    }
    if (report.endsAbruptly && edit.fadeOut < 1) {
      checks.push({
        id: 'abrupt',
        text: 'The music stops suddenly at the end.',
        fix: { label: 'Add a 3-second fade-out', edit: { ...edit, fadeOut: 3 } },
      });
    }
    for (const gap of report.gaps) {
      const a = outputToSource(edit, gap.start + 0.15);
      const b = outputToSource(edit, gap.end - 0.15);
      checks.push({
        id: `gap-${gap.start}`,
        text: `A ${(gap.end - gap.start).toFixed(1)} s silent gap at ${formatTimecode(gap.start).slice(0, 5)}.`,
        fix: b > a ? { label: 'Remove the gap', edit: deleteRange(edit, a, b) } : undefined,
      });
    }
    if (limited) {
      checks.push({
        id: 'loud',
        text:
          edit.gainDb > 0
            ? 'The volume is set too high, so it was held back to avoid distortion.'
            : 'Parts of the track go above the maximum level, so it was turned down to avoid distortion.',
        fix: { label: 'Use the safe maximum instead', edit: { ...edit, gainDb: 0, normalize: true } },
      });
    }
  }

  return (
    <Panel title="Competition check" actions={rendering ? <span className="text-xs text-ink-400">Checking…</span> : undefined}>
      <div className="flex flex-col gap-3 p-4">
        {!report ? (
          <p className="text-sm text-ink-400">Listening to your track…</p>
        ) : checks.length === 0 ? (
          <p className="flex items-start gap-2 text-sm text-tide-300">
            <CheckIcon className="mt-0.5 shrink-0" />
            Looks ready: no accidental silence at the start or end, no gaps, a clean ending and no distortion.
          </p>
        ) : (
          <ul className="flex flex-col gap-2">
            {checks.map((c) => (
              <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-signal-amber/30 bg-signal-amber/5 px-3 py-2 text-sm text-ink-200">
                <span>{c.text}</span>
                {c.fix && (
                  <Button onClick={() => apply(c.fix!.edit)} className="shrink-0">
                    {c.fix.label}
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
        <p className="text-xs text-ink-500">Suggestions are never applied automatically. Use “After” to hear a fix, and Undo to take it back.</p>
      </div>
    </Panel>
  );
}
