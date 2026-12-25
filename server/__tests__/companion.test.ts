import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import WebSocket from 'ws';
import type { LiveEvent, SoundPreset, TtsSettings } from '../../shared/types.js';
import {
  generateScript,
  matchFaq,
  polishAnnouncement,
  suggestReplies,
} from '../aiService.js';
import { createCompanionServer, type CompanionServerHandle } from '../index.js';
import { EventHub, EXTENSION_TTL_MS } from '../eventHub.js';
import {
  createDefaultAiConfig,
  createDefaultPersona,
  createDefaultTtsSettings,
  createStarterFaqs,
} from '../store.js';
import {
  isValidMacVoiceName,
  parseMacVoiceList,
  sanitizeSpeechText,
  TtsEngine,
  type TtsDriver,
} from '../ttsEngine.js';

describe('TtsEngine & sanitization', () => {
  it('sanitizes control chars, URLs, leading dashes, and long text', () => {
    const out = sanitizeSpeechText('  --hello\x00\x1f world https://example.com/a/b/c  你好呀!!!!', 20);
    assert.equal(out.startsWith('-'), false);
    assert.equal(out.includes('https://'), false);
    assert.equal(out.includes('\x00'), false);
    assert.ok(out.length <= 21);
  });

  it('orders gift higher than chat/enter and filters blocklist', async () => {
    const spoken: string[] = [];
    const settings: TtsSettings = {
      ...createDefaultTtsSettings(),
      engineMode: 'macos',
      enterBatchWindowMs: 0,
      blockedUsers: ['广告号'],
      blockedKeywords: ['加微信'],
    };

    let releaseFirst!: () => void;
    let firstCall = true;
    const mockDriver: TtsDriver = {
      isMacAvailable: () => true,
      playChime: async (_sound: SoundPreset) => {},
      speakMac: async (text: string) => {
        spoken.push(text);
        if (firstCall) {
          firstCall = false;
          await new Promise<void>((resolve) => {
            releaseFirst = resolve;
          });
        }
      },
      cancelCurrent: () => {},
    };

    const engine = new TtsEngine(() => settings, {}, mockDriver);

    // Blocked user & keyword should not enqueue
    assert.equal(
      engine.enqueueEvent({
        id: 'b1',
        type: 'chat',
        user: '专业广告号',
        content: '大家好',
        timestamp: 1,
        source: 'webhook',
      }),
      false,
    );
    assert.equal(
      engine.enqueueEvent({
        id: 'b2',
        type: 'chat',
        user: '普通观众',
        content: '快加微信领取资料',
        timestamp: 2,
        source: 'webhook',
      }),
      false,
    );

    // Start first item (blocks drain loop so queue priority can be inspected)
    engine.enqueueEvent({
      id: 'e1',
      type: 'enter',
      user: '第一位',
      content: '进入了直播间',
      timestamp: 3,
      source: 'webhook',
    });
    await new Promise((r) => setTimeout(r, 15));

    // Enqueue enter then chat then gift while first is speaking
    engine.enqueueEvent({
      id: 'e2',
      type: 'enter',
      user: '路人甲',
      content: '进入了直播间',
      timestamp: 4,
      source: 'webhook',
    });
    engine.enqueueEvent({
      id: 'c1',
      type: 'chat',
      user: '阿明',
      content: '声音挺清楚的',
      timestamp: 5,
      source: 'webhook',
    });
    engine.enqueueEvent({
      id: 'g1',
      type: 'gift',
      user: '老板',
      content: '送出了 小心心',
      giftName: '小心心',
      timestamp: 6,
      source: 'webhook',
    });

    releaseFirst();
    await new Promise((r) => setTimeout(r, 50));
    engine.destroy();

    assert.equal(spoken.length, 4);
    assert.match(spoken[0], /第一位/);
    assert.match(spoken[1], /老板.*小心心/);
    assert.match(spoken[2], /阿明.*声音挺清楚/);
    assert.match(spoken[3], /路人甲/);
  });

  it('batches rapid enter events and suppresses repeat user within cooldown', () => {
    const emitted: string[] = [];
    const settings: TtsSettings = {
      ...createDefaultTtsSettings(),
      engineMode: 'chime-only',
      enterBatchWindowMs: 5000,
      enterBatchMinCount: 2,
      enterCooldownSec: 60,
    };
    const engine = new TtsEngine(() => settings, {
      onSpeak: (p) => emitted.push(p.text),
    });

    const mkEnter = (id: string, user: string): LiveEvent => ({
      id,
      type: 'enter',
      user,
      content: '进入了直播间',
      timestamp: Date.now(),
      source: 'extension',
    });

    assert.equal(engine.enqueueEvent(mkEnter('1', '小明')), true);
    assert.equal(engine.enqueueEvent(mkEnter('2', '小明')), false); // cooldown
    assert.equal(engine.enqueueEvent(mkEnter('3', '小红')), true);
    assert.equal(engine.enqueueEvent(mkEnter('4', '小刚')), true);

    engine.flushEnterBatch();
    engine.destroy();

    assert.equal(emitted.length, 1);
    assert.match(emitted[0], /小明、小红.*3 位朋友/);
  });

  it('validates localized macOS voice names and rejects unsafe flags/chars', () => {
    for (const valid of [
      '婷婷',
      '美嘉',
      'Eddy (中文（中国大陆）)',
      'Flo (中文（中国大陆）)',
      'Tingting',
      'Amélie',
    ]) {
      assert.equal(isValidMacVoiceName(valid), true, `Expected valid voice name: ${valid}`);
    }
    for (const invalid of ['', '   ', '-v', '--bad', 'foo;bar', 'a\nb']) {
      assert.equal(isValidMacVoiceName(invalid), false, `Expected invalid voice name: ${invalid}`);
    }
  });

  it('parses mixed localized macOS voice output and prioritizes zh_/yue_', () => {
    const sample = [
      'Samantha            en_US    # Hello! My name is Samantha.',
      'Sinji               yue_HK   # 你好，我叫善怡。',
      'Eddy (中文（中国大陆）) zh_CN    # 你好！我叫Eddy。',
      '婷婷                zh_CN    # 你好，我是婷婷。',
      'Monica              es_419   # Hola!',
    ].join('\n');

    const parsed = parseMacVoiceList(sample);
    assert.equal(parsed.length, 5);
    assert.equal(parsed[0].locale, 'zh_CN');
    assert.equal(parsed[1].locale, 'yue_HK');
    assert.equal(parsed[2].locale, 'zh_CN');
    assert.ok(parsed.some((v) => v.name === 'Eddy (中文（中国大陆）)'));
    assert.ok(parsed.some((v) => v.name === '婷婷'));
    assert.ok(parsed.some((v) => v.locale === 'es_419'));
  });

  it('cancels current speech when speakManual is called with interrupt=true', async () => {
    const spoken: string[] = [];
    let cancelled = 0;
    let releaseFirst!: () => void;
    let first = true;

    const driver: TtsDriver = {
      isMacAvailable: () => true,
      playChime: async () => {},
      speakMac: async (text: string) => {
        spoken.push(text);
        if (first) {
          first = false;
          await new Promise<void>((resolve) => {
            releaseFirst = resolve;
          });
        }
      },
      cancelCurrent: () => {
        cancelled += 1;
        releaseFirst?.();
      },
    };

    const settings: TtsSettings = {
      ...createDefaultTtsSettings(),
      engineMode: 'macos',
    };
    const engine = new TtsEngine(() => settings, {}, driver);

    engine.speakManual('第一条旧语音');
    await new Promise((r) => setTimeout(r, 15));
    engine.speakManual('第二条试听语音', undefined, true);
    await new Promise((r) => setTimeout(r, 40));
    assert.equal(cancelled, 1);
    assert.deepEqual(spoken, ['第一条旧语音', '第二条试听语音']);
    engine.destroy();
  });
});

