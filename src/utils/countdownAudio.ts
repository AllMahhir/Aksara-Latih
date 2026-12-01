const SOUND_ENABLED_KEY = 'aksara_latih_countdown_sound_v1';

const DIGIT_WORDS_EN: Record<number, string> = {
  5: 'Five',
  4: 'Four',
  3: 'Three',
  2: 'Two',
  1: 'One',
  0: 'Start',
};

let sharedAudioCtx: AudioContext | null = null;
let sharedCueOutput: AudioNode | null = null;
let cachedEnUsVoice: SpeechSynthesisVoice | null = null;

export function loadSoundEnabled(): boolean {
  try {
    const val = localStorage.getItem(SOUND_ENABLED_KEY);
    if (val === 'false') return false;
    return true;
  } catch {
    return true;
  }
}

export function saveSoundEnabled(enabled: boolean): boolean {
  try {
    localStorage.setItem(SOUND_ENABLED_KEY, enabled ? 'true' : 'false');
  } catch {
    // Ignore storage quota or WebView storage restrictions
  }
  return enabled;
}

function getOrCreateAudioContext(): AudioContext | null {
  try {
    const AudioCtxCtor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtxCtor) return null;
    if (!sharedAudioCtx || sharedAudioCtx.state === 'closed') {
      try {
        sharedAudioCtx = new AudioCtxCtor({ latencyHint: 'playback' });
      } catch {
        sharedAudioCtx = new AudioCtxCtor();
      }
      sharedCueOutput = null;
    }
    if (!sharedCueOutput) {
      const compressor = sharedAudioCtx.createDynamicsCompressor();
      compressor.threshold.setValueAtTime(-14, sharedAudioCtx.currentTime);
      compressor.knee.setValueAtTime(18, sharedAudioCtx.currentTime);
      compressor.ratio.setValueAtTime(4, sharedAudioCtx.currentTime);
      compressor.attack.setValueAtTime(0.005, sharedAudioCtx.currentTime);
      compressor.release.setValueAtTime(0.15, sharedAudioCtx.currentTime);

      const limiter = sharedAudioCtx.createDynamicsCompressor();
      limiter.threshold.setValueAtTime(-1.2, sharedAudioCtx.currentTime);
      limiter.knee.setValueAtTime(0, sharedAudioCtx.currentTime);
      limiter.ratio.setValueAtTime(20, sharedAudioCtx.currentTime);
      limiter.attack.setValueAtTime(0.001, sharedAudioCtx.currentTime);
      limiter.release.setValueAtTime(0.08, sharedAudioCtx.currentTime);

      compressor.connect(limiter);
      limiter.connect(sharedAudioCtx.destination);
      sharedCueOutput = compressor;
    }
    if (sharedAudioCtx.state === 'suspended') {
      void sharedAudioCtx.resume().catch(() => {});
    }
    return sharedAudioCtx;
  } catch {
    return null;
  }
}

function resolveEnUsVoice(): SpeechSynthesisVoice | null {
  try {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      return null;
    }
    if (cachedEnUsVoice) return cachedEnUsVoice;
    const voices = window.speechSynthesis.getVoices();
    if (!voices || voices.length === 0) return null;
    const preferred =
      voices.find((v) => v.lang.toLowerCase() === 'en-us' && v.localService) ||
      voices.find((v) => v.lang.toLowerCase() === 'en-us') ||
      voices.find((v) => v.lang.toLowerCase().startsWith('en-us')) ||
      voices.find((v) => v.lang.toLowerCase().startsWith('en'));
    if (preferred) {
      cachedEnUsVoice = preferred;
    }
    return preferred || null;
  } catch {
    return null;
  }
}

/**
 * Call synchronously inside a user button click/tap handler so mobile browsers
 * and WebViews unlock Web Audio and SpeechSynthesis cleanly for countdown cues.
 */
export function primeCountdownAudio(): void {
  if (!loadSoundEnabled()) return;
  try {
    getOrCreateAudioContext();
  } catch {
    // Ignore
  }
  try {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      resolveEnUsVoice();
    }
  } catch {
    // Ignore
  }
}

function playSoftBeep(isFinalCue = false): void {
  try {
    const ctx = getOrCreateAudioContext();
    if (!ctx || !sharedCueOutput) return;

    const now = ctx.currentTime + 0.008;
    const duration = isFinalCue ? 0.36 : 0.24;

    const master = ctx.createGain();
    master.gain.setValueAtTime(0.00001, now);
    master.gain.linearRampToValueAtTime(isFinalCue ? 0.68 : 0.58, now + 0.018);
    master.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    master.gain.linearRampToValueAtTime(0, now + duration + 0.02);
    master.connect(sharedCueOutput);

    const oscFundamental = ctx.createOscillator();
    oscFundamental.type = 'triangle';
    oscFundamental.frequency.setValueAtTime(isFinalCue ? 987.77 : 659.25, now);
    oscFundamental.connect(master);

    // Gentle octave harmonic so small mobile speakers project the cue crisply without clicks
    const oscOvertone = ctx.createOscillator();
    const overtoneGain = ctx.createGain();
    oscOvertone.type = 'sine';
    oscOvertone.frequency.setValueAtTime(isFinalCue ? 1975.5 : 1318.5, now);
    overtoneGain.gain.setValueAtTime(0.00001, now);
    overtoneGain.gain.linearRampToValueAtTime(0.24, now + 0.015);
    overtoneGain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    overtoneGain.gain.linearRampToValueAtTime(0, now + duration + 0.02);
    oscOvertone.connect(overtoneGain);
    overtoneGain.connect(master);

    oscFundamental.start(now);
    oscOvertone.start(now);
    oscFundamental.stop(now + duration + 0.03);
    oscOvertone.stop(now + duration + 0.03);
  } catch {
    // Silent fallback so visual countdown never freezes
  }
}

/**
 * Speaks an English (en-US) countdown digit when TTS is supported, or falls
 * back smoothly to a crisp Web Audio tone when SpeechSynthesis is unavailable.
 */
export function playCountdownCue(step: number): void {
  if (!loadSoundEnabled()) return;
  if (typeof window === 'undefined') return;

  const cleanStep = Math.max(0, Math.round(step));
  const word = DIGIT_WORDS_EN[cleanStep] || String(cleanStep);

  try {
    if ('speechSynthesis' in window && typeof SpeechSynthesisUtterance !== 'undefined') {
      const synth = window.speechSynthesis;
      const voices = synth.getVoices();
      const voice = resolveEnUsVoice();

      // Some Android WebViews report speechSynthesis on window with 0 voices and silent playback.
      // Play TTS when en voice exists OR default synthesis appears functional; also pair with fallback on error.
      if (voice || voices.length > 0) {
        try {
          synth.cancel();
        } catch {
          // Ignore cancel quirks on some mobile WebViews
        }
        const utterance = new SpeechSynthesisUtterance(word);
        utterance.lang = 'en-US';
        if (voice) {
          utterance.voice = voice;
        }
        utterance.volume = 1.0;
        utterance.rate = 1.05;
        utterance.pitch = 1.04;
        utterance.onerror = () => {
          playSoftBeep(cleanStep <= 1);
        };
        synth.speak(utterance);
        return;
      }
    }
  } catch {
    // Fall through to Web Audio tone
  }

  playSoftBeep(cleanStep <= 1);
}

export function stopCountdownAudio(): void {
  try {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
  } catch {
    // Ignore
  }
}
