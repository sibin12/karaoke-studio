import { useEffect, useMemo, useRef, useState, type Dispatch, type ReactNode } from 'react';
import { CheckIcon, DownloadIcon, MicOffIcon, ScissorsIcon, SparkIcon, WaveIcon } from '../components/icons';
import { PlayButton, TimeReadout } from '../components/Transport';
import { Badge, Button, Hint, Notice, PageHeading, Panel, ProgressBar, Segmented, SliderField, sliderFill } from '../components/ui';
import { ACCENT_WAVE, Waveform } from '../components/Waveform';
import { AI_NEEDS, modelVariantFor, type EnvironmentReport } from '../lib/ai/capability';
import { MDX_INST_HQ4 } from '../lib/ai/model';
import { useAbPlayer } from '../lib/audio/useAbPlayer';
import { DEFAULT_BASIC_OPTIONS, type BasicKaraokeOptions, type ChannelMode } from '../lib/dsp/basicKaraoke';
import { MONO_WIDTH } from '../lib/dsp/analysis';
import { formatBytes } from '../lib/media/formats';
import { basicKaraokeInWorker, analyseInWorker } from '../lib/workers/dspClient';
import type { Action, ProjectState, Screen, TrackKey } from '../state/project';
import { MAX_SMOOTH, PHONE_DEFAULT_SMOOTH, restsFor, type AiKaraoke, type AiStatus } from '../state/useAiKaraoke';
import { usePeaks } from '../state/usePeaks';
import { downloadKaraokeWav } from '../state/quickDownload';
import { StepTracker, useNudge } from '../components/NextStep';

