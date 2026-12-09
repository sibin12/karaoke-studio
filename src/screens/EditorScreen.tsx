import { useEffect, useState, type Dispatch } from 'react';
import {
  LoopIcon,
  MuteIcon,
  PauseIcon,
  PlayIcon,
  ScissorsIcon,
  SkipBackIcon,
  SkipFwdIcon,
  VolumeIcon,
  WaveIcon,
} from '../components/icons';
import { Button, Notice, Panel, ProgressBar, inputClass, sliderFill } from '../components/ui';
import { Waveform } from '../components/Waveform';
import { videoExportArgs } from '../lib/ffmpeg/commands';
import { FfmpegCancelledError, cancelFfmpeg, runFfmpeg } from '../lib/ffmpeg/ffmpegClient';
import { baseName } from '../lib/media/filename';
import { formatBytes } from '../lib/media/formats';
import { formatTimecode, parseTimecode } from '../lib/media/time';
import type { Action, ProjectState, Source } from '../state/project';
import type { Playback } from '../state/usePlayback';
import type { ImportResult } from '../state/useProject';

interface Props {
  state: ProjectState;
  dispatch: Dispatch<Action>;
  playback: Playback;
  onFile: (file: File) => Promise<ImportResult>;
}

export function EditorScreen({ state, dispatch, playback, onFile }: Props) {
  const source = state.source!;
  const { clip, selection, audio } = state;
  const { currentTime, toggle, seek } = playback;

  // Keyboard: Space play/pause, I/O set in/out, Enter trims to selection.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.code === 'Space') {
        e.preventDefault();
        toggle();
      } else if (e.key === 'i' || e.key === 'I') dispatch({ type: 'set-in', time: currentTime });
      else if (e.key === 'o' || e.key === 'O') dispatch({ type: 'set-out', time: currentTime });
      else if (e.key === 'Enter' && selection) dispatch({ type: 'trim-to-selection' });
      else if (e.key === 'Escape') dispatch({ type: 'select', selection: null });
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [toggle, dispatch, currentTime, selection]);

  const peaks = audio.status === 'ready' ? audio.peaks : null;

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 p-3 sm:p-4">
      <div className="grid gap-3 lg:min-h-0 lg:flex-1 lg:grid-cols-[minmax(0,1fr)_320px]">
        <Preview source={source} playback={playback} onFile={onFile} hasAudio={audio.status !== 'no-audio'} />
        <Inspector state={state} dispatch={dispatch} currentTime={currentTime} />
      </div>

      <Panel className="shrink-0">
        <Transport playback={playback} duration={source.duration} clip={clip} />
        <div className="grid grid-cols-[44px_minmax(0,1fr)] gap-x-2 gap-y-1.5 p-3 pt-2">
          {source.format.kind === 'video' && (
            <>
              <LaneLabel>V1</LaneLabel>
              <div className="relative h-7 rounded bg-black/20">
                <div
                  className="absolute inset-y-0 rounded border border-tide-400/50 bg-tide-500/20"
                  style={{
                    left: `${(clip.start / Math.max(source.duration, 1e-6)) * 100}%`,
                    width: `${((clip.end - clip.start) / Math.max(source.duration, 1e-6)) * 100}%`,
                  }}
                >
                  <span className="block truncate px-2 py-1 text-[11px] text-tide-300">{source.file.name}</span>
                </div>
              </div>
            </>
          )}
          <LaneLabel>A1</LaneLabel>
          <div className="relative">
            <Waveform
              peaks={peaks}
              duration={source.duration}
              currentTime={currentTime}
              clip={clip}
              selection={selection}
              onSeek={seek}
              onSelect={(sel) => dispatch({ type: 'select', selection: sel })}
              onClipChange={(c) => dispatch({ type: 'set-clip', clip: c })}
            />
            <AudioStatusOverlay state={state} />
          </div>
        </div>
      </Panel>
    </div>
  );
}

function LaneLabel({ children }: { children: string }) {
  return (
    <div className="flex items-start justify-center pt-1.5 font-mono text-[11px] font-semibold text-ink-400">{children}</div>
  );
}

