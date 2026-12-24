import fs from 'node:fs';
import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocket, WebSocketServer } from 'ws';
import type {
  AnnouncementPolishRequest,
  AppConfigUpdate,
  FaqItem,
  LiveEvent,
  ReplySuggestRequest,
  ScriptGenerateRequest,
  SoundPreset,
  WsServerMessage,
} from '../shared/types.js';
import {
  generateScript,
  polishAnnouncement,
  suggestReplies,
  testAiConnection,
} from './aiService.js';
import { EventHub, type RawEventInput } from './eventHub.js';
import { AudioBufferCache, testNeuralTtsConnection } from './neuralTts.js';
import { CompanionStore, type StoredNeuralTtsConfig } from './store.js';
import { listMacVoices, TtsEngine, type TtsDriver } from './ttsEngine.js';

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
};

const SIMULATOR_CHAT_SAMPLES = [
  { user: '阿明Mac', content: '主播好，Mac 直播没有伴侣怎么听到进房提醒呀？' },
  { user: '设计小鹿', content: '今天几点下播呀？刚进来没听全' },
  { user: '咖啡加冰', content: '刚才演示的工具去哪里拿？有开源地址吗' },
  { user: '老周写代码', content: '太吵刷屏的话进房播报能不能合并？' },
  { user: '林深时见鹿', content: '这个方案挺实用的，声音也很清楚！' },
];

const SIMULATOR_NAMES = ['星河', '小陈', '阿凯', '橘子汽水', '晚风', '木子', '北岸', '晴天'];
const SIMULATOR_GIFTS = ['小心心', '棒棒糖', '鲜花', '麦克风'];

export interface CompanionServerOptions {
  port?: number;
  host?: string;
  dataFile?: string;
  staticDir?: string;
  ttsDriver?: TtsDriver;
  neuralSynthesizer?: (text: string, cfg: StoredNeuralTtsConfig) => Promise<Buffer>;
}

export interface CompanionServerHandle {
  server: http.Server;
  wss: WebSocketServer;
  store: CompanionStore;
  hub: EventHub;
  tts: TtsEngine;
  port: number;
  close: () => Promise<void>;
}

function getDefaultStaticDir(): string {
  const currentDir = path.dirname(fileURLToPath(import.meta.url));
  const candidateA = path.resolve(currentDir, '..', '..', 'web', 'dist');
  if (fs.existsSync(candidateA)) return candidateA;
  return path.resolve(process.cwd(), 'web', 'dist');
}

