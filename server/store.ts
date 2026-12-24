import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  AiConfigPublic,
  AiConfigUpdate,
  AiProviderPreset,
  AppConfigPublic,
  AppConfigUpdate,
  FaqItem,
  NeuralTtsConfigPublic,
  NeuralTtsConfigUpdate,
  NeuralTtsProvider,
  PersonaConfig,
  ScriptItem,
  TtsSettings,
} from '../shared/types.js';

export interface StoredAiConfig {
  preset: AiProviderPreset;
  baseUrl: string;
  model: string;
  apiKey: string;
  autoSuggestOnChat: boolean;
  temperature: number;
}

export interface StoredNeuralTtsConfig {
  provider: NeuralTtsProvider;
  baseUrl: string;
  model: string;
  voice: string;
  azureRegion: string;
  speed: number;
  apiKey: string;
}

export interface PersistedData {
  tts: TtsSettings;
  neuralTts: StoredNeuralTtsConfig;
  ai: StoredAiConfig;
  persona: PersonaConfig;
  faqs: FaqItem[];
  scripts: ScriptItem[];
}

export function createDefaultNeuralTtsConfig(): StoredNeuralTtsConfig {
  return {
    provider: 'siliconflow',
    baseUrl: process.env.TTS_BASE_URL?.trim() || 'https://api.siliconflow.cn/v1',
    model: process.env.TTS_MODEL?.trim() || 'FunAudioLLM/CosyVoice2-0.5B',
    voice: process.env.TTS_VOICE?.trim() || 'FunAudioLLM/CosyVoice2-0.5B:claire',
    azureRegion: process.env.AZURE_SPEECH_REGION?.trim() || 'eastasia',
    speed: 1.05,
    apiKey: process.env.TTS_API_KEY?.trim() || '',
  };
}

export function createDefaultTtsSettings(): TtsSettings {
  return {
    engineMode: process.platform === 'darwin' ? 'macos' : 'browser',
    macVoice: 'Tingting',
    browserVoice: '',
    rate: 195,
    volume: 0.9,
    announceEnter: true,
    announceChat: true,
    announceGift: true,
    announceFollow: true,
    chimeEnabled: true,
    enterSound: 'tink',
    chatSound: 'glass',
    giftSound: 'ping',
    enterCooldownSec: 90,
    enterBatchWindowMs: 2500,
    enterBatchMinCount: 2,
    maxQueueSize: 15,
    maxTextLength: 60,
    templates: {
      enter: '欢迎 {user} 来到直播间',
      enterBatch: '欢迎 {users} 等 {count} 位朋友来到直播间',
      chat: '{user} 说：{content}',
      gift: '感谢 {user} 送出的 {gift}',
      follow: '感谢 {user} 点了关注',
    },
    blockedUsers: [],
    blockedKeywords: [],
  };
}

export function createDefaultAiConfig(): StoredAiConfig {
  const envBaseUrl = process.env.AI_BASE_URL?.trim() || '';
  const envModel = process.env.AI_MODEL?.trim() || '';
  const envKey = process.env.AI_API_KEY?.trim() || '';
  return {
    preset: envBaseUrl ? 'custom' : 'deepseek',
    baseUrl: envBaseUrl || 'https://api.deepseek.com/v1',
    model: envModel || 'deepseek-chat',
    apiKey: envKey,
    autoSuggestOnChat: true,
    temperature: 0.7,
  };
}

export function createDefaultPersona(): PersonaConfig {
  return {
    streamerName: '阿杰',
    roomTopic: 'Mac 效率工具、数码好物与实时答疑',
    targetAudience: 'Mac 用户、设计师、程序员与内容创作者',
    speakingStyle: '真诚克制、口语化、像朋友聊天一样简洁清楚，避免夸张叫卖',
    highlightPoints: '全流程 Mac 实操演示、开源免费工具优先、弹幕问题尽量实时回复',
    forbiddenWords: ['绝对', '全网最低', '稳赚', '百分百有效', '加微信私聊'],
  };
}

