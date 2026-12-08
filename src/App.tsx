import { useCallback, useEffect, useMemo, useState } from 'react';
import { NextStepTip, type Tip } from './components/NextStep';
import { downloadKaraokeWav } from './state/quickDownload';
import { CloseIcon } from './components/icons';
import { EditorScreen } from './screens/EditorScreen';
import { ExportScreen } from './screens/ExportScreen';
import { HomeScreen } from './screens/HomeScreen';
import { KaraokeScreen } from './screens/KaraokeScreen';
import { PrepareScreen } from './screens/PrepareScreen';
import type { Screen } from './state/project';
import { useAiKaraoke } from './state/useAiKaraoke';
import { usePlayback } from './state/usePlayback';
import { useProject } from './state/useProject';

const STEPS: { id: Screen; label: string; videoOnly?: boolean }[] = [
  { id: 'home', label: 'Upload' },
  { id: 'karaoke', label: 'Karaoke' },
  { id: 'prepare', label: 'Prepare' },
  { id: 'video', label: 'Video', videoOnly: true },
  { id: 'export', label: 'Download' },
];

export default function App() {
  const { state, dispatch, importFile, closeSource } = useProject();
  const playback = usePlayback(state.clip);
  const ai = useAiKaraoke();
  const hasSource = state.source !== null;
  const isVideo = state.source?.format.kind === 'video';
  const go = useCallback((screen: Screen) => dispatch({ type: 'go', screen }), [dispatch]);
  const close = useCallback(() => {
    ai.cancel();
    closeSource();
  }, [ai, closeSource]);
  const steps = STEPS.filter((s) => !s.videoOnly || isVideo);
  /** File name of the last karaoke download for this song (step 3 done). */
  const [downloaded, setDownloaded] = useState<string | null>(null);
  useEffect(() => setDownloaded(null), [state.source]);

  const newSong = useCallback(() => {
    ai.cancel();
    closeSource();
  }, [ai, closeSource]);

  // A gentle "what next" tip for people who seem stuck (shown after ~12 s idle).
  const tip = useMemo<Tip | null>(() => {
    const working = ['downloading', 'testing', 'processing'].includes(ai.status.step);
    if (working) return null;
    if (!state.source) {
      return { key: 'start', text: 'Start by tapping “Generate Karaoke” and choosing your song or video.' };
    }
    if (state.screen === 'karaoke' && !state.stems) {
      return { key: 'make', text: 'Tap “Start AI Karaoke” to remove the singing from your song.' };
    }
    if (state.stems && !downloaded) {
      return {
        key: 'download',
        text: 'Your karaoke is ready. Next: download it.',
        action: {
          label: 'Download my karaoke',
          run: () => void downloadKaraokeWav(state).then(setDownloaded).catch(() => undefined),
        },
      };
    }
    if (state.stems && downloaded && state.screen !== 'prepare') {
      return {
        key: `edit-${downloaded}`,
        text: 'All done! Want to cut, split or fade the song? You can edit it — or you’re finished.',
        action: { label: 'Edit my karaoke', run: () => go('prepare') },
      };
    }
    if (state.screen === 'prepare') {
      return { key: 'prepared', text: 'Happy with your changes? Download your edited karaoke.', action: { label: 'Download', run: () => void downloadKaraokeWav(state).then(setDownloaded).catch(() => undefined) } };
    }
    return null;
  }, [state, ai.status.step, downloaded, go]);
  const cancelAi = ai.cancel;
  // Dev-only: expose state for in-browser debugging and quality checks.
  useEffect(() => {
    if (import.meta.env.DEV) (window as unknown as { __ks?: unknown }).__ks = state;
  }, [state]);
  // A new or closed file stops any AI job for the previous one.
  useEffect(() => () => cancelAi(), [state.source, cancelAi]);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex shrink-0 flex-wrap items-center gap-x-6 gap-y-2 border-b border-ink-700/70 bg-ink-900 px-3 py-2 sm:px-4">
        <div className="flex items-center gap-2">
          <Logo />
          <span className="text-sm font-semibold tracking-tight text-ink-100">Karaoke Studio</span>
        </div>

        <nav aria-label="Workflow" className="order-3 w-full overflow-x-auto sm:order-none sm:w-auto">
          <ol className="flex items-center gap-1">
            {steps.map((step, i) => {
              const active = state.screen === step.id;
              const enabled = step.id === 'home' || hasSource;
              return (
                <li key={step.id}>
                  <button
                    type="button"
                    disabled={!enabled}
                    aria-current={active ? 'step' : undefined}
                    onClick={() => dispatch({ type: 'go', screen: step.id })}
                    className={`flex items-center gap-2 whitespace-nowrap rounded-md px-2.5 py-1.5 text-sm transition-colors disabled:cursor-not-allowed disabled:text-ink-600 ${
                      active ? 'bg-ink-750 text-ink-100' : 'text-ink-300 hover:text-ink-100'
                    }`}
                  >
                    <span className={`font-mono text-[11px] ${active ? 'text-ember-400' : 'text-ink-500'}`}>{i + 1}</span>
                    {step.label}
                  </button>
                </li>
              );
            })}
          </ol>
        </nav>

        {state.source && (
          <div className="ml-auto flex min-w-0 items-center gap-2">
            <span className="hidden max-w-56 truncate text-xs text-ink-400 md:block" title={state.source.file.name}>
              {state.source.file.name}
            </span>
            <button
              type="button"
              onClick={close}
              className="grid h-7 w-7 place-items-center rounded-md text-ink-400 hover:bg-ink-750 hover:text-ink-100"
              aria-label="Close file"
              title="Close file"
            >
              <CloseIcon />
            </button>
          </div>
        )}
      </header>

      <main className="flex min-h-0 flex-1 flex-col overflow-y-auto">
        {state.screen === 'home' || !state.source ? (
          <HomeScreen
            source={state.source}
            onFile={importFile}
            onIntent={(intent) => dispatch({ type: 'intent', intent })}
            go={go}
            youtubeId={state.youtubeId}
            onYouTube={(id) => dispatch({ type: 'youtube', id })}
          />
        ) : state.screen === 'video' ? (
          <EditorScreen state={state} dispatch={dispatch} playback={playback} onFile={importFile} />
        ) : state.screen === 'karaoke' ? (
          <KaraokeScreen
            state={state}
            dispatch={dispatch}
            ai={ai}
            go={go}
            downloaded={downloaded}
            onDownloaded={setDownloaded}
            onNewSong={newSong}
          />
        ) : state.screen === 'prepare' ? (
          <PrepareScreen state={state} dispatch={dispatch} go={go} ai={ai} />
        ) : (
          <ExportScreen state={state} onDownloaded={setDownloaded} />
        )}
      </main>
      <NextStepTip tip={tip} />
    </div>
  );
}

function Logo() {
  return (
    <svg width="22" height="22" viewBox="0 0 32 32" aria-hidden="true">
      <rect width="32" height="32" rx="7" fill="#ff6b4a" />
      <path d="M9 20v-8M13 23V9M17 19v-6M21 22v-12M25 18v-4" stroke="#0b0c0e" strokeWidth="2.4" strokeLinecap="round" />
    </svg>
  );
}