export async function createCompanionServer(
  options: CompanionServerOptions = {},
): Promise<CompanionServerHandle> {
  const port = options.port ?? Number(process.env.PORT || 18765);
  const host = options.host ?? '127.0.0.1';
  const staticDir = options.staticDir ?? getDefaultStaticDir();

  const store = new CompanionStore(options.dataFile);
  const hub = new EventHub();
  const audioCache = new AudioBufferCache();

  let wss: WebSocketServer;

  const broadcast = (msg: WsServerMessage) => {
    const encoded = JSON.stringify(msg);
    for (const client of wss.clients) {
      if (client.readyState === WebSocket.OPEN) {
        client.send(encoded);
      }
    }
  };

  const getStatus = () =>
    hub.buildStatus({
      macSayAvailable: tts.isMacSayAvailable(),
      wsClients: wss.clients.size,
      ttsQueueLength: tts.getQueueLength(),
      activeSpeak: tts.getActiveSpeak(),
      spokenCount: tts.getSpokenCount(),
    });

  const tts = new TtsEngine(
    () => store.getTts(),
    {
      onSpeak: (payload) => {
        broadcast({ type: 'tts_speak', payload });
        broadcast({ type: 'status', status: getStatus() });
      },
      onDone: (id) => {
        broadcast({ type: 'tts_done', id });
        broadcast({ type: 'status', status: getStatus() });
      },
      onQueueChange: () => {
        broadcast({ type: 'status', status: getStatus() });
      },
    },
    options.ttsDriver,
    {
      getNeuralConfig: () => store.getNeuralTtsInternal(),
      neuralSynthesizer: options.neuralSynthesizer,
      audioCache,
    },
  );

  let simCursor = 0;

  const processEvent = (event: LiveEvent) => {
    broadcast({ type: 'event', event });
    tts.enqueueEvent(event);
    broadcast({ type: 'status', status: getStatus() });

    const aiConfig = store.getAiInternal();
    if (event.type === 'chat' && aiConfig.autoSuggestOnChat) {
      void suggestReplies(
        { content: event.content, user: event.user },
        hub.getEvents(20),
        store.getPersona(),
        store.listFaqs(),
        aiConfig,
      )
        .then(({ suggestions, matchedFaq }) => {
          hub.attachSuggestions(event.id, suggestions, matchedFaq?.id);
          broadcast({
            type: 'event_suggestions',
            eventId: event.id,
            matchedFaqId: matchedFaq?.id,
            suggestions,
          });
        })
        .catch(() => {
          // Keep live flow uninterrupted if suggestion generation fails
        });
    }
  };

  const server = http.createServer(async (req, res) => {
    applyLocalCors(req, res);

    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    const reqUrl = new URL(req.url || '/', `http://${req.headers.host || '127.0.0.1'}`);
    const pathname = reqUrl.pathname;

    try {
      if (pathname.startsWith('/api/')) {
        await handleApiRequest(req, res, pathname, reqUrl);
        return;
      }

      serveStaticAsset(staticDir, pathname, res);
    } catch (err) {
      sendJson(res, 500, {
        error: err instanceof Error ? err.message : '服务器内部错误',
      });
    }
  });

  wss = new WebSocketServer({ server, path: '/ws' });
  wss.on('connection', (socket) => {
    const initMsg: WsServerMessage = {
      type: 'init',
      status: getStatus(),
      config: store.getPublicConfig(),
      events: hub.getEvents(100),
    };
    socket.send(JSON.stringify(initMsg));
    broadcast({ type: 'status', status: getStatus() });
    socket.on('close', () => {
      broadcast({ type: 'status', status: getStatus() });
    });
  });

  const heartbeatBroadcastTimer = setInterval(() => {
    if (wss.clients.size > 0) {
      broadcast({ type: 'status', status: getStatus() });
    }
  }, 10000);
  heartbeatBroadcastTimer.unref();

  async function handleApiRequest(
    req: IncomingMessage,
    res: ServerResponse,
    pathname: string,
    reqUrl: URL,
  ): Promise<void> {
    const method = req.method || 'GET';

    if (method === 'GET' && pathname === '/api/health') {
      sendJson(res, 200, { ok: true, status: 'running', platform: process.platform });
      return;
    }

    if (method === 'GET' && pathname === '/api/status') {
      sendJson(res, 200, getStatus());
      return;
    }

    if (method === 'GET' && pathname === '/api/events') {
      const limit = Number(reqUrl.searchParams.get('limit') || 100);
      sendJson(res, 200, { events: hub.getEvents(limit) });
      return;
    }

    if (method === 'POST' && pathname === '/api/extension/heartbeat') {
      const body = await readJsonBody<{ roomTitle?: string; roomUrl?: string }>(req);
      hub.recordHeartbeat(body);
      const status = getStatus();
      broadcast({ type: 'status', status });
      sendJson(res, 200, { ok: true, status });
      return;
    }

    if (method === 'POST' && pathname === '/api/events') {
      const body = await readJsonBody<RawEventInput & { events?: RawEventInput[] }>(req);
      const batch = Array.isArray(body.events) ? body.events : [body];
      const accepted: LiveEvent[] = [];
      for (const item of batch) {
        const ingested = hub.ingest(item, item.source || 'webhook');
        if (ingested) {
          accepted.push(ingested);
          processEvent(ingested);
        }
      }
      sendJson(res, 200, { ok: true, accepted: accepted.length, events: accepted });
      return;
    }

    if (method === 'POST' && pathname === '/api/simulate') {
      const body = await readJsonBody<{
        type?: 'enter' | 'chat' | 'gift' | 'follow' | 'burst-enter';
        user?: string;
        content?: string;
        giftName?: string;
      }>(req);
      const kind = body.type || 'chat';
      const created: LiveEvent[] = [];

      if (kind === 'burst-enter') {
        const burstUsers = ['林小满', '阿杰朋友', 'Mac设计狮'];
        for (const u of burstUsers) {
          const evt = hub.ingest({ type: 'enter', user: u, source: 'simulator' }, 'simulator');
          if (evt) {
            created.push(evt);
            processEvent(evt);
          }
        }
      } else if (kind === 'enter') {
        const user = body.user || SIMULATOR_NAMES[simCursor++ % SIMULATOR_NAMES.length];
        const evt = hub.ingest({ type: 'enter', user, source: 'simulator' }, 'simulator');
        if (evt) {
          created.push(evt);
          processEvent(evt);
        }
      } else if (kind === 'gift') {
        const user = body.user || SIMULATOR_NAMES[simCursor++ % SIMULATOR_NAMES.length];
        const giftName = body.giftName || SIMULATOR_GIFTS[simCursor % SIMULATOR_GIFTS.length];
        const evt = hub.ingest(
          { type: 'gift', user, giftName, giftCount: 1, source: 'simulator' },
          'simulator',
        );
        if (evt) {
          created.push(evt);
          processEvent(evt);
        }
      } else if (kind === 'follow') {
        const user = body.user || SIMULATOR_NAMES[simCursor++ % SIMULATOR_NAMES.length];
        const evt = hub.ingest({ type: 'follow', user, source: 'simulator' }, 'simulator');
        if (evt) {
          created.push(evt);
          processEvent(evt);
        }
      } else {
        const sample = SIMULATOR_CHAT_SAMPLES[simCursor++ % SIMULATOR_CHAT_SAMPLES.length];
        const evt = hub.ingest(
          {
            type: 'chat',
            user: body.user || sample.user,
            content: body.content || sample.content,
            source: 'simulator',
          },
          'simulator',
        );
        if (evt) {
          created.push(evt);
          processEvent(evt);
        }
      }

      sendJson(res, 200, { ok: true, events: created });
      return;
    }

    if (method === 'GET' && pathname === '/api/tts/voices') {
      const voices = await listMacVoices();
      sendJson(res, 200, {
        platform: process.platform,
        macSayAvailable: tts.isMacSayAvailable(),
        voices,
      });
      return;
    }

    if (method === 'POST' && pathname === '/api/tts/speak') {
      const body = await readJsonBody<{ text?: string; chime?: SoundPreset; interrupt?: boolean }>(
        req,
      );
      const text = (body.text || '').trim();
      if (!text) {
        sendJson(res, 400, { error: '请输入要朗读的文本' });
        return;
      }
      const payload = tts.speakManual(text, body.chime, Boolean(body.interrupt));
      sendJson(res, 200, { ok: true, payload });
      return;
    }

    if (method === 'POST' && pathname === '/api/tts/clear') {
      tts.clearQueue();
      sendJson(res, 200, { ok: true });
      return;
    }

    if (method === 'POST' && pathname === '/api/tts/skip') {
      tts.skipCurrent();
      sendJson(res, 200, { ok: true });
      return;
    }

    const audioMatch = pathname.match(/^\/api\/tts\/audio\/([^/]+)$/);
    if (method === 'GET' && audioMatch) {
      const id = decodeURIComponent(audioMatch[1]);
      const buf = audioCache.get(id);
      if (!buf) {
        sendJson(res, 404, { error: '音频已过期或不存在' });
        return;
      }
      res.writeHead(200, {
        'Content-Type': 'audio/mpeg',
        'Content-Length': String(buf.length),
        'Cache-Control': 'no-store',
      });
      res.end(buf);
      return;
    }

    if (method === 'POST' && pathname === '/api/tts/test-neural') {
      const body = await readJsonBody<
        Partial<{
          provider: StoredNeuralTtsConfig['provider'];
          baseUrl: string;
          model: string;
          voice: string;
          azureRegion: string;
          speed: number;
          apiKey: string;
        }>
      >(req);
      const current = store.getNeuralTtsInternal();
      const targetConfig: StoredNeuralTtsConfig = {
        ...current,
        ...(body.provider !== undefined ? { provider: body.provider } : {}),
        ...(body.baseUrl !== undefined ? { baseUrl: body.baseUrl.trim() } : {}),
        ...(body.model !== undefined ? { model: body.model.trim() } : {}),
        ...(body.voice !== undefined ? { voice: body.voice.trim() } : {}),
        ...(body.azureRegion !== undefined ? { azureRegion: body.azureRegion.trim() } : {}),
        ...(body.speed !== undefined ? { speed: Number(body.speed) || current.speed } : {}),
        ...(body.apiKey && body.apiKey.trim() ? { apiKey: body.apiKey.trim() } : {}),
      };
      const result = await testNeuralTtsConnection(targetConfig);
      sendJson(res, 200, result);
      return;
    }

    if (method === 'GET' && pathname === '/api/config') {
      sendJson(res, 200, store.getPublicConfig());
      return;
    }

    if (method === 'PUT' && pathname === '/api/config') {
      const body = await readJsonBody<AppConfigUpdate>(req);
      const next = store.updateConfig(body);
      broadcast({ type: 'config_updated', config: next });
      sendJson(res, 200, next);
      return;
    }

    if (method === 'POST' && pathname === '/api/ai/test') {
      const body = await readJsonBody<Partial<{ preset: string; baseUrl: string; model: string; apiKey: string }>>(req);
      const current = store.getAiInternal();
      const targetConfig = {
        ...current,
        ...(body.baseUrl ? { baseUrl: body.baseUrl.trim() } : {}),
        ...(body.model ? { model: body.model.trim() } : {}),
        ...(body.preset ? { preset: body.preset as typeof current.preset } : {}),
        ...(body.apiKey && body.apiKey.trim() ? { apiKey: body.apiKey.trim() } : {}),
      };
      const result = await testAiConnection(targetConfig);
      sendJson(res, 200, result);
      return;
    }

    if (method === 'POST' && pathname === '/api/ai/reply-suggest') {
      const body = await readJsonBody<ReplySuggestRequest>(req);
      const content = (body.content || '').trim();
      if (!content) {
        sendJson(res, 400, { error: '请输入观众提问或弹幕内容' });
        return;
      }
      const result = await suggestReplies(
        { content, user: body.user },
        hub.getEvents(20),
        store.getPersona(),
        store.listFaqs(),
        store.getAiInternal(),
      );
      if (body.eventId) {
        hub.attachSuggestions(body.eventId, result.suggestions, result.matchedFaq?.id);
        broadcast({
          type: 'event_suggestions',
          eventId: body.eventId,
          matchedFaqId: result.matchedFaq?.id,
          suggestions: result.suggestions,
        });
      }
      sendJson(res, 200, result);
      return;
    }

    if (method === 'POST' && pathname === '/api/ai/generate-script') {
      const body = await readJsonBody<ScriptGenerateRequest>(req);
      if (!body.scenario || !body.topic?.trim()) {
        sendJson(res, 400, { error: '请填写直播场景与主题要点' });
        return;
      }
      const result = await generateScript(body, store.getPersona(), store.getAiInternal());
      sendJson(res, 200, result);
      return;
    }

    if (method === 'POST' && pathname === '/api/ai/polish-announcement') {
      const body = await readJsonBody<AnnouncementPolishRequest>(req);
      if (!body.draft?.trim()) {
        sendJson(res, 400, { error: '请输入需要润色的草稿' });
        return;
      }
      const result = await polishAnnouncement(body, store.getPersona(), store.getAiInternal());
      sendJson(res, 200, result);
      return;
    }

    if (method === 'GET' && pathname === '/api/faqs') {
      sendJson(res, 200, { faqs: store.listFaqs() });
      return;
    }

    if (method === 'POST' && pathname === '/api/faqs') {
      const body = await readJsonBody<Omit<FaqItem, 'id' | 'updatedAt'>>(req);
      if (!body.question?.trim() || !body.answer?.trim()) {
        sendJson(res, 400, { error: '问题和回答不能为空' });
        return;
      }
      const created = store.addFaq(body);
      sendJson(res, 201, { faq: created });
      return;
    }

    const faqIdMatch = pathname.match(/^\/api\/faqs\/([^/]+)$/);
    if (faqIdMatch) {
      const id = decodeURIComponent(faqIdMatch[1]);
      if (method === 'PUT') {
        const body = await readJsonBody<Partial<Omit<FaqItem, 'id' | 'updatedAt'>>>(req);
        const updated = store.updateFaq(id, body);
        if (!updated) {
          sendJson(res, 404, { error: '未找到对应的 FAQ' });
          return;
        }
        sendJson(res, 200, { faq: updated });
        return;
      }
      if (method === 'DELETE') {
        const deleted = store.deleteFaq(id);
        if (!deleted) {
          sendJson(res, 404, { error: '未找到对应的 FAQ' });
          return;
        }
        sendJson(res, 200, { ok: true });
        return;
      }
    }

    if (method === 'GET' && pathname === '/api/scripts') {
      sendJson(res, 200, { scripts: store.listScripts() });
      return;
    }

    if (method === 'POST' && pathname === '/api/scripts') {
      const body = await readJsonBody<{
        title?: string;
        scenario?: string;
        tone?: string;
        content?: string;
      }>(req);
      if (!body.content?.trim()) {
        sendJson(res, 400, { error: '话术内容不能为空' });
        return;
      }
      const created = store.addScript({
        title: body.title || '未命名话术',
        scenario: body.scenario || '通用场景',
        tone: body.tone || '自然口语',
        content: body.content,
      });
      sendJson(res, 201, { script: created });
      return;
    }

    const scriptIdMatch = pathname.match(/^\/api\/scripts\/([^/]+)$/);
    if (scriptIdMatch && method === 'DELETE') {
      const id = decodeURIComponent(scriptIdMatch[1]);
      const deleted = store.deleteScript(id);
      if (!deleted) {
        sendJson(res, 404, { error: '未找到对应的话术' });
        return;
      }
      sendJson(res, 200, { ok: true });
      return;
    }

    sendJson(res, 404, { error: `未知接口: ${method} ${pathname}` });
  }

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => resolve());
  });

  const addr = server.address();
  const actualPort = typeof addr === 'object' && addr ? addr.port : port;

  const close = async () => {
    clearInterval(heartbeatBroadcastTimer);
    tts.destroy();
    for (const client of wss.clients) {
      client.terminate();
    }
    await new Promise<void>((resolve) => wss.close(() => resolve()));
    await new Promise<void>((resolve) => server.close(() => resolve()));
  };

  return { server, wss, store, hub, tts, port: actualPort, close };
}