export function createStarterFaqs(): FaqItem[] {
  const now = Date.now();
  return [
    {
      id: 'faq-mac-setup',
      question: 'Mac 直播用什么设备和软件？没有直播伴侣怎么办？',
      keywords: ['设备', 'Mac', '电脑', '软件', '直播伴侣', 'OBS', '推流'],
      answer: '我现在用的是 Mac 加 OBS 推流，浏览器打开抖音直播后台看房间，再用这套本地伴侣助手做进房和弹幕语音播报，戴一只耳机就能听见谁来了和大家的问题。',
      spokenTip: '顺手问一句对方是哪款 Mac 芯片（M1/M2/M3/M4）方便给具体建议。',
      category: '设备与工具',
      updatedAt: now,
    },
    {
      id: 'faq-schedule',
      question: '每天几点开播？有固定排期吗？',
      keywords: ['几点', '开播', '时间', '排期', '明天', '什么时候'],
      answer: '平时晚上八点半到十点半左右开播，周末可能会提前。你可以点个关注，开播提醒会第一时间推给你。',
      spokenTip: '结尾自然带一下今晚剩余的分享主题。',
      category: '直播排期',
      updatedAt: now,
    },
    {
      id: 'faq-tools',
      question: '刚刚演示的工具和代码去哪里拿？',
      keywords: ['工具', '下载', '链接', '地址', '开源', 'GitHub', '资料', '源码'],
      answer: '今天演示的工具和整理好的配置都在直播间置顶公告里写清楚了，开源免费的直接按名称搜就能找到。需要我再念一遍名字的话公屏打个 1。',
      spokenTip: '避免念外链或引导站外私聊。',
      category: '资料获取',
      updatedAt: now,
    },
    {
      id: 'faq-newbie',
      question: '刚进来不知道在聊什么？',
      keywords: ['刚来', '新来', '聊什么', '主题', '播什么'],
      answer: '欢迎新来的朋友，我们今天主要聊 Mac 效率工具和直播实操问题，你遇到什么卡点或者想看哪个功能，直接打在公屏上我就看到啦。',
      spokenTip: '语速放慢一点，让新观众觉得有被认真招呼到。',
      category: '新人引导',
      updatedAt: now,
    },
    {
      id: 'faq-audio',
      question: '怎么避免听漏弹幕或者进房播报太吵？',
      keywords: ['太吵', '刷屏', '播报', '听不到', '声音', '语音', '太快'],
      answer: '在伴侣助手里把「进房合并窗口」调成 3 秒左右、同一个用户冷却 90 秒，就能把连续进房合并成一句，同时让弹幕和礼物优先插队播报。',
      spokenTip: '可以顺便演示一下助手的「模拟多人进房」。',
      category: '使用技巧',
      updatedAt: now,
    },
  ];
}

export function createStarterScripts(): ScriptItem[] {
  const now = Date.now();
  return [
    {
      id: 'script-opening',
      title: '开播 30 秒自然暖场',
      scenario: '开播暖场',
      tone: '轻松自然',
      content:
        '[微笑，正常语速]\n大家晚上好，我是阿杰，确认一下画面和声音——能听清楚的朋友在公屏打个 1 帮我测个音。\n\n[略作停顿，看一眼耳机播报]\n今天主题还是围绕 Mac 实用工具和直播踩坑来聊，大家平时在 Mac 上遇到什么难受的地方，或者刚进来的新朋友，都可以随时发弹幕，我这边耳机开着语音播报，每一条尽量都接住。',
      createdAt: now,
    },
    {
      id: 'script-welcome',
      title: '新人进房接话模板',
      scenario: '新人欢迎',
      tone: '真诚亲切',
      content:
        '[听到进房提示音后顺势接话]\n欢迎刚进直播间的朋友，不用拘束，先坐下来听两分钟。\n\n我们今天讲的是 Mac 效率技巧和实时答疑，如果你现在正好有想解决的问题，直接敲在公屏里，不用等我说完，我看到会按顺序给你拆解。',
      createdAt: now,
    },
    {
      id: 'script-follow',
      title: '不打扰人的轻量关注引导',
      scenario: '引导关注',
      tone: '克制干货',
      content:
        '[讲完一个小知识点后停顿两秒]\n刚才这个小技巧如果对你今天正好有用，可以顺手点个关注，平时晚上八点半我都在这里聊 Mac 工具和实操避坑。不用刷礼物，公屏留个「有用」或者提你下一个想听的问题就挺好。',
      createdAt: now,
    },
  ];
}

