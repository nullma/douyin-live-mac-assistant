import { useCallback, useEffect, useRef, useState } from 'react';
import {
  BookMarked,
  Moon,
  Radio,
  Settings,
  Sparkles,
  Sun,
} from 'lucide-react';
import type {
  AppConfigPublic,
  BridgeStatus,
  FaqItem,
  LiveEvent,
  ScriptItem,
  WsServerMessage,
} from '../../shared/types';
import { AiStudioView } from './components/AiStudioView';
import { FaqPersonaView } from './components/FaqPersonaView';
import { LiveMonitorView } from './components/LiveMonitorView';
import { SetupSettingsView } from './components/SetupSettingsView';
import { api } from './services/api';
import {
  cancelBrowserSpeech,
  playAudioUrl,
  playStudioChime,
  speakInBrowser,
} from './services/browserAudio';
import { connectCompanionWs } from './services/wsClient';

type NavKey = 'monitor' | 'studio' | 'faq' | 'settings';

const DEFAULT_STATUS: BridgeStatus = {
  platform: 'darwin',
  macSayAvailable: false,
  extensionConnected: false,
  extensionLastSeen: null,
  roomTitle: '',
  roomUrl: '',
  wsClients: 0,
  ttsQueueLength: 0,
  activeSpeak: null,
  stats: { enter: 0, chat: 0, gift: 0, follow: 0, spoken: 0 },
};

