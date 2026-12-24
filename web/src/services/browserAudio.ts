import type { SoundPreset, TtsSettings } from '../../../shared/types';

let audioCtx: AudioContext | null = null;

function ensureAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) return null;
  if (!audioCtx) {
    audioCtx = new Ctx();
  }
  if (audioCtx.state === 'suspended') {
    void audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

export function playStudioChime(preset: SoundPreset, volume = 0.8): void {
  if (preset === 'none') return;
  const ctx = ensureAudioContext();
  if (!ctx) return;

  const now = ctx.currentTime;
  const gainScale = Math.max(0.05, Math.min(1, volume)) * 0.14;

  const playTone = (freq: number, startOffset: number, duration: number, type: OscillatorType = 'sine') => {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now + startOffset);
    gain.gain.setValueAtTime(0.0001, now + startOffset);
    gain.gain.exponentialRampToValueAtTime(gainScale, now + startOffset + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + startOffset + duration);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now + startOffset);
    osc.stop(now + startOffset + duration + 0.02);
  };

  if (preset === 'tink') {
    playTone(880, 0, 0.18, 'sine');
    playTone(1174.66, 0.07, 0.22, 'sine');
  } else if (preset === 'glass') {
    playTone(659.25, 0, 0.22, 'triangle');
  } else if (preset === 'ping') {
    playTone(587.33, 0, 0.14, 'sine');
    playTone(783.99, 0.09, 0.16, 'sine');
    playTone(1046.5, 0.18, 0.34, 'sine');
  } else if (preset === 'pop') {
    playTone(523.25, 0, 0.12, 'sine');
  }
}

export function listBrowserChineseVoices(): SpeechSynthesisVoice[] {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return [];
  const voices = window.speechSynthesis.getVoices();
  return [...voices].sort((a, b) => {
    const aLang = a.lang.toLowerCase();
    const bLang = b.lang.toLowerCase();
    const aZh = aLang.startsWith('zh') || aLang.startsWith('yue') ? 0 : 1;
    const bZh = bLang.startsWith('zh') || bLang.startsWith('yue') ? 0 : 1;
    if (aZh !== bZh) return aZh - bZh;
    return a.name.localeCompare(b.name);
  });
}

export function speakInBrowser(
  text: string,
  settings: TtsSettings,
  options?: { interrupt?: boolean },
): void {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
  if (options?.interrupt) {
    window.speechSynthesis.cancel();
  }
  const utter = new SpeechSynthesisUtterance(text);
  utter.lang = 'zh-CN';
  // Convert macOS WPM rate (~195 default) into browser speechSynthesis rate (~1.05)
  utter.rate = Math.max(0.6, Math.min(2.0, settings.rate / 185));
  utter.volume = Math.max(0, Math.min(1, settings.volume));

  const voices = window.speechSynthesis.getVoices();
  if (settings.browserVoice) {
    const matched = voices.find(
      (v) => v.name === settings.browserVoice || v.voiceURI === settings.browserVoice,
    );
    if (matched) {
      utter.voice = matched;
      utter.lang = matched.lang || 'zh-CN';
    }
  } else {
    const zh = voices.find((v) => {
      const lang = v.lang.toLowerCase();
      return lang.startsWith('zh') || lang.startsWith('yue');
    });
    if (zh) {
      utter.voice = zh;
      utter.lang = zh.lang || 'zh-CN';
    }
  }

  window.speechSynthesis.speak(utter);
}

let activeAudio: HTMLAudioElement | null = null;

export function playAudioUrl(
  url: string,
  volume = 0.9,
  options?: { interrupt?: boolean },
): Promise<boolean> {
  if (typeof window === 'undefined') return Promise.resolve(false);
  if (options?.interrupt && activeAudio) {
    activeAudio.pause();
    activeAudio = null;
  }
  return new Promise((resolve) => {
    const audio = new Audio(url);
    audio.volume = Math.max(0, Math.min(1, volume));
    activeAudio = audio;
    const cleanup = () => {
      if (activeAudio === audio) {
        activeAudio = null;
      }
    };
    audio.addEventListener('ended', () => {
      cleanup();
      resolve(true);
    });
    audio.addEventListener('error', () => {
      cleanup();
      resolve(false);
    });
    audio.play().catch(() => {
      cleanup();
      resolve(false);
    });
  });
}

export function cancelBrowserSpeech(): void {
  if (activeAudio) {
    activeAudio.pause();
    activeAudio = null;
  }
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
  window.speechSynthesis.cancel();
}