function AudioStatusOverlay({ state }: { state: ProjectState }) {
  const { audio } = state;
  let body: React.ReactNode = null;
  if (audio.status === 'decoding') {
    body = (
      <div className="w-64 space-y-2 text-center">
        <p className="text-sm text-ink-200">{audio.message}</p>
        <ProgressBar value={audio.progress} />
      </div>
    );
  } else if (audio.status === 'ready' && !audio.peaks) {
    body = <p className="text-sm text-ink-300">Drawing waveform…</p>;
  } else if (audio.status === 'no-audio') {
    body = <p className="text-sm text-ink-300">This video has no audio track.</p>;
  } else if (audio.status === 'error') {
    body = <p className="max-w-lg px-4 text-center text-sm text-signal-red">Audio unavailable: {audio.message}</p>;
  }
  if (!body) return null;
  return (
    <div className="pointer-events-none absolute inset-0 top-[18px] grid place-items-center rounded-lg bg-white/[0.03]">{body}</div>
  );
}

function Preview({
  source,
  playback,
  onFile,
  hasAudio,
}: {
  source: Source;
  playback: Playback;
  onFile: (f: File) => Promise<ImportResult>;
  hasAudio: boolean;
}) {
  if (source.format.kind === 'audio') {
    return (
      <Panel className="relative min-h-56 overflow-hidden">
        <audio ref={playback.ref} src={source.url} preload="auto" className="hidden" />
        <div className="flex flex-1 flex-col items-center justify-center gap-3 bg-[radial-gradient(ellipse_at_center,rgba(255,107,74,0.12),transparent_65%)] p-6 text-center">
          <div className={`grid h-20 w-20 place-items-center rounded-2xl bg-white/[0.07] text-ember-400 ${playback.playing ? 'animate-pulse' : ''}`}>
            <WaveIcon width={36} height={36} />
          </div>
          <p className="max-w-md truncate text-lg font-medium text-ink-100">{baseName(source.file.name)}</p>
          <p className="font-mono text-xs text-ink-400">
            {source.format.label} · {formatTimecode(source.duration)} · {formatBytes(source.file.size)}
          </p>
        </div>
      </Panel>
    );
  }

  if (!source.playable) return <UnplayableVideo source={source} onFile={onFile} hasAudio={hasAudio} />;

  return (
    <Panel className="min-h-56 overflow-hidden">
      <div className="relative flex min-h-0 flex-1 items-center justify-center bg-black">
        <video
          ref={playback.ref}
          src={source.url}
          preload="auto"
          playsInline
          onClick={playback.toggle}
          className="max-h-[52vh] w-full object-contain lg:max-h-full"
        />
      </div>
    </Panel>
  );
}

function UnplayableVideo({ source, onFile, hasAudio }: { source: Source; onFile: (f: File) => Promise<ImportResult>; hasAudio: boolean }) {
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function convert() {
    setError(null);
    setProgress(0);
    try {
      const out = 'preview.mp4';
      const data = await runFfmpeg({
        files: [source.file],
        output: out,
        duration: source.duration,
        onProgress: setProgress,
        args: ([input]) =>
          videoExportArgs({
            input: input!, output: out, container: 'mp4', mode: 'encode', range: null,
            height: null, audio: 'original', audioBitrateKbps: 192, hasAudio,
          }),
      });
      const file = new File([data as BlobPart], `${baseName(source.file.name)}.mp4`, { type: 'video/mp4' });
      setProgress(null);
      const res = await onFile(file);
      if (res.error) setError(res.error);
    } catch (err) {
      setProgress(null);
      if (!(err instanceof FfmpegCancelledError)) setError((err as Error).message);
    }
  }

  return (
    <Panel className="min-h-56">
      <div className="flex flex-1 flex-col items-center justify-center gap-4 p-6 text-center">
        <p className="max-w-md text-ink-200">
          Your browser can’t play <span className="font-medium text-ink-100">{source.file.name}</span> (often an HEVC
          or ProRes MOV). You can still extract its audio, or convert it to H.264 MP4 in the browser to preview and edit it.
        </p>
        {progress === null ? (
          <Button variant="primary" onClick={convert}>Convert to MP4 for preview</Button>
        ) : (
          <div className="w-72 space-y-2">
            <ProgressBar value={progress} />
            <div className="flex items-center justify-between text-xs text-ink-400">
              <span className="tabular">Converting… {Math.round(progress * 100)}%</span>
              <button type="button" className="text-ink-300 underline" onClick={cancelFfmpeg}>Cancel</button>
            </div>
          </div>
        )}
        {error && <Notice tone="error">{error}</Notice>}
      </div>
    </Panel>
  );
}