export function App() {
  const [nav, setNav] = useState<NavKey>('monitor');
  const [theme, setTheme] = useState<'dark' | 'light'>(() => {
    const saved = localStorage.getItem('companion-theme');
    return saved === 'light' ? 'light' : 'dark';
  });
  const [wsConnected, setWsConnected] = useState(false);
  const [status, setStatus] = useState<BridgeStatus>(DEFAULT_STATUS);
  const [config, setConfig] = useState<AppConfigPublic | null>(null);
  const [events, setEvents] = useState<LiveEvent[]>([]);
  const [faqs, setFaqs] = useState<FaqItem[]>([]);
  const [scripts, setScripts] = useState<ScriptItem[]>([]);
  const [selectedEventId, setSelectedEventId] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const configRef = useRef<AppConfigPublic | null>(null);
  const toastTimer = useRef<number | null>(null);

  useEffect(() => {
    configRef.current = config;
  }, [config]);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem('companion-theme', theme);
  }, [theme]);

  useEffect(() => {
    if (typeof navigator === 'undefined' || !('wakeLock' in navigator)) return undefined;
    let released = false;
    let sentinel: { release: () => Promise<void> } | null = null;

    const acquire = async () => {
      if (released || document.visibilityState !== 'visible') return;
      try {
        const nav = navigator as Navigator & {
          wakeLock?: { request: (type: 'screen') => Promise<{ release: () => Promise<void> }> };
        };
        if (!nav.wakeLock) return;
        sentinel = await nav.wakeLock.request('screen');
      } catch {
        // Ignore if browser blocks wake lock (e.g., low power mode)
      }
    };

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        void acquire();
      }
    };

    void acquire();
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      released = true;
      document.removeEventListener('visibilitychange', handleVisibility);
      if (sentinel) {
        void sentinel.release().catch(() => {});
      }
    };
  }, []);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimer.current !== null) {
      window.clearTimeout(toastTimer.current);
    }
    toastTimer.current = window.setTimeout(() => setToast(null), 2600);
  }, []);

  const loadCollections = useCallback(async () => {
    const [faqRes, scriptRes] = await Promise.all([api.getFaqs(), api.getScripts()]);
    setFaqs(faqRes.faqs);
    setScripts(scriptRes.scripts);
  }, []);

  useEffect(() => {
    void api
      .getConfig()
      .then((cfg) => setConfig(cfg))
      .catch(() => {});
    void api
      .getStatus()
      .then((st) => setStatus(st))
      .catch(() => {});
    void api
      .getEvents(100)
      .then((res) => setEvents(res.events))
      .catch(() => {});
    void loadCollections().catch(() => {});

    const disconnect = connectCompanionWs(
      (msg: WsServerMessage) => {
        if (msg.type === 'init') {
          setStatus(msg.status);
          configRef.current = msg.config;
          setConfig(msg.config);
          setEvents(msg.events);
        } else if (msg.type === 'event') {
          setEvents((prev) => [...prev.slice(-199), msg.event]);
          if (msg.event.type === 'chat') {
            setSelectedEventId((prev) => prev || msg.event.id);
          }
        } else if (msg.type === 'event_suggestions') {
          setEvents((prev) =>
            prev.map((evt) =>
              evt.id === msg.eventId
                ? {
                    ...evt,
                    aiSuggestions: msg.suggestions,
                    matchedFaqId: msg.matchedFaqId ?? evt.matchedFaqId,
                  }
                : evt,
            ),
          );
        } else if (msg.type === 'status') {
          setStatus(msg.status);
        } else if (msg.type === 'config_updated') {
          configRef.current = msg.config;
          setConfig(msg.config);
        } else if (msg.type === 'tts_speak') {
          const currentCfg = configRef.current;
          if (!currentCfg) return;
          const mode = currentCfg.tts.engineMode;
          const interrupt = msg.payload.eventType === 'manual';

          if (msg.payload.audioUrl) {
            if (currentCfg.tts.chimeEnabled && msg.payload.chime !== 'none') {
              playStudioChime(msg.payload.chime, currentCfg.tts.volume);
            }
            void playAudioUrl(msg.payload.audioUrl, currentCfg.tts.volume, { interrupt }).then(
              (played) => {
                if (!played && mode !== 'chime-only') {
                  speakInBrowser(msg.payload.text, currentCfg.tts, { interrupt });
                }
              },
            );
            return;
          }

          if (mode === 'neural' && statusRef.current.macSayAvailable) {
            // macOS server handles neural MP3 playback (and say fallback) natively via afplay
            return;
          }

          const shouldPlayInBrowser =
            mode === 'browser' ||
            mode === 'chime-only' ||
            (mode === 'macos' && !statusRef.current.macSayAvailable) ||
            (mode === 'neural' && !statusRef.current.macSayAvailable);

          if (shouldPlayInBrowser) {
            if (currentCfg.tts.chimeEnabled && msg.payload.chime !== 'none') {
              playStudioChime(msg.payload.chime, currentCfg.tts.volume);
            }
            if (mode !== 'chime-only') {
              speakInBrowser(msg.payload.text, currentCfg.tts, { interrupt });
            }
          }
        } else if (msg.type === 'tts_done') {
          if (configRef.current?.tts.engineMode === 'browser') {
            // Let speechSynthesis finish naturally unless explicitly cleared
          }
        }
      },
      (connected) => setWsConnected(connected),
    );

    return disconnect;
  }, [loadCollections]);

  const statusRef = useRef<BridgeStatus>(status);
  useEffect(() => {
    statusRef.current = status;
  }, [status]);

  const handleConfigPatch = useCallback(
    async (patch: Parameters<typeof api.updateConfig>[0]) => {
      try {
        const next = await api.updateConfig(patch);
        configRef.current = next;
        setConfig(next);
        if (patch.tts?.engineMode === 'muted') {
          cancelBrowserSpeech();
        }
      } catch (err) {
        showToast(err instanceof Error ? err.message : '保存配置失败');
      }
    },
    [showToast],
  );

  const handleSaveFaqFromSuggestion = useCallback(
    async (question: string, answer: string) => {
      try {
        const keywords = question
          .replace(/[^\p{L}\p{N}]+/gu, ' ')
          .split(' ')
          .map((w) => w.trim())
          .filter((w) => w.length >= 2)
          .slice(0, 4);
        await api.createFaq({
          question,
          keywords: keywords.length > 0 ? keywords : [question.slice(0, 4)],
          answer,
          category: '互动沉淀',
        });
        await loadCollections();
        showToast('已沉淀到常见问答库');
      } catch (err) {
        showToast(err instanceof Error ? err.message : '保存 FAQ 失败');
      }
    },
    [loadCollections, showToast],
  );

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand-mark">
          <span className="brand-icon" aria-hidden="true">
            <Radio size={18} />
          </span>
          <div>
            <div className="brand-name">抖音伴侣助手</div>
            <div className="brand-sub">Mac 语音与 AI 控制台</div>
          </div>
        </div>

        <nav className="nav-list" aria-label="主导航">
          <button
            id="nav-monitor"
            type="button"
            className={`nav-item ${nav === 'monitor' ? 'active' : ''}`}
            onClick={() => setNav('monitor')}
          >
            <Radio size={17} />
            实时监听与播报
          </button>
          <button
            id="nav-studio"
            type="button"
            className={`nav-item ${nav === 'studio' ? 'active' : ''}`}
            onClick={() => setNav('studio')}
          >
            <Sparkles size={17} />
            AI 话术工坊
          </button>
          <button
            id="nav-faq"
            type="button"
            className={`nav-item ${nav === 'faq' ? 'active' : ''}`}
            onClick={() => setNav('faq')}
          >
            <BookMarked size={17} />
            FAQ 与人设
          </button>
          <button
            id="nav-settings"
            type="button"
            className={`nav-item ${nav === 'settings' ? 'active' : ''}`}
            onClick={() => setNav('settings')}
          >
            <Settings size={17} />
            Mac 接入与设置
          </button>
        </nav>

        <div className="sidebar-footer">
          <div className="sidebar-stat-row">
            <span>本地服务</span>
            <span className="command-group" style={{ gap: 6 }}>
              <span className={`status-dot ${wsConnected ? 'online' : 'warn'}`} />
              {wsConnected ? '已连接' : '重连中'}
            </span>
          </div>
          <div className="sidebar-stat-row">
            <span>直播间扩展</span>
            <span className="command-group" style={{ gap: 6 }}>
              <span className={`status-dot ${status.extensionConnected ? 'online' : ''}`} />
              {status.extensionConnected ? '监听中' : '未接入'}
            </span>
          </div>
          <button
            id="btn-theme-toggle"
            type="button"
            className="btn btn-sm"
            onClick={() => setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'))}
          >
            {theme === 'dark' ? <Sun size={14} /> : <Moon size={14} />}
            {theme === 'dark' ? '切换浅色主题' : '切换深色主题'}
          </button>
        </div>
      </aside>

      <main className="main-stage">
        {!config ? (
          <section className="panel">
            <div className="empty-state">
              <p>正在连接本地伴侣服务…</p>
              <small>请确认后台服务已在 127.0.0.1:18765 启动</small>
            </div>
          </section>
        ) : (
          <>
            {nav === 'monitor' && (
              <LiveMonitorView
                status={status}
                config={config}
                events={events}
                selectedEventId={selectedEventId}
                onSelectEvent={setSelectedEventId}
                onConfigPatch={handleConfigPatch}
                onToast={showToast}
                onSaveFaqFromSuggestion={handleSaveFaqFromSuggestion}
              />
            )}
            {nav === 'studio' && (
              <AiStudioView
                config={config}
                scripts={scripts}
                onScriptsChange={loadCollections}
                onToast={showToast}
              />
            )}
            {nav === 'faq' && (
              <FaqPersonaView
                config={config}
                faqs={faqs}
                onConfigPatch={handleConfigPatch}
                onFaqsChange={loadCollections}
                onToast={showToast}
              />
            )}
            {nav === 'settings' && (
              <SetupSettingsView
                status={status}
                config={config}
                onConfigPatch={handleConfigPatch}
                onToast={showToast}
              />
            )}
          </>
        )}
      </main>

      {toast && (
        <div className="toast-banner" role="status" aria-live="polite">
          {toast}
        </div>
      )}
    </div>
  );
}

export default App;
