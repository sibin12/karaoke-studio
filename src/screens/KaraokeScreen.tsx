import { useEffect, useMemo, useRef, useState, type Dispatch, type ReactNode } from 'react';
import { CheckIcon, DownloadIcon, MicOffIcon, ScissorsIcon, SparkIcon, WaveIcon } from '../components/icons';
import { PlayButton, TimeReadout } from '../components/Transport';
import { Button, Hint, Notice, Panel, ProgressBar, Segmented, SliderField } from '../components/ui';
import { Waveform } from '../components/Waveform';
import { AI_NEEDS, modelVariantFor, type EnvironmentReport } from '../lib/ai/capability';
import { MDX_INST_HQ4 } from '../lib/ai/model';
import { useAbPlayer } from '../lib/audio/useAbPlayer';
import { DEFAULT_BASIC_OPTIONS, type BasicKaraokeOptions, type ChannelMode } from '../lib/dsp/basicKaraoke';
import { MONO_WIDTH } from '../lib/dsp/analysis';
import { formatBytes } from '../lib/media/formats';
import { basicKaraokeInWorker, analyseInWorker } from '../lib/workers/dspClient';
import type { Action, ProjectState, Screen, TrackKey } from '../state/project';
import type { AiKaraoke, AiStatus } from '../state/useAiKaraoke';
import { usePeaks } from '../state/usePeaks';

interface Props {
  state: ProjectState;
  dispatch: Dispatch<Action>;
  ai: AiKaraoke;
  go: (s: Screen) => void;
}

/** The model download this device will get: half-precision on capable GPUs. */
function downloadSize(env: EnvironmentReport | null): number {
  return MDX_INST_HQ4.downloadBytes[env ? modelVariantFor(env) : 'fp32'];
}

function minutes(sec: number): string {
  if (sec < 60) return `${Math.max(1, Math.round(sec))} seconds`;
  const m = Math.round(sec / 60);
  return `${m} minute${m === 1 ? '' : 's'}`;
}

