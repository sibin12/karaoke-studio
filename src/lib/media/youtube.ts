const ID = /^[A-Za-z0-9_-]{11}$/;

/**
 * Pull the 11-character video id out of the URL shapes YouTube uses.
 * Returns null for anything else. This is only used to build an embed for
 * preview — the app never downloads from YouTube.
 */
export function parseYouTubeId(input: string): string | null {
  const text = input.trim();
  if (ID.test(text)) return text;
  let url: URL;
  try {
    url = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`);
  } catch {
    return null;
  }
  const host = url.hostname.replace(/^www\.|^m\.|^music\./, '');
  let candidate: string | null = null;
  if (host === 'youtu.be') {
    candidate = url.pathname.split('/')[1] ?? null;
  } else if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    if (url.pathname === '/watch') candidate = url.searchParams.get('v');
    else {
      const m = /^\/(embed|shorts|live|v)\/([^/?#]+)/.exec(url.pathname);
      candidate = m?.[2] ?? null;
    }
  }
  return candidate && ID.test(candidate) ? candidate : null;
}

/** Privacy-enhanced embed URL (no cookies until the viewer presses play). */
export function youTubeEmbedUrl(id: string): string {
  return `https://www.youtube-nocookie.com/embed/${id}?rel=0&modestbranding=1`;
}
