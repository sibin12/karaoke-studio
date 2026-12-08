import { describe, expect, it } from 'vitest';
import { baseName, sanitizeFilename, withExtension } from './filename';

describe('sanitizeFilename', () => {
  it('replaces reserved characters and trims', () => {
    expect(sanitizeFilename('  my:song/<final>?  ')).toBe('my-song--final--');
    expect(sanitizeFilename('...hidden')).toBe('hidden');
    expect(sanitizeFilename('name. ')).toBe('name');
  });
  it('falls back when nothing is left', () => {
    expect(sanitizeFilename('   ')).toBe('export');
    expect(sanitizeFilename('', 'karaoke')).toBe('karaoke');
  });
  it('limits length', () => {
    expect(sanitizeFilename('a'.repeat(300)).length).toBe(120);
  });
});

describe('withExtension', () => {
  it('adds or replaces media extensions', () => {
    expect(withExtension('Song', 'mp3')).toBe('Song.mp3');
    expect(withExtension('Song.wav', 'mp3')).toBe('Song.mp3');
    expect(withExtension('Live.v2', '.MP4')).toBe('Live.v2.mp4');
  });
});

describe('baseName', () => {
  it('strips the last extension', () => {
    expect(baseName('My Song.final.mp4')).toBe('My Song.final');
    expect(baseName('noext')).toBe('noext');
  });
});
