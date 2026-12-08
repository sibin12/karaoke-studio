import { describe, expect, it } from 'vitest';
import { parseYouTubeId, youTubeEmbedUrl } from './youtube';

describe('parseYouTubeId', () => {
  it.each([
    'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    'https://youtube.com/watch?v=dQw4w9WgXcQ&t=42s',
    'youtu.be/dQw4w9WgXcQ',
    'https://youtu.be/dQw4w9WgXcQ?si=abc',
    'https://m.youtube.com/watch?v=dQw4w9WgXcQ',
    'https://www.youtube.com/shorts/dQw4w9WgXcQ',
    'https://www.youtube.com/embed/dQw4w9WgXcQ',
    'https://music.youtube.com/watch?v=dQw4w9WgXcQ',
    'dQw4w9WgXcQ',
  ])('parses %s', (url) => {
    expect(parseYouTubeId(url)).toBe('dQw4w9WgXcQ');
  });

  it.each(['', 'https://vimeo.com/123', 'https://youtube.com/watch?v=short', 'not a url at all', 'https://evil.com/watch?v=dQw4w9WgXcQ'])(
    'rejects %s',
    (url) => {
      expect(parseYouTubeId(url)).toBeNull();
    },
  );

  it('builds a privacy-enhanced embed URL', () => {
    expect(youTubeEmbedUrl('dQw4w9WgXcQ')).toMatch(/^https:\/\/www\.youtube-nocookie\.com\/embed\/dQw4w9WgXcQ/);
  });
});