describe('aiService offline rules & FAQ matching', () => {
  const persona = createDefaultPersona();
  const faqs = createStarterFaqs();
  const aiConfig = { ...createDefaultAiConfig(), apiKey: '' };

  it('matches FAQ by keywords and puts FAQ suggestion first', async () => {
    const matched = matchFaq('主播请问 Mac 直播用什么软件？', faqs);
    assert.ok(matched);
    assert.equal(matched.id, 'faq-mac-setup');

    const res = await suggestReplies(
      { content: 'Mac 直播用什么软件？', user: '小李' },
      [],
      persona,
      faqs,
      aiConfig,
    );
    assert.equal(res.matchedFaq?.id, 'faq-mac-setup');
    assert.equal(res.suggestions[0]?.source, 'faq');
    assert.ok(res.suggestions.length >= 2);
  });

  it('generates script and strips forbidden words', async () => {
    const res = await generateScript(
      { scenario: '开播暖场', topic: '绝对稳赚的Mac效率技巧', tone: '轻松自然', durationSec: 60 },
      persona,
      aiConfig,
    );
    assert.equal(res.source, 'rule');
    assert.ok(res.content.includes('阿杰'));
    assert.equal(res.content.includes('绝对'), false);
    assert.equal(res.content.includes('稳赚'), false);
  });

  it('polishes announcement into 3 variants with accurate char counts', async () => {
    const res = await polishAnnouncement(
      { draft: '今晚聊 Mac 直播听弹幕的方案', usage: '直播标题', tone: '真诚克制' },
      persona,
      aiConfig,
    );
    assert.equal(res.variants.length, 3);
    for (const v of res.variants) {
      assert.equal(v.charCount, v.text.length);
      assert.ok(v.highlight.length > 0);
    }
  });
});