export function KaraokeScreen({ state, dispatch, ai, go }: Props) {
  const source = state.source!;
  const original = state.audio.status === 'ready' ? state.audio.buffer : null;
  const { stems } = state;
  const [basicOpts, setBasicOpts] = useState<BasicKaraokeOptions>(DEFAULT_BASIC_OPTIONS);
  const [basicBusy, setBasicBusy] = useState(false);
  const [basicError, setBasicError] = useState<string | null>(null);
  const [stereoWidth, setStereoWidth] = useState<number | null>(null);

  useEffect(() => {
    if (!original) return;
    let live = true;
    analyseInWorker(original)
      .then((r) => live && setStereoWidth(r.stereoWidth))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [original]);

  const isMono = stereoWidth !== null && stereoWidth < MONO_WIDTH;
  const hasAi = state.results.ai !== null;
  const aiUnavailable = ai.status.step === 'unavailable';
  const [basicNote, setBasicNote] = useState<string | null>(null);

  // AI is the default: start it automatically once per song when the model is
  // already on this device. (The first-ever download waits for a click, so
  // nobody spends 59 MB of mobile data by surprise.) If AI can't run here,
  // fall back to Basic automatically so there is always a karaoke track.
  const autoStarted = useRef<AudioBuffer | null>(null);
  useEffect(() => {
    if (!original || state.stems || autoStarted.current === original) return;
    // Never on phones: AI works a phone hard, so it only starts when the user chooses it.
    if (ai.status.step === 'possible' && ai.status.cached && !ai.env?.isMobile) {
      autoStarted.current = original;
      void runAi();
    } else if (ai.status.step === 'unavailable') {
      autoStarted.current = original;
      void runBasic();
    }
    // runAi/runBasic are recreated each render; the guard above makes this run once per song.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [original, state.stems, ai.status]);
  const aiBusy = ['downloading', 'testing', 'processing'].includes(ai.status.step);

  async function runAi() {
    if (!original) return;
    const current = ai.status;
    const ready = current.step === 'ready' ? current : await ai.prepare(original.duration);
    if (!ready) return;
    // A long run, or any run on a phone: stop at "ready" so the user can decide.
    if (current.step !== 'ready' && (ready.performance === 'reduced' || ai.env?.isMobile)) return;
    await startAi();
  }

  async function startAi() {
    if (!original) return;
    const result = await ai.run(original);
    if (result) {
      dispatch({
        type: 'stems',
        stems: {
          method: 'ai',
          instrumental: result.instrumental,
          vocals: result.vocals,
          detail: `AI · ${result.backend === 'webgpu' ? 'graphics chip' : 'processor'}`,
        },
      });
    }
  }

  async function runBasic(opts = basicOpts) {
    if (!original) return;
    setBasicBusy(true);
    setBasicError(null);
    try {
      const { instrumental, vocals } = await basicKaraokeInWorker(original, opts);
      // The AI version stays in use if there is one; Basic is then just made available.
      const keepAi = state.results.ai !== null && state.stems?.method === 'ai';
      dispatch({
        type: 'stems',
        stems: { method: 'basic', instrumental, vocals, detail: `Basic · strength ${Math.round(opts.strength * 100)}%` },
        activate: !keepAi,
      });
      setBasicNote(keepAi ? 'Basic version made. You’re still using the AI version — switch at the top to compare or use Basic.' : null);
    } catch (err) {
      setBasicError((err as Error).message);
    } finally {
      setBasicBusy(false);
    }
  }

  if (!original) {
    return (
      <div className="mx-auto w-full max-w-3xl p-4 sm:p-8">
        <Panel title="Karaoke">
          <div className="p-5">
            {state.audio.status === 'decoding' ? (
              <div className="space-y-2">
                <p className="text-ink-200">{state.audio.message}</p>
                <ProgressBar value={state.audio.progress} />
              </div>
            ) : state.audio.status === 'no-audio' ? (
              <Notice tone="warn">This video has no sound, so there is nothing to turn into karaoke.</Notice>
            ) : state.audio.status === 'error' ? (
              <Notice tone="error">We couldn’t read the audio in this file: {state.audio.message}</Notice>
            ) : (
              <p className="text-ink-300">Getting your song ready…</p>
            )}
          </div>
        </Panel>
      </div>
    );
  }

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-4 p-3 sm:p-6">
      <header className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <p className="font-mono text-xs uppercase tracking-[0.2em] text-ember-400">Generate karaoke</p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight text-ink-100">
            {stems ? 'Listen and compare' : 'How should we remove the vocals?'}
          </h1>
        </div>
        <p className="max-w-xs truncate text-sm text-ink-400" title={source.file.name}>{source.file.name}</p>
      </header>

      {stems && <VersionChoice state={state} dispatch={dispatch} />}

      {stems && <ListenCompare state={state} />}

      {stems && (
        <div className="grid gap-3 sm:grid-cols-2">
          <BigAction icon={<ScissorsIcon width={22} height={22} />} title="Prepare for Competition" text="Trim, fade, set the volume and check the ending." onClick={() => go('prepare')} primary />
          <BigAction icon={<DownloadIcon width={22} height={22} />} title="Download My Karaoke" text="Save as high-quality WAV or MP3." onClick={() => go('export')} />
        </div>
      )}

      <div className="flex flex-col gap-4">
        <MethodCard
          icon={<SparkIcon width={22} height={22} />}
          title="AI Karaoke"
          badge="Recommended"
          active={stems?.method === 'ai'}
          description="Uses AI to separate the singer’s voice from the background instruments. Usually gives much better results than basic vocal reduction."
        >
          <AiPanel
            env={ai.env}
            status={ai.status}
            duration={original.duration}
            hasResult={state.results.ai !== null}
            onStart={runAi}
            onConfirm={startAi}
            onCancel={ai.cancel}
            onRetry={ai.reset}
            onUseBasic={() => void runBasic()}
          />
        </MethodCard>

        <details
          className="group rounded-xl border border-ink-700/70 bg-ink-900/40 open:border-transparent open:bg-transparent"
          open={aiUnavailable || ai.status.step === 'failed' || state.stems?.method === 'basic' || undefined}
        >
          <summary className="cursor-pointer list-none px-4 py-3 text-sm text-ink-300 group-open:hidden">
            <span className="font-medium text-ink-200">No-AI option: Basic Karaoke</span> — instant, but usually leaves more of the voice.
            {hasAi && ' Your AI version stays in use unless you switch.'}
          </summary>
        <MethodCard
          icon={<MicOffIcon width={22} height={22} />}
          title="Basic Karaoke"
          badge="No AI"
          active={stems?.method === 'basic'}
          description="Uses traditional audio processing to reduce vocals. Works instantly, but results depend on how the song was recorded and some instruments may be affected too."
        >
          <div className="flex flex-col gap-4">
            {isMono && (
              <Notice tone="warn">
                This recording is mono (left and right are identical), so Basic Karaoke can’t tell the voice apart from the music.
                Try AI Karaoke instead.
              </Notice>
            )}
            <SliderField
              label="Vocal removal"
              hint="How strongly the centre of the mix (where the lead singer usually is) is removed. Lower keeps more of the music but more of the voice too."
              value={basicOpts.strength}
              min={0}
              max={1}
              step={0.05}
              format={(v) => (v === 1 ? 'Strongest' : v === 0 ? 'Off' : `${Math.round(v * 100)}%`)}
              onChange={(strength) => setBasicOpts({ ...basicOpts, strength })}
              disabled={basicBusy}
            />
            <details className="group rounded-md border border-ink-700 bg-ink-900/60 px-3 py-2 text-sm">
              <summary className="cursor-pointer text-ink-300 marker:text-ink-500">More options</summary>
              <div className="mt-3 flex flex-col gap-4 pb-1">
                <SliderField
                  label="Keep the bass below"
                  hint="Bass and kick drum usually sit in the centre too. Sounds below this pitch are left untouched."
                  value={basicOpts.bassKeepHz}
                  min={40}
                  max={400}
                  step={10}
                  format={(v) => `${v} Hz`}
                  onChange={(bassKeepHz) => setBasicOpts({ ...basicOpts, bassKeepHz })}
                />
                <SliderField
                  label="Keep cymbals above"
                  hint="Optionally leave very high sounds (cymbals, sparkle) untouched. Off removes the centre at all high pitches."
                  value={basicOpts.trebleKeepHz}
                  min={0}
                  max={16000}
                  step={500}
                  format={(v) => (v === 0 ? 'Off' : `${(v / 1000).toFixed(1)} kHz`)}
                  onChange={(trebleKeepHz) => setBasicOpts({ ...basicOpts, trebleKeepHz: trebleKeepHz < 4000 && trebleKeepHz > 0 ? 4000 : trebleKeepHz })}
                />
                <div className="flex flex-col gap-1.5">
                  <span className="flex items-center gap-1 text-sm text-ink-200">
                    Channels
                    <Hint text="Some old recordings put the singer on only one side. If so, keep only the other side." />
                  </span>
                  <Segmented<ChannelMode>
                    label="Channels"
                    value={basicOpts.channelMode}
                    onChange={(channelMode) => setBasicOpts({ ...basicOpts, channelMode })}
                    options={[
                      { value: 'stereo', label: 'Normal' },
                      { value: 'left', label: 'Left only' },
                      { value: 'right', label: 'Right only' },
                    ]}
                  />
                </div>
              </div>
            </details>
            {basicError && <Notice tone="error">{basicError}</Notice>}
            {basicNote && <p className="text-sm text-tide-300">{basicNote}</p>}
            <Button variant={stems ? 'subtle' : 'primary'} className="py-2.5" onClick={() => runBasic()} disabled={basicBusy || aiBusy}>
              {basicBusy ? 'Processing…' : state.results.basic ? 'Apply changes' : hasAi ? 'Make a Basic version to compare' : 'Use Basic Karaoke'}
            </Button>
          </div>
        </MethodCard>
        </details>
      </div>

      <p className="text-xs leading-relaxed text-ink-500">
        AI model: {MDX_INST_HQ4.name} ({formatBytes(downloadSize(ai.env))}, downloaded once from this site and stored in your browser).
        {' '}{MDX_INST_HQ4.credit} Licence: {MDX_INST_HQ4.license}. Your audio is processed on this device and never uploaded.
      </p>
    </div>
  );
}

/** Which karaoke version is used for Prepare and Download — always visible once there is one. */
function VersionChoice({ state, dispatch }: { state: ProjectState; dispatch: Dispatch<Action> }) {
  const { stems, results } = state;
  if (!stems) return null;
  const both = results.ai !== null && results.basic !== null;
  return (
    <div
      className={`flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border px-4 py-3 ${
        stems.method === 'ai' ? 'border-tide-400/40 bg-tide-500/5' : 'border-signal-amber/40 bg-signal-amber/5'
      }`}
    >
      <p className="text-sm text-ink-200">
        Your karaoke is made with{' '}
        <strong className="font-semibold text-ink-100">{stems.method === 'ai' ? 'AI' : 'Basic (no AI)'}</strong>
        {stems.method === 'basic' && (
          <span className="text-signal-amber">
            {results.ai ? ' — the AI version usually removes the voice much better.' : ' — some singing may remain. Try AI Karaoke for a cleaner result.'}
          </span>
        )}
      </p>
      {both && (
        <div className="ml-auto w-full max-w-xs">
          <Segmented<'ai' | 'basic'>
            label="Karaoke version to use"
            value={stems.method}
            onChange={(method) => dispatch({ type: 'use-stems', method })}
            options={[
              { value: 'ai', label: 'Use AI version' },
              { value: 'basic', label: 'Use Basic version' },
            ]}
          />
        </div>
      )}
    </div>
  );
}

function MethodCard({ icon, title, badge, description, active, children }: { icon: ReactNode; title: string; badge: string; description: string; active?: boolean; children: ReactNode }) {
  return (
    <section className={`flex flex-col gap-4 rounded-xl border bg-ink-850 p-4 sm:p-5 ${active ? 'border-tide-400/60' : 'border-ink-700/70'}`}>
      <div className="flex items-start gap-3">
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-ink-750 text-ember-400">{icon}</span>
        <div className="min-w-0">
          <h2 className="flex flex-wrap items-center gap-2 text-lg font-semibold text-ink-100">
            {title}
            <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${badge === 'Recommended' ? 'bg-ember-500/15 text-ember-300' : 'bg-ink-700 text-ink-300'}`}>{badge}</span>
            {active && (
              <span className="flex items-center gap-1 rounded-full bg-tide-500/15 px-2 py-0.5 text-[11px] font-medium text-tide-300">
                <CheckIcon width={12} height={12} /> In use
              </span>
            )}
          </h2>
          <p className="mt-1 text-sm leading-relaxed text-ink-300">{description}</p>
        </div>
      </div>
      {children}
    </section>
  );
}

function AiPanel({
  env, status, duration, hasResult, onStart, onConfirm, onCancel, onRetry, onUseBasic,
}: {
  env: EnvironmentReport | null;
  status: AiStatus;
  duration: number;
  hasResult: boolean;
  onStart: () => void;
  onConfirm: () => void;
  onCancel: () => void;
  onRetry: () => void;
  onUseBasic: () => void;
}) {
  const steps: Record<AiStatus['step'], string> = {
    checking: 'Checking device compatibility',
    unavailable: 'AI unavailable',
    possible: 'AI supported',
    downloading: 'Model downloading',
    testing: 'Testing on this device',
    ready: status.step === 'ready' && status.performance === 'reduced' ? 'AI supported with reduced performance' : 'Model ready',
    processing: 'Processing',
    completed: 'Processing completed',
    failed: 'Processing failed',
  };
  const label = <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-ink-400">{steps[status.step]}</p>;

  switch (status.step) {
    case 'checking':
      return <div className="space-y-2">{label}<ProgressBar value={null} /></div>;
    case 'unavailable':
      return (
        <div className="space-y-3">
          {label}
          <Notice tone="warn">
            <p>AI processing is not available in this browser. You can still use Basic Karaoke.</p>
            <ul className="mt-1 list-disc pl-5 text-xs">{status.reasons.map((r) => <li key={r}>{r}</li>)}</ul>
          </Notice>
          <Button onClick={onUseBasic}>Use Basic Karaoke</Button>
        </div>
      );
    case 'possible':
      return (
        <div className="space-y-3">
          {label}
          <p className="text-sm text-ink-200">
            Your browser supports AI karaoke generation. AI processing is available.
            {status.cached ? ' The AI model is already saved on this device.' : ` The first time, the AI model (${formatBytes(downloadSize(env))}) is downloaded and saved for next time.`}
            {' '}A quick test runs first to make sure it works on this device.
          </p>
          <AiNeeds env={env} cached={status.cached} />
          {status.warnings.length > 0 && (
            <ul className="list-disc space-y-0.5 pl-5 text-xs text-signal-amber">{status.warnings.map((w) => <li key={w}>{w}</li>)}</ul>
          )}
          <Button variant={hasResult ? 'subtle' : 'primary'} className="w-full py-2.5" onClick={onStart}>
            {hasResult ? 'Run AI Karaoke again' : status.cached ? 'Start AI Karaoke' : `Start AI Karaoke · ${formatBytes(downloadSize(env))} one-time download`}
          </Button>
        </div>
      );
    case 'downloading':
      return (
        <div className="space-y-2">
          {label}
          <div className="flex justify-between text-sm text-ink-200">
            <span>Downloading the AI model…</span>
            <span className="font-mono tabular text-ink-300">{formatBytes(status.loaded)} / {formatBytes(status.total)}</span>
          </div>
          <ProgressBar value={status.total ? status.loaded / status.total : null} />
          <Button variant="ghost" onClick={onCancel}>Cancel</Button>
        </div>
      );
    case 'testing':
      return (
        <div className="space-y-2">
          {label}
          <p className="text-sm text-ink-200">{status.detail}</p>
          <ProgressBar value={null} />
          <Button variant="ghost" onClick={onCancel}>Cancel</Button>
        </div>
      );
    case 'ready': {
      const where = status.backend === 'webgpu' ? 'graphics chip (fast)' : 'processor';
      return (
        <div className="space-y-3">
          {label}
          {status.performance === 'reduced' ? (
            <Notice tone="warn">
              Your device supports AI processing, but it may take longer — about {minutes(status.estimateSec)} for this{' '}
              {minutes(duration)} song. Keep this tab open while it works.
              {status.fallbackReason && <span className="mt-1 block text-xs">({status.fallbackReason})</span>}
            </Notice>
          ) : (
            <p className="text-sm text-ink-200">
              Model ready on your {where}. This song should take about {minutes(status.estimateSec)}.
            </p>
          )}
          {env?.isMobile && <PhoneNotice />}
          <div className="flex flex-wrap gap-2">
            <Button variant="primary" onClick={onConfirm}>
              {status.performance === 'reduced' ? 'Start anyway' : env?.isMobile ? 'Start on this phone' : 'Start AI Karaoke'}
            </Button>
            {(status.performance === 'reduced' || env?.isMobile) && <Button onClick={onUseBasic}>Use Basic Karaoke instead</Button>}
          </div>
        </div>
      );
    }
    case 'processing': {
      const frac = status.total ? status.done / status.total : 0;
      const elapsed = (performance.now() - status.startedAt) / 1000;
      const left = status.done > 0 ? (elapsed / status.done) * (status.total - status.done) : null;
      return (
        <div className="space-y-2">
          {label}
          <div className="flex justify-between text-sm text-ink-200">
            <span>Separating the voice from the music…</span>
            <span className="font-mono tabular text-ink-300">{Math.round(frac * 100)}%</span>
          </div>
          <ProgressBar value={frac} />
          {env?.isMobile && (
            <p className="text-xs text-signal-amber">
              Your phone may feel slow or pause for a moment while this runs. Keep this tab open and the screen on.
            </p>
          )}
          <div className="flex items-center justify-between text-xs text-ink-400">
            <span>{left !== null ? `About ${minutes(left)} left` : 'Starting…'} · on your {status.backend === 'webgpu' ? 'graphics chip' : 'processor'}</span>
            <Button variant="ghost" onClick={onCancel}>Cancel</Button>
          </div>
        </div>
      );
    }
    case 'completed':
      return (
        <div className="space-y-3">
          {label}
          <p className="flex items-center gap-2 text-sm text-tide-300">
            <CheckIcon /> Done in {minutes(status.seconds)}. The AI model was unloaded to free memory.
          </p>
          <Button onClick={onStart}>Run again</Button>
        </div>
      );
    case 'failed':
      return (
        <div className="space-y-3">
          {label}
          <Notice tone="error">{status.message}</Notice>
          <div className="flex flex-wrap gap-2">
            <Button onClick={onRetry}>Try again</Button>
            <Button variant="primary" onClick={onUseBasic}>Use Basic Karaoke</Button>
          </div>
        </div>
      );
  }
}

/** What AI karaoke needs, in plain words, shown before the user starts it. */
function AiNeeds({ env, cached }: { env: EnvironmentReport | null; cached: boolean }) {
  return (
    <div className="rounded-lg border border-ink-700 bg-ink-900/60 p-3 text-sm">
      <p className="font-medium text-ink-100">What AI karaoke needs</p>
      <ul className="mt-2 grid gap-1 text-ink-300 sm:grid-cols-2">
        <li>
          <span className="text-ink-400">Free memory (RAM):</span> about {AI_NEEDS.ramGb} GB while it runs
          {env?.deviceMemoryGb ? ` · this device reports ${env.deviceMemoryGb >= 8 ? '8 GB or more' : `${env.deviceMemoryGb} GB`}` : ''}
        </li>
        <li>
          <span className="text-ink-400">Storage:</span> {cached ? 'already saved' : `about ${formatBytes(downloadSize(env))}, once`}
        </li>
        <li>
          <span className="text-ink-400">Graphics chip (WebGPU):</span>{' '}
          {env?.webgpu === 'available' ? 'available — fast' : 'not available — slow, runs on the processor'}
        </li>
        <li>
          <span className="text-ink-400">Time:</span> measured by a quick test before it starts
        </li>
      </ul>
      {env?.isMobile && (
        <div className="mt-3">
          <PhoneNotice />
        </div>
      )}
    </div>
  );
}

function PhoneNotice() {
  return (
    <Notice tone="warn">
      <strong className="font-semibold">On a phone, AI karaoke works the phone very hard.</strong> It may feel slow, get warm, or
      freeze for a few seconds at a time while it runs — that’s normal, and it recovers when processing finishes. Close other
      apps, keep this tab open with the screen on, and plug in for long songs. For the smoothest experience, use a computer.
      Basic Karaoke runs instantly on phones.
    </Notice>
  );
}

const TRACK_INFO: Record<TrackKey, { label: string; color: string }> = {
  original: { label: 'Original', color: '#c6cbd2' },
  karaoke: { label: 'Karaoke', color: '#ff8a6a' },
  vocals: { label: 'Vocals only', color: '#8ce8dc' },
};

function ListenCompare({ state }: { state: ProjectState }) {
  const stems = state.stems!;
  const original = state.audio.status === 'ready' ? state.audio.buffer : null;
  const { player, time, playing, active } = useAbPlayer();
  const tracks = useMemo(
    () => ({ original, karaoke: stems.instrumental, vocals: stems.vocals }),
    [original, stems],
  );

  useEffect(() => {
    player.setTracks(tracks, player.active || 'karaoke');
  }, [player, tracks]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (e.code === 'Space' && tag !== 'INPUT' && tag !== 'BUTTON' && tag !== 'TEXTAREA') {
        e.preventDefault();
        player.toggle();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [player]);

  const current = (active || 'karaoke') as TrackKey;
  const buffer = tracks[current];
  const peaks = usePeaks(buffer);
  const duration = buffer?.duration ?? 0;

  return (
    <Panel>
      <div className="flex flex-col gap-4 p-4">
        <div className="flex flex-wrap items-center gap-3">
          <PlayButton playing={playing} onClick={() => player.toggle()} />
          <div className="grid flex-1 grid-cols-3 gap-2" role="radiogroup" aria-label="Which version to hear">
            {(['original', 'karaoke', 'vocals'] as TrackKey[]).map((k) => (
              <button
                key={k}
                type="button"
                role="radio"
                aria-checked={current === k}
                onClick={() => {
                  player.setActive(k);
                  if (!player.playing) player.play();
                }}
                className={`rounded-lg border px-2 py-3 text-sm font-medium transition-colors sm:text-base ${
                  current === k ? 'border-transparent bg-ink-100 text-ink-950' : 'border-ink-600 bg-ink-800 text-ink-200 hover:bg-ink-750'
                }`}
              >
                <span className="hidden sm:inline">Listen to </span>{TRACK_INFO[k].label}
              </button>
            ))}
          </div>
        </div>
        <Waveform
          peaks={peaks}
          duration={duration}
          currentTime={time}
          clip={{ start: 0, end: duration }}
          selection={null}
          onSeek={(t) => player.seek(t)}
          onSelect={() => undefined}
          onClipChange={() => undefined}
          color={TRACK_INFO[current].color}
          height={110}
          label="Song position. Click to jump."
        />
        <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
          <TimeReadout time={time} duration={duration} />
          <span className="flex items-center gap-2 text-ink-400">
            <WaveIcon /> {stems.detail} · switch versions while it plays to compare
          </span>
        </div>
      </div>
    </Panel>
  );
}

function BigAction({ icon, title, text, onClick, primary }: { icon: ReactNode; title: string; text: string; onClick: () => void; primary?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`flex items-center gap-4 rounded-xl border p-4 text-left transition-colors ${
        primary ? 'border-transparent bg-ember-500 text-ink-950 hover:bg-ember-400' : 'border-ink-600 bg-ink-800 text-ink-100 hover:bg-ink-750'
      }`}
    >
      <span className={primary ? 'text-ink-950' : 'text-ember-400'}>{icon}</span>
      <span>
        <span className="block text-base font-semibold">{title}</span>
        <span className={`block text-sm ${primary ? 'text-ink-900' : 'text-ink-300'}`}>{text}</span>
      </span>
    </button>
  );
}
