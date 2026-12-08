import { useRef, useState, type DragEvent, type ReactNode } from 'react';
import { LockIcon, MicOffIcon, ScissorsIcon, UploadIcon, VideoIcon } from '../components/icons';
import { Button, Notice, inputClass } from '../components/ui';
import { ACCEPT_ATTRIBUTE } from '../lib/media/formats';
import { parseYouTubeId, youTubeEmbedUrl } from '../lib/media/youtube';
import type { Intent, Screen, Source } from '../state/project';
import type { ImportResult } from '../state/useProject';
import { useNudge } from '../components/NextStep';

interface Props {
  source: Source | null;
  onFile: (file: File) => Promise<ImportResult>;
  onIntent: (intent: Intent) => void;
  go: (screen: Screen) => void;
  youtubeId: string | null;
  onYouTube: (id: string | null) => void;
}

const SCREEN_FOR: Record<Intent, Screen> = { karaoke: 'karaoke', trim: 'prepare', video: 'video' };

export function HomeScreen({ source, onFile, onIntent, go, youtubeId, onYouTube }: Props) {
  const nudge = useNudge();
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ytInput, setYtInput] = useState('');
  const [ytError, setYtError] = useState<string | null>(null);
  const [showYt, setShowYt] = useState(youtubeId !== null);

  async function take(files: FileList | null) {
    const file = files?.[0];
    if (!file) return;
    setError(null);
    setBusy(true);
    const res = await onFile(file);
    setBusy(false);
    if (res.error) setError(res.error);
  }

  function choose(intent: Intent) {
    onIntent(intent);
    if (intent === 'video' && source && source.format.kind !== 'video') {
      setError('Edit Video needs a video file. Choose a video to continue.');
      inputRef.current?.click();
      return;
    }
    if (source) go(SCREEN_FOR[intent]);
    else inputRef.current?.click();
  }

  function onDrop(e: DragEvent) {
    e.preventDefault();
    setDragging(false);
    void take(e.dataTransfer.files);
  }

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-8 px-4 py-8 sm:px-6 sm:py-12">
      <header className="text-center">
        <h1 className="text-3xl font-semibold tracking-tight text-ink-100 sm:text-5xl">Create your karaoke track</h1>
        <p className="mx-auto mt-3 max-w-xl text-base text-ink-300 sm:text-lg">
          Upload your song or video. We’ll take the singing out so you can practise and perform.
        </p>
      </header>

      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
        className={`rounded-2xl border-2 border-dashed p-4 transition-colors sm:p-6 ${
          dragging ? 'border-ember-400 bg-ember-500/10' : 'border-ink-600 bg-ink-900/60'
        }`}
      >
        {source ? (
          <div className="mb-5 flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-center text-sm text-ink-300">
            <span>
              Working on <strong className="font-medium text-ink-100">{source.file.name}</strong>
            </span>
            <button type="button" className="text-ember-300 underline underline-offset-2" onClick={() => inputRef.current?.click()}>
              Use a different file
            </button>
          </div>
        ) : (
          <div className="mb-5 flex flex-col items-center gap-2 text-center">
            <p className="flex items-center gap-2 text-ink-200">
              <UploadIcon className="text-ember-400" /> {busy ? 'Opening your file…' : 'Drop a song or video here, or pick what you want to do:'}
            </p>
            <p className="text-xs text-ink-400">MP3, WAV, M4A, AAC, OGG · MP4, WebM, MOV</p>
          </div>
        )}

        <div className="grid gap-3 sm:grid-cols-3">
          <ActionCard
            primary
            icon={<MicOffIcon width={28} height={28} />}
            title="Generate Karaoke"
            text="Remove the singer’s voice and keep the music."
            onClick={() => choose('karaoke')}
            disabled={busy}
            highlight={nudge('generate')}
          />
          <ActionCard
            icon={<ScissorsIcon width={26} height={26} />}
            title="Trim My Song"
            text="Cut the start or end, remove parts, add fades."
            onClick={() => choose('trim')}
            disabled={busy}
          />
          <ActionCard
            icon={<VideoIcon width={26} height={26} />}
            title="Edit Video"
            text="Trim a video and swap in the karaoke track."
            onClick={() => choose('video')}
            disabled={busy}
          />
        </div>
        <input
          ref={inputRef}
          type="file"
          accept={ACCEPT_ATTRIBUTE}
          className="sr-only"
          onChange={(e) => {
            void take(e.target.files);
            e.target.value = '';
          }}
        />
      </div>

      {error && <Notice tone="error">{error}</Notice>}

      <SongFileHelp />

      <p className="flex items-start justify-center gap-2 text-center text-sm text-ink-400">
        <LockIcon className="mt-0.5 shrink-0 text-tide-400" />
        Your files stay on this device. Nothing is uploaded, and nothing is kept after you close the tab.
      </p>

      <section className="rounded-xl border border-ink-700/70 bg-ink-850">
        <button
          type="button"
          onClick={() => setShowYt(!showYt)}
          aria-expanded={showYt}
          className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left text-sm text-ink-200"
        >
          <span>Have a YouTube link? Preview it here.</span>
          <span className="text-ink-400">{showYt ? 'Hide' : 'Show'}</span>
        </button>
        {showYt && (
          <div className="grid gap-4 border-t border-ink-700/70 p-4 md:grid-cols-[1fr_1.2fr]">
            <div className="flex flex-col gap-3">
              <form
                className="flex gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  const id = parseYouTubeId(ytInput);
                  setYtError(id ? null : 'That doesn’t look like a YouTube video link.');
                  if (id) onYouTube(id);
                }}
              >
                <input className={inputClass} placeholder="https://youtube.com/watch?v=…" value={ytInput} onChange={(e) => setYtInput(e.target.value)} aria-label="YouTube URL" />
                <Button type="submit">Preview</Button>
              </form>
              {ytError && <p className="text-sm text-signal-red">{ytError}</p>}
              <Notice>
                <strong className="font-medium text-ink-100">Preview only.</strong> YouTube videos play in YouTube’s own player and
                can’t be downloaded or turned into karaoke here — this app doesn’t bypass YouTube’s terms or copy protection. To
                make karaoke, upload a copy of the song you own or have permission to use.
              </Notice>
            </div>
            {youtubeId && (
              <div className="overflow-hidden rounded-lg border border-ink-700 bg-black">
                <iframe
                  className="aspect-video w-full"
                  src={youTubeEmbedUrl(youtubeId)}
                  title="YouTube preview"
                  allow="encrypted-media; picture-in-picture"
                  referrerPolicy="strict-origin-when-cross-origin"
                  allowFullScreen
                />
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  );
}

