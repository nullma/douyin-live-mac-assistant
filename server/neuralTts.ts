import type { StoredNeuralTtsConfig } from './store.js';

const AZURE_REGION_REGEX = /^[a-z0-9-]{2,32}$/i;

function isLocalHttpUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return (
      parsed.protocol === 'http:' &&
      (parsed.hostname === '127.0.0.1' ||
        parsed.hostname === 'localhost' ||
        parsed.hostname === '::1')
    );
  } catch {
    return false;
  }
}

function escapeXml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function isNeuralTtsConfigured(cfg: StoredNeuralTtsConfig): boolean {
  if (!cfg.voice.trim()) return false;
  if (cfg.provider === 'azure') {
    return AZURE_REGION_REGEX.test(cfg.azureRegion.trim()) && Boolean(cfg.apiKey.trim());
  }
  if (!cfg.baseUrl.trim()) return false;
  if (cfg.provider === 'kokoro' || (cfg.provider === 'custom' && isLocalHttpUrl(cfg.baseUrl))) {
    return true;
  }
  return Boolean(cfg.model.trim() && cfg.apiKey.trim());
}

export async function synthesizeNeuralSpeech(
  text: string,
  cfg: StoredNeuralTtsConfig,
): Promise<Buffer> {
  const cleanText = text.trim();
  if (!cleanText) throw new Error('朗读文本为空');
  const speed = Math.min(1.8, Math.max(0.6, Number(cfg.speed) || 1.0));

  if (cfg.provider === 'azure') {
    const region = cfg.azureRegion.trim();
    if (!AZURE_REGION_REGEX.test(region)) {
      throw new Error('Azure 区域名称无效（例如 eastasia）');
    }
    if (!cfg.apiKey.trim()) {
      throw new Error('请先填写 Azure Speech API Key');
    }
    const voice = cfg.voice.trim();
    const langMatch = voice.match(/^([a-z]{2,3}-[A-Z]{2})/);
    const lang = langMatch ? langMatch[1] : 'zh-CN';
    const ratePct = Math.round((speed - 1) * 100);
    const rateAttr = ratePct >= 0 ? `+${ratePct}%` : `${ratePct}%`;

    const ssml = `<speak version='1.0' xml:lang='${escapeXml(lang)}'><voice name='${escapeXml(voice)}'><prosody rate='${rateAttr}'>${escapeXml(cleanText)}</prosody></voice></speak>`;
    const url = `https://${region}.tts.speech.microsoft.com/cognitiveservices/v1`;
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Ocp-Apim-Subscription-Key': cfg.apiKey.trim(),
        'Content-Type': 'application/ssml+xml',
        'X-Microsoft-OutputFormat': 'audio-24khz-48kbitrate-mono-mp3',
        'User-Agent': 'douyin-live-mac-assistant',
      },
      body: ssml,
      signal: AbortSignal.timeout(12000),
    });

    if (!res.ok) {
      const errBody = await res.text().catch(() => '');
      throw new Error(`Azure TTS 返回 ${res.status}: ${errBody.slice(0, 140)}`);
    }

    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length <= 100) {
      throw new Error('Azure TTS 返回的音频内容为空');
    }
    return buf;
  }

  const base = cfg.baseUrl.trim().replace(/\/+$/, '');
  if (!base) throw new Error('请先填写语音接口 Base URL');
  const url = `${base}/audio/speech`;
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (cfg.apiKey.trim()) {
    headers.Authorization = `Bearer ${cfg.apiKey.trim()}`;
  }

  const res = await fetch(url, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      model: cfg.model.trim() || 'kokoro',
      input: cleanText,
      voice: cfg.voice.trim(),
      response_format: 'mp3',
      speed,
    }),
    signal: AbortSignal.timeout(12000),
  });

  if (!res.ok) {
    const errBody = await res.text().catch(() => '');
    throw new Error(`语音接口返回 ${res.status}: ${errBody.slice(0, 140)}`);
  }

  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length <= 100) {
    throw new Error('语音接口返回的音频内容为空');
  }
  return buf;
}

export async function testNeuralTtsConnection(
  cfg: StoredNeuralTtsConfig,
): Promise<{ ok: boolean; latencyMs: number; bytes: number; message: string }> {
  if (!isNeuralTtsConfigured(cfg)) {
    return {
      ok: false,
      latencyMs: 0,
      bytes: 0,
      message:
        cfg.provider === 'azure'
          ? '请先填写 Azure 区域、发音人和 API Key'
          : cfg.provider === 'kokoro'
            ? '请填写本地 Kokoro 地址与发音人 ID（如 zf_xiaoxiao）'
            : '请先填写语音接口地址、模型、音色和 API Key',
    };
  }
  const start = Date.now();
  try {
    const buf = await synthesizeNeuralSpeech('你好，真人语音测试成功。', cfg);
    return {
      ok: true,
      latencyMs: Date.now() - start,
      bytes: buf.length,
      message: `合成成功（${Math.round(buf.length / 1024)} KB MP3）`,
    };
  } catch (err) {
    return {
      ok: false,
      latencyMs: Date.now() - start,
      bytes: 0,
      message: err instanceof Error ? err.message : '语音合成测试失败',
    };
  }
}

export class AudioBufferCache {
  private readonly items = new Map<string, { buf: Buffer; expiresAt: number }>();
  private readonly ttlMs: number;
  private readonly maxEntries: number;

  constructor(ttlMs = 90000, maxEntries = 30) {
    this.ttlMs = ttlMs;
    this.maxEntries = maxEntries;
  }

  set(id: string, buf: Buffer): void {
    this.prune();
    if (this.items.size >= this.maxEntries) {
      const oldestKey = this.items.keys().next().value;
      if (oldestKey) this.items.delete(oldestKey);
    }
    this.items.set(id, { buf, expiresAt: Date.now() + this.ttlMs });
  }

  get(id: string): Buffer | null {
    const entry = this.items.get(id);
    if (!entry) return null;
    if (entry.expiresAt <= Date.now()) {
      this.items.delete(id);
      return null;
    }
    return entry.buf;
  }

  delete(id: string): void {
    this.items.delete(id);
  }

  private prune(): void {
    const now = Date.now();
    for (const [key, entry] of this.items.entries()) {
      if (entry.expiresAt <= now) {
        this.items.delete(key);
      }
    }
  }
}
