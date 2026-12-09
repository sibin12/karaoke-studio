/**
 * "Install as an app" support, shared by the install card and the top-bar
 * button. Browsers fire `beforeinstallprompt` once per page load (Android,
 * desktop Chromium), so it is captured here as early as possible.
 * iPhone/iPad have no such event: users add the app via Share → Add to Home Screen.
 */

export interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

let deferred: BeforeInstallPromptEvent | null = null;
let installed = false;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((fn) => fn());

export function isStandalone(): boolean {
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

export function isIos(): boolean {
  return /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
}

/** Start listening for the browser's install offer. Call once, at startup. */
export function initInstall(): void {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault(); // we show our own, quieter UI instead of the browser bar
    deferred = e as BeforeInstallPromptEvent;
    notify();
  });
  window.addEventListener('appinstalled', () => {
    installed = true;
    deferred = null;
    notify();
  });
}

export function subscribeInstall(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export interface InstallState {
  /** The browser can show its install dialog right now. */
  canPrompt: boolean;
  /** iPhone/iPad: show "Share → Add to Home Screen" instructions instead. */
  manualIos: boolean;
  /** Something to offer at all. */
  available: boolean;
}

export function installState(): InstallState {
  const standalone = installed || isStandalone();
  const canPrompt = !standalone && deferred !== null;
  const manualIos = !standalone && !canPrompt && isIos();
  return { canPrompt, manualIos, available: canPrompt || manualIos };
}

/** Show the browser's install dialog. Resolves true if the user installed. */
export async function promptInstall(): Promise<boolean> {
  const e = deferred;
  if (!e) return false;
  await e.prompt();
  const { outcome } = await e.userChoice;
  deferred = null; // each event can only be used once
  notify();
  return outcome === 'accepted';
}
