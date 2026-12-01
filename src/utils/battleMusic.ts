const BATTLE_MUSIC_ENABLED_KEY = 'aksara_latih_battle_music_enabled_v1';
const BATTLE_MUSIC_VOLUME_KEY = 'aksara_latih_battle_music_volume_v1';

export const DEFAULT_MUSIC_ENABLED = true;
export const DEFAULT_MUSIC_VOLUME = 0.78; // Clear, louder, comfortable default volume for mobile & desktop

export function loadBattleMusicEnabled(): boolean {
  try {
    const val = localStorage.getItem(BATTLE_MUSIC_ENABLED_KEY);
    if (val === 'false') return false;
    return DEFAULT_MUSIC_ENABLED;
  } catch {
    return DEFAULT_MUSIC_ENABLED;
  }
}

export function saveBattleMusicEnabled(enabled: boolean): boolean {
  try {
    localStorage.setItem(BATTLE_MUSIC_ENABLED_KEY, enabled ? 'true' : 'false');
  } catch {
    // Ignore storage quota or WebView storage restrictions
  }
  return enabled;
}

export function loadBattleMusicVolume(): number {
  try {
    const raw = localStorage.getItem(BATTLE_MUSIC_VOLUME_KEY);
    if (!raw) return DEFAULT_MUSIC_VOLUME;
    const parsed = Number(raw);
    if (!Number.isFinite(parsed)) return DEFAULT_MUSIC_VOLUME;
    return Math.min(1, Math.max(0, parsed));
  } catch {
    return DEFAULT_MUSIC_VOLUME;
  }
}

export function saveBattleMusicVolume(volume: number): number {
  const clamped = Number.isFinite(volume)
    ? Math.min(1, Math.max(0, volume))
    : DEFAULT_MUSIC_VOLUME;
  try {
    localStorage.setItem(BATTLE_MUSIC_VOLUME_KEY, clamped.toFixed(2));
  } catch {
    // Ignore storage quota or WebView storage restrictions
  }
  return clamped;
}

// =====================================================================
// MULTI-TRACK PROCEDURAL AMBIENT-STRATEGY BGM SYNTHESIZER (ROYALTY-FREE)
// 4 original tracks picked randomly per session (never repeating back-to-back)
// =====================================================================
const LOOKAHEAD_SEC = 0.36;
const SCHEDULER_INTERVAL_MS = 100;

interface ChordBar {
  bassHz: number;
  padHz: number[];
  arpA: Array<number | null>; // 8 eighth-note steps
  arpB: Array<number | null>; // subtle variation on alternate phrases
}

type PluckStyle = 'crystal' | 'marimba' | 'bell' | 'electric';

export interface MusicTrackPreset {
  id: string;
  name: string;
  bpm: number;
  pluckStyle: PluckStyle;
  bassSteps: number[]; // step indices within 0..7 to trigger bass
  pulseSteps: number[]; // step indices within 0..7 for subtle rhythmic pulse
  progression: ChordBar[];
}

const NOTE_HZ = {
  F2: 87.31,
  G2: 98.0,
  Ab2: 103.83,
  A2: 110.0,
  Bb2: 116.54,
  B2: 123.47,
  C3: 130.81,
  Db3: 138.59,
  D3: 146.83,
  Eb3: 155.56,
  E3: 164.81,
  F3: 174.61,
  Fs3: 185.0,
  G3: 196.0,
  Ab3: 207.65,
  A3: 220.0,
  Bb3: 233.08,
  B3: 246.94,
  C4: 261.63,
  Db4: 277.18,
  D4: 293.66,
  Eb4: 311.13,
  E4: 329.63,
  F4: 349.23,
  Fs4: 369.99,
  G4: 392.0,
  Ab4: 415.3,
  A4: 440.0,
  Bb4: 466.16,
  B4: 493.88,
  C5: 523.25,
  Db5: 554.37,
  D5: 587.33,
  Eb5: 622.25,
  E5: 659.25,
  F5: 698.46,
  Fs5: 739.99,
  G5: 783.99,
  Ab5: 830.61,
  A5: 880.0,
} as const;

