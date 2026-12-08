import { describe, expect, it } from 'vitest';
import { initialState, reducer, type ProjectState, type Source } from './project';

const source = { duration: 60, format: { kind: 'video', extension: 'mp4', label: 'MP4' } } as unknown as Source;
const loaded = (): ProjectState => reducer(initialState, { type: 'load-source', source });

describe('project reducer', () => {
  it('opens the karaoke screen with the full clip on load', () => {
    const s = loaded();
    expect(s.screen).toBe('karaoke');
    expect(s.prep.edit.segments).toEqual([{ start: 0, end: 60 }]);
    expect(s.clip).toEqual({ start: 0, end: 60 });
  });
  it('blocks leaving the import screen without media', () => {
    expect(reducer(initialState, { type: 'go', screen: 'export' }).screen).toBe('home');
  });
  it('keeps in before out', () => {
    let s = reducer(loaded(), { type: 'set-out', time: 10 });
    s = reducer(s, { type: 'set-in', time: 20 });
    expect(s.clip.start).toBeLessThan(s.clip.end);
    expect(s.clip.end).toBe(10);
  });
  it('trims to a normalised selection', () => {
    let s = reducer(loaded(), { type: 'select', selection: { start: 40, end: 15 } });
    expect(s.selection).toEqual({ start: 15, end: 40 });
    s = reducer(s, { type: 'trim-to-selection' });
    expect(s.clip).toEqual({ start: 15, end: 40 });
    expect(s.selection).toBeNull();
  });
  it('clamps clips to the media length and ignores tiny ones', () => {
    const s = reducer(loaded(), { type: 'set-clip', clip: { start: -5, end: 500 } });
    expect(s.clip).toEqual({ start: 0, end: 60 });
    expect(reducer(s, { type: 'set-clip', clip: { start: 3, end: 3.01 } }).clip).toEqual(s.clip);
  });
});

describe('intent routing', () => {
  it.each([
    ['karaoke', 'video', 'karaoke'],
    ['trim', 'video', 'prepare'],
    ['video', 'video', 'video'],
    ['video', 'audio', 'karaoke'],
  ] as const)('intent %s with %s goes to %s', (intent, kind, screen) => {
    const src = { ...source, format: { kind, extension: 'x', label: 'X' } } as Source;
    let s = reducer(initialState, { type: 'intent', intent });
    s = reducer(s, { type: 'load-source', source: src });
    expect(s.screen).toBe(screen);
  });
  it('refuses the video screen for audio files', () => {
    const src = { ...source, format: { kind: 'audio', extension: 'mp3', label: 'MP3' } } as Source;
    const s = reducer(initialState, { type: 'load-source', source: src });
    expect(reducer(s, { type: 'go', screen: 'video' }).screen).toBe('karaoke');
  });
});

describe('competition prep history', () => {
  const edit = (end: number) => ({ segments: [{ start: 0, end }], gainDb: 0, fadeIn: 0, fadeOut: 0, introSilence: 0, normalize: false, fixes: [] });
  it('undoes and redoes edits', () => {
    let s = loaded();
    s = reducer(s, { type: 'prep-edit', edit: edit(50) });
    s = reducer(s, { type: 'prep-edit', edit: edit(40) });
    expect(s.prep.edit.segments[0]!.end).toBe(40);
    s = reducer(s, { type: 'prep-undo' });
    expect(s.prep.edit.segments[0]!.end).toBe(50);
    s = reducer(s, { type: 'prep-undo' });
    expect(s.prep.edit.segments[0]!.end).toBe(60);
    expect(reducer(s, { type: 'prep-undo' })).toBe(s);
    s = reducer(s, { type: 'prep-redo' });
    expect(s.prep.edit.segments[0]!.end).toBe(50);
    // A new edit clears the redo stack.
    s = reducer(s, { type: 'prep-edit', edit: edit(30) });
    expect(s.prep.future).toHaveLength(0);
  });
  it('merges rapid edits with the same key into one undo step', () => {
    let s = loaded();
    s = reducer(s, { type: 'prep-edit', edit: edit(59), coalesce: 'end', at: 1000 });
    s = reducer(s, { type: 'prep-edit', edit: edit(55), coalesce: 'end', at: 1100 });
    s = reducer(s, { type: 'prep-edit', edit: edit(50), coalesce: 'end', at: 1200 });
    expect(s.prep.past).toHaveLength(1);
    s = reducer(s, { type: 'prep-edit', edit: edit(45), coalesce: 'end', at: 5000 }); // later: new step
    expect(s.prep.past).toHaveLength(2);
    s = reducer(s, { type: 'prep-undo' });
    s = reducer(s, { type: 'prep-undo' });
    expect(s.prep.edit.segments[0]!.end).toBe(60);
  });

  it('adds a late-finishing fix on top of edits made meanwhile', () => {
    let s = reducer(loaded(), { type: 'prep-edit', edit: edit(50) });
    s = reducer(s, { type: 'prep-add-fix', fix: { id: 'c', kind: 'clean', start: 1, end: 2 } });
    expect(s.prep.edit.segments[0]!.end).toBe(50);
    expect(s.prep.edit.fixes).toHaveLength(1);
    s = reducer(s, { type: 'prep-undo' });
    expect(s.prep.edit.fixes).toHaveLength(0);
  });

  it('reset is undoable', () => {
    let s = reducer(loaded(), { type: 'prep-edit', edit: edit(10) });
    s = reducer(s, { type: 'prep-reset' });
    expect(s.prep.edit.segments[0]!.end).toBe(60);
    s = reducer(s, { type: 'prep-undo' });
    expect(s.prep.edit.segments[0]!.end).toBe(10);
  });
  it('only allows karaoke tracks once stems exist', () => {
    expect(reducer(loaded(), { type: 'prep-track', track: 'karaoke' }).prep.track).toBe('original');
  });
});

describe('karaoke results', () => {
  const stems = (method: 'ai' | 'basic') => ({ method, instrumental: {} as AudioBuffer, vocals: {} as AudioBuffer, detail: method });
  it('keeps the AI result when Basic is tried afterwards, and can switch back', () => {
    let s = loaded();
    s = reducer(s, { type: 'stems', stems: stems('ai') });
    s = reducer(s, { type: 'stems', stems: stems('basic') });
    expect(s.stems?.method).toBe('basic');
    expect(s.results.ai?.method).toBe('ai');
    s = reducer(s, { type: 'use-stems', method: 'ai' });
    expect(s.stems?.method).toBe('ai');
  });
  it('can store Basic without replacing the AI version in use', () => {
    let s = reducer(loaded(), { type: 'stems', stems: stems('ai') });
    s = reducer(s, { type: 'stems', stems: stems('basic'), activate: false });
    expect(s.stems?.method).toBe('ai');
    expect(s.results.basic?.method).toBe('basic');
  });
  it('ignores switching to a version that was never made', () => {
    const s = reducer(loaded(), { type: 'stems', stems: stems('basic') });
    expect(reducer(s, { type: 'use-stems', method: 'ai' })).toBe(s);
  });
  it('forgets all versions when a new file is loaded', () => {
    let s = reducer(loaded(), { type: 'stems', stems: stems('ai') });
    s = reducer(s, { type: 'load-source', source });
    expect(s.results).toEqual({ ai: null, basic: null });
  });
});
