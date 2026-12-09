import { useSyncExternalStore } from 'react';
import { installState, subscribeInstall, type InstallState } from '../lib/install';

let cached: InstallState = { canPrompt: false, manualIos: false, available: false };
function snapshot(): InstallState {
  const next = installState();
  if (next.canPrompt !== cached.canPrompt || next.manualIos !== cached.manualIos) cached = next;
  return cached;
}

/** Live install availability for the card and the top-bar button. */
export function useInstall(): InstallState {
  return useSyncExternalStore(subscribeInstall, snapshot, snapshot);
}