export function maskApiKey(key: string): string {
  const trimmed = key.trim();
  if (!trimmed) return '';
  if (trimmed.length <= 8) return `${trimmed.slice(0, 2)}••••`;
  return `${trimmed.slice(0, 4)}••••${trimmed.slice(-4)}`;
}

export class CompanionStore {
  private readonly filePath: string;
  private data: PersistedData;

  constructor(filePath?: string) {
    this.filePath =
      filePath || process.env.DATA_FILE || path.resolve(process.cwd(), 'data', 'store.json');
    this.data = this.load();
  }

  private createDefaults(): PersistedData {
    return {
      tts: createDefaultTtsSettings(),
      neuralTts: createDefaultNeuralTtsConfig(),
      ai: createDefaultAiConfig(),
      persona: createDefaultPersona(),
      faqs: createStarterFaqs(),
      scripts: createStarterScripts(),
    };
  }

  private load(): PersistedData {
    const defaults = this.createDefaults();
    try {
      if (!fs.existsSync(this.filePath)) {
        return defaults;
      }
      const raw = fs.readFileSync(this.filePath, 'utf8');
      const parsed = JSON.parse(raw) as Partial<PersistedData>;
      const mergedAi: StoredAiConfig = {
        ...defaults.ai,
        ...(parsed.ai || {}),
      };
      if (!mergedAi.apiKey && process.env.AI_API_KEY?.trim()) {
        mergedAi.apiKey = process.env.AI_API_KEY.trim();
      }
      const mergedNeural: StoredNeuralTtsConfig = {
        ...defaults.neuralTts,
        ...(parsed.neuralTts || {}),
      };
      if (!mergedNeural.apiKey && process.env.TTS_API_KEY?.trim()) {
        mergedNeural.apiKey = process.env.TTS_API_KEY.trim();
      }
      return {
        tts: {
          ...defaults.tts,
          ...(parsed.tts || {}),
          templates: {
            ...defaults.tts.templates,
            ...(parsed.tts?.templates || {}),
          },
        },
        neuralTts: mergedNeural,
        ai: mergedAi,
        persona: {
          ...defaults.persona,
          ...(parsed.persona || {}),
        },
        faqs: Array.isArray(parsed.faqs) ? parsed.faqs : defaults.faqs,
        scripts: Array.isArray(parsed.scripts) ? parsed.scripts : defaults.scripts,
      };
    } catch {
      return defaults;
    }
  }