function ActionCard({
  icon,
  title,
  text,
  onClick,
  primary,
  disabled,
  highlight = '',
}: {
  icon: ReactNode;
  title: string;
  text: string;
  onClick: () => void;
  primary?: boolean;
  disabled?: boolean;
  highlight?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={`flex min-h-36 flex-col items-start gap-3 rounded-xl border p-5 text-left transition-colors disabled:opacity-60 ${highlight} ${
        primary
          ? 'border-ember-500/60 bg-ember-500 text-ink-950 hover:bg-ember-400'
          : 'border-ink-600 bg-ink-800 text-ink-100 hover:border-ink-500 hover:bg-ink-750'
      }`}
    >
      <span className={primary ? 'text-ink-950' : 'text-ember-400'}>{icon}</span>
      <span>
        <span className="block text-lg font-semibold">{title}</span>
        <span className={`mt-1 block text-sm ${primary ? 'text-ink-900' : 'text-ink-300'}`}>{text}</span>
      </span>
    </button>
  );
}

/** Where people can legitimately get an audio file for their song. */
function SongFileHelp() {
  return (
    <details className="group/help rounded-xl border border-ink-700/70 bg-ink-850">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 text-sm text-ink-200">
        <span>
          <span className="font-medium text-ink-100">Where can I get my song file?</span> Tips for finding a file you can use.
        </span>
        <span className="text-ink-400 group-open/help:hidden">Show</span>
        <span className="hidden text-ink-400 group-open/help:inline">Hide</span>
      </summary>
      <div className="grid gap-3 border-t border-ink-700/70 p-4 text-sm leading-relaxed text-ink-300 sm:grid-cols-2">
        <HelpItem title="Buy the song as a file">
          Stores like iTunes, Amazon Music (MP3 store) and Bandcamp sell songs as files you keep. It’s usually cheap and gives
          the best sound quality for karaoke.
        </HelpItem>
        <HelpItem title="Look for an official karaoke version">
          Many artists and labels publish karaoke or instrumental tracks. For competitions, ask the organisers — they often
          provide the backing track.
        </HelpItem>
        <HelpItem title="Use a file you already have">
          A song saved on your phone or computer, from a CD, or a recording you or your group made yourselves.
        </HelpItem>
        <HelpItem title="Use music you’re allowed to use">
          Some artists offer free downloads or give permission — check their website or the video description for an
          official download link.
        </HelpItem>
        <p className="text-xs text-ink-400 sm:col-span-2">
          This app can’t download from YouTube or other streaming sites, and we don’t recommend “video downloader” websites:
          downloading breaks YouTube’s terms, and those sites often show misleading ads or unsafe downloads. You can still
          preview a YouTube video below while you work on your own file.
        </p>
      </div>
    </details>
  );
}

function HelpItem({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="rounded-lg bg-ink-900/60 p-3">
      <p className="font-medium text-ink-100">{title}</p>
      <p className="mt-1">{children}</p>
    </div>
  );
}
