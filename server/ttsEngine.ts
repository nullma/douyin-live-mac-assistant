import { type ChildProcess, execFile, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import type {
  LiveEvent,
  MacVoiceInfo,
  SoundPreset,
  TtsSettings,
  TtsSpeakPayload,
} from '../shared/types.js';
import {
  type AudioBufferCache,
  isNeuralTtsConfigured,
  synthesizeNeuralSpeech,
} from './neuralTts.js';
import type { StoredNeuralTtsConfig } from './store.js';

const execFileAsync = promisify(execFile);

const MAC_VOICE_NAME_REGEX = /^[\p{L}\p{M}\p{N} ()（）_'.·-]+$/u;

export function isValidMacVoiceName(voice: string): boolean {
  const trimmed = voice.trim();
  if (!trimmed || trimmed.length > 80 || trimmed.startsWith('-')) return false;
  return MAC_VOICE_NAME_REGEX.test(trimmed);
}

const SOUND_FILES: Record<Exclude<SoundPreset, 'none'>, string> = {
  glass: '/System/Library/Sounds/Glass.aiff',
  tink: '/System/Library/Sounds/Tink.aiff',
  ping: '/System/Library/Sounds/Ping.aiff',
  pop: '/System/Library/Sounds/Pop.aiff',
};

const EVENT_PRIORITY: Record<LiveEvent['type'] | 'manual', number> = {
  gift: 100,
  manual: 90,
  chat: 80,
  follow: 60,
  system: 40,
  like: 30,
  enter: 20,
};

export interface TtsDriver {
  isMacAvailable(): boolean;
  playChime(sound: SoundPreset): Promise<void>;
  speakMac(text: string, settings: TtsSettings): Promise<void>;
  playAudioBuffer?(mp3: Buffer, volume: number): Promise<void>;
  cancelCurrent(): void;
}

class SystemMacTtsDriver implements TtsDriver {
  private activeChild: ChildProcess | null = null;

  isMacAvailable(): boolean {
    return process.platform === 'darwin';
  }

  async playChime(sound: SoundPreset): Promise<void> {
    if (!this.isMacAvailable() || sound === 'none') return;
    const file = SOUND_FILES[sound];
    if (!file || !fs.existsSync(file)) return;
    try {
      await execFileAsync('afplay', [file]);
    } catch {
      // Ignore audio playback errors if output device is busy or unavailable
    }
  }

  async playAudioBuffer(mp3: Buffer, volume: number): Promise<void> {
    if (!this.isMacAvailable() || mp3.length === 0) return;
    const tmpPath = path.join(os.tmpdir(), `douyin-tts-${crypto.randomUUID()}.mp3`);
    fs.writeFileSync(tmpPath, mp3);
    const safeVol = Math.min(1, Math.max(0.05, Number(volume) || 0.9)).toFixed(2);
    try {
      await new Promise<void>((resolve) => {
        const child = spawn('afplay', ['-v', safeVol, tmpPath], { stdio: 'ignore' });
        this.activeChild = child;
        let settled = false;
        const finish = () => {
          if (settled) return;
          settled = true;
          if (this.activeChild === child) {
            this.activeChild = null;
          }
          resolve();
        };
        child.once('error', finish);
        child.once('close', finish);
      });
    } finally {
      fs.rm(tmpPath, { force: true }, () => {});
    }
  }

  private runSay(text: string, args: string[]): Promise<number | null> {
    return new Promise((resolve) => {
      // Pass untrusted viewer text strictly via stdin to prevent CLI flag or shell injection
      const child = spawn('say', args, { stdio: ['pipe', 'ignore', 'ignore'] });
      this.activeChild = child;

      let settled = false;
      const finish = (code: number | null) => {
        if (settled) return;
        settled = true;
        if (this.activeChild === child) {
          this.activeChild = null;
        }
        resolve(code);
      };

      child.once('error', () => finish(1));
      child.once('close', (code) => finish(code));

      try {
        child.stdin?.end(text, 'utf8');
      } catch {
        finish(1);
      }
    });
  }

  async speakMac(text: string, settings: TtsSettings): Promise<void> {
    if (!this.isMacAvailable()) return;
    const safeRate = Math.round(Math.min(360, Math.max(90, settings.rate || 195)));
    const trimmedVoice = (settings.macVoice || '').trim();
    const args: string[] = ['-r', String(safeRate)];
    const hasVoiceArg = isValidMacVoiceName(trimmedVoice);
    if (hasVoiceArg) {
      args.push('-v', trimmedVoice);
    }

    const code = await this.runSay(text, args);
    // If the configured voice is unavailable on this Mac, retry once with the default voice
    if (hasVoiceArg && code !== 0 && code !== null) {
      await this.runSay(text, ['-r', String(safeRate)]);
    }
  }

  cancelCurrent(): void {
    if (this.activeChild) {
      try {
        this.activeChild.kill('SIGTERM');
      } catch {
        // Ignore process kill error
      }
      this.activeChild = null;
    }
  }
}

function getVoiceQualityRank(name: string): number {
  if (/(高级|Premium)/i.test(name)) return 0;
  if (/(增强|Enhanced)/i.test(name)) return 1;
  if (/Siri/i.test(name)) return 2;
  return 3;
}

export function parseMacVoiceList(stdout: string): MacVoiceInfo[] {
  const voices: MacVoiceInfo[] = [];
  for (const line of stdout.split(/\r?\n/)) {
    const match = line.match(/^(.+?)\s+([a-zA-Z]{2,3}(?:[_-][a-zA-Z0-9]{2,4})+)\s+#\s*(.*)$/);
    if (!match) continue;
    voices.push({
      name: match[1].trim(),
      locale: match[2].trim(),
      sample: match[3].trim(),
    });
  }
  voices.sort((a, b) => {
    const aZh = a.locale.startsWith('zh_') || a.locale.startsWith('yue_') ? 0 : 1;
    const bZh = b.locale.startsWith('zh_') || b.locale.startsWith('yue_') ? 0 : 1;
    if (aZh !== bZh) return aZh - bZh;
    const aRank = getVoiceQualityRank(a.name);
    const bRank = getVoiceQualityRank(b.name);
    if (aRank !== bRank) return aRank - bRank;
    return a.name.localeCompare(b.name);
  });
  return voices;
}

export async function listMacVoices(): Promise<MacVoiceInfo[]> {
  if (process.platform !== 'darwin') return [];
  try {
    const { stdout } = await execFileAsync('say', ['-v', '?'], { maxBuffer: 2 * 1024 * 1024 });
    return parseMacVoiceList(stdout);
  } catch {
    return [];
  }
}

export function sanitizeSpeechText(raw: string, maxLength = 60): string {
  if (!raw) return '';
  let text = raw
    // Strip ASCII control characters
    .replace(/[\x00-\x1F\x7F]/g, ' ')
    // Remove URLs
    .replace(/https?:\/\/\S+/gi, ' ')
    // Strip leading dashes so text never resembles a CLI option
    .replace(/^[\s-]+/, '')
    // Remove decorative symbols/emoji blocks that make TTS stutter
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, ' ')
    // Collapse repeated punctuation & whitespace
    .replace(/[!?！？。，,.]{3,}/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (text.length > maxLength) {
    text = `${text.slice(0, maxLength)}…`;
  }
  return text;
}

function renderTemplate(template: string, vars: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (_, key: string) => {
    const value = vars[key];
    return value === undefined ? '' : String(value);
  });
}

export interface TtsEngineCallbacks {
  onSpeak?: (payload: TtsSpeakPayload) => void;
  onDone?: (id: string) => void;
  onQueueChange?: (queueLength: number) => void;
}

export interface TtsEngineOptions {
  getNeuralConfig?: () => StoredNeuralTtsConfig;
  neuralSynthesizer?: (text: string, cfg: StoredNeuralTtsConfig) => Promise<Buffer>;
  audioCache?: AudioBufferCache;
}

export class TtsEngine {
  private readonly getSettings: () => TtsSettings;
  private readonly driver: TtsDriver;
  private readonly callbacks: TtsEngineCallbacks;
  private readonly neuralOptions: TtsEngineOptions;
  private readonly queue: TtsSpeakPayload[] = [];
  private readonly enterCooldown = new Map<string, number>();
  private enterBuffer: string[] = [];
  private enterBatchTimer: NodeJS.Timeout | null = null;
  private activeSpeak: TtsSpeakPayload | null = null;
  private processing = false;
  private spokenCount = 0;
  private skipToken = 0;

  constructor(
    getSettings: () => TtsSettings,
    callbacks: TtsEngineCallbacks = {},
    driver: TtsDriver = new SystemMacTtsDriver(),
    neuralOptions: TtsEngineOptions = {},
  ) {
    this.getSettings = getSettings;
    this.callbacks = callbacks;
    this.driver = driver;
    this.neuralOptions = neuralOptions;
  }

  isMacSayAvailable(): boolean {
    return this.driver.isMacAvailable();
  }

  getQueueLength(): number {
    return this.queue.length;
  }

  getActiveSpeak(): TtsSpeakPayload | null {
    return this.activeSpeak;
  }

  getSpokenCount(): number {
    return this.spokenCount;
  }

  enqueueEvent(event: LiveEvent): boolean {
    const settings = this.getSettings();
    if (settings.engineMode === 'muted') return false;

    if (this.isBlocked(event.user, event.content, settings)) {
      return false;
    }

    if (event.type === 'enter') {
      if (!settings.announceEnter) return false;
      return this.handleEnterEvent(event.user, settings);
    }

    if (event.type === 'chat' && !settings.announceChat) return false;
    if (event.type === 'gift' && !settings.announceGift) return false;
    if (event.type === 'follow' && !settings.announceFollow) return false;
    if (event.type === 'like' || event.type === 'system') return false;

    const userClean = sanitizeSpeechText(event.user || '朋友', 24) || '朋友';
    let rawText = '';
    let chime: SoundPreset = 'none';

    if (event.type === 'chat') {
      const contentClean = sanitizeSpeechText(event.content, settings.maxTextLength);
      if (!contentClean) return false;
      rawText = renderTemplate(settings.templates.chat, {
        user: userClean,
        content: contentClean,
      });
      chime = settings.chimeEnabled ? settings.chatSound : 'none';
    } else if (event.type === 'gift') {
      const giftLabel = sanitizeSpeechText(
        event.giftCount && event.giftCount > 1
          ? `${event.giftCount} 个 ${event.giftName || event.content || '礼物'}`
          : event.giftName || event.content || '礼物',
        32,
      );
      rawText = renderTemplate(settings.templates.gift, {
        user: userClean,
        gift: giftLabel,
      });
      chime = settings.chimeEnabled ? settings.giftSound : 'none';
    } else if (event.type === 'follow') {
      rawText = renderTemplate(settings.templates.follow, { user: userClean });
      chime = settings.chimeEnabled ? settings.enterSound : 'none';
    }

    const finalText = sanitizeSpeechText(rawText, settings.maxTextLength + 30);
    if (!finalText) return false;

    this.pushItem({
      id: `tts-${crypto.randomUUID().slice(0, 8)}`,
      eventId: event.id,
      eventType: event.type,
      text: finalText,
      priority: EVENT_PRIORITY[event.type] ?? 20,
      chime,
      createdAt: Date.now(),
    });
    return true;
  }

  speakManual(text: string, chime?: SoundPreset, interrupt = false): TtsSpeakPayload | null {
    const settings = this.getSettings();
    const clean = sanitizeSpeechText(text, Math.max(settings.maxTextLength, 140));
    if (!clean) return null;
    if (interrupt) {
      this.skipCurrent();
    }
    const payload: TtsSpeakPayload = {
      id: `tts-${crypto.randomUUID().slice(0, 8)}`,
      eventType: 'manual',
      text: clean,
      priority: EVENT_PRIORITY.manual,
      chime: chime ?? (settings.chimeEnabled ? settings.chatSound : 'none'),
      createdAt: Date.now(),
    };
    this.pushItem(payload);
    return payload;
  }

  clearQueue(): void {
    this.queue.length = 0;
    this.enterBuffer = [];
    if (this.enterBatchTimer) {
      clearTimeout(this.enterBatchTimer);
      this.enterBatchTimer = null;
    }
    this.skipCurrent();
    this.callbacks.onQueueChange?.(0);
  }

  skipCurrent(): void {
    this.skipToken += 1;
    this.driver.cancelCurrent();
    if (this.activeSpeak) {
      const id = this.activeSpeak.id;
      this.activeSpeak = null;
      this.callbacks.onDone?.(id);
    }
  }

  flushEnterBatch(): void {
    if (this.enterBatchTimer) {
      clearTimeout(this.enterBatchTimer);
      this.enterBatchTimer = null;
    }
    if (this.enterBuffer.length === 0) return;

    const settings = this.getSettings();
    const users = [...this.enterBuffer];
    this.enterBuffer = [];

    const chime: SoundPreset = settings.chimeEnabled ? settings.enterSound : 'none';
    const text =
      users.length >= settings.enterBatchMinCount
        ? renderTemplate(settings.templates.enterBatch, {
            users: users.slice(0, 2).join('、'),
            count: users.length,
          })
        : renderTemplate(settings.templates.enter, {
            user: users[0],
          });

    const clean = sanitizeSpeechText(text, settings.maxTextLength + 24);
    if (!clean) return;

    this.pushItem({
      id: `tts-${crypto.randomUUID().slice(0, 8)}`,
      eventType: 'enter',
      text: clean,
      priority: EVENT_PRIORITY.enter,
      chime,
      createdAt: Date.now(),
    });
  }

  destroy(): void {
    if (this.enterBatchTimer) {
      clearTimeout(this.enterBatchTimer);
      this.enterBatchTimer = null;
    }
    this.driver.cancelCurrent();
  }

  private handleEnterEvent(user: string, settings: TtsSettings): boolean {
    const cleanUser = sanitizeSpeechText(user || '新朋友', 20) || '新朋友';
    const now = Date.now();
    const last = this.enterCooldown.get(cleanUser) ?? 0;
    if (settings.enterCooldownSec > 0 && now - last < settings.enterCooldownSec * 1000) {
      return false;
    }
    this.enterCooldown.set(cleanUser, now);

    // Keep cooldown map bounded
    if (this.enterCooldown.size > 500) {
      const oldestKey = this.enterCooldown.keys().next().value;
      if (oldestKey) this.enterCooldown.delete(oldestKey);
    }

    if (settings.enterBatchWindowMs <= 0) {
      const chime: SoundPreset = settings.chimeEnabled ? settings.enterSound : 'none';
      const text = sanitizeSpeechText(
        renderTemplate(settings.templates.enter, { user: cleanUser }),
        settings.maxTextLength + 20,
      );
      if (!text) return false;
      this.pushItem({
        id: `tts-${crypto.randomUUID().slice(0, 8)}`,
        eventType: 'enter',
        text,
        priority: EVENT_PRIORITY.enter,
        chime,
        createdAt: now,
      });
      return true;
    }

    if (!this.enterBuffer.includes(cleanUser)) {
      this.enterBuffer.push(cleanUser);
    }
    if (!this.enterBatchTimer) {
      this.enterBatchTimer = setTimeout(() => this.flushEnterBatch(), settings.enterBatchWindowMs);
    }
    return true;
  }

  private isBlocked(user: string, content: string, settings: TtsSettings): boolean {
    const userLower = (user || '').toLowerCase();
    const contentLower = (content || '').toLowerCase();
    if (settings.blockedUsers.some((u) => u && userLower.includes(u.toLowerCase()))) {
      return true;
    }
    if (
      settings.blockedKeywords.some(
        (kw) => kw && (contentLower.includes(kw.toLowerCase()) || userLower.includes(kw.toLowerCase())),
      )
    ) {
      return true;
    }
    return false;
  }

  private pushItem(item: TtsSpeakPayload): void {
    const settings = this.getSettings();
    this.queue.push(item);
    // Higher priority first; for same priority, older item first (FIFO)
    this.queue.sort((a, b) => {
      if (b.priority !== a.priority) return b.priority - a.priority;
      return a.createdAt - b.createdAt;
    });

    while (this.queue.length > settings.maxQueueSize) {
      // Evict lowest-priority oldest item so gifts/chats are never dropped before enters
      let victimIdx = this.queue.length - 1;
      for (let i = this.queue.length - 1; i >= 0; i -= 1) {
        if (this.queue[i].priority <= this.queue[victimIdx].priority) {
          victimIdx = i;
        }
      }
      this.queue.splice(victimIdx, 1);
    }

    this.callbacks.onQueueChange?.(this.queue.length);
    void this.drain();
  }

  private async drain(): Promise<void> {
    if (this.processing) return;
    this.processing = true;

    try {
      while (this.queue.length > 0) {
        const item = this.queue.shift();
        if (!item) break;
        const currentToken = this.skipToken;
        this.activeSpeak = item;
        this.spokenCount += 1;
        this.callbacks.onQueueChange?.(this.queue.length);

        const settings = this.getSettings();
        if (settings.engineMode === 'neural') {
          await this.playNeuralItem(item, settings, currentToken);
        } else {
          this.callbacks.onSpeak?.(item);
          if (settings.engineMode === 'macos' && this.driver.isMacAvailable()) {
            if (item.chime !== 'none') {
              await this.driver.playChime(item.chime);
            }
            if (currentToken === this.skipToken) {
              await this.driver.speakMac(item.text, settings);
            }
          } else if (settings.engineMode === 'chime-only') {
            await delay(350);
          } else {
            // Browser mode or macOS fallback on Linux/Windows: give UI brief active window
            const estimateMs = Math.min(4500, Math.max(900, item.text.length * 140));
            await delay(estimateMs);
          }
        }

        if (this.activeSpeak?.id === item.id) {
          this.activeSpeak = null;
          this.callbacks.onDone?.(item.id);
        }
      }
    } finally {
      this.processing = false;
    }
  }

  private async playNeuralItem(
    item: TtsSpeakPayload,
    settings: TtsSettings,
    currentToken: number,
  ): Promise<void> {
    const neuralCfg = this.neuralOptions.getNeuralConfig?.();
    const synth = this.neuralOptions.neuralSynthesizer ?? synthesizeNeuralSpeech;
    let mp3: Buffer | null = null;

    if (neuralCfg && isNeuralTtsConfigured(neuralCfg)) {
      try {
        mp3 = await synth(item.text, neuralCfg);
      } catch {
        mp3 = null;
      }
    }

    if (this.driver.isMacAvailable()) {
      this.callbacks.onSpeak?.(item);
      if (item.chime !== 'none') {
        await this.driver.playChime(item.chime);
      }
      if (currentToken !== this.skipToken) return;
      if (mp3 && this.driver.playAudioBuffer) {
        await this.driver.playAudioBuffer(mp3, settings.volume);
      } else {
        // Fallback to native macOS say so live room never goes silent
        await this.driver.speakMac(item.text, settings);
      }
      return;
    }

    if (mp3 && this.neuralOptions.audioCache) {
      this.neuralOptions.audioCache.set(item.id, mp3);
      item.audioUrl = `/api/tts/audio/${encodeURIComponent(item.id)}`;
    }
    this.callbacks.onSpeak?.(item);
    const estimateMs = Math.min(5500, Math.max(1000, item.text.length * 160));
    await delay(estimateMs);
  }
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
