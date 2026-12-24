import type {
  AnnouncementPolishRequest,
  AnnouncementPolishResponse,
  AppConfigPublic,
  AppConfigUpdate,
  BridgeStatus,
  FaqItem,
  LiveEvent,
  MacVoiceInfo,
  ReplySuggestRequest,
  ReplySuggestResponse,
  ScriptGenerateRequest,
  ScriptGenerateResponse,
  ScriptItem,
  SoundPreset,
} from '../../../shared/types';

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers || {}),
    },
  });
  const data = (await res.json().catch(() => ({}))) as { error?: string } & T;
  if (!res.ok) {
    throw new Error(data.error || `请求失败 (${res.status})`);
  }
  return data;
}

export const api = {
  getStatus: () => requestJson<BridgeStatus>('/api/status'),
  getEvents: (limit = 100) => requestJson<{ events: LiveEvent[] }>(`/api/events?limit=${limit}`),
  getConfig: () => requestJson<AppConfigPublic>('/api/config'),
  updateConfig: (update: AppConfigUpdate) =>
    requestJson<AppConfigPublic>('/api/config', {
      method: 'PUT',
      body: JSON.stringify(update),
    }),
  getVoices: () =>
    requestJson<{ platform: string; macSayAvailable: boolean; voices: MacVoiceInfo[] }>(
      '/api/tts/voices',
    ),
  simulate: (payload: {
    type: 'enter' | 'chat' | 'gift' | 'follow' | 'burst-enter';
    user?: string;
    content?: string;
    giftName?: string;
  }) =>
    requestJson<{ ok: boolean; events: LiveEvent[] }>('/api/simulate', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  speak: (text: string, chime?: SoundPreset, interrupt?: boolean) =>
    requestJson<{ ok: boolean }>('/api/tts/speak', {
      method: 'POST',
      body: JSON.stringify({ text, chime, interrupt }),
    }),
  skipSpeak: () => requestJson<{ ok: boolean }>('/api/tts/skip', { method: 'POST' }),
  clearQueue: () => requestJson<{ ok: boolean }>('/api/tts/clear', { method: 'POST' }),
  testNeuralTts: (payload?: {
    provider?: string;
    baseUrl?: string;
    model?: string;
    voice?: string;
    azureRegion?: string;
    speed?: number;
    apiKey?: string;
  }) =>
    requestJson<{ ok: boolean; latencyMs: number; bytes: number; message: string }>(
      '/api/tts/test-neural',
      {
        method: 'POST',
        body: JSON.stringify(payload || {}),
      },
    ),
  testAi: (payload?: { preset?: string; baseUrl?: string; model?: string; apiKey?: string }) =>
    requestJson<{ ok: boolean; latencyMs: number; message: string }>('/api/ai/test', {
      method: 'POST',
      body: JSON.stringify(payload || {}),
    }),
  suggestReplies: (payload: ReplySuggestRequest) =>
    requestJson<ReplySuggestResponse>('/api/ai/reply-suggest', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  generateScript: (payload: ScriptGenerateRequest) =>
    requestJson<ScriptGenerateResponse>('/api/ai/generate-script', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  polishAnnouncement: (payload: AnnouncementPolishRequest) =>
    requestJson<AnnouncementPolishResponse>('/api/ai/polish-announcement', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  getFaqs: () => requestJson<{ faqs: FaqItem[] }>('/api/faqs'),
  createFaq: (payload: Omit<FaqItem, 'id' | 'updatedAt'>) =>
    requestJson<{ faq: FaqItem }>('/api/faqs', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateFaq: (id: string, payload: Partial<Omit<FaqItem, 'id' | 'updatedAt'>>) =>
    requestJson<{ faq: FaqItem }>(`/api/faqs/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  deleteFaq: (id: string) =>
    requestJson<{ ok: boolean }>(`/api/faqs/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),
  getScripts: () => requestJson<{ scripts: ScriptItem[] }>('/api/scripts'),
  createScript: (payload: Omit<ScriptItem, 'id' | 'createdAt'>) =>
    requestJson<{ script: ScriptItem }>('/api/scripts', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  deleteScript: (id: string) =>
    requestJson<{ ok: boolean }>(`/api/scripts/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),
};
