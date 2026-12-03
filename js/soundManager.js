export const APP_VERSION = 'Beta 1.9.4';
export const NEWS_SEEN_KEY = 'floatwars.news.seenVersion';
export const SOUND_MUTE_KEY = 'floatwars.sound.muted';
export const CHANGELOG_SEEN_KEY = 'floatwars.changelog.seen';

const MASTER_VOLUME = 0.3;
const EFFECTS = {
  click: [
    { hz: 760, duration: 0.045, volume: 0.10 },
  ],
  build: [
    { hz: 330, duration: 0.095, volume: 0.15, wave: 'triangle' },
    { hz: 523, delay: 0.075, duration: 0.13, volume: 0.14 },
  ],
  alarm: [
    { hz: 440, duration: 0.11, volume: 0.17, wave: 'triangle' },
    { hz: 660, delay: 0.14, duration: 0.16, volume: 0.15, wave: 'triangle' },
  ],
  explosion: [
    { hz: 140, endHz: 42, duration: 0.23, volume: 0.23, wave: 'triangle' },
    { hz: 95, endHz: 36, duration: 0.18, volume: 0.15 },
  ],
  victory: [
    { hz: 392, duration: 0.13, volume: 0.16 },
    { hz: 494, delay: 0.10, duration: 0.16, volume: 0.15 },
    { hz: 659, delay: 0.21, duration: 0.27, volume: 0.17 },
  ],
  defeat: [
    { hz: 392, duration: 0.17, volume: 0.15 },
    { hz: 294, delay: 0.13, duration: 0.19, volume: 0.15 },
    { hz: 220, delay: 0.27, duration: 0.26, volume: 0.16 },
  ],
};

export function readSoundPreference(key) {
  try {
    return globalThis.localStorage?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

export function writeSoundPreference(key, value) {
  try {
    globalThis.localStorage?.setItem(key, value);
  } catch {
    // Ustawienia nadal działają podczas bieżącej sesji.
  }
}

export class SoundManager {
  constructor() {
    this.muted = readSoundPreference(SOUND_MUTE_KEY) === 'true';
    this.context = null;
    this.output = null;
    this.resumePending = null;
  }

  setMuted(muted) {
    this.muted = Boolean(muted);
    writeSoundPreference(SOUND_MUTE_KEY, String(this.muted));
    try {
      if (this.output) this.output.gain.value = this.muted ? 0 : MASTER_VOLUME;
    } catch {
      // Dźwięk jest opcjonalny.
    }
  }

  unlock() {
    if (this.muted || this.resumePending) return;
    try {
      if (!this.context) {
        const AudioContext = globalThis.AudioContext || globalThis.webkitAudioContext;
        if (!AudioContext) return;
        const context = new AudioContext();
        const output = context.createGain();
        output.gain.value = MASTER_VOLUME;
        output.connect(context.destination);
        this.context = context;
        this.output = output;
      }

      if (this.context.state !== 'running' && this.context.state !== 'closed') {
        this.resumePending = this.context.resume().catch(() => {}).finally(() => {
          this.resumePending = null;
        });
      }
    } catch {
      // Gra działa również bez dostępu do Web Audio.
    }
  }

  play(effect) {
    try {
      if (this.muted || !this.context || !Object.hasOwn(EFFECTS, effect)) return;
      if (this.context.state !== 'running') {
        if (effect === 'click') this.resumePending?.then(() => this.play(effect));
        return;
      }

      const start = this.context.currentTime;
      for (const { hz, endHz, delay = 0, duration, volume, wave = 'sine' } of EFFECTS[effect]) {
        const at = start + delay;
        const oscillator = this.context.createOscillator();
        const envelope = this.context.createGain();
        oscillator.type = wave;
        oscillator.frequency.setValueAtTime(hz, at);
        if (endHz !== undefined) {
          oscillator.frequency.exponentialRampToValueAtTime(endHz, at + duration);
        }
        envelope.gain.setValueAtTime(0.0001, at);
        envelope.gain.exponentialRampToValueAtTime(volume, at + 0.008);
        envelope.gain.exponentialRampToValueAtTime(0.0001, at + duration);
        oscillator.connect(envelope);
        envelope.connect(this.output);
        oscillator.onended = () => {
          oscillator.disconnect();
          envelope.disconnect();
        };
        oscillator.start(at);
        oscillator.stop(at + duration);
      }
    } catch {
      // Błąd odtwarzania nie przerywa gry.
    }
  }
}
