import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { CheckIcon, DownloadIcon } from '../components/icons';
import { useNudge } from '../components/NextStep';
import { Button, Field, Hint, Notice, PageHeading, Panel, ProgressBar, Segmented, inputClass } from '../components/ui';
import { isUnchanged, editedDuration } from '../lib/dsp/edit';
import {
  transcodeAudioArgs, videoExportArgs, type AudioFormat, type VideoAudioSource, type VideoContainer, type VideoMode,
} from '../lib/ffmpeg/commands';
import { FfmpegCancelledError, FfmpegError, cancelFfmpeg, getFfmpegState, runFfmpeg } from '../lib/ffmpeg/ffmpegClient';
import { downloadBlob } from '../lib/download';
import { baseName, withExtension } from '../lib/media/filename';
import { formatBytes } from '../lib/media/formats';
import { formatTimecode } from '../lib/media/time';
import { wavInWorker } from '../lib/workers/dspClient';
import type { ProjectState } from '../state/project';
import { renderPrepared, trackBuffer } from '../state/renderPrepared';

type Kind = 'audio' | 'video';
type AudioChoice = 'prepared' | 'karaoke' | 'original' | 'vocals';

interface Result {
  blob: Blob;
  url: string;
  filename: string;
  kind: Kind;
}

type Job =
  | { status: 'idle' }
  | { status: 'running'; label: string; progress: number | null; ffmpeg: boolean }
  | { status: 'done'; result: Result }
  | { status: 'error'; message: string; log?: string };

const MIME: Record<string, string> = {
  wav: 'audio/wav', mp3: 'audio/mpeg', flac: 'audio/flac', m4a: 'audio/mp4', mp4: 'video/mp4', webm: 'video/webm',
};
const RESOLUTIONS = [2160, 1440, 1080, 720, 480, 360];

const FORMATS: { value: AudioFormat; title: string; tag?: string; text: string }[] = [
  { value: 'wav', title: 'WAV', tag: 'Best for competitions', text: 'Uncompressed — exactly what you hear, nothing removed. Large files (about 10 MB per minute).' },
  { value: 'mp3', title: 'MP3', text: 'Compressed — some detail is removed to make the file smaller (about 2.4 MB per minute at 320 kbps). Plays everywhere.' },
  { value: 'flac', title: 'FLAC', text: 'Lossless compressed — same quality as WAV at about half the size. Not every player supports it.' },
  { value: 'm4a', title: 'M4A (AAC)', text: 'Compressed, like MP3. Works well on iPhone and Apple devices.' },
];