export const BGM_TRACK_PRESETS: readonly MusicTrackPreset[] = [
  {
    id: 'fokus-taktis',
    name: 'Fokus Taktis',
    bpm: 82,
    pluckStyle: 'crystal',
    bassSteps: [0, 4],
    pulseSteps: [2, 6],
    progression: [
      // Bar 0: Dm9
      {
        bassHz: NOTE_HZ.D3,
        padHz: [NOTE_HZ.F4, NOTE_HZ.A4, NOTE_HZ.C5, NOTE_HZ.E5],
        arpA: [NOTE_HZ.A4, null, NOTE_HZ.E5, NOTE_HZ.F5, null, NOTE_HZ.C5, NOTE_HZ.A4, null],
        arpB: [NOTE_HZ.D5, null, NOTE_HZ.E5, null, NOTE_HZ.C5, NOTE_HZ.A4, null, NOTE_HZ.E5],
      },
      // Bar 1: Bbmaj7
      {
        bassHz: NOTE_HZ.Bb2,
        padHz: [NOTE_HZ.D4, NOTE_HZ.F4, NOTE_HZ.A4, NOTE_HZ.C5],
        arpA: [NOTE_HZ.F4, null, NOTE_HZ.C5, null, NOTE_HZ.D5, NOTE_HZ.A4, null, NOTE_HZ.F4],
        arpB: [NOTE_HZ.A4, null, NOTE_HZ.D5, NOTE_HZ.F5, null, NOTE_HZ.C5, null, NOTE_HZ.A4],
      },
      // Bar 2: Gm9
      {
        bassHz: NOTE_HZ.G2,
        padHz: [NOTE_HZ.Bb3, NOTE_HZ.D4, NOTE_HZ.F4, NOTE_HZ.A4],
        arpA: [NOTE_HZ.D4, null, NOTE_HZ.A4, NOTE_HZ.Bb4, null, NOTE_HZ.F4, NOTE_HZ.D4, null],
        arpB: [NOTE_HZ.G4, null, NOTE_HZ.A4, null, NOTE_HZ.F4, NOTE_HZ.D4, null, NOTE_HZ.Bb4],
      },
      // Bar 3: Am7 / Asus4
      {
        bassHz: NOTE_HZ.A2,
        padHz: [NOTE_HZ.C4, NOTE_HZ.E4, NOTE_HZ.G4, NOTE_HZ.D5],
        arpA: [NOTE_HZ.E4, null, NOTE_HZ.G4, null, NOTE_HZ.D5, NOTE_HZ.C5, null, NOTE_HZ.E5],
        arpB: [NOTE_HZ.E4, null, NOTE_HZ.A4, NOTE_HZ.C5, null, NOTE_HZ.E5, null, NOTE_HZ.D5],
      },
    ],
  },
  {
    id: 'horison-digital',
    name: 'Horison Digital',
    bpm: 86,
    pluckStyle: 'electric',
    bassSteps: [0, 3, 6],
    pulseSteps: [1, 5],
    progression: [
      // Bar 0: Em9
      {
        bassHz: NOTE_HZ.E3,
        padHz: [NOTE_HZ.G4, NOTE_HZ.B4, NOTE_HZ.D5, NOTE_HZ.Fs5],
        arpA: [NOTE_HZ.B4, NOTE_HZ.Fs5, null, NOTE_HZ.D5, null, NOTE_HZ.G4, NOTE_HZ.B4, null],
        arpB: [NOTE_HZ.E5, null, NOTE_HZ.Fs5, NOTE_HZ.D5, null, NOTE_HZ.B4, null, NOTE_HZ.G4],
      },
      // Bar 1: Cmaj9
      {
        bassHz: NOTE_HZ.C3,
        padHz: [NOTE_HZ.E4, NOTE_HZ.G4, NOTE_HZ.B4, NOTE_HZ.D5],
        arpA: [NOTE_HZ.G4, null, NOTE_HZ.D5, null, NOTE_HZ.E5, NOTE_HZ.B4, null, NOTE_HZ.G4],
        arpB: [NOTE_HZ.B4, NOTE_HZ.E5, null, NOTE_HZ.G5, null, NOTE_HZ.D5, NOTE_HZ.B4, null],
      },
      // Bar 2: Am9
      {
        bassHz: NOTE_HZ.A2,
        padHz: [NOTE_HZ.C4, NOTE_HZ.E4, NOTE_HZ.G4, NOTE_HZ.B4],
        arpA: [NOTE_HZ.E4, null, NOTE_HZ.B4, NOTE_HZ.C5, null, NOTE_HZ.G4, NOTE_HZ.E4, null],
        arpB: [NOTE_HZ.A4, null, NOTE_HZ.B4, null, NOTE_HZ.G4, NOTE_HZ.E4, null, NOTE_HZ.D5],
      },
      // Bar 3: Bm7
      {
        bassHz: NOTE_HZ.B2,
        padHz: [NOTE_HZ.D4, NOTE_HZ.Fs4, NOTE_HZ.A4, NOTE_HZ.E5],
        arpA: [NOTE_HZ.Fs4, null, NOTE_HZ.A4, null, NOTE_HZ.E5, NOTE_HZ.D5, null, NOTE_HZ.Fs5],
        arpB: [NOTE_HZ.Fs4, NOTE_HZ.B4, null, NOTE_HZ.D5, null, NOTE_HZ.Fs5, null, NOTE_HZ.E5],
      },
    ],
  },
  {
    id: 'logika-tenang',
    name: 'Logika Tenang',
    bpm: 78,
    pluckStyle: 'marimba',
    bassSteps: [0, 4],
    pulseSteps: [2, 6],
    progression: [
      // Bar 0: Fm9
      {
        bassHz: NOTE_HZ.F2,
        padHz: [NOTE_HZ.Ab3, NOTE_HZ.C4, NOTE_HZ.Eb4, NOTE_HZ.G4],
        arpA: [NOTE_HZ.C5, null, NOTE_HZ.G4, null, NOTE_HZ.Eb5, NOTE_HZ.C5, null, NOTE_HZ.Ab4],
        arpB: [NOTE_HZ.G4, null, NOTE_HZ.C5, NOTE_HZ.Eb5, null, NOTE_HZ.Ab4, null, NOTE_HZ.G4],
      },
      // Bar 1: Dbmaj7
      {
        bassHz: NOTE_HZ.Db3,
        padHz: [NOTE_HZ.F4, NOTE_HZ.Ab4, NOTE_HZ.C5, NOTE_HZ.Eb5],
        arpA: [NOTE_HZ.Ab4, null, NOTE_HZ.Eb5, null, NOTE_HZ.F5, NOTE_HZ.C5, null, NOTE_HZ.Ab4],
        arpB: [NOTE_HZ.C5, null, NOTE_HZ.F5, null, NOTE_HZ.Eb5, NOTE_HZ.Ab4, NOTE_HZ.F4, null],
      },
      // Bar 2: Bbm7
      {
        bassHz: NOTE_HZ.Bb2,
        padHz: [NOTE_HZ.Db4, NOTE_HZ.F4, NOTE_HZ.Ab4, NOTE_HZ.C5],
        arpA: [NOTE_HZ.F4, null, NOTE_HZ.C5, NOTE_HZ.Db5, null, NOTE_HZ.Ab4, NOTE_HZ.F4, null],
        arpB: [NOTE_HZ.Bb4, null, NOTE_HZ.C5, null, NOTE_HZ.Ab4, NOTE_HZ.F4, null, NOTE_HZ.Db5],
      },
      // Bar 3: Cm7
      {
        bassHz: NOTE_HZ.C3,
        padHz: [NOTE_HZ.Eb4, NOTE_HZ.G4, NOTE_HZ.Bb4, NOTE_HZ.F5],
        arpA: [NOTE_HZ.G4, null, NOTE_HZ.Bb4, null, NOTE_HZ.F5, NOTE_HZ.Eb5, null, NOTE_HZ.G5],
        arpB: [NOTE_HZ.G4, null, NOTE_HZ.C5, NOTE_HZ.Eb5, null, NOTE_HZ.G5, null, NOTE_HZ.F5],
      },
    ],
  },
  {
    id: 'orbit-puzzle',
    name: 'Orbit Puzzle',
    bpm: 90,
    pluckStyle: 'bell',
    bassSteps: [0, 2, 4, 6],
    pulseSteps: [1, 3, 5, 7],
    progression: [
      // Bar 0: Am9
      {
        bassHz: NOTE_HZ.A2,
        padHz: [NOTE_HZ.C4, NOTE_HZ.E4, NOTE_HZ.G4, NOTE_HZ.B4],
        arpA: [NOTE_HZ.E5, null, NOTE_HZ.B4, NOTE_HZ.C5, null, NOTE_HZ.G4, NOTE_HZ.B4, null],
        arpB: [NOTE_HZ.A4, NOTE_HZ.E5, null, NOTE_HZ.G5, null, NOTE_HZ.E5, NOTE_HZ.B4, null],
      },
      // Bar 1: Fmaj9
      {
        bassHz: NOTE_HZ.F2,
        padHz: [NOTE_HZ.A3, NOTE_HZ.C4, NOTE_HZ.E4, NOTE_HZ.G4],
        arpA: [NOTE_HZ.C5, null, NOTE_HZ.G4, null, NOTE_HZ.A4, NOTE_HZ.E5, null, NOTE_HZ.C5],
        arpB: [NOTE_HZ.F4, null, NOTE_HZ.C5, NOTE_HZ.E5, null, NOTE_HZ.G5, null, NOTE_HZ.E5],
      },
      // Bar 2: Dm9
      {
        bassHz: NOTE_HZ.D3,
        padHz: [NOTE_HZ.F4, NOTE_HZ.A4, NOTE_HZ.C5, NOTE_HZ.E5],
        arpA: [NOTE_HZ.A4, null, NOTE_HZ.E5, NOTE_HZ.F5, null, NOTE_HZ.C5, NOTE_HZ.A4, null],
        arpB: [NOTE_HZ.D5, NOTE_HZ.A4, null, NOTE_HZ.E5, null, NOTE_HZ.C5, null, NOTE_HZ.F5],
      },
      // Bar 3: Em7
      {
        bassHz: NOTE_HZ.E3,
        padHz: [NOTE_HZ.G4, NOTE_HZ.B4, NOTE_HZ.D5, NOTE_HZ.G5],
        arpA: [NOTE_HZ.B4, null, NOTE_HZ.D5, null, NOTE_HZ.G5, NOTE_HZ.E5, null, NOTE_HZ.B4],
        arpB: [NOTE_HZ.E4, null, NOTE_HZ.B4, NOTE_HZ.D5, null, NOTE_HZ.G5, null, NOTE_HZ.E5],
      },
    ],
  },
] as const;