describe('HTTP & WebSocket integration', () => {
  let handle: CompanionServerHandle;
  let tmpDir: string;
  let baseUrl: string;

  before(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'douyin-companion-test-'));
    const dataFile = path.join(tmpDir, 'store.json');
    handle = await createCompanionServer({
      port: 0,
      dataFile,
      ttsDriver: {
        isMacAvailable: () => false,
        playChime: async () => {},
        speakMac: async () => {},
        cancelCurrent: () => {},
      },
    });
    baseUrl = `http://127.0.0.1:${handle.port}`;
  });

  after(async () => {
    await handle.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('serves /api/health and masks API keys in /api/config', async () => {
    const health = await fetch(`${baseUrl}/api/health`).then((r) => r.json());
    assert.equal(health.ok, true);

    const updated = await fetch(`${baseUrl}/api/config`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ai: { apiKey: 'sk-super-secret-value-1234' } }),
    }).then((r) => r.json());

    assert.equal(updated.ai.hasApiKey, true);
    assert.equal('apiKey' in updated.ai, false);
    assert.equal(updated.ai.apiKeyPreview.includes('secret'), false);

    const fetched = await fetch(`${baseUrl}/api/config`).then((r) => r.json());
    assert.equal(fetched.ai.hasApiKey, true);
    assert.equal('apiKey' in fetched.ai, false);

    // Clear dummy key so the next test exercises instant local suggestions without calling external API
    const cleared = await fetch(`${baseUrl}/api/config`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ai: { clearApiKey: true } }),
    }).then((r) => r.json());
    assert.equal(cleared.ai.hasApiKey, false);
  });

  it('tracks extension heartbeat, broadcasts events over WS, and supports CRUD', async () => {
    const ws = new WebSocket(`ws://127.0.0.1:${handle.port}/ws`);
    const received: Array<{ type: string; event?: { user: string } }> = [];

    await new Promise<void>((resolve, reject) => {
      ws.once('open', () => resolve());
      ws.once('error', reject);
    });
    ws.on('message', (data) => {
      received.push(JSON.parse(String(data)));
    });

    await fetch(`${baseUrl}/api/extension/heartbeat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ roomTitle: '测试直播间', roomUrl: 'https://live.douyin.com/123' }),
    });

    const status = await fetch(`${baseUrl}/api/status`).then((r) => r.json());
    assert.equal(status.extensionConnected, true);
    assert.equal(status.roomTitle, '测试直播间');

    const ingestRes = await fetch(`${baseUrl}/api/events`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        type: 'chat',
        user: 'WS观众',
        content: '几点开播呀？',
        source: 'extension',
      }),
    }).then((r) => r.json());
    assert.equal(ingestRes.accepted, 1);

    await new Promise((r) => setTimeout(r, 80));
    ws.close();

    assert.ok(received.some((m) => m.type === 'event' && m.event?.user === 'WS观众'));
    assert.ok(received.some((m) => m.type === 'event_suggestions'));

    // FAQ CRUD
    const createdFaq = await fetch(`${baseUrl}/api/faqs`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        question: '支持 M4 吗？',
        keywords: ['M4'],
        answer: '支持的，全系列 Apple Silicon 都可用。',
        category: '兼容性',
      }),
    }).then((r) => r.json());
    assert.ok(createdFaq.faq.id);

    const delFaq = await fetch(`${baseUrl}/api/faqs/${createdFaq.faq.id}`, {
      method: 'DELETE',
    }).then((r) => r.json());
    assert.equal(delFaq.ok, true);

    // Script CRUD
    const createdScript = await fetch(`${baseUrl}/api/scripts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: '测试脚本',
        scenario: '开播暖场',
        tone: '轻松',
        content: '大家好，欢迎来到直播间。',
      }),
    }).then((r) => r.json());
    assert.ok(createdScript.script.id);

    const delScript = await fetch(`${baseUrl}/api/scripts/${createdScript.script.id}`, {
      method: 'DELETE',
    }).then((r) => r.json());
    assert.equal(delScript.ok, true);
  });

  it('serves voices, AI endpoints, script paragraph breaks, and burst-enter simulation', async () => {
    const voicesRes = await fetch(`${baseUrl}/api/tts/voices`);
    assert.equal(voicesRes.status, 200);
    const voicesBody = await voicesRes.json();
    assert.ok(Array.isArray(voicesBody.voices));

    const suggestRes = await fetch(`${baseUrl}/api/ai/reply-suggest`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: 'Mac 直播用什么软件？', user: '测试观众' }),
    });
    assert.equal(suggestRes.status, 200);
    const suggestBody = await suggestRes.json();
    assert.equal(suggestBody.matchedFaq?.id, 'faq-mac-setup');
    assert.ok(suggestBody.suggestions.length >= 2);

    const scriptRes = await fetch(`${baseUrl}/api/ai/generate-script`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        scenario: '开播暖场',
        topic: 'Mac 语音播报配置',
        tone: '轻松自然',
        durationSec: 60,
      }),
    });
    assert.equal(scriptRes.status, 200);
    const scriptBody = await scriptRes.json();
    assert.ok(scriptBody.content.includes('\n\n'));

    const polishRes = await fetch(`${baseUrl}/api/ai/polish-announcement`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        draft: '今晚八点半直播聊 Mac 听弹幕',
        usage: '直播标题',
        tone: '真诚克制',
      }),
    });
    assert.equal(polishRes.status, 200);
    const polishBody = await polishRes.json();
    assert.equal(polishBody.variants.length, 3);
    for (const v of polishBody.variants) {
      assert.equal(v.charCount, v.text.length);
    }

    const simRes = await fetch(`${baseUrl}/api/simulate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'burst-enter' }),
    });
    assert.equal(simRes.status, 200);
    const simBody = await simRes.json();
    assert.equal(simBody.events.length, 3);
  });

  it('ranks Enhanced/Premium Chinese macOS voices ahead of compact voices', () => {
    const sample = [
      'Tingting            zh_CN    # 你好，我叫婷婷。',
      '婷婷（增强）         zh_CN    # 你好，我是婷婷增强版。',
      'Samantha            en_US    # Hello!',
      '丽丽（高级）         zh_CN    # 你好，我是丽丽高级版。',
      'Sinji (Enhanced)    yue_HK   # 你好，我叫善怡。',
    ].join('\n');
    const ranked = parseMacVoiceList(sample);
    assert.equal(ranked[0].name, '丽丽（高级）');
    assert.equal(ranked[1].name, 'Sinji (Enhanced)');
    assert.equal(ranked[2].name, '婷婷（增强）');
    assert.equal(ranked[3].name, 'Tingting');
    assert.equal(ranked[4].name, 'Samantha');
  });

  it('masks neuralTts.apiKey and handles neural playback, fallback, and /api/tts/audio/:id', async () => {
    const updated = await fetch(`${baseUrl}/api/config`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        neuralTts: {
          provider: 'kokoro',
          baseUrl: 'http://127.0.0.1:8880/v1',
          voice: 'zf_xiaoxiao',
          apiKey: 'tts-secret-token-9876',
        },
      }),
    }).then((r) => r.json());

    assert.equal(updated.neuralTts.hasApiKey, true);
    assert.equal('apiKey' in updated.neuralTts, false);
    assert.equal(updated.neuralTts.apiKeyPreview.includes('secret'), false);

    // Clear key for clean local mode test
    await fetch(`${baseUrl}/api/config`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ neuralTts: { clearApiKey: true } }),
    });

    // 1. macOS neural mode: calls playAudioBuffer on success, falls back to speakMac on error
    const fakeMp3 = Buffer.from('ID3fake-mp3-audio-payload-' + 'x'.repeat(120));
    const events: string[] = [];
    let shouldFail = false;
    const macDriver: TtsDriver = {
      isMacAvailable: () => true,
      playChime: async () => {},
      speakMac: async (text: string) => {
        events.push(`say:${text}`);
      },
      playAudioBuffer: async (buf: Buffer) => {
        events.push(`afplay:${buf.length}`);
      },
      cancelCurrent: () => {},
    };
    const macSettings: TtsSettings = {
      ...createDefaultTtsSettings(),
      engineMode: 'neural',
    };
    const macEngine = new TtsEngine(
      () => macSettings,
      {},
      macDriver,
      {
        getNeuralConfig: () => ({
          provider: 'kokoro',
          baseUrl: 'http://127.0.0.1:8880/v1',
          model: 'kokoro',
          voice: 'zf_xiaoxiao',
          azureRegion: '',
          speed: 1.0,
          apiKey: '',
        }),
        neuralSynthesizer: async () => {
          if (shouldFail) throw new Error('offline');
          return fakeMp3;
        },
      },
    );

    macEngine.speakManual('第一句真人语音');
    await new Promise((r) => setTimeout(r, 30));
    shouldFail = true;
    macEngine.speakManual('第二句回退语音');
    await new Promise((r) => setTimeout(r, 30));
    macEngine.destroy();

    assert.equal(events[0], `afplay:${fakeMp3.length}`);
    assert.equal(events[1], 'say:第二句回退语音');

    // 2. Server HTTP serving of cached MP3 on non-macOS neural mode
    const tmpDir2 = fs.mkdtempSync(path.join(os.tmpdir(), 'douyin-neural-test-'));
    const h2 = await createCompanionServer({
      port: 0,
      dataFile: path.join(tmpDir2, 'store.json'),
      ttsDriver: {
        isMacAvailable: () => false,
        playChime: async () => {},
        speakMac: async () => {},
        cancelCurrent: () => {},
      },
      neuralSynthesizer: async () => fakeMp3,
    });
    const url2 = `http://127.0.0.1:${h2.port}`;
    try {
      await fetch(`${url2}/api/config`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tts: { engineMode: 'neural' },
          neuralTts: {
            provider: 'kokoro',
            baseUrl: 'http://127.0.0.1:8880/v1',
            voice: 'zf_xiaoxiao',
          },
        }),
      });
      const ws = new WebSocket(`ws://127.0.0.1:${h2.port}/ws`);
      let audioUrl = '';
      await new Promise<void>((resolve) => ws.once('open', () => resolve()));
      ws.on('message', (data) => {
        const msg = JSON.parse(String(data)) as { type: string; payload?: { audioUrl?: string } };
        if (msg.type === 'tts_speak' && msg.payload?.audioUrl) {
          audioUrl = msg.payload.audioUrl;
        }
      });
      await fetch(`${url2}/api/tts/speak`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: '测试网页真人音频' }),
      });
      await new Promise((r) => setTimeout(r, 80));
      ws.close();

      assert.ok(audioUrl.startsWith('/api/tts/audio/'));
      const audioRes = await fetch(`${url2}${audioUrl}`);
      assert.equal(audioRes.status, 200);
      assert.equal(audioRes.headers.get('content-type'), 'audio/mpeg');
      const got = Buffer.from(await audioRes.arrayBuffer());
      assert.deepEqual(got, fakeMp3);
    } finally {
      await h2.close();
      fs.rmSync(tmpDir2, { recursive: true, force: true });
    }
  });

  it('keeps extensionConnected true across 60s throttled heartbeat interval', () => {
    const origNow = Date.now;
    let fakeNow = 1_700_000_000_000;
    Date.now = () => fakeNow;
    try {
      assert.ok(EXTENSION_TTL_MS >= 90000);
      const hub = new EventHub();
      hub.recordHeartbeat({ roomTitle: '直播测试' });

      // Simulate Chrome background 60s timer throttle
      fakeNow += 60000;
      const stThrottled = hub.buildStatus({
        macSayAvailable: true,
        wsClients: 1,
        ttsQueueLength: 0,
        activeSpeak: null,
        spokenCount: 0,
      });
      assert.equal(stThrottled.extensionConnected, true);

      // Simulate expired heartbeat past TTL
      fakeNow += EXTENSION_TTL_MS;
      const stExpired = hub.buildStatus({
        macSayAvailable: true,
        wsClients: 1,
        ttsQueueLength: 0,
        activeSpeak: null,
        spokenCount: 0,
      });
      assert.equal(stExpired.extensionConnected, false);
    } finally {
      Date.now = origNow;
    }
  });
});
