import { describe, expect, it } from 'vitest';
import {
  deleteRange, deleteSegment, editedDuration, extendEnd, extendStart, initialEdit, isUnchanged, keepOnly,
  outputToSource, renderEdit, setEnd, setStart, sourceToOutput, splitAt,
} from './edit';

describe('edit operations', () => {
  const base = initialEdit(60);
  it('starts unchanged', () => {
    expect(isUnchanged(base, 60)).toBe(true);
    expect(editedDuration(base)).toBe(60);
  });
  it('deletes a middle section', () => {
    const e = deleteRange(base, 20, 30);
    expect(e.segments).toEqual([{ start: 0, end: 20 }, { start: 30, end: 60 }]);
    expect(editedDuration(e)).toBe(50);
  });
  it('trims start and end', () => {
    let e = setStart(base, 5);
    e = setEnd(e, 50);
    expect(e.segments).toEqual([{ start: 5, end: 50 }]);
    expect(keepOnly(base, 10, 12).segments).toEqual([{ start: 10, end: 12 }]);
  });
  it('can drag markers back outwards', () => {
    let e = setStart(setEnd(base, 40), 10);
    e = extendStart(e, 2);
    e = extendEnd(e, 55, 60);
    expect(e.segments).toEqual([{ start: 2, end: 55 }]);
    expect(extendEnd(e, 99, 60).segments[0]!.end).toBe(60);
  });
  it('splits and deletes sections', () => {
    let e = splitAt(base, 15);
    e = splitAt(e, 45);
    expect(e.segments).toHaveLength(3);
    e = deleteSegment(e, 1);
    expect(e.segments).toEqual([{ start: 0, end: 15 }, { start: 45, end: 60 }]);
    expect(deleteSegment(initialEdit(5), 0).segments).toHaveLength(1);
    expect(splitAt(base, 0.01)).toBe(base);
  });
  it('never deletes everything', () => {
    expect(deleteRange(base, 0, 60)).toBe(base);
  });
  it('maps time between output and source', () => {
    const e = { ...deleteRange(base, 20, 30), introSilence: 2 };
    expect(outputToSource(e, 1)).toBe(0);
    expect(outputToSource(e, 12)).toBe(10);
    expect(outputToSource(e, 25)).toBe(33);
    expect(sourceToOutput(e, 33)).toBe(25);
    expect(sourceToOutput(e, 25)).toBeNull();
  });
});

describe('renderEdit', () => {
  const sr = 1000;
  const ramp = Float32Array.from({ length: 10_000 }, (_, i) => (i % 100) / 200 + 0.1); // 10 s, values 0.1–0.6

  it('concatenates segments and prepends silence', () => {
    const e = { ...deleteRange(initialEdit(10), 2, 5), introSilence: 1 };
    const { channels } = renderEdit([ramp], sr, e);
    expect(channels[0]!.length).toBe(1000 + 7000);
    expect(channels[0]![500]).toBe(0);
    expect(channels[0]![1000 + 1000]).toBeCloseTo(ramp[1000]!, 5);
    // Inside the second segment, away from the join fade.
    expect(channels[0]![1000 + 2000 + 500]).toBeCloseTo(ramp[5500]!, 5);
  });

  it('fades the edges to silence', () => {
    const { channels } = renderEdit([ramp], sr, { ...initialEdit(10), fadeIn: 1, fadeOut: 2 });
    expect(channels[0]![0]).toBe(0);
    expect(Math.abs(channels[0]![9999]!)).toBeLessThan(1e-3);
    expect(channels[0]![5000]).toBeCloseTo(ramp[5000]!, 5);
  });

  it('normalises to -1 dBFS and applies gain', () => {
    const { channels } = renderEdit([ramp], sr, { ...initialEdit(10), normalize: true });
    const p = Math.max(...channels[0]!);
    expect(p).toBeCloseTo(10 ** (-1 / 20), 3);
    const quieter = renderEdit([ramp], sr, { ...initialEdit(10), gainDb: -6 });
    expect(quieter.channels[0]![50]).toBeCloseTo(ramp[50]! * 10 ** (-6 / 20), 5);
  });

  it('limits instead of clipping', () => {
    const r = renderEdit([ramp], sr, { ...initialEdit(10), gainDb: 12 });
    expect(r.limited).toBe(true);
    expect(Math.max(...r.channels[0]!)).toBeLessThan(1);
  });

  it('does not modify the source', () => {
    const copy = ramp.slice();
    renderEdit([ramp], sr, { ...initialEdit(10), gainDb: -20, fadeIn: 2 });
    expect(ramp).toEqual(copy);
  });
});