export function ExportScreen({
  state,
  onDownloaded,
  initialFormat,
}: {
  state: ProjectState;
  onDownloaded?: (filename: string) => void;
  /** Format to start with (e.g. MP3 when the user asked for a smaller file). */
  initialFormat?: AudioFormat;
}) {
  const nudge = useNudge();
  const source = state.source!;
  const { stems, prep } = state;
  const isVideo = source.format.kind === 'video';
  const hasAudio = state.audio.status !== 'no-audio';
  const prepared = !isUnchanged(prep.edit, trackBuffer(state, prep.track)?.duration ?? source.duration);

  const [kind, setKind] = useState<Kind>('audio');
  const [choice, setChoice] = useState<AudioChoice>(prepared ? 'prepared' : stems ? 'karaoke' : 'original');
  const [format, setFormat] = useState<AudioFormat>(initialFormat ?? 'wav');
  const [bitDepth, setBitDepth] = useState<16 | 24>(16);
  const [bitrate, setBitrate] = useState(320);
  const [container, setContainer] = useState<VideoContainer>('mp4');
  const [mode, setMode] = useState<VideoMode>('encode');
  const [height, setHeight] = useState<number | null>(null);
  const [videoAudio, setVideoAudio] = useState<VideoAudioSource>(stems ? 'replacement' : 'original');
  const [videoBitrate, setVideoBitrate] = useState(192);
  /** null = follow the track choice automatically; a string = the user typed a name. */
  const [customName, setCustomName] = useState<string | null>(null);
  const [job, setJob] = useState<Job>({ status: 'idle' });
  const resultUrl = useRef<string | null>(null);

  useEffect(() => () => {
    if (resultUrl.current) URL.revokeObjectURL(resultUrl.current);
  }, []);

  const trimmed = state.clip.start > 0.001 || state.clip.end < source.duration - 0.001;
  const videoRange = trimmed ? state.clip : null;
  const videoSeconds = videoRange ? videoRange.end - videoRange.start : source.duration;
  const ext = kind === 'audio' ? format : container;
  const base = baseName(source.file.name);
  const kar = stems?.method === 'basic' ? 'karaoke, basic' : 'karaoke';
  const suggested =
    kind === 'video'
      ? `${base}${videoAudio === 'replacement' ? ` (${kar})` : ''}`
      : choice === 'original' ? base
        : choice === 'vocals' ? `${base} (vocals)`
          : choice === 'prepared' ? `${base} (${prep.track === 'karaoke' ? kar : prep.track === 'vocals' ? 'vocals' : 'edit'}, competition)`
            : `${base} (${kar})`;
  const usesKaraoke =
    (kind === 'audio' && (choice === 'karaoke' || (choice === 'prepared' && prep.track === 'karaoke'))) ||
    (kind === 'video' && videoAudio === 'replacement');
  const name = customName ?? suggested;
  const filename = withExtension(name, ext);
  const resolutions = useMemo(() => RESOLUTIONS.filter((h) => h < source.height), [source.height]);

  const audioSeconds = choice === 'prepared' ? editedDuration(prep.edit) : trackBuffer(state, choice === 'karaoke' ? 'karaoke' : choice)?.duration ?? 0;
  const estBytes =
    format === 'wav' ? audioSeconds * 44100 * 2 * (bitDepth / 8)
      : format === 'flac' ? audioSeconds * 44100 * 2 * 2 * 0.55
        : (audioSeconds * bitrate * 1000) / 8;

  function finish(next: Job) {
    if (resultUrl.current && (next.status !== 'done' || next.result.url !== resultUrl.current)) {
      URL.revokeObjectURL(resultUrl.current);
      resultUrl.current = null;
    }
    if (next.status === 'done') resultUrl.current = next.result.url;
    setJob(next);
  }

  const engineNote = () => (getFfmpegState() === 'ready' ? 'Encoding…' : 'Loading the encoder (first time only)…');

  async function exportAudio() {
    finish({ status: 'running', label: 'Preparing audio…', progress: null, ffmpeg: false });
    let buffer: AudioBuffer | null;
    if (choice === 'prepared') {
      buffer = (await renderPrepared(state))?.buffer ?? null;
    } else buffer = trackBuffer(state, choice);
    if (!buffer) throw new Error('That track isn’t available yet.');

    const wav = await wavInWorker(buffer, 0, buffer.duration, format === 'wav' ? bitDepth : format === 'flac' ? 24 : 16);
    if (format === 'wav') return wav;
    setJob({ status: 'running', label: engineNote(), progress: null, ffmpeg: true });
    const output = `out.${format}`;
    return runFfmpeg({
      files: [new File([wav], 'render.wav', { type: 'audio/wav' })],
      args: ([input]) => transcodeAudioArgs(input!, output, format, bitrate),
      output,
      duration: buffer.duration,
      onProgress: (p) => setJob({ status: 'running', label: 'Encoding…', progress: p, ffmpeg: true }),
    });
  }

  async function exportVideo() {
    const files = [source.file];
    if (videoAudio === 'replacement') {
      finish({ status: 'running', label: 'Preparing the karaoke soundtrack…', progress: null, ffmpeg: false });
      if (!stems) throw new Error('Make the karaoke version first.');
      const wav = await wavInWorker(stems.instrumental, videoRange?.start ?? 0, videoRange?.end ?? stems.instrumental.duration);
      files.push(new File([wav], 'karaoke-soundtrack.wav', { type: 'audio/wav' }));
    }
    finish({ status: 'running', label: engineNote(), progress: null, ffmpeg: true });
    const output = `out.${container}`;
    return runFfmpeg({
      files,
      args: ([input, replacement]) =>
        videoExportArgs({
          input: input!, output, container, mode: container === 'mp4' ? mode : 'encode', range: videoRange,
          height: mode === 'copy' ? null : height, audio: videoAudio, replacementInput: replacement,
          audioBitrateKbps: videoBitrate, hasAudio,
        }),
      output,
      duration: videoSeconds,
      onProgress: (p) => setJob({ status: 'running', label: 'Rendering video…', progress: p, ffmpeg: true }),
    });
  }

  async function run() {
    try {
      const bytes = kind === 'audio' ? await exportAudio() : await exportVideo();
      const blob = new Blob([bytes as BlobPart], { type: MIME[ext] });
      finish({ status: 'done', result: { blob, url: URL.createObjectURL(blob), filename, kind } });
    } catch (err) {
      if (err instanceof FfmpegCancelledError) finish({ status: 'idle' });
      else finish({ status: 'error', message: (err as Error).message, log: err instanceof FfmpegError ? err.log : undefined });
    }
  }

  const running = job.status === 'running';
  const blocked = kind === 'audio' ? !hasAudio : false;

  const trackOptions: { value: AudioChoice; title: string; text: string; disabled?: boolean }[] = [
    {
      value: 'prepared',
      title: `Prepared ${prep.track === 'karaoke' ? 'karaoke' : prep.track === 'vocals' ? 'vocals' : 'song'}`,
      text: prepared ? `With your trims, fades and volume · ${formatTimecode(editedDuration(prep.edit))}` : 'No competition changes made yet',
      disabled: !prepared || (prep.track !== 'original' && !stems),
    },
    {
      value: 'karaoke',
      title: stems ? `Karaoke (${stems.method === 'ai' ? 'AI' : 'Basic, no AI'})` : 'Karaoke',
      text: stems ? 'Music without the vocals, full length' : 'Make the karaoke version first',
      disabled: !stems,
    },
    { value: 'original', title: 'Original song', text: 'Unchanged, full length' },
    { value: 'vocals', title: 'Vocals only', text: stems ? 'Just the voice, for practice' : 'Available after making karaoke', disabled: !stems },
  ];

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-6 px-4 py-8 sm:px-6 sm:py-10">
      <PageHeading
        eyebrow="Download"
        title="Save your track"
        description="Pick what to save and in which format. WAV is best for competitions; MP3 is much smaller."
      />
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
      <Panel title="What to save">
        <fieldset disabled={running} className="flex flex-col gap-5 p-4">
          {isVideo && (
            <Segmented<Kind>
              label="Download type"
              value={kind}
              onChange={setKind}
              options={[{ value: 'audio', label: 'Audio file' }, { value: 'video', label: 'Video file' }]}
            />
          )}

          {kind === 'audio' ? (
            <>
              <Choice label="Which track?">
                {trackOptions.map((o) => (
                  <OptionCard key={o.value} selected={choice === o.value} disabled={o.disabled} onClick={() => setChoice(o.value)} title={o.title} text={o.text} />
                ))}
              </Choice>
              <Choice label="Format">
                {FORMATS.map((f) => (
                  <OptionCard key={f.value} selected={format === f.value} onClick={() => setFormat(f.value)} title={f.title} tag={f.tag} text={f.text} />
                ))}
              </Choice>
              {format === 'wav' && (
                <Field label="WAV quality" hint="16-bit is CD quality and accepted everywhere. 24-bit keeps a little more detail but some players don’t accept it.">
                  <Segmented<'16' | '24'>
                    label="Bit depth"
                    value={String(bitDepth) as '16' | '24'}
                    onChange={(v) => setBitDepth(v === '24' ? 24 : 16)}
                    options={[{ value: '16', label: '16-bit (CD)' }, { value: '24', label: '24-bit' }]}
                  />
                </Field>
              )}
              {(format === 'mp3' || format === 'm4a') && (
                <Field label="Quality" hint="Higher = better sound and bigger file. 320 kbps is the best MP3 quality.">
                  <select className={inputClass} value={bitrate} onChange={(e) => setBitrate(Number(e.target.value))}>
                    {(format === 'mp3' ? [320, 256, 192, 128] : [256, 192, 128]).map((b) => (
                      <option key={b} value={b}>{b} kbps{b === 320 ? ' (best)' : b === 128 ? ' (smallest)' : ''}</option>
                    ))}
                  </select>
                </Field>
              )}
            </>
          ) : (
            <>
              <Field label="Sound in the video">
                <Segmented<VideoAudioSource>
                  label="Video sound"
                  value={videoAudio}
                  onChange={setVideoAudio}
                  options={[
                    { value: 'replacement', label: 'Karaoke', disabled: !stems },
                    { value: 'original', label: 'Original', disabled: !hasAudio },
                    { value: 'none', label: 'No sound' },
                  ]}
                />
              </Field>
              {videoAudio === 'replacement' && (
                <p className="-mt-3 text-xs text-ink-400">The karaoke track is cut to the same range as the video, so they stay in sync. Competition cuts and fades only apply to audio downloads.</p>
              )}
              <Field label="Format">
                <Segmented<VideoContainer>
                  label="Video format"
                  value={container}
                  onChange={(c) => {
                    setContainer(c);
                    if (c === 'webm') setMode('encode');
                  }}
                  options={[{ value: 'mp4', label: 'MP4 (H.264)' }, { value: 'webm', label: 'WebM (VP8)' }]}
                />
              </Field>
              {container === 'mp4' && (
                <Field
                  label="Speed"
                  hint={
                    mode === 'copy'
                      ? 'Fast: keeps the picture as it is. The start may shift slightly to the nearest keyframe.'
                      : 'Re-encodes every frame for exact cuts and resizing. Slow in a browser.'
                  }
                >
                  <Segmented<VideoMode>
                    label="Export method"
                    value={mode}
                    onChange={setMode}
                    options={[{ value: 'encode', label: 'Exact (slow)' }, { value: 'copy', label: 'Fast' }]}
                  />
                </Field>
              )}
              {mode === 'encode' && (
                <Field label="Resolution">
                  <select className={inputClass} value={height ?? ''} onChange={(e) => setHeight(e.target.value ? Number(e.target.value) : null)}>
                    <option value="">Same as original{source.height ? ` (${source.width}×${source.height})` : ''}</option>
                    {resolutions.map((h) => <option key={h} value={h}>{h}p</option>)}
                  </select>
                </Field>
              )}
              {videoAudio !== 'none' && (
                <Field label="Sound quality">
                  <select className={inputClass} value={videoBitrate} onChange={(e) => setVideoBitrate(Number(e.target.value))}>
                    {[256, 192, 128].map((b) => <option key={b} value={b}>{b} kbps</option>)}
                  </select>
                </Field>
              )}
              <p className="text-xs text-ink-400">
                Range: {videoRange ? `${formatTimecode(videoRange.start)} → ${formatTimecode(videoRange.end)} (set in Edit Video)` : `whole video · ${formatTimecode(source.duration)}`}
              </p>
            </>
          )}

          <Field label="File name" hint={<span className="font-mono">{filename}</span>}>
            <input className={inputClass} value={name} onChange={(e) => setCustomName(e.target.value)} />
          </Field>
        </fieldset>
      </Panel>

      <Panel title="Create your file">
        <div className="flex flex-1 flex-col gap-4 p-4">
          <dl className="grid grid-cols-2 gap-3 text-sm">
            <Stat label="File" value={ext.toUpperCase()} />
            <Stat
              label={kind === 'audio' ? 'About' : 'Length'}
              value={kind === 'audio' ? `${formatBytes(estBytes)} · ${formatTimecode(audioSeconds).slice(0, 5)}` : formatTimecode(videoSeconds)}
            />
          </dl>

          {blocked && <Notice tone="warn">This file has no audio track to download.</Notice>}
          {usesKaraoke && stems?.method === 'basic' && (
            <Notice tone="warn">
              This karaoke was made with <strong>Basic (no AI)</strong>, so some singing may still be heard.
              {state.results.ai ? ' Switch to the AI version on the Karaoke screen for a cleaner result.' : ' Try AI Karaoke on the Karaoke screen for a cleaner result.'}
            </Notice>
          )}
          {usesKaraoke && stems?.method === 'ai' && (
            <p className="text-xs text-ink-400">Karaoke made with AI. Listen through once before performing — faint traces of reverb or backing vocals can remain.</p>
          )}
          {kind === 'video' && mode === 'encode' && videoSeconds > 300 && (
            <Notice tone="warn">Re-encoding {formatTimecode(videoSeconds).slice(0, 5)} of video in the browser can take a long time. “Fast” or a shorter clip is quicker.</Notice>
          )}

          {running ? (
            <div className="space-y-2 rounded-lg border border-white/[0.08] bg-black/20 p-3">
              <div className="flex items-center justify-between text-sm">
                <span className="text-ink-200">{job.label}</span>
                <span className="font-mono tabular text-ink-300">{job.progress === null ? '' : `${Math.round(job.progress * 100)}%`}</span>
              </div>
              <ProgressBar value={job.progress} />
              {job.ffmpeg && (
                <div className="flex justify-end">
                  <Button variant="ghost" onClick={cancelFfmpeg}>Cancel</Button>
                </div>
              )}
            </div>
          ) : (
            <button
              type="button"
              onClick={run}
              disabled={blocked}
              className={`flex items-center justify-center gap-3 rounded-2xl bg-accent px-5 py-4 text-lg font-semibold text-white shadow-[var(--shadow-glow)] transition duration-200 hover:brightness-110 disabled:bg-white/[0.08] disabled:text-ink-400 ${job.status === 'idle' ? nudge('export') : ''}`}
            >
              <DownloadIcon width={22} height={22} /> Create {filename}
            </button>
          )}

          {job.status === 'error' && (
            <Notice tone="error">
              <p>{job.message}</p>
              {job.log && (
                <details className="mt-2 text-xs text-ink-300">
                  <summary className="cursor-pointer">Technical details</summary>
                  <pre className="mt-1 max-h-48 overflow-auto whitespace-pre-wrap font-mono text-[11px]">{job.log}</pre>
                </details>
              )}
            </Notice>
          )}

          {job.status === 'done' && (
            <div className="flex flex-col gap-3 rounded-lg border border-tide-400/30 bg-tide-500/5 p-3">
              <p className="flex items-center gap-2 text-sm text-tide-300">
                <CheckIcon /> Ready — {job.result.filename} · {formatBytes(job.result.blob.size)}. Listen before you save:
              </p>
              {job.result.kind === 'video' ? (
                <video src={job.result.url} controls className="max-h-80 w-full rounded bg-black" />
              ) : (
                <audio src={job.result.url} controls className="w-full" />
              )}
              <Button variant="primary" className={`py-2.5 text-base ${nudge('export')}`} onClick={() => {
                  downloadBlob(job.result.blob, job.result.filename);
                  onDownloaded?.(job.result.filename);
                }}>
                <DownloadIcon /> Download
              </Button>
            </div>
          )}

          <p className="mt-auto text-xs leading-relaxed text-ink-500">
            Files are created on this device. For competitions, WAV is the safest choice; if an MP3 is requested, use 320 kbps.
          </p>
        </div>
      </Panel>
    </div>
    </div>
  );
}