function applyLocalCors(req: IncomingMessage, res: ServerResponse): void {
  const origin = req.headers.origin;
  if (
    origin &&
    (origin.startsWith('http://127.0.0.1') ||
      origin.startsWith('http://localhost') ||
      origin.startsWith('chrome-extension://'))
  ) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,DELETE,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Authorization');
}

async function readJsonBody<T>(req: IncomingMessage): Promise<T> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > 1024 * 1024) {
      throw new Error('请求体超出 1MB 限制');
    }
    chunks.push(buf);
  }
  if (chunks.length === 0) return {} as T;
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {} as T;
  return JSON.parse(raw) as T;
}

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function serveStaticAsset(staticDir: string, pathname: string, res: ServerResponse): void {
  const indexHtml = path.join(staticDir, 'index.html');
  if (!fs.existsSync(indexHtml)) {
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('抖音直播伴侣助手服务运行中。请先执行 npm run build 构建前端控制台。');
    return;
  }

  const normalized = pathname === '/' ? '/index.html' : pathname;
  const resolvedRoot = path.resolve(staticDir);
  const candidate = path.resolve(resolvedRoot, `.${normalized}`);

  // Path traversal guard
  if (!candidate.startsWith(resolvedRoot + path.sep) && candidate !== indexHtml) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }

  if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
    const ext = path.extname(candidate).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
    });
    fs.createReadStream(candidate).pipe(res);
    return;
  }

  // SPA fallback for non-asset routes
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  fs.createReadStream(indexHtml).pipe(res);
}

const isDirectEntry =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectEntry) {
  createCompanionServer()
    .then(({ port }) => {
      console.log(`抖音直播伴侣助手已启动：http://127.0.0.1:${port}`);
      console.log(`平台：${process.platform}（macOS 原生 say 后台播报${process.platform === 'darwin' ? '已启用' : '在当前非 macOS 系统自动回退至浏览器语音'}）`);
    })
    .catch((err) => {
      console.error('启动失败：', err);
      process.exit(1);
    });
}
