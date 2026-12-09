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
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-10 px-4 py-10 sm:px-6 sm:py-16">
      <header className="rise-in text-center">
        <span className="inline-flex items-center gap-2 rounded-full bg-white/[0.05] px-3 py-1 text-xs font-medium text-ink-300 ring-1 ring-white/[0.08]">
          <LockIcon width={13} height={13} className="text-tide-400" /> Private · runs on your device
        </span>
        <h1 className="mx-auto mt-5 max-w-3xl text-4xl font-semibold leading-[1.08] tracking-[-0.035em] text-ink-100 sm:text-6xl">
          Create your <span className="text-accent">karaoke track</span>
        </h1>
        <p className="mx-auto mt-4 max-w-xl text-base leading-relaxed text-ink-300 sm:text-lg">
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
        className={`glass-strong rise-in relative rounded-[28px] p-4 transition duration-300 sm:p-7 ${
          dragging ? 'ring-accent scale-[1.01]' : ''
        }`}
      >
        {source ? (
          <div className="mb-6 flex flex-wrap items-center justify-center gap-x-3 gap-y-2 text-center text-sm text-ink-300">
            <span className="max-w-full truncate rounded-full bg-white/[0.05] px-3 py-1 ring-1 ring-white/[0.08]">
              Working on <strong className="font-medium text-ink-100">{source.file.name}</strong>
            </span>
            <button type="button" className="font-medium text-ember-300 transition hover:text-ember-400" onClick={() => inputRef.current?.click()}>
              Use a different file
            </button>
          </div>
        ) : (
          <div className="mb-6 flex flex-col items-center gap-3 text-center">
            <span className="grid h-12 w-12 place-items-center rounded-2xl bg-white/[0.06] text-ember-300 ring-1 ring-white/10">
              <UploadIcon width={22} height={22} />
            </span>
            <p className="text-[15px] font-medium text-ink-100">
              {busy ? 'Opening your file…' : 'Drop a song or video here, or pick what you want to do'}
            </p>
            <p className="text-xs tracking-wide text-ink-400">MP3 · WAV · M4A · AAC · OGG · MP4 · WebM · MOV</p>
          </div>
        )}

        <div className="grid gap-3 sm:grid-cols-3 sm:gap-4">
          <ActionCard
            primary
            icon={<MicOffIcon width={22} height={22} />}
            title="Generate Karaoke"
            text="Remove the singer’s voice and keep the music."
            onClick={() => choose('karaoke')}
            disabled={busy}
            highlight={nudge('generate')}
          />
          <ActionCard
            icon={<ScissorsIcon width={22} height={22} />}
            title="Trim My Song"
            text="Cut the start or end, remove parts, add fades."
            onClick={() => choose('trim')}
            disabled={busy}
          />
          <ActionCard
            icon={<VideoIcon width={22} height={22} />}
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

      <section className="glass rounded-[var(--radius-card)]">
        <button
          type="button"
          onClick={() => setShowYt(!showYt)}
          aria-expanded={showYt}
          className="flex w-full items-center justify-between gap-3 px-5 py-4 text-left text-sm text-ink-200"
        >
          <span className="font-medium">Have a YouTube link? Preview it here.</span>
          <span className="text-ink-400">{showYt ? 'Hide' : 'Show'}</span>
        </button>
        {showYt && (
          <div className="grid gap-5 border-t border-white/[0.06] p-5 md:grid-cols-[1fr_1.2fr]">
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
              <div className="overflow-hidden rounded-2xl bg-black ring-1 ring-white/10">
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
      className={`group flex min-h-44 flex-col items-start gap-4 rounded-[22px] p-5 text-left transition duration-300 ease-[var(--ease-out-soft)] hover:-translate-y-0.5 disabled:opacity-60 sm:p-6 ${highlight} ${
        primary
          ? 'bg-accent text-white shadow-[var(--shadow-glow)] hover:shadow-[0_18px_50px_-14px_rgb(255_92_154/0.65)]'
          : 'glass text-ink-100 hover:border-white/[0.16] hover:bg-white/[0.06]'
      }`}
    >
      <span
        className={`grid h-11 w-11 place-items-center rounded-2xl ${
          primary ? 'bg-white/20 text-white ring-1 ring-white/30' : 'bg-white/[0.06] text-ember-300 ring-1 ring-white/10'
        }`}
      >
        {icon}
      </span>
      <span className="mt-auto">
        <span className="block text-lg font-semibold tracking-[-0.01em]">{title}</span>
        <span className={`mt-1 block text-sm leading-relaxed ${primary ? 'text-white/85' : 'text-ink-300'}`}>{text}</span>
      </span>
    </button>
  );
}

/** Where people can legitimately get an audio file for their song. */
function SongFileHelp() {
  return (
    <details className="group/help glass rounded-[var(--radius-card)]">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-5 py-4 text-sm text-ink-200">
        <span>
          <span className="font-medium text-ink-100">Where can I get my song file?</span> Tips for finding a file you can use.
        </span>
        <span className="text-ink-400 group-open/help:hidden">Show</span>
        <span className="hidden text-ink-400 group-open/help:inline">Hide</span>
      </summary>
      <div className="grid gap-3 border-t border-white/[0.06] p-5 text-sm leading-relaxed text-ink-300 sm:grid-cols-2">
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
    <div className="well rounded-2xl p-4">
      <p className="font-medium text-ink-100">{title}</p>
      <p className="mt-1">{children}</p>
    </div>
  );
}
