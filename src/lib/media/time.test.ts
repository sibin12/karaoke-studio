import { describe, expect, it } from 'vitest';
import { clamp, formatTimecode, parseFfmpegLogTime, parseTimecode, toFfmpegTime } from './time';

describe('formatTimecode', () => {
  it('formats minutes, seconds and milliseconds', () => {
    expect(formatTimecode(0)).toBe('00:00.000');
    expect(formatTimecode(83.456)).toBe('01:23.456');
    expect(formatTimecode(3723.5)).toBe('1:02:03.500');
  });
  it('treats invalid input as zero', () => {
    expect(formatTimecode(Number.NaN)).toBe('00:00.000');
    expect(formatTimecode(-4)).toBe('00:00.000');
  });
  it('rounds without producing 1000 ms', () => {
    expect(formatTimecode(59.9996)).toBe('01:00.000');
  });
});

describe('parseTimecode', () => {
  it('round-trips formatted values', () => {
    for (const t of [0, 1.5, 83.456, 3723.5]) expect(parseTimecode(formatTimecode(t))).toBeCloseTo(t, 3);
  });
  it('accepts plain seconds', () => {
    expect(parseTimecode('83.25')).toBe(83.25);
    expect(parseTimecode(' 12 ')).toBe(12);
  });
  it('rejects malformed input', () => {
    for (const bad of ['', 'abc', '1:2:3:4', '1:75', '-3', '1:60:00', '1.5:20']) {
      expect(parseTimecode(bad)).toBeNull();
    }
  });
});

describe('clamp', () => {
  it('clamps and handles NaN', () => {
    expect(clamp(5, 0, 3)).toBe(3);
    expect(clamp(-1, 0, 3)).toBe(0);
    expect(clamp(Number.NaN, 1, 3)).toBe(1);
  });
});

describe('FFmpeg time helpers', () => {
  it('formats seconds for FFmpeg', () => {
    expect(toFfmpegTime(1.23456)).toBe('1.235');
    expect(toFfmpegTime(-2)).toBe('0.000');
  });
  it('reads time= from progress lines', () => {
    expect(parseFfmpegLogTime('frame=  120 fps=30 q=28.0 size=1024kB time=00:01:02.34 bitrate=')).toBeCloseTo(62.34);
    expect(parseFfmpegLogTime('size=N/A time=-00:00:00.02 bitrate=N/A')).toBe(0);
    expect(parseFfmpegLogTime('Stream mapping:')).toBeNull();
  });
});