interface Props {
  state: ProjectState;
  dispatch: Dispatch<Action>;
  ai: AiKaraoke;
  go: (s: Screen) => void;
  downloaded: string | null;
  onDownloaded: (filename: string) => void;
  onNewSong: () => void;
  /** Open the Download screen with a smaller format (MP3) preselected. */
  onOtherFormats: () => void;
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

export function KaraokeScreen({ state, dispatch, ai, go, downloaded, onDownloaded, onNewSong, onOtherFormats }: Props) {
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
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-6 px-4 py-8 sm:px-6 sm:py-10">
      <StepTracker made={stems !== null} downloaded={downloaded !== null} />
      <PageHeading
        eyebrow="Generate karaoke"
        title={!stems ? 'Making your karaoke' : downloaded ? 'Your karaoke is downloaded' : 'Your karaoke is ready'}
        description={
          !stems
            ? 'We separate the singer’s voice from the music, right here on your device.'
            : downloaded
              ? 'Saved to your downloads. You can still listen, edit or download again.'
              : 'Have a listen, then download it.'
        }
        aside={
          <p className="max-w-xs truncate rounded-full bg-white/[0.05] px-3 py-1 text-xs text-ink-300 ring-1 ring-white/[0.07]" title={source.file.name}>
            {source.file.name}
          </p>
        }
      />

      {stems && <VersionChoice state={state} dispatch={dispatch} />}

      {stems && <ListenCompare state={state} />}

      {stems && (
        <DownloadStep state={state} go={go} downloaded={downloaded} onDownloaded={onDownloaded} onNewSong={onNewSong} onOtherFormats={onOtherFormats} />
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
            smoothLevel={ai.smoothLevel}
            onSmoothLevel={ai.setSmoothLevel}
            estimate={ai.estimate}
          />
        </MethodCard>

        <details
          className="group/basic rounded-2xl border border-white/[0.07] bg-white/[0.03] open:border-transparent open:bg-transparent"
          open={aiUnavailable || ai.status.step === 'failed' || state.stems?.method === 'basic' || undefined}
        >
          <summary className="cursor-pointer list-none px-4 py-3 text-sm text-ink-300 group-open/basic:hidden">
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
            <details className="rounded-lg border border-white/[0.08] bg-white/[0.03] px-3 py-2 text-sm">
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
      className={`flex flex-wrap items-center gap-x-4 gap-y-3 rounded-2xl px-5 py-3.5 ring-1 ${
        stems.method === 'ai' ? 'bg-tide-400/[0.06] ring-tide-400/25' : 'bg-signal-amber/[0.07] ring-signal-amber/30'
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
    <section
      className={`glass flex flex-col gap-5 rounded-[var(--radius-card)] p-5 sm:p-6 ${active ? 'ring-1 ring-tide-400/40' : ''}`}
    >
      <div className="flex items-start gap-4">
        <span
          className={`grid h-11 w-11 shrink-0 place-items-center rounded-2xl ${
            badge === 'Recommended' ? 'bg-accent text-white shadow-[var(--shadow-glow)]' : 'bg-white/[0.07] text-ember-300 ring-1 ring-white/10'
          }`}
        >
          {icon}
        </span>
        <div className="min-w-0">
          <h2 className="flex flex-wrap items-center gap-2 text-lg font-semibold tracking-[-0.01em] text-ink-100">
            {title}
            <Badge tone={badge === 'Recommended' ? 'accent' : 'neutral'}>{badge}</Badge>
            {active && (
              <Badge tone="success">
                <CheckIcon width={12} height={12} /> In use
              </Badge>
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
  env, status, duration, hasResult, onStart, onConfirm, onCancel, onRetry, onUseBasic, smoothLevel, onSmoothLevel, estimate,
}: {
  smoothLevel: number;
  onSmoothLevel: (level: number) => void;
  estimate: AiKaraoke['estimate'];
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
  const label = (
    <p className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.16em] text-ink-400">
      <span
        className={`h-1.5 w-1.5 rounded-full ${
          status.step === 'failed' || status.step === 'unavailable'
            ? 'bg-signal-red'
            : status.step === 'completed'
              ? 'bg-tide-400'
              : 'bg-accent'
        }`}
      />
      {steps[status.step]}
    </p>
  );
  const nudge = useNudge();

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
          <SmoothnessControl level={smoothLevel} onLevel={onSmoothLevel} estimate={estimate} duration={duration} isMobile={env?.isMobile ?? false} />
          {status.warnings.length > 0 && (
            <ul className="list-disc space-y-0.5 pl-5 text-xs text-signal-amber">{status.warnings.map((w) => <li key={w}>{w}</li>)}</ul>
          )}
          <Button variant={hasResult ? 'secondary' : 'primary'} size="lg" className={`w-full ${nudge('start-ai')}`} onClick={onStart}>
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
      const est = estimate(duration) ?? { seconds: status.estimateSec, performance: status.performance };
      return (
        <div className="space-y-3">
          {label}
          {est.performance === 'reduced' ? (
            <Notice tone="warn">
              Your device supports AI processing, but it may take longer — about {minutes(est.seconds)} for this{' '}
              {minutes(duration)} song. Keep this tab open while it works.
              {status.fallbackReason && <span className="mt-1 block text-xs">({status.fallbackReason})</span>}
            </Notice>
          ) : (
            <p className="text-sm text-ink-200">
              Model ready on your {where}. This song should take about {minutes(est.seconds)}.
            </p>
          )}
          <SmoothnessControl level={smoothLevel} onLevel={onSmoothLevel} estimate={estimate} duration={duration} isMobile={env?.isMobile ?? false} />
          {env?.isMobile && <PhoneNotice />}
          <div className="flex flex-wrap gap-2">
            <Button variant="primary" className={nudge('start-ai')} onClick={onConfirm}>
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
              {smoothLevel >= PHONE_DEFAULT_SMOOTH
                ? 'Smoothness is on, so your phone should stay usable. Keep this tab open and the screen on.'
                : 'Your phone may feel slow or pause for a moment while this runs. A higher smoothness level next time reduces this. Keep this tab open and the screen on.'}
            </p>
          )}
          <div className="flex items-center justify-between text-xs text-ink-400">
            <span>
              {left !== null ? `About ${minutes(left)} left` : 'Starting…'} · on your {status.backend === 'webgpu' ? 'graphics chip' : 'processor'}
              {smoothLevel > 0 ? ` · smoothness ${smoothLevel}` : ''}
            </span>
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

const SMOOTH_NAMES = ['Off (fastest)', 'Light', 'Gentle', 'Smooth', 'Smoother', 'Smoothest'];

/**
 * Smoothness: how long the AI rests after each of its steps. Higher keeps a
 * phone responsive but makes the job take longer.
 */
function SmoothnessControl({
  level, onLevel, estimate, duration, isMobile,
}: {
  level: number;
  onLevel: (level: number) => void;
  estimate: AiKaraoke['estimate'];
  duration: number;
  isMobile: boolean;
}) {
  const rests = restsFor(level);
  const here = estimate(duration, rests);
  const fastest = estimate(duration, restsFor(0));
  return (
    <div className="flex flex-col gap-3 rounded-xl border border-white/[0.08] bg-white/[0.03] p-3 text-sm">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <span className="font-medium text-ink-100">
          Smoothness <span className="font-normal text-ink-300">· {SMOOTH_NAMES[level]}</span>
          {isMobile && level === PHONE_DEFAULT_SMOOTH && (
            <span className="ml-2 rounded-full bg-tide-500/15 px-2 py-px text-[11px] text-tide-300">Recommended on phones</span>
          )}
        </span>
        <span className="font-mono text-xs tabular text-ink-300">
          {rests.pieceGapMs === 0 ? 'no breaks' : `${rests.pieceGapMs} ms break after each AI step`}
        </span>
      </div>
      <input
        type="range"
        className="slider w-full"
        min={0}
        max={MAX_SMOOTH}
        step={1}
        value={level}
        style={sliderFill(level, 0, MAX_SMOOTH)}
        onChange={(e) => onLevel(Number(e.target.value))}
        aria-label="Smoothness level"
        aria-valuetext={`${SMOOTH_NAMES[level]}, ${rests.pieceGapMs} milliseconds`}
      />
      <div className="flex justify-between text-[11px] text-ink-400" aria-hidden="true">
        <span>Faster · may lag</span>
        <span>Smoother · takes longer</span>
      </div>
      <p className="text-ink-300">
        The AI takes short breaks so your {isMobile ? 'phone' : 'device'} can keep drawing the screen.
        {level === 0
          ? ` No breaks: the fastest, but ${isMobile ? 'your phone may lag or freeze for moments' : 'the screen may stutter on slower devices'} while it works.`
          : ' Higher levels reduce lag but make the AI take longer.'}
        {here && fastest && (
          <span className="text-ink-400">
            {' '}This song: about {minutes(here.seconds)} at this level{level > 0 ? ` (fastest: ${minutes(fastest.seconds)})` : ''}.
          </span>
        )}
      </p>
    </div>
  );
}

/** What AI karaoke needs, in plain words, shown before the user starts it. */
function AiNeeds({ env, cached }: { env: EnvironmentReport | null; cached: boolean }) {
  return (
    <div className="rounded-xl border border-white/[0.08] bg-white/[0.03] p-3 text-sm">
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
  karaoke: { label: 'Karaoke', color: ACCENT_WAVE },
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
    <Panel strong>
      <div className="flex flex-col gap-5 p-5 sm:p-6">
        <div className="flex flex-wrap items-center gap-4">
          <PlayButton playing={playing} onClick={() => player.toggle()} />
          <div className="well grid flex-1 grid-cols-3 gap-1 rounded-2xl p-1" role="radiogroup" aria-label="Which version to hear">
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
                className={`rounded-xl px-2 py-3 text-sm font-medium transition duration-200 sm:text-[15px] ${
                  current === k
                    ? 'bg-white/[0.12] text-white shadow-[0_1px_0_rgb(255_255_255/0.1)_inset,0_10px_24px_-12px_rgb(0_0_0/0.9)]'
                    : 'text-ink-300 hover:bg-white/[0.04] hover:text-ink-100'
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

/** Step 3: one-click download, then an optional "edit it?" prompt. */
function DownloadStep({
  state, go, downloaded, onDownloaded, onNewSong, onOtherFormats,
}: {
  state: ProjectState;
  go: (s: Screen) => void;
  downloaded: string | null;
  onDownloaded: (filename: string) => void;
  onNewSong: () => void;
  onOtherFormats: () => void;
}) {
  const nudge = useNudge();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [finished, setFinished] = useState(false);

  async function download() {
    setBusy(true);
    setError(null);
    try {
      onDownloaded(await downloadKaraokeWav(state));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const seconds = state.stems?.instrumental.duration ?? 0;
  const wavBytes = seconds * 44100 * 2 * 2;
  const mp3Bytes = (seconds * 320_000) / 8;

  if (!downloaded) {
    return (
      <div className="flex flex-col gap-3">
        <div className="grid gap-3 sm:grid-cols-[1.4fr_1fr]">
          <button
            type="button"
            onClick={download}
            disabled={busy}
            className={`flex items-center gap-3 rounded-2xl bg-accent px-5 py-4 text-white shadow-[var(--shadow-glow)] transition duration-200 hover:brightness-110 disabled:opacity-70 ${nudge('download')}`}
          >
            <DownloadIcon width={24} height={24} className="shrink-0" />
            <span className="text-left">
              <span className="block text-lg font-semibold">{busy ? 'Preparing your file…' : 'Download my karaoke'}</span>
              <span className="block text-sm text-white/85">WAV · best quality for competitions · about {formatBytes(wavBytes)}</span>
            </span>
          </button>
          <button
            type="button"
            onClick={onOtherFormats}
            className="flex flex-col justify-center gap-1 rounded-2xl border-2 border-white/[0.16] bg-white/[0.05] px-4 py-3 text-left transition-colors hover:border-ember-400 hover:bg-white/[0.07]"
          >
            <span className="text-base font-semibold text-ink-100">Smaller file? Other formats</span>
            <span className="text-sm text-ink-300">MP3, FLAC, M4A · MP3 is about {formatBytes(mp3Bytes)}</span>
          </button>
        </div>
        {error && <Notice tone="error">{error}</Notice>}
        <p className="text-center text-sm text-ink-400">
          <button type="button" className="text-ink-200 underline underline-offset-2" onClick={() => go('prepare')}>
            Edit before downloading (optional)
          </button>
        </p>
      </div>
    );
  }

  if (finished) {
    return (
      <div className="flex flex-col items-center gap-3 rounded-2xl border border-tide-400/40 bg-tide-500/5 p-5 text-center">
        <p className="text-lg font-semibold text-ink-100">Enjoy your performance!</p>
        <p className="text-sm text-ink-300">Your karaoke is saved as {downloaded}.</p>
        <div className="flex flex-wrap justify-center gap-2">
          <Button variant="primary" onClick={onNewSong}>Make another karaoke</Button>
          <Button onClick={() => setFinished(false)}>Back</Button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4 rounded-2xl border border-tide-400/40 bg-tide-500/5 p-5">
      <p className="flex items-center gap-2 text-base font-semibold text-tide-300">
        <CheckIcon /> Done! {downloaded} is in your downloads.
      </p>
      <div>
        <p className="font-medium text-ink-100">Want to change anything?</p>
        <p className="mt-1 text-sm text-ink-300">
          You can cut the start or end, split the song into parts, remove a section, fix leftover singing in one part, add
          fades or change the volume — then download again.
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button variant="primary" className={nudge('edit')} onClick={() => go('prepare')}>
          <ScissorsIcon /> Edit my karaoke
        </Button>
        <Button onClick={() => setFinished(true)}>No thanks, I’m finished</Button>
        <Button variant="ghost" onClick={download} disabled={busy}>{busy ? 'Preparing…' : 'Download again'}</Button>
      </div>
    </div>
  );
}