function Transport({ playback, duration, clip }: { playback: Playback; duration: number; clip: { start: number; end: number } }) {
  const { playing, toggle, seek, currentTime, loop, setLoop, volume, setVolume, muted, setMuted, element } = playback;
  const disabled = !element;
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-white/[0.07] px-3 py-2">
      <div className="flex items-center gap-1">
        <IconButton label="Go to in point" onClick={() => seek(clip.start)} disabled={disabled}><SkipBackIcon /></IconButton>
        <button
          type="button"
          onClick={toggle}
          disabled={disabled}
          aria-label={playing ? 'Pause' : 'Play'}
          className="bg-accent grid h-9 w-9 place-items-center rounded-full text-white shadow-[var(--shadow-glow)] transition duration-200 hover:brightness-110 disabled:bg-none disabled:bg-white/[0.08] disabled:text-ink-400 disabled:shadow-none"
        >
          {playing ? <PauseIcon /> : <PlayIcon />}
        </button>
        <IconButton label="Go to out point" onClick={() => seek(clip.end)} disabled={disabled}><SkipFwdIcon /></IconButton>
        <IconButton label={loop ? 'Loop on' : 'Loop off'} pressed={loop} onClick={() => setLoop(!loop)} disabled={disabled}><LoopIcon /></IconButton>
      </div>

      <div className="font-mono text-sm tabular">
        <span className="text-ink-100">{formatTimecode(currentTime)}</span>
        <span className="text-ink-500"> / {formatTimecode(duration)}</span>
      </div>

      <div className="ml-auto flex items-center gap-2">
        <IconButton label={muted ? 'Unmute' : 'Mute'} pressed={muted} onClick={() => setMuted(!muted)} disabled={disabled}>
          {muted ? <MuteIcon /> : <VolumeIcon />}
        </IconButton>
        <input
          type="range"
          className="slider w-24"
          min={0}
          max={1}
          step={0.01}
          value={muted ? 0 : volume}
          style={sliderFill(muted ? 0 : volume, 0, 1)}
          onChange={(e) => {
            setVolume(Number(e.target.value));
            if (muted) setMuted(false);
          }}
          aria-label="Preview volume"
          disabled={disabled}
        />
      </div>
    </div>
  );
}

function IconButton({
  label,
  onClick,
  children,
  disabled,
  pressed,
}: {
  label: string;
  onClick: () => void;
  children: React.ReactNode;
  disabled?: boolean;
  pressed?: boolean;
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={pressed}
      onClick={onClick}
      disabled={disabled}
      className={`grid h-8 w-8 place-items-center rounded-lg transition-colors disabled:text-ink-600 ${
        pressed ? 'bg-ember-500/15 text-ember-400' : 'text-ink-300 hover:bg-white/[0.07] hover:text-ink-100'
      }`}
    >
      {children}
    </button>
  );
}

function TimeInput({ label, value, onCommit }: { label: string; value: number; onCommit: (t: number) => void }) {
  const [text, setText] = useState(formatTimecode(value));
  const [invalid, setInvalid] = useState(false);
  useEffect(() => {
    setText(formatTimecode(value));
    setInvalid(false);
  }, [value]);
  const commit = () => {
    const t = parseTimecode(text);
    if (t === null) {
      setInvalid(true);
      return;
    }
    onCommit(t);
  };
  return (
    <label className="flex flex-col gap-1">
      <span className="text-[11px] font-medium uppercase tracking-wider text-ink-400">{label}</span>
      <input
        className={`${inputClass} font-mono tabular ${invalid ? 'border-signal-red' : ''}`}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => e.key === 'Enter' && commit()}
        aria-invalid={invalid}
      />
    </label>
  );
}

