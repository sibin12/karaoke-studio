import { describe, expect, it } from 'vitest';
import { audioExportArgs, clampBitrate, decodeToWavArgs, transcodeAudioArgs, videoExportArgs, type VideoExportOptions } from './commands';

const video = (o: Partial<VideoExportOptions> = {}): VideoExportOptions => ({
  input: '/in/a.mp4', output: 'out.mp4', container: 'mp4', mode: 'encode', range: null,
  height: null, audio: 'original', audioBitrateKbps: 192, hasAudio: true, ...o,
});

describe('audioExportArgs', () => {
  it('builds an MP3 export with seek and duration', () => {
    const args = audioExportArgs({ input: '/in/a.mp4', output: 'o.mp3', format: 'mp3', range: { start: 10, end: 25.5 }, bitrateKbps: 256 });
    expect(args.join(' ')).toBe('-hide_banner -ss 10.000 -i /in/a.mp4 -t 15.500 -map 0:a:0 -vn -c:a libmp3lame -b:a 256k -y o.mp3');
  });
  it('builds a full-length WAV export', () => {
    const args = audioExportArgs({ input: 'x', output: 'o.wav', format: 'wav', range: null, bitrateKbps: 0 });
    expect(args).not.toContain('-ss');
    expect(args).toContain('pcm_s16le');
  });
  it('rejects an empty range', () => {
    expect(() => audioExportArgs({ input: 'x', output: 'o.wav', format: 'wav', range: { start: 5, end: 5 }, bitrateKbps: 0 })).toThrow();
  });
});

describe('videoExportArgs', () => {
  it('encodes MP4 with H.264 + AAC and faststart', () => {
    const args = videoExportArgs(video({ range: { start: 1, end: 3 } }));
    expect(args).toEqual(expect.arrayContaining(['libx264', 'aac', '+faststart', '-ss', '1.000', '-t', '2.000']));
    expect(args.at(-1)).toBe('out.mp4');
  });
  it('scales to an even height', () => {
    expect(videoExportArgs(video({ height: 721 }))).toContain('scale=-2:720');
  });
  it('drops audio when muted or when the source has none', () => {
    for (const o of [{ audio: 'none' as const }, { hasAudio: false }]) {
      const args = videoExportArgs(video(o));
      expect(args).toContain('-an');
      expect(args).not.toContain('0:a:0');
      expect(args).not.toContain('aac');
    }
  });
  it('uses VP8 + Vorbis for WebM', () => {
    const args = videoExportArgs(video({ container: 'webm', output: 'o.webm' }));
    expect(args).toEqual(expect.arrayContaining(['libvpx', 'libvorbis']));
  });
  it('stream-copies in fast mode and refuses copy to WebM', () => {
    expect(videoExportArgs(video({ mode: 'copy', height: 480 })).join(' ')).toContain('-c:v copy -c:a copy');
    expect(videoExportArgs(video({ mode: 'copy', height: 480 }))).not.toContain('-vf');
    expect(() => videoExportArgs(video({ mode: 'copy', container: 'webm' }))).toThrow();
  });
});

describe('audio replacement', () => {
  it('maps the second input as the soundtrack and stops at the shorter stream', () => {
    const args = videoExportArgs(video({ audio: 'replacement', replacementInput: '/in/karaoke.wav', range: { start: 5, end: 9 } }));
    const s = args.join(' ');
    expect(s).toContain('-ss 5.000 -i /in/a.mp4 -i /in/karaoke.wav -t 4.000');
    expect(s).toContain('-map 0:v:0 -map 1:a:0');
    expect(args).toContain('-shortest');
    expect(args).not.toContain('-an');
  });
  it('re-encodes only the audio in fast-copy mode', () => {
    const s = videoExportArgs(video({ mode: 'copy', audio: 'replacement', replacementInput: 'k.wav' })).join(' ');
    expect(s).toContain('-c:v copy -c:a aac');
  });
  it('works even when the source video is silent', () => {
    const args = videoExportArgs(video({ hasAudio: false, audio: 'replacement', replacementInput: 'k.wav' }));
    expect(args).toContain('1:a:0');
  });
  it('requires the replacement file', () => {
    expect(() => videoExportArgs(video({ audio: 'replacement' }))).toThrow();
  });
});

describe('audio formats', () => {
  it.each([
    ['mp3', 'libmp3lame'], ['m4a', 'aac'], ['flac', 'flac'], ['wav', 'pcm_s16le'],
  ] as const)('%s uses %s', (fmt, codec) => {
    expect(transcodeAudioArgs('in.wav', `o.${fmt}`, fmt, 320)).toContain(codec);
  });
});

describe('misc', () => {
  it('clamps bitrates', () => {
    expect(clampBitrate(1000)).toBe(320);
    expect(clampBitrate(8)).toBe(64);
    expect(clampBitrate(Number.NaN)).toBe(192);
  });
  it('decodes to stereo 16-bit WAV', () => {
    expect(decodeToWavArgs('i', 'o.wav')).toEqual(expect.arrayContaining(['-ac', '2', '-ar', '44100', 'pcm_s16le']));
  });
});
