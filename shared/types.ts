export type LiveEventType = 'enter' | 'chat' | 'gift' | 'follow' | 'like' | 'system';

export type LiveEventSource = 'extension' | 'webhook' | 'simulator';

export type TtsEngineMode = 'macos' | 'neural' | 'browser' | 'chime-only' | 'muted';

export type NeuralTtsProvider = 'siliconflow' | 'azure' | 'kokoro' | 'openai' | 'custom';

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

export interface NeuralTtsConfigPublic {
  provider: NeuralTtsProvider;
  baseUrl: string;
  model: string;
  voice: string;
  azureRegion: string;
  speed: number;
  hasApiKey: boolean;
  apiKeyPreview: string;
}

export interface NeuralTtsConfigUpdate {
  provider?: NeuralTtsProvider;
  baseUrl?: string;
  model?: string;
  voice?: string;
  azureRegion?: string;
  speed?: number;
  apiKey?: string;
  clearApiKey?: boolean;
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
  neuralTts: NeuralTtsConfigPublic;
  ai: AiConfigPublic;
  persona: PersonaConfig;
}

export interface AppConfigUpdate {
  tts?: Partial<TtsSettings> & { templates?: Partial<TtsTemplates> };
  neuralTts?: NeuralTtsConfigUpdate;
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
  audioUrl?: string;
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

export interface NeuralTtsPresetMeta {
  id: NeuralTtsProvider;
  label: string;
  baseUrl: string;
  defaultModel: string;
  defaultVoice: string;
  defaultAzureRegion?: string;
  requiresKey: boolean;
  hint: string;
  voices: Array<{ id: string; label: string }>;
}

export const NEURAL_TTS_PRESETS: NeuralTtsPresetMeta[] = [
  {
    id: 'siliconflow',
    label: '硅基流动 CosyVoice2',
    baseUrl: 'https://api.siliconflow.cn/v1',
    defaultModel: 'FunAudioLLM/CosyVoice2-0.5B',
    defaultVoice: 'FunAudioLLM/CosyVoice2-0.5B:claire',
    requiresKey: true,
    hint: '超低延迟中文自然人声（CosyVoice2，国内直连极快，注册即送体验额度）',
    voices: [
      { id: 'FunAudioLLM/CosyVoice2-0.5B:claire', label: 'Claire · 温柔女声' },
      { id: 'FunAudioLLM/CosyVoice2-0.5B:diana', label: 'Diana · 欢快女声' },
      { id: 'FunAudioLLM/CosyVoice2-0.5B:anna', label: 'Anna · 沉稳女声' },
      { id: 'FunAudioLLM/CosyVoice2-0.5B:bella', label: 'Bella · 热情女声' },
      { id: 'FunAudioLLM/CosyVoice2-0.5B:alex', label: 'Alex · 沉稳男声' },
      { id: 'FunAudioLLM/CosyVoice2-0.5B:david', label: 'David · 活力男声' },
      { id: 'FunAudioLLM/CosyVoice2-0.5B:charles', label: 'Charles · 磁性男声' },
      { id: 'FunAudioLLM/CosyVoice2-0.5B:benjamin', label: 'Benjamin · 低沉男声' },
    ],
  },
  {
    id: 'azure',
    label: '微软 Azure 晓晓/云希',
    baseUrl: '',
    defaultModel: '',
    defaultVoice: 'zh-CN-XiaoxiaoNeural',
    defaultAzureRegion: 'eastasia',
    requiresKey: true,
    hint: '微软官方 Speech API（每月 50 万字符免费额度），晓晓/云希自然度极高',
    voices: [
      { id: 'zh-CN-XiaoxiaoNeural', label: '晓晓 · 温暖自然女声' },
      { id: 'zh-CN-XiaoyiNeural', label: '晓伊 · 灵动年轻女声' },
      { id: 'zh-CN-YunxiNeural', label: '云希 · 阳光少年男声' },
      { id: 'zh-CN-YunjianNeural', label: '云健 · 爽朗解说男声' },
      { id: 'zh-CN-YunyangNeural', label: '云扬 · 专业播音男声' },
      { id: 'zh-CN-liaoning-XiaobeiNeural', label: '晓北 · 东北幽默女声' },
      { id: 'zh-TW-HsiaoChenNeural', label: '晓臻 · 台湾亲切女声' },
      { id: 'zh-HK-HiuMaanNeural', label: '晓曼 · 粤语自然女声' },
    ],
  },
  {
    id: 'kokoro',
    label: '本地 Kokoro（免费离线）',
    baseUrl: 'http://127.0.0.1:8880/v1',
    defaultModel: 'kokoro',
    defaultVoice: 'zf_xiaoxiao',
    requiresKey: false,
    hint: 'Apache-2.0 开源本地神经语音，免 API Key（需本机运行 Kokoro-FastAPI）',
    voices: [
      { id: 'zf_xiaoxiao', label: '晓晓 · 自然女声 (zf_xiaoxiao)' },
      { id: 'zf_xiaoyi', label: '晓伊 · 温柔女声 (zf_xiaoyi)' },
      { id: 'zf_xiaobei', label: '晓北 · 轻快女声 (zf_xiaobei)' },
      { id: 'zf_xiaoni', label: '晓妮 · 清晰女声 (zf_xiaoni)' },
      { id: 'zm_yunxi', label: '云希 · 自然男声 (zm_yunxi)' },
      { id: 'zm_yunjian', label: '云健 · 沉稳男声 (zm_yunjian)' },
      { id: 'zm_yunyang', label: '云扬 · 播音男声 (zm_yunyang)' },
    ],
  },
  {
    id: 'openai',
    label: 'OpenAI TTS',
    baseUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-4o-mini-tts',
    defaultVoice: 'nova',
    requiresKey: true,
    hint: '支持 gpt-4o-mini-tts / tts-1，自然度好且兼容任意代理',
    voices: [
      { id: 'nova', label: 'Nova · 温暖女声' },
      { id: 'shimmer', label: 'Shimmer · 明亮女声' },
      { id: 'coral', label: 'Coral · 自然亲切' },
      { id: 'alloy', label: 'Alloy · 中性平衡' },
      { id: 'onyx', label: 'Onyx · 沉稳男声' },
      { id: 'echo', label: 'Echo · 温和男声' },
    ],
  },
  {
    id: 'custom',
    label: '自定义兼容接口',
    baseUrl: '',
    defaultModel: '',
    defaultVoice: '',
    requiresKey: false,
    hint: '兼容任意 OpenAI /v1/audio/speech 服务（如 MLX-Audio、FishAudio、GPT-SoVITS）',
    voices: [],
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
