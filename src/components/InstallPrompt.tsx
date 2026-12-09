import { useEffect, useState } from 'react';
import { promptInstall } from '../lib/install';
import { useInstall } from '../state/useInstall';
import { CloseIcon, DownloadIcon } from './icons';
import { Button } from './ui';

const iconUrl = `${import.meta.env.BASE_URL}icons/icon-192.png`;

/**
 * A small top-right card offering to install the app. Closing it hides it
 * for this visit only — it comes back on the next page load. The top-bar
 * "Install app" button (InstallButton) is always there as well.
 */
export function InstallPrompt() {
  const { canPrompt, manualIos, available } = useInstall();
  const [ready, setReady] = useState(false);
  const [closed, setClosed] = useState(false);

  // Give the page a moment before asking.
  useEffect(() => {
    const t = setTimeout(() => setReady(true), 2500);
    return () => clearTimeout(t);
  }, []);

  if (!ready || closed || !available) return null;

  return (
    <div
      role="dialog"
      aria-label="Install Karaoke Studio"
      className="popover rise-in fixed left-3 right-3 top-[6.75rem] z-40 flex items-start gap-3 rounded-2xl p-3.5 sm:left-auto sm:right-5 sm:top-[4.5rem] sm:w-[22rem]"
    >
      <img src={iconUrl} alt="" width={40} height={40} className="h-10 w-10 shrink-0 rounded-xl" />
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold text-ink-100">Install Karaoke Studio</p>
        {canPrompt ? (
          <p className="mt-0.5 text-xs leading-relaxed text-ink-300">Add it to your home screen — opens like an app.</p>
        ) : manualIos ? (
          <p className="mt-0.5 text-xs leading-relaxed text-ink-300">
            Tap <strong className="font-medium text-ink-100">Share</strong>, then <strong className="font-medium text-ink-100">Add to Home Screen</strong>.
          </p>
        ) : null}
        {canPrompt && (
          <Button variant="primary" size="sm" className="mt-2.5" onClick={() => void promptInstall()}>
            <DownloadIcon width={14} height={14} /> Install
          </Button>
        )}
      </div>
      <button
        type="button"
        onClick={() => setClosed(true)}
        aria-label="Not now"
        className="grid h-7 w-7 shrink-0 place-items-center rounded-full text-ink-400 transition hover:bg-white/[0.08] hover:text-ink-100"
      >
        <CloseIcon width={14} height={14} />
      </button>
    </div>
  );
}

/** Always-available "Install app" button for the top bar. */
export function InstallButton() {
  const { canPrompt, manualIos, available } = useInstall();
  const [showIosHelp, setShowIosHelp] = useState(false);
  if (!available) return null;
  return (
    <span className="relative">
      <button
        type="button"
        onClick={() => (canPrompt ? void promptInstall() : setShowIosHelp(!showIosHelp))}
        className="flex items-center gap-1.5 rounded-full bg-white/[0.06] px-3 py-1.5 text-[13px] font-medium text-ink-100 ring-1 ring-white/[0.08] transition hover:bg-white/[0.1]"
        title="Install Karaoke Studio as an app"
      >
        <DownloadIcon width={14} height={14} /> <span className="hidden sm:inline">Install app</span>
        <span className="sm:hidden">Install</span>
      </button>
      {manualIos && showIosHelp && (
        <span className="popover absolute right-0 top-full z-40 mt-2 w-60 rounded-xl px-3 py-2.5 text-xs leading-relaxed text-ink-200">
          Tap <strong className="text-ink-100">Share</strong>, then <strong className="text-ink-100">Add to Home Screen</strong>.
        </span>
      )}
    </span>
  );
}
