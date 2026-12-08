/**
 * Web Audio player for comparing versions of a song (original / karaoke /
 * vocals, or before / after editing). All tracks start together and only
 * their gains change, so switching is instant and stays in sync. Tracks of
 * different lengths can be switched with an explicit new position.
 */
export type PlayerListener = () => void;

export class AbPlayer {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private tracks = new Map<string, AudioBuffer>();
  private nodes = new Map<string, { src: AudioBufferSourceNode; gain: GainNode }>();
  private listeners = new Set<PlayerListener>();
  private startCtxTime = 0;
  private startOffset = 0;
  private stopAt: number | null = null;
  private rangeStart = 0;
  private _active = '';
  private _playing = false;
  private _offset = 0;
  private _volume = 1;
  private _revision = 0;
  loop = false;

  /** Increments on every state change (seek, play, pause, switch). */
  get revision(): number {
    return this._revision;
  }

  get active(): string {
    return this._active;
  }
  get playing(): boolean {
    return this._playing;
  }
  get duration(): number {
    return this.tracks.get(this._active)?.duration ?? 0;
  }
  get currentTime(): number {
    if (!this._playing || !this.ctx) return this._offset;
    return Math.min(this.duration, this.startOffset + (this.ctx.currentTime - this.startCtxTime));
  }

  subscribe(fn: PlayerListener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
  private notify() {
    this._revision += 1;
    this.listeners.forEach((fn) => fn());
  }

  private ensureContext(): AudioContext {
    if (!this.ctx) {
      this.ctx = new AudioContext({ latencyHint: 'playback' });
      this.master = this.ctx.createGain();
      this.master.gain.value = this._volume;
      this.master.connect(this.ctx.destination);
    }
    return this.ctx;
  }

  /** Replace the set of tracks. Keeps position and active key when possible. */
  setTracks(tracks: Record<string, AudioBuffer | null | undefined>, active?: string): void {
    const wasPlaying = this._playing;
    const t = this.currentTime;
    this.stopSources();
    this.tracks.clear();
    for (const [k, b] of Object.entries(tracks)) if (b) this.tracks.set(k, b);
    if (active && this.tracks.has(active)) this._active = active;
    else if (!this.tracks.has(this._active)) this._active = this.tracks.keys().next().value ?? '';
    this._offset = Math.min(t, this.duration);
    if (wasPlaying && this.tracks.size) this.start(this._offset, this.stopAt);
    else {
      this._playing = false;
      this.notify();
    }
  }

  hasTrack(key: string): boolean {
    return this.tracks.has(key);
  }

  /** Switch the audible track. Pass `at` when the tracks use different timelines. */
  setActive(key: string, at?: number): void {
    if (!this.tracks.has(key) || (key === this._active && at === undefined)) return;
    this._active = key;
    if (at !== undefined) {
      if (this._playing) this.start(at, null);
      else this._offset = Math.max(0, Math.min(at, this.duration));
    } else if (this._playing && this.ctx) {
      const now = this.ctx.currentTime;
      this.nodes.forEach(({ gain }, k) => {
        gain.gain.cancelScheduledValues(now);
        gain.gain.setValueAtTime(gain.gain.value, now);
        gain.gain.linearRampToValueAtTime(k === key ? 1 : 0, now + 0.025);
      });
    }
    this.notify();
  }

  /** Play from `from` (default: current position), optionally stopping at `to`. */
  play(from?: number, to?: number | null): void {
    if (!this.tracks.size) return;
    let start = from ?? this._offset;
    if (start >= this.duration - 0.01) start = 0;
    this.rangeStart = start;
    this.start(start, to ?? null);
  }

  pause(): void {
    if (!this._playing) return;
    this._offset = this.currentTime;
    this.stopSources();
    this._playing = false;
    this.notify();
  }

  toggle(): void {
    if (this._playing) this.pause();
    else this.play();
  }

  seek(t: number): void {
    const clamped = Math.max(0, Math.min(t, this.duration));
    if (this._playing) this.start(clamped, this.stopAt);
    else {
      this._offset = clamped;
      this.notify();
    }
  }

  setVolume(v: number): void {
    this._volume = v;
    if (this.master && this.ctx) this.master.gain.setTargetAtTime(v, this.ctx.currentTime, 0.01);
  }

  private start(offset: number, stopAt: number | null): void {
    const ctx = this.ensureContext();
    void ctx.resume();
    this.stopSources();
    const when = ctx.currentTime + 0.02;
    this.startCtxTime = when;
    this.startOffset = offset;
    this.stopAt = stopAt;
    for (const [key, buffer] of this.tracks) {
      if (offset >= buffer.duration) continue;
      const src = ctx.createBufferSource();
      src.buffer = buffer;
      const gain = ctx.createGain();
      gain.gain.value = key === this._active ? 1 : 0;
      src.connect(gain).connect(this.master!);
      src.start(when, offset, stopAt !== null ? Math.max(0, stopAt - offset) : undefined);
      if (key === this._active) {
        src.onended = () => {
          if (this.nodes.get(key)?.src !== src) return; // replaced by a newer start
          if (this.loop) this.start(stopAt !== null ? this.rangeStart : 0, stopAt);
          else {
            this._offset = stopAt ?? buffer.duration;
            this.stopSources();
            this._playing = false;
            this.notify();
          }
        };
      }
      this.nodes.set(key, { src, gain });
    }
    this._playing = true;
    this.notify();
  }

  private stopSources(): void {
    this.nodes.forEach(({ src, gain }) => {
      src.onended = null;
      try {
        src.stop();
      } catch {
        // never started
      }
      src.disconnect();
      gain.disconnect();
    });
    this.nodes.clear();
  }

  /** Release the audio device and all buffers. */
  dispose(): void {
    this.stopSources();
    this.tracks.clear();
    this._playing = false;
    this._offset = 0;
    void this.ctx?.close();
    this.ctx = null;
    this.master = null;
    this.notify();
  }
}