function Choice({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-2">
      <span className="text-xs font-medium text-ink-300">{label}</span>
      <div className="grid gap-2 sm:grid-cols-2" role="radiogroup" aria-label={label}>{children}</div>
    </div>
  );
}

function OptionCard({ selected, disabled, onClick, title, text, tag }: { selected: boolean; disabled?: boolean; onClick: () => void; title: string; text: string; tag?: string }) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      disabled={disabled}
      onClick={onClick}
      className={`flex flex-col gap-1 rounded-xl border p-3 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-45 ${
        selected ? 'border-orchid-400/60 bg-orchid-400/[0.08] shadow-[0_0_0_1px_rgb(255_92_154/0.25)]' : 'border-white/[0.08] bg-white/[0.025] hover:border-white/[0.16] hover:bg-white/[0.04]'
      }`}
    >
      <span className="flex flex-wrap items-center gap-2 text-sm font-semibold text-ink-100">
        {title}
        {tag && <span className="rounded-full bg-tide-500/15 px-2 py-px text-[10px] font-medium text-tide-300">{tag}</span>}
      </span>
      <span className="text-xs leading-relaxed text-ink-400">{text}</span>
    </button>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg bg-black/20 px-3 py-2">
      <dt className="flex items-center gap-1 text-[11px] uppercase tracking-wider text-ink-400">
        {label}
        {label === 'About' && <Hint text="Estimated file size and length." />}
      </dt>
      <dd className="mt-0.5 font-mono text-sm tabular text-ink-100">{value}</dd>
    </div>
  );
}