export function pickRandomTrackIndex(
  totalTracks: number,
  previousIndex: number | null,
  randomFn: () => number = Math.random
): number {
  if (totalTracks <= 1) return 0;
  const candidates: number[] = [];
  for (let i = 0; i < totalTracks; i += 1) {
    if (i !== previousIndex) {
      candidates.push(i);
    }
  }
  const pool = candidates.length > 0 ? candidates : [0];
  const raw = Math.floor(Math.min(0.999999, Math.max(0, randomFn())) * pool.length);
  return pool[raw] ?? 0;
}

export function computePerceptualMusicGain(vol: number): number {
  const safe = Math.min(1, Math.max(0, vol));
  if (safe <= 0) return 0;
  // Boosted perceptual curve routed safely through compressor + brickwall limiter (zero clipping)
  return Math.pow(safe, 1.05) * 1.18;
}

type AutoplayListener = (blocked: boolean) => void;
type TrackListener = (trackName: string) => void;

class BattleMusicEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private dryBus: GainNode | null = null;
  private delaySend: GainNode | null = null;
  private delayNode: DelayNode | null = null;
  private schedulerId: number | null = null;
  private stopSuspendTimerId: number | null = null;

  private isPlaying = false;
  private isDesiredPlaying = false;
  private volume = DEFAULT_MUSIC_VOLUME;
  private generationId = 0;

  private activeTrackIndex = 0;
  private lastTrackIndex: number | null = null;
  private stepIndex = 0;
  private phraseIndex = 0;
  private nextStepTime = 0;

  private autoplayBlocked = false;
  private autoplayListeners = new Set<AutoplayListener>();
  private trackListeners = new Set<TrackListener>();
  private unlockListenerAttached = false;
  private visibilityListenerAttached = false;

  private get activeTrack(): MusicTrackPreset {
    return BGM_TRACK_PRESETS[this.activeTrackIndex] || BGM_TRACK_PRESETS[0];
  }

  private get eighthNoteSec(): number {
    return 60 / this.activeTrack.bpm / 2;
  }

  public getCurrentTrackName(): string {
    return this.activeTrack.name;
  }

  private notifyTrackChange(): void {
    const name = this.activeTrack.name;
    for (const listener of this.trackListeners) {
      try {
        listener(name);
      } catch {
        // Ignore listener error
      }
    }
  }

  public subscribeTrackChange(listener: TrackListener): () => void {
    this.trackListeners.add(listener);
    listener(this.activeTrack.name);
    return () => {
      this.trackListeners.delete(listener);
    };
  }

  private setAutoplayBlocked(blocked: boolean): void {
    if (this.autoplayBlocked === blocked) return;
    this.autoplayBlocked = blocked;
    for (const listener of this.autoplayListeners) {
      try {
        listener(blocked);
      } catch {
        // Ignore listener errors
      }
    }
  }

  public subscribeAutoplayBlocked(listener: AutoplayListener): () => void {
    this.autoplayListeners.add(listener);
    listener(this.autoplayBlocked);
    return () => {
      this.autoplayListeners.delete(listener);
    };
  }

  private ensureAudioGraph(): AudioContext | null {
    try {
      if (typeof window === 'undefined') return null;
      const AudioCtxCtor =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtxCtor) return null;

      if (!this.ctx || this.ctx.state === 'closed') {
        try {
          this.ctx = new AudioCtxCtor({ latencyHint: 'playback' });
        } catch {
          this.ctx = new AudioCtxCtor();
        }
        this.masterGain = null;
        this.dryBus = null;
        this.delaySend = null;
        this.delayNode = null;
      }

      const ctx = this.ctx;
      if (!this.masterGain || !this.dryBus || !this.delaySend || !this.delayNode) {
        // Sub-bass highpass eliminates low-end speaker buzz/rattle on mobile WebViews
        const subRumbleFilter = ctx.createBiquadFilter();
        subRumbleFilter.type = 'highpass';
        subRumbleFilter.frequency.setValueAtTime(48, ctx.currentTime);
        subRumbleFilter.Q.setValueAtTime(0.7, ctx.currentTime);

        // Presence EQ focuses warmth and loudness into small speaker sweet spot
        const warmthEq = ctx.createBiquadFilter();
        warmthEq.type = 'peaking';
        warmthEq.frequency.setValueAtTime(1150, ctx.currentTime);
        warmthEq.Q.setValueAtTime(0.85, ctx.currentTime);
        warmthEq.gain.setValueAtTime(3.5, ctx.currentTime);

        // Gentle high-frequency smoothing removes harsh digital edge
        const softTopFilter = ctx.createBiquadFilter();
        softTopFilter.type = 'lowpass';
        softTopFilter.frequency.setValueAtTime(6200, ctx.currentTime);
        softTopFilter.Q.setValueAtTime(0.6, ctx.currentTime);

        const makeupGain = ctx.createGain();
        makeupGain.gain.setValueAtTime(1.45, ctx.currentTime);

        const compressor = ctx.createDynamicsCompressor();
        compressor.threshold.setValueAtTime(-18, ctx.currentTime);
        compressor.knee.setValueAtTime(24, ctx.currentTime);
        compressor.ratio.setValueAtTime(4.2, ctx.currentTime);
        compressor.attack.setValueAtTime(0.01, ctx.currentTime);
        compressor.release.setValueAtTime(0.22, ctx.currentTime);

        // Brickwall safety limiter guarantees 0 dBFS ceiling (no crackling/clipping)
        const limiter = ctx.createDynamicsCompressor();
        limiter.threshold.setValueAtTime(-1.2, ctx.currentTime);
        limiter.knee.setValueAtTime(0, ctx.currentTime);
        limiter.ratio.setValueAtTime(20, ctx.currentTime);
        limiter.attack.setValueAtTime(0.001, ctx.currentTime);
        limiter.release.setValueAtTime(0.08, ctx.currentTime);

        const master = ctx.createGain();
        master.gain.setValueAtTime(0.0001, ctx.currentTime);

        const dry = ctx.createGain();
        dry.gain.setValueAtTime(1, ctx.currentTime);

        const delay = ctx.createDelay(1.0);
        delay.delayTime.setValueAtTime(this.eighthNoteSec * 0.75, ctx.currentTime);

        const delayFilter = ctx.createBiquadFilter();
        delayFilter.type = 'lowpass';
        delayFilter.frequency.setValueAtTime(1350, ctx.currentTime);

        const feedback = ctx.createGain();
        feedback.gain.setValueAtTime(0.22, ctx.currentTime);

        const wetReturn = ctx.createGain();
        wetReturn.gain.setValueAtTime(0.24, ctx.currentTime);

        const send = ctx.createGain();
        send.gain.setValueAtTime(1, ctx.currentTime);

        dry.connect(master);
        send.connect(delay);
        delay.connect(delayFilter);
        delayFilter.connect(feedback);
        feedback.connect(delay);
        delayFilter.connect(wetReturn);
        wetReturn.connect(master);

        master.connect(subRumbleFilter);
        subRumbleFilter.connect(warmthEq);
        warmthEq.connect(softTopFilter);
        softTopFilter.connect(makeupGain);
        makeupGain.connect(compressor);
        compressor.connect(limiter);
        limiter.connect(ctx.destination);

        this.masterGain = master;
        this.dryBus = dry;
        this.delaySend = send;
        this.delayNode = delay;
      }

      return ctx;
    } catch {
      return null;
    }
  }

  private attachUnlockListeners(): void {
    if (typeof window === 'undefined' || this.unlockListenerAttached) return;
    this.unlockListenerAttached = true;

    const handleUserUnlock = () => {
      void this.tryUnlockFromGesture();
    };

    window.addEventListener('pointerdown', handleUserUnlock, { passive: true });
    window.addEventListener('touchstart', handleUserUnlock, { passive: true });
    window.addEventListener('keydown', handleUserUnlock, { passive: true });
  }

  private attachVisibilityListener(): void {
    if (typeof document === 'undefined' || this.visibilityListenerAttached) return;
    this.visibilityListenerAttached = true;

    document.addEventListener('visibilitychange', () => {
      if (!this.isDesiredPlaying || !this.ctx) return;
      if (document.hidden) {
        if (this.schedulerId !== null) {
          window.clearInterval(this.schedulerId);
          this.schedulerId = null;
        }
        try {
          if (this.masterGain) {
            this.masterGain.gain.setTargetAtTime(0.0001, this.ctx.currentTime, 0.05);
          }
          if (this.ctx.state === 'running') {
            void this.ctx.suspend().catch(() => {});
          }
        } catch {
          // Ignore WebView suspend errors
        }
      } else if (this.isPlaying) {
        this.resumeActiveLoop();
      }
    });
  }

  public async tryUnlockFromGesture(): Promise<void> {
    try {
      const ctx = this.ensureAudioGraph();
      if (!ctx) return;
      if (ctx.state === 'suspended') {
        await ctx.resume();
      }
      if (ctx.state === 'running') {
        this.setAutoplayBlocked(false);
        if (this.isDesiredPlaying && !this.isPlaying) {
          this.start(this.volume);
        } else if (this.isPlaying && this.schedulerId === null && !document.hidden) {
          this.resumeActiveLoop();
        }
      }
    } catch {
      // Ignore unlock failure safely
    }
  }

  /**
   * Call synchronously inside user click/tap events so mobile browsers & Android WebView
   * unlock AudioContext cleanly before playback begins.
   */
  public prime(): void {
    try {
      const ctx = this.ensureAudioGraph();
      if (!ctx) return;
      this.attachUnlockListeners();
      if (ctx.state === 'suspended') {
        void ctx
          .resume()
          .then(() => {
            if (this.ctx?.state === 'running') {
              this.setAutoplayBlocked(false);
            }
          })
          .catch(() => {});
      }
    } catch {
      // Safe no-op
    }
  }

  private triggerPadChord(time: number, bar: ChordBar): void {
    if (!this.ctx || !this.dryBus) return;
    const ctx = this.ctx;
    const duration = this.eighthNoteSec * 8;

    try {
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(680, time);
      filter.frequency.linearRampToValueAtTime(960, time + duration * 0.45);
      filter.frequency.linearRampToValueAtTime(640, time + duration);

      const chordGain = ctx.createGain();
      chordGain.gain.setValueAtTime(0.00001, time);
      chordGain.gain.linearRampToValueAtTime(0.088, time + 0.65);
      chordGain.gain.linearRampToValueAtTime(0.075, time + duration - 0.65);
      chordGain.gain.exponentialRampToValueAtTime(0.0001, time + duration + 0.14);
      chordGain.gain.linearRampToValueAtTime(0, time + duration + 0.2);

      filter.connect(chordGain);
      chordGain.connect(this.dryBus);

      bar.padHz.forEach((freq, idx) => {
        const osc = ctx.createOscillator();
        osc.type = 'sine';
        osc.detune.setValueAtTime((idx - 1.5) * 3.0, time);
        osc.frequency.setValueAtTime(freq, time);
        osc.connect(filter);
        osc.start(time);
        osc.stop(time + duration + 0.22);
      });
    } catch {
      // Ignore transient scheduling failure
    }
  }

  private triggerBassNote(time: number, freq: number, durationSteps: number): void {
    if (!this.ctx || !this.dryBus) return;
    const ctx = this.ctx;
    const duration = this.eighthNoteSec * durationSteps;

    try {
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(340, time);

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.00001, time);
      gain.gain.linearRampToValueAtTime(0.185, time + 0.045);
      gain.gain.exponentialRampToValueAtTime(0.0001, time + Math.max(0.08, duration - 0.02));
      gain.gain.linearRampToValueAtTime(0, time + duration + 0.02);

      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, time);

      osc.connect(filter);
      filter.connect(gain);
      gain.connect(this.dryBus);

      osc.start(time);
      osc.stop(time + duration + 0.04);
    } catch {
      // Ignore
    }
  }

  private triggerLeadPluck(time: number, freq: number, style: PluckStyle): void {
    if (!this.ctx || !this.dryBus || !this.delaySend) return;
    const ctx = this.ctx;

    try {
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(
        style === 'electric' ? 2150 : style === 'marimba' ? 1550 : 1950,
        time
      );
      filter.frequency.exponentialRampToValueAtTime(820, time + 0.42);

      const decay = style === 'marimba' ? 0.38 : style === 'bell' ? 0.62 : 0.54;
      const peakGain = style === 'marimba' ? 0.145 : 0.132;

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.00001, time);
      gain.gain.linearRampToValueAtTime(peakGain, time + 0.022);
      gain.gain.exponentialRampToValueAtTime(0.0001, time + decay);
      gain.gain.linearRampToValueAtTime(0, time + decay + 0.03);

      const oscMain = ctx.createOscillator();
      oscMain.type = style === 'electric' ? 'triangle' : 'sine';
      oscMain.frequency.setValueAtTime(freq, time);

      // Smooth fade-in on shimmer harmonic prevents instantaneous gain jump clicks
      const oscShimmer = ctx.createOscillator();
      const shimmerGain = ctx.createGain();
      oscShimmer.type = 'sine';
      const harmonicRatio = style === 'bell' ? 3 : 2;
      oscShimmer.frequency.setValueAtTime(freq * harmonicRatio, time);
      shimmerGain.gain.setValueAtTime(0.00001, time);
      shimmerGain.gain.linearRampToValueAtTime(style === 'marimba' ? 0.014 : 0.022, time + 0.018);
      shimmerGain.gain.exponentialRampToValueAtTime(0.0001, time + 0.15);
      shimmerGain.gain.linearRampToValueAtTime(0, time + 0.18);

      oscMain.connect(filter);
      oscShimmer.connect(shimmerGain);
      shimmerGain.connect(filter);

      filter.connect(gain);
      gain.connect(this.dryBus);
      gain.connect(this.delaySend);

      oscMain.start(time);
      oscMain.stop(time + decay + 0.05);
      oscShimmer.start(time);
      oscShimmer.stop(time + 0.2);
    } catch {
      // Ignore
    }
  }

  private triggerTacticalPulse(time: number, strong: boolean): void {
    if (!this.ctx || !this.dryBus) return;
    const ctx = this.ctx;

    try {
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(650, time);

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.00001, time);
      gain.gain.linearRampToValueAtTime(strong ? 0.026 : 0.016, time + 0.018);
      gain.gain.exponentialRampToValueAtTime(0.0001, time + 0.09);
      gain.gain.linearRampToValueAtTime(0, time + 0.11);

      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(strong ? 360 : 300, time);
      osc.frequency.exponentialRampToValueAtTime(strong ? 250 : 220, time + 0.08);

      osc.connect(filter);
      filter.connect(gain);
      gain.connect(this.dryBus);

      osc.start(time);
      osc.stop(time + 0.12);
    } catch {
      // Ignore
    }
  }

  private scheduleStep(stepInPhrase: number, rawTime: number): void {
    if (!this.ctx) return;
    const time = Math.max(rawTime, this.ctx.currentTime + 0.012);
    const track = this.activeTrack;
    const barIdx = Math.floor(stepInPhrase / 8) % track.progression.length;
    const stepInBar = stepInPhrase % 8;
    const bar = track.progression[barIdx];

    if (stepInBar === 0) {
      this.triggerPadChord(time, bar);
    }

    if (track.bassSteps.includes(stepInBar)) {
      this.triggerBassNote(time, bar.bassHz, track.bassSteps.length > 2 ? 1.8 : 3.4);
    }

    const motif = this.phraseIndex % 2 === 0 ? bar.arpA : bar.arpB;
    const noteHz = motif[stepInBar];
    if (typeof noteHz === 'number') {
      this.triggerLeadPluck(time, noteHz, track.pluckStyle);
    }

    if (track.pulseSteps.includes(stepInBar)) {
      this.triggerTacticalPulse(time, stepInBar === track.pulseSteps[0]);
    }
  }

  private runSchedulerTick = (): void => {
    if (!this.isPlaying || !this.ctx || this.ctx.state !== 'running') return;
    const horizon = this.ctx.currentTime + LOOKAHEAD_SEC;
    const stepSec = this.eighthNoteSec;
    const totalSteps = this.activeTrack.progression.length * 8;

    while (this.nextStepTime < horizon) {
      this.scheduleStep(this.stepIndex, this.nextStepTime);
      this.nextStepTime += stepSec;
      this.stepIndex += 1;
      if (this.stepIndex >= totalSteps) {
        this.stepIndex = 0;
        this.phraseIndex += 1;
      }
    }
  };

  private resumeActiveLoop(): void {
    if (!this.ctx || !this.isPlaying) return;
    const currentGen = this.generationId;

    const beginScheduling = () => {
      if (!this.ctx || !this.isPlaying || this.generationId !== currentGen) return;
      const now = this.ctx.currentTime;
      if (this.delayNode) {
        this.delayNode.delayTime.setValueAtTime(this.eighthNoteSec * 0.75, now);
      }
      if (this.masterGain) {
        this.masterGain.gain.cancelScheduledValues(now);
        this.masterGain.gain.setTargetAtTime(computePerceptualMusicGain(this.volume), now, 0.2);
      }
      this.nextStepTime = now + 0.08;
      if (this.schedulerId !== null) {
        window.clearInterval(this.schedulerId);
      }
      this.runSchedulerTick();
      this.schedulerId = window.setInterval(this.runSchedulerTick, SCHEDULER_INTERVAL_MS);
    };

    if (this.ctx.state === 'suspended') {
      this.ctx
        .resume()
        .then(() => {
          if (this.ctx?.state === 'running') {
            this.setAutoplayBlocked(false);
            beginScheduling();
          } else {
            this.setAutoplayBlocked(true);
          }
        })
        .catch(() => {
          this.setAutoplayBlocked(true);
        });
    } else if (this.ctx.state === 'running') {
      this.setAutoplayBlocked(false);
      beginScheduling();
    }
  }

  /**
   * Idempotent start: picks a new random track when starting fresh,
   * and does nothing if music is already active so re-renders never restart playback.
   */
  public start(initialVolume?: number): void {
    if (typeof initialVolume === 'number') {
      this.volume = Math.min(1, Math.max(0, initialVolume));
    }
    this.isDesiredPlaying = true;
    this.attachUnlockListeners();
    this.attachVisibilityListener();

    if (this.stopSuspendTimerId !== null) {
      window.clearTimeout(this.stopSuspendTimerId);
      this.stopSuspendTimerId = null;
    }

    // Already playing smoothly -> never restart or switch track on re-renders
    if (this.isPlaying) {
      if (this.ctx && this.ctx.state === 'suspended') {
        this.resumeActiveLoop();
      }
      return;
    }

    const ctx = this.ensureAudioGraph();
    if (!ctx) return;

    this.activeTrackIndex = pickRandomTrackIndex(BGM_TRACK_PRESETS.length, this.lastTrackIndex);
    this.lastTrackIndex = this.activeTrackIndex;
    this.notifyTrackChange();

    this.generationId += 1;
    this.isPlaying = true;
    this.stepIndex = 0;
    this.phraseIndex = 0;

    if (typeof document !== 'undefined' && document.hidden) {
      return;
    }

    if (ctx.state === 'suspended') {
      this.setAutoplayBlocked(true);
    }
    this.resumeActiveLoop();
  }

  public setVolume(nextVolume: number): void {
    this.volume = Math.min(1, Math.max(0, nextVolume));
    if (!this.ctx || !this.masterGain || !this.isPlaying) return;
    try {
      const now = this.ctx.currentTime;
      this.masterGain.gain.cancelScheduledValues(now);
      this.masterGain.gain.setTargetAtTime(computePerceptualMusicGain(this.volume), now, 0.06);
    } catch {
      // Safe no-op
    }
  }

  public stop(): void {
    this.isDesiredPlaying = false;
    this.setAutoplayBlocked(false);

    if (!this.isPlaying && this.schedulerId === null) return;

    this.generationId += 1;
    const stopGen = this.generationId;
    this.isPlaying = false;

    if (this.schedulerId !== null) {
      window.clearInterval(this.schedulerId);
      this.schedulerId = null;
    }

    if (this.ctx && this.masterGain) {
      try {
        const now = this.ctx.currentTime;
        this.masterGain.gain.cancelScheduledValues(now);
        this.masterGain.gain.setTargetAtTime(0.0001, now, 0.08);
      } catch {
        // Ignore
      }
      if (this.stopSuspendTimerId !== null) {
        window.clearTimeout(this.stopSuspendTimerId);
      }
      this.stopSuspendTimerId = window.setTimeout(() => {
        this.stopSuspendTimerId = null;
        if (this.generationId !== stopGen || this.isPlaying) return;
        try {
          if (this.ctx && this.ctx.state === 'running') {
            void this.ctx.suspend().catch(() => {});
          }
        } catch {
          // Ignore
        }
      }, 280);
    }
  }
}

const battleMusicEngine = new BattleMusicEngine();

export function primeBattleMusic(): void {
  battleMusicEngine.prime();
}

export function startBattleMusic(volume: number): void {
  battleMusicEngine.start(volume);
}

export function setBattleMusicVolume(volume: number): void {
  battleMusicEngine.setVolume(volume);
}

export function stopBattleMusic(): void {
  battleMusicEngine.stop();
}

export function unlockBattleMusicFromGesture(): Promise<void> {
  return battleMusicEngine.tryUnlockFromGesture();
}

export function subscribeBattleMusicAutoplayBlocked(
  listener: (blocked: boolean) => void
): () => void {
  return battleMusicEngine.subscribeAutoplayBlocked(listener);
}

export function getCurrentBattleMusicTrackName(): string {
  return battleMusicEngine.getCurrentTrackName();
}

export function subscribeBattleMusicTrack(listener: (trackName: string) => void): () => void {
  return battleMusicEngine.subscribeTrackChange(listener);
}