  private save(): void {
    const dir = path.dirname(this.filePath);
    fs.mkdirSync(dir, { recursive: true });
    const tmp = `${this.filePath}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2), 'utf8');
    fs.renameSync(tmp, this.filePath);
  }

  getTts(): TtsSettings {
    return structuredClone(this.data.tts);
  }

  getNeuralTtsInternal(): StoredNeuralTtsConfig {
    return structuredClone(this.data.neuralTts);
  }

  getNeuralTtsPublic(): NeuralTtsConfigPublic {
    const cfg = this.data.neuralTts;
    return {
      provider: cfg.provider,
      baseUrl: cfg.baseUrl,
      model: cfg.model,
      voice: cfg.voice,
      azureRegion: cfg.azureRegion,
      speed: cfg.speed,
      hasApiKey: Boolean(cfg.apiKey && cfg.apiKey.trim().length > 0),
      apiKeyPreview: maskApiKey(cfg.apiKey),
    };
  }

  getAiInternal(): StoredAiConfig {
    return structuredClone(this.data.ai);
  }

  getAiPublic(): AiConfigPublic {
    const ai = this.data.ai;
    return {
      preset: ai.preset,
      baseUrl: ai.baseUrl,
      model: ai.model,
      hasApiKey: Boolean(ai.apiKey && ai.apiKey.trim().length > 0),
      apiKeyPreview: maskApiKey(ai.apiKey),
      autoSuggestOnChat: ai.autoSuggestOnChat,
      temperature: ai.temperature,
    };
  }

  getPersona(): PersonaConfig {
    return structuredClone(this.data.persona);
  }

  getPublicConfig(): AppConfigPublic {
    return {
      tts: this.getTts(),
      neuralTts: this.getNeuralTtsPublic(),
      ai: this.getAiPublic(),
      persona: this.getPersona(),
    };
  }

  updateConfig(update: AppConfigUpdate): AppConfigPublic {
    if (update.tts) {
      const nextTts = {
        ...this.data.tts,
        ...update.tts,
        templates: {
          ...this.data.tts.templates,
          ...(update.tts.templates || {}),
        },
      };
      nextTts.rate = clampNumber(nextTts.rate, 90, 320, 195);
      nextTts.volume = clampNumber(nextTts.volume, 0, 1, 0.9);
      nextTts.enterCooldownSec = clampNumber(nextTts.enterCooldownSec, 0, 3600, 90);
      nextTts.enterBatchWindowMs = clampNumber(nextTts.enterBatchWindowMs, 0, 15000, 2500);
      nextTts.enterBatchMinCount = clampNumber(nextTts.enterBatchMinCount, 2, 20, 2);
      nextTts.maxQueueSize = clampNumber(nextTts.maxQueueSize, 1, 50, 15);
      nextTts.maxTextLength = clampNumber(nextTts.maxTextLength, 15, 160, 60);
      nextTts.blockedUsers = normalizeStringList(nextTts.blockedUsers);
      nextTts.blockedKeywords = normalizeStringList(nextTts.blockedKeywords);
      this.data.tts = nextTts;
    }

    if (update.neuralTts) {
      this.applyNeuralTtsUpdate(update.neuralTts);
    }

    if (update.ai) {
      this.applyAiUpdate(update.ai);
    }

    if (update.persona) {
      this.data.persona = {
        ...this.data.persona,
        ...update.persona,
        forbiddenWords: normalizeStringList(
          update.persona.forbiddenWords ?? this.data.persona.forbiddenWords,
        ),
      };
    }

    this.save();
    return this.getPublicConfig();
  }

  private applyNeuralTtsUpdate(ttsUpdate: NeuralTtsConfigUpdate): void {
    const next = { ...this.data.neuralTts };
    if (ttsUpdate.provider !== undefined) next.provider = ttsUpdate.provider;
    if (ttsUpdate.baseUrl !== undefined) next.baseUrl = ttsUpdate.baseUrl.trim();
    if (ttsUpdate.model !== undefined) next.model = ttsUpdate.model.trim();
    if (ttsUpdate.voice !== undefined) next.voice = ttsUpdate.voice.trim();
    if (ttsUpdate.azureRegion !== undefined) next.azureRegion = ttsUpdate.azureRegion.trim();
    if (ttsUpdate.speed !== undefined) {
      next.speed = clampNumber(ttsUpdate.speed, 0.6, 1.8, 1.05);
    }
    if (ttsUpdate.clearApiKey) {
      next.apiKey = '';
    } else if (typeof ttsUpdate.apiKey === 'string' && ttsUpdate.apiKey.trim().length > 0) {
      next.apiKey = ttsUpdate.apiKey.trim();
    }
    this.data.neuralTts = next;
  }

  private applyAiUpdate(aiUpdate: AiConfigUpdate): void {
    const nextAi = { ...this.data.ai };
    if (aiUpdate.preset !== undefined) nextAi.preset = aiUpdate.preset;
    if (aiUpdate.baseUrl !== undefined) nextAi.baseUrl = aiUpdate.baseUrl.trim();
    if (aiUpdate.model !== undefined) nextAi.model = aiUpdate.model.trim();
    if (aiUpdate.autoSuggestOnChat !== undefined) {
      nextAi.autoSuggestOnChat = Boolean(aiUpdate.autoSuggestOnChat);
    }
    if (aiUpdate.temperature !== undefined) {
      nextAi.temperature = clampNumber(aiUpdate.temperature, 0, 1.5, 0.7);
    }
    if (aiUpdate.clearApiKey) {
      nextAi.apiKey = '';
    } else if (typeof aiUpdate.apiKey === 'string' && aiUpdate.apiKey.trim().length > 0) {
      nextAi.apiKey = aiUpdate.apiKey.trim();
    }
    this.data.ai = nextAi;
  }

  listFaqs(): FaqItem[] {
    return structuredClone(this.data.faqs);
  }

  addFaq(input: Omit<FaqItem, 'id' | 'updatedAt'>): FaqItem {
    const item: FaqItem = {
      id: `faq-${crypto.randomUUID().slice(0, 8)}`,
      question: input.question.trim(),
      keywords: normalizeStringList(input.keywords),
      answer: input.answer.trim(),
      spokenTip: input.spokenTip?.trim() || '',
      category: input.category?.trim() || '常见问题',
      updatedAt: Date.now(),
    };
    this.data.faqs.unshift(item);
    this.save();
    return structuredClone(item);
  }

  updateFaq(id: string, patch: Partial<Omit<FaqItem, 'id' | 'updatedAt'>>): FaqItem | null {
    const idx = this.data.faqs.findIndex((item) => item.id === id);
    if (idx === -1) return null;
    const prev = this.data.faqs[idx];
    const updated: FaqItem = {
      ...prev,
      question: patch.question !== undefined ? patch.question.trim() : prev.question,
      keywords: patch.keywords !== undefined ? normalizeStringList(patch.keywords) : prev.keywords,
      answer: patch.answer !== undefined ? patch.answer.trim() : prev.answer,
      spokenTip: patch.spokenTip !== undefined ? patch.spokenTip.trim() : prev.spokenTip,
      category: patch.category !== undefined ? patch.category.trim() : prev.category,
      updatedAt: Date.now(),
    };
    this.data.faqs[idx] = updated;
    this.save();
    return structuredClone(updated);
  }

  deleteFaq(id: string): boolean {
    const before = this.data.faqs.length;
    this.data.faqs = this.data.faqs.filter((item) => item.id !== id);
    if (this.data.faqs.length === before) return false;
    this.save();
    return true;
  }

  listScripts(): ScriptItem[] {
    return structuredClone(this.data.scripts);
  }

  addScript(input: Omit<ScriptItem, 'id' | 'createdAt'>): ScriptItem {
    const item: ScriptItem = {
      id: `script-${crypto.randomUUID().slice(0, 8)}`,
      title: input.title.trim() || '未命名话术',
      scenario: input.scenario.trim() || '通用场景',
      tone: input.tone.trim() || '自然口语',
      content: input.content.trim(),
      createdAt: Date.now(),
    };
    this.data.scripts.unshift(item);
    this.save();
    return structuredClone(item);
  }

  deleteScript(id: string): boolean {
    const before = this.data.scripts.length;
    this.data.scripts = this.data.scripts.filter((item) => item.id !== id);
    if (this.data.scripts.length === before) return false;
    this.save();
    return true;
  }
}

function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, num));
}

function normalizeStringList(values: unknown): string[] {
  if (!Array.isArray(values)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of values) {
    if (typeof raw !== 'string') continue;
    const item = raw.trim();
    if (!item || seen.has(item)) continue;
    seen.add(item);
    out.push(item);
  }
  return out;
}
