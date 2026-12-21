export type LiveEventType = 'enter' | 'chat' | 'gift' | 'follow' | 'like' | 'system';

export type LiveEventSource = 'extension' | 'webhook' | 'simulator';

export type TtsEngineMode = 'macos' | 'browser' | 'chime-only' | 'muted';

export type SoundPreset = 'none' | 'glass' | 'tink' | 'ping' | 'pop';

export type AiProviderPreset = 'deepseek' | 'qwen' | 'kimi' | 'openai' | 'ollama' | 'custom';

export interface ReplySuggestion {
  style: string;
  text: string;
  source: 'faq' | 'ai' | 'rule';
  faqId?: string;
}

export interface LiveEvent {
  id: string;
  type: LiveEventType;
  user: string;
  content: string;
  giftName?: string;
  giftCount?: number;
  timestamp: number;
  source: LiveEventSource;
  roomTitle?: string;
  matchedFaqId?: string;
  aiSuggestions?: ReplySuggestion[];
}

export interface TtsTemplates {
  enter: string;
  enterBatch: string;
  chat: string;
  gift: string;
  follow: string;
}

export interface TtsSettings {
  engineMode: TtsEngineMode;
  macVoice: string;
  browserVoice: string;
  rate: number;
  volume: number;
  announceEnter: boolean;
  announceChat: boolean;
  announceGift: boolean;
  announceFollow: boolean;
  chimeEnabled: boolean;
  enterSound: SoundPreset;
  chatSound: SoundPreset;
  giftSound: SoundPreset;
  enterCooldownSec: number;
  enterBatchWindowMs: number;
  enterBatchMinCount: number;
  maxQueueSize: number;
  maxTextLength: number;
  templates: TtsTemplates;
  blockedUsers: string[];
  blockedKeywords: string[];
}

export interface AiConfigPublic {
  preset: AiProviderPreset;
  baseUrl: string;
  model: string;
  hasApiKey: boolean;
  apiKeyPreview: string;
  autoSuggestOnChat: boolean;
  temperature: number;
}

export interface AiConfigUpdate {
  preset?: AiProviderPreset;
  baseUrl?: string;
  model?: string;
  apiKey?: string;
  clearApiKey?: boolean;
  autoSuggestOnChat?: boolean;
  temperature?: number;
}

export interface PersonaConfig {
  streamerName: string;
  roomTopic: string;
  targetAudience: string;
  speakingStyle: string;
  highlightPoints: string;
  forbiddenWords: string[];
}

export interface AppConfigPublic {
  tts: TtsSettings;
  ai: AiConfigPublic;
  persona: PersonaConfig;
}

export interface AppConfigUpdate {
  tts?: Partial<TtsSettings> & { templates?: Partial<TtsTemplates> };
  ai?: AiConfigUpdate;
  persona?: Partial<PersonaConfig>;
}

export interface FaqItem {
  id: string;
  question: string;
  keywords: string[];
  answer: string;
  spokenTip?: string;
  category: string;
  updatedAt: number;
}

export interface ScriptItem {
  id: string;
  title: string;
  scenario: string;
  tone: string;
  content: string;
  createdAt: number;
}

export interface TtsSpeakPayload {
  id: string;
  eventId?: string;
  eventType: LiveEventType | 'manual';
  text: string;
  priority: number;
  chime: SoundPreset;
  createdAt: number;
}

export interface BridgeStats {
  enter: number;
  chat: number;
  gift: number;
  follow: number;
  spoken: number;
}

export interface BridgeStatus {
  platform: string;
  macSayAvailable: boolean;
  extensionConnected: boolean;
  extensionLastSeen: number | null;
  roomTitle: string;
  roomUrl: string;
  wsClients: number;
  ttsQueueLength: number;
  activeSpeak: TtsSpeakPayload | null;
  stats: BridgeStats;
}

export interface MacVoiceInfo {
  name: string;
  locale: string;
  sample: string;
}

export interface ScriptGenerateRequest {
  scenario: string;
  topic: string;
  tone: string;
  durationSec: number;
}

export interface ScriptGenerateResponse {
  title: string;
  content: string;
  source: 'ai' | 'rule';
  estimatedDurationSec: number;
}

export interface AnnouncementPolishRequest {
  draft: string;
  usage: '直播间置顶公告' | '直播标题' | '粉丝群开播通知';
  tone: string;
}

export interface AnnouncementPolishVariant {
  title: string;
  text: string;
  charCount: number;
  highlight: string;
}

export interface AnnouncementPolishResponse {
  variants: AnnouncementPolishVariant[];
  source: 'ai' | 'rule';
}

export interface ReplySuggestRequest {
  eventId?: string;
  user?: string;
  content: string;
}

export interface ReplySuggestResponse {
  suggestions: ReplySuggestion[];
  matchedFaq?: FaqItem | null;
}

export interface AiPresetMeta {
  id: AiProviderPreset;
  label: string;
  baseUrl: string;
  defaultModel: string;
  requiresKey: boolean;
  hint: string;
}

export const AI_PROVIDER_PRESETS: AiPresetMeta[] = [
  {
    id: 'deepseek',
    label: 'DeepSeek',
    baseUrl: 'https://api.deepseek.com/v1',
    defaultModel: 'deepseek-chat',
    requiresKey: true,
    hint: '中文口语自然、性价比高，适合实时弹幕回复与话术生成',
  },
  {
    id: 'qwen',
    label: '通义千问',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    defaultModel: 'qwen-plus',
    requiresKey: true,
    hint: '阿里云 DashScope OpenAI 兼容接口，国内访问延迟低',
  },
  {
    id: 'kimi',
    label: 'Kimi',
    baseUrl: 'https://api.moonshot.cn/v1',
    defaultModel: 'moonshot-v1-8k',
    requiresKey: true,
    hint: 'Moonshot 接口，适合长话术润色与直播脚本整理',
  },
  {
    id: 'openai',
    label: 'OpenAI',
    baseUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-4o-mini',
    requiresKey: true,
    hint: '需在支持访问的环境下使用，兼容任意 OpenAI 规范代理',
  },
  {
    id: 'ollama',
    label: '本地 Ollama',
    baseUrl: 'http://127.0.0.1:11434/v1',
    defaultModel: 'qwen2.5:7b',
    requiresKey: false,
    hint: '纯本地离线运行，无需 API Key（推荐 Apple Silicon Mac）',
  },
  {
    id: 'custom',
    label: '自定义兼容接口',
    baseUrl: '',
    defaultModel: '',
    requiresKey: false,
    hint: '填写任意 OpenAI /v1/chat/completions 兼容地址与模型名',
  },
];

export type WsServerMessage =
  | {
      type: 'init';
      status: BridgeStatus;
      config: AppConfigPublic;
      events: LiveEvent[];
    }
  | { type: 'event'; event: LiveEvent }
  | {
      type: 'event_suggestions';
      eventId: string;
      matchedFaqId?: string;
      suggestions: ReplySuggestion[];
    }
  | { type: 'tts_speak'; payload: TtsSpeakPayload }
  | { type: 'tts_done'; id: string }
  | { type: 'status'; status: BridgeStatus }
  | { type: 'config_updated'; config: AppConfigPublic };
