import { describe, expect, it } from 'vitest';
import { detectFormat, formatBytes, getExtension, UnsupportedFormatError } from './formats';

describe('getExtension', () => {
  it('returns the lower-case extension', () => {
    expect(getExtension('Song.MP3')).toBe('mp3');
    expect(getExtension('my.video.final.mov')).toBe('mov');
  });
  it('returns empty for dotfiles and names without extension', () => {
    expect(getExtension('.hidden')).toBe('');
    expect(getExtension('README')).toBe('');
    expect(getExtension('trailing.')).toBe('');
  });
});

describe('detectFormat', () => {
  it.each([
    ['clip.mp4', 'video'], ['clip.webm', 'video'], ['clip.MOV', 'video'],
    ['a.mp3', 'audio'], ['a.wav', 'audio'], ['a.m4a', 'audio'], ['a.aac', 'audio'], ['a.ogg', 'audio'],
  ])('%s is %s', (name, kind) => {
    expect(detectFormat(name).kind).toBe(kind);
  });
  it('prefers the extension over a misleading MIME type', () => {
    expect(detectFormat('track.m4a', 'video/mp4').kind).toBe('audio');
  });
  it('falls back to the MIME type when there is no extension', () => {
    expect(detectFormat('blob', 'video/quicktime')).toMatchObject({ kind: 'video', extension: 'mov' });
    expect(detectFormat('blob', 'audio/mpeg')).toMatchObject({ kind: 'audio', extension: 'mp3' });
  });
  it('rejects unsupported files with a helpful message', () => {
    expect(() => detectFormat('doc.pdf', 'application/pdf')).toThrow(UnsupportedFormatError);
    expect(() => detectFormat('doc.pdf')).toThrow(/Supported:/);
  });
});

describe('formatBytes', () => {
  it('formats sizes', () => {
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(1536)).toBe('1.5 KB');
    expect(formatBytes(250 * 1024 * 1024)).toBe('250 MB');
    expect(formatBytes(-1)).toBe('—');
  });
});
