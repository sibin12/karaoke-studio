import { MDX_INST_HQ4 } from '../lib/ai/model';
import { LockIcon } from './icons';
import { MoreText } from './ui';

/** Who made the app — shown in the footer. */
export const DEVELOPER = {
  name: 'Sibin Silu',
  portfolio: 'https://sibin12.github.io/portfolio/',
};

function MadeBy() {
  return (
    <span>
      Made by{' '}
      <a
        href={DEVELOPER.portfolio}
        target="_blank"
        rel="noopener noreferrer"
        className="font-medium text-ink-200 underline decoration-white/20 underline-offset-4 transition hover:text-ink-100 hover:decoration-orchid-400"
      >
        {DEVELOPER.name}
      </a>
    </span>
  );
}

/**
 * Site footer. `compact` (every screen but Home) is a single quiet line, so
 * it never distracts while someone is working on their song.
 */
export function Footer({ compact = false }: { compact?: boolean }) {
  if (compact) {
    return (
      <footer className="mt-auto px-4 pb-6 pt-10 text-center text-xs text-ink-500">
        <MadeBy /> · Your songs never leave your device
      </footer>
    );
  }

  return (
    <footer className="mt-auto border-t border-white/[0.06] px-4 py-8 sm:px-6">
      <div className="mx-auto flex w-full max-w-5xl flex-col items-center gap-3 text-center text-sm text-ink-400 sm:flex-row sm:justify-between sm:text-left">
        <MadeBy />
        <span className="flex items-center gap-1.5">
          <LockIcon width={13} height={13} className="text-tide-400" />
          Your songs never leave your device
        </span>
      </div>
      <MoreText lines={2} className="mx-auto mt-4 max-w-5xl text-center text-xs leading-relaxed text-ink-500 sm:text-left">
        Credits: AI model {MDX_INST_HQ4.name} by Anjok07 &amp; aufr33 (Ultimate Vocal Remover), MDX-Net architecture by
        Kuielab (MIT licence). Audio engine FFmpeg.wasm and ONNX Runtime Web. Fonts Inter and JetBrains Mono (SIL
        Open Font License).
      </MoreText>
    </footer>
  );
}