function Inspector({ state, dispatch, currentTime }: { state: ProjectState; dispatch: Dispatch<Action>; currentTime: number }) {
  const source = state.source!;
  const { clip, selection } = state;
  const trimmed = clip.start > 0.001 || clip.end < source.duration - 0.001;
  return (
    <Panel title="Clip" className="overflow-y-auto">
      <div className="flex flex-col gap-4 p-3">
        <div className="grid grid-cols-2 gap-2">
          <TimeInput label="In" value={clip.start} onCommit={(t) => dispatch({ type: 'set-clip', clip: { start: t, end: clip.end } })} />
          <TimeInput label="Out" value={clip.end} onCommit={(t) => dispatch({ type: 'set-clip', clip: { start: clip.start, end: t } })} />
        </div>
        <div className="flex items-center justify-between rounded-lg bg-black/20 px-3 py-2 text-sm">
          <span className="text-ink-400">Length</span>
          <span className="font-mono tabular text-ink-100">{formatTimecode(clip.end - clip.start)}</span>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <Button onClick={() => dispatch({ type: 'set-in', time: currentTime })} title="Shortcut: I">Set in <Kbd>I</Kbd></Button>
          <Button onClick={() => dispatch({ type: 'set-out', time: currentTime })} title="Shortcut: O">Set out <Kbd>O</Kbd></Button>
          <Button
            className="col-span-2"
            variant={selection ? 'primary' : 'subtle'}
            disabled={!selection}
            onClick={() => dispatch({ type: 'trim-to-selection' })}
            title="Shortcut: Enter"
          >
            <ScissorsIcon /> Trim to selection
          </Button>
          <Button className="col-span-2" variant="ghost" disabled={!trimmed && !selection} onClick={() => dispatch({ type: 'reset-clip' })}>
            Reset trim
          </Button>
        </div>

        {selection ? (
          <p className="text-xs text-ink-400">
            Selected <span className="font-mono tabular text-ember-300">{formatTimecode(selection.start)} → {formatTimecode(selection.end)}</span>.
            Press Enter to keep only this part.
          </p>
        ) : (
          <p className="text-xs leading-relaxed text-ink-400">
            Drag across the waveform to select, or drag the teal markers to move the in and out points. Space plays the clip.
          </p>
        )}

        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5 border-t border-white/[0.07] pt-3 text-xs">
          <dt className="text-ink-400">File</dt>
          <dd className="truncate text-ink-200" title={source.file.name}>{source.file.name}</dd>
          <dt className="text-ink-400">Format</dt>
          <dd className="text-ink-200">{source.format.label} · {formatBytes(source.file.size)}</dd>
          {source.format.kind === 'video' && source.width > 0 && (
            <>
              <dt className="text-ink-400">Frame</dt>
              <dd className="text-ink-200">{source.width}×{source.height}</dd>
            </>
          )}
          <dt className="text-ink-400">Audio</dt>
          <dd className="text-ink-200">
            {state.audio.status === 'ready'
              ? `${state.audio.buffer.numberOfChannels === 1 ? 'Mono' : 'Stereo'} · ${state.audio.buffer.sampleRate / 1000} kHz${state.audio.via === 'ffmpeg' ? ' (via FFmpeg)' : ''}`
              : state.audio.status === 'no-audio'
                ? 'None'
                : state.audio.status === 'decoding'
                  ? 'Decoding…'
                  : state.audio.status === 'error'
                    ? 'Unavailable'
                    : '—'}
          </dd>
        </dl>
      </div>
    </Panel>
  );
}

function Kbd({ children }: { children: string }) {
  return <kbd className="rounded border border-white/[0.1] px-1 font-mono text-[10px] text-ink-400">{children}</kbd>;
}
