import { useMemo, useState } from 'react';
import {
  BookmarkPlus,
  Copy,
  Gift,
  Heart,
  MessageSquare,
  SkipForward,
  Sparkles,
  Trash2,
  UserPlus,
  Volume2,
} from 'lucide-react';
import type {
  AppConfigPublic,
  BridgeStatus,
  LiveEvent,
  ReplySuggestion,
  TtsEngineMode,
} from '../../../shared/types';
import { api } from '../services/api';

type EventFilter = 'all' | 'chat' | 'enter' | 'social';

interface LiveMonitorViewProps {
  status: BridgeStatus;
  config: AppConfigPublic;
  events: LiveEvent[];
  selectedEventId: string | null;
  onSelectEvent: (id: string) => void;
  onConfigPatch: (patch: Parameters<typeof api.updateConfig>[0]) => Promise<void>;
  onToast: (msg: string) => void;
  onSaveFaqFromSuggestion: (question: string, answer: string) => Promise<void>;
}

const EVENT_LABELS: Record<LiveEvent['type'], string> = {
  enter: '进房',
  chat: '弹幕',
  gift: '礼物',
  follow: '关注',
  like: '点赞',
  system: '系统',
};

function formatTime(ts: number): string {
  const d = new Date(ts);
  return d.toLocaleTimeString('zh-CN', { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

export function LiveMonitorView({
  status,
  config,
  events,
  selectedEventId,
  onSelectEvent,
  onConfigPatch,
  onToast,
  onSaveFaqFromSuggestion,
}: LiveMonitorViewProps) {
  const [filter, setFilter] = useState<EventFilter>('all');
  const [manualQuestion, setManualQuestion] = useState('');
  const [manualResult, setManualResult] = useState<{
    question: string;
    suggestions: ReplySuggestion[];
  } | null>(null);
  const [generating, setGenerating] = useState(false);

  const filteredEvents = useMemo(() => {
    const list = [...events].reverse();
    if (filter === 'all') return list;
    if (filter === 'chat') return list.filter((e) => e.type === 'chat');
    if (filter === 'enter') return list.filter((e) => e.type === 'enter');
    return list.filter((e) => e.type === 'gift' || e.type === 'follow');
  }, [events, filter]);

  const activeChatEvent = useMemo(() => {
    if (selectedEventId) {
      const picked = events.find((e) => e.id === selectedEventId);
      if (picked) return picked;
    }
    for (let i = events.length - 1; i >= 0; i -= 1) {
      if (events[i].type === 'chat') return events[i];
    }
    return null;
  }, [events, selectedEventId]);

  const displayQuestion = manualResult?.question || activeChatEvent?.content || '';
  const displaySuggestions = manualResult?.suggestions || activeChatEvent?.aiSuggestions || [];

  const handleSimulate = async (type: 'enter' | 'chat' | 'gift' | 'follow' | 'burst-enter') => {
    try {
      const res = await api.simulate({ type });
      const created = res.events[res.events.length - 1];
      if (created && created.type === 'chat') {
        setManualResult(null);
        onSelectEvent(created.id);
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : '模拟发送失败');
    }
  };

  const handleSpeakText = async (text: string) => {
    try {
      await api.speak(text);
      onToast('已加入播报队列');
    } catch (err) {
      onToast(err instanceof Error ? err.message : '播报失败');
    }
  };

  const handleSuggestForEvent = async (evt: LiveEvent) => {
    setManualResult(null);
    onSelectEvent(evt.id);
    setGenerating(true);
    try {
      await api.suggestReplies({ eventId: evt.id, user: evt.user, content: evt.content });
    } catch (err) {
      onToast(err instanceof Error ? err.message : '生成回复建议失败');
    } finally {
      setGenerating(false);
    }
  };

  const handleManualSuggest = async (e: React.FormEvent) => {
    e.preventDefault();
    const q = manualQuestion.trim();
    if (!q) return;
    setGenerating(true);
    try {
      const res = await api.suggestReplies({ content: q, user: '观众' });
      setManualResult({ question: q, suggestions: res.suggestions });
    } catch (err) {
      onToast(err instanceof Error ? err.message : '生成建议失败');
    } finally {
      setGenerating(false);
    }
  };

  const handleCopy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      onToast('已复制话术');
    } catch {
      onToast('复制失败，请手动选中文本');
    }
  };

  const handleEngineChange = (mode: TtsEngineMode) => {
    void onConfigPatch({ tts: { engineMode: mode } });
    const labelMap: Record<TtsEngineMode, string> = {
      macos: '已切换到 macOS 后台原生播报',
      neural: '已切换到 AI 真人语音（神经音色）',
      browser: '已切换到浏览器语音播报',
      'chime-only': '已切换到仅提示音模式',
      muted: '已静音所有播报',
    };
    onToast(labelMap[mode]);
  };

  return (
    <>
      <header className="page-header">
        <div>
          <h1>实时监听与播报</h1>
          <p className="page-subtitle">
            {status.extensionConnected
              ? `已监听直播间：${status.roomTitle || '抖音直播网页端'}`
              : '打开 Chrome 直播间扩展即可自动监听，也可先点右侧模拟按钮试听效果'}
          </p>
        </div>
        <div className="header-actions">
          <span className={`chip ${status.extensionConnected ? 'emerald' : 'amber'}`}>
            <span className={`status-dot ${status.extensionConnected ? 'online' : 'warn'}`} />
            {status.extensionConnected ? '扩展已连接' : '等待扩展连接'}
          </span>
          <span className="chip">
            {status.macSayAvailable ? 'macOS 原生 say 可用' : '当前为浏览器语音模式'}
          </span>
        </div>
      </header>

      <section className="stats-mini-grid" aria-label="本场实时统计">
        <div className="stats-mini-item">
          <strong>{status.stats.enter}</strong>
          <span>进房人次</span>
        </div>
        <div className="stats-mini-item">
          <strong>{status.stats.chat}</strong>
          <span>收到弹幕</span>
        </div>
        <div className="stats-mini-item">
          <strong>{status.stats.gift + status.stats.follow}</strong>
          <span>礼物与关注</span>
        </div>
        <div className="stats-mini-item">
          <strong>{status.stats.spoken}</strong>
          <span>累计语音播报</span>
        </div>
      </section>

      <section className="panel command-strip" aria-label="语音引擎与模拟控制">
        <div className="command-group">
          <label htmlFor="engine-mode-select" className="field-label">
            播报引擎
          </label>
          <select
            id="engine-mode-select"
            className="engine-select"
            value={config.tts.engineMode}
            onChange={(e) => handleEngineChange(e.target.value as TtsEngineMode)}
          >
            <option value="neural">AI 真人语音（神经音色）</option>
            <option value="macos">macOS 后台播报 (say)</option>
            <option value="browser">浏览器语音播报</option>
            <option value="chime-only">仅提示音</option>
            <option value="muted">全部静音</option>
          </select>
          <button
            id="btn-test-speak"
            type="button"
            className="btn btn-sm"
            onClick={() => void handleSpeakText('测试播报成功，观众进房和弹幕都会优先通过这里提醒你。')}
          >
            <Volume2 size={14} />
            试听
          </button>
        </div>

        <div className="command-group">
          <button
            id="btn-sim-enter"
            type="button"
            className="btn btn-sm"
            onClick={() => void handleSimulate('enter')}
          >
            模拟进房
          </button>
          <button
            id="btn-sim-burst"
            type="button"
            className="btn btn-sm"
            onClick={() => void handleSimulate('burst-enter')}
          >
            模拟多人进房
          </button>
          <button
            id="btn-sim-chat"
            type="button"
            className="btn btn-sm btn-primary"
            onClick={() => void handleSimulate('chat')}
          >
            模拟弹幕
          </button>
          <button
            id="btn-sim-gift"
            type="button"
            className="btn btn-sm"
            onClick={() => void handleSimulate('gift')}
          >
            模拟礼物
          </button>
        </div>
      </section>

      <section
        className={`speaking-bar ${status.activeSpeak ? '' : 'idle'}`}
        aria-live="polite"
      >
        <div className="speaking-content">
          {status.activeSpeak ? (
            <>
              <div className="eq-bars" aria-hidden="true">
                <span />
                <span />
                <span />
              </div>
              <span className="chip emerald">正在播报</span>
              <span className="speaking-text">{status.activeSpeak.text}</span>
            </>
          ) : (
            <>
              <span className="status-dot" />
              <span className="speaking-muted">
                播报队列空闲{status.ttsQueueLength > 0 ? ` · 待播 ${status.ttsQueueLength} 条` : ' · 等待新进房或弹幕消息'}
              </span>
            </>
          )}
        </div>
        <div className="command-group">
          {status.ttsQueueLength > 0 && (
            <span className="chip">待播 {status.ttsQueueLength}</span>
          )}
          <button
            id="btn-tts-skip"
            type="button"
            className="btn btn-sm"
            disabled={!status.activeSpeak}
            onClick={() => void api.skipSpeak()}
          >
            <SkipForward size={13} />
            跳过当前
          </button>
          <button
            id="btn-tts-clear"
            type="button"
            className="btn btn-sm"
            disabled={!status.activeSpeak && status.ttsQueueLength === 0}
            onClick={() => {
              void api.clearQueue();
              onToast('已清空播报队列');
            }}
          >
            <Trash2 size={13} />
            清空队列
          </button>
        </div>
      </section>

      <div className="monitor-grid">
        <section className="panel" aria-label="实时事件流">
          <div className="panel-header">
            <h2 className="panel-title">
              <MessageSquare size={15} />
              实时动态流
            </h2>
            <div className="segmented" role="tablist" aria-label="事件筛选">
              {(
                [
                  ['all', '全部'],
                  ['chat', '弹幕'],
                  ['enter', '进房'],
                  ['social', '礼物关注'],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  id={`filter-${key}`}
                  type="button"
                  role="tab"
                  aria-selected={filter === key}
                  className={`seg-btn ${filter === key ? 'active' : ''}`}
                  onClick={() => setFilter(key)}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="quick-toggles">
            <label className="toggle-label">
              <input
                id="chk-announce-enter"
                type="checkbox"
                checked={config.tts.announceEnter}
                onChange={(e) => void onConfigPatch({ tts: { announceEnter: e.target.checked } })}
              />
              进房播报
            </label>
            <label className="toggle-label">
              <input
                id="chk-announce-chat"
                type="checkbox"
                checked={config.tts.announceChat}
                onChange={(e) => void onConfigPatch({ tts: { announceChat: e.target.checked } })}
              />
              弹幕播报
            </label>
            <label className="toggle-label">
              <input
                id="chk-announce-gift"
                type="checkbox"
                checked={config.tts.announceGift}
                onChange={(e) => void onConfigPatch({ tts: { announceGift: e.target.checked } })}
              />
              礼物播报
            </label>
            <label className="toggle-label">
              <input
                id="chk-chime-enabled"
                type="checkbox"
                checked={config.tts.chimeEnabled}
                onChange={(e) => void onConfigPatch({ tts: { chimeEnabled: e.target.checked } })}
              />
              提示音
            </label>
            <div className="rate-control">
              <span>语速</span>
              <input
                id="range-tts-rate"
                type="range"
                min={110}
                max={290}
                step={5}
                value={config.tts.rate}
                onChange={(e) => void onConfigPatch({ tts: { rate: Number(e.target.value) } })}
              />
              <span className="mono">{config.tts.rate}</span>
            </div>
          </div>

          <div className="event-feed">
            {filteredEvents.length === 0 ? (
              <div className="empty-state">
                <p>暂时没有符合条件的动态</p>
                <small>点击上方「模拟进房 / 模拟弹幕」，或连接 Chrome 直播间扩展自动采集</small>
              </div>
            ) : (
              filteredEvents.map((evt) => {
                const isCompact = evt.type === 'enter' || evt.type === 'like';
                const isSelected = activeChatEvent?.id === evt.id && !manualResult;
                return (
                  <div
                    key={evt.id}
                    className={`event-row ${isCompact ? 'compact' : ''} ${isSelected ? 'selected' : ''}`}
                    onClick={() => {
                      if (evt.type === 'chat') {
                        setManualResult(null);
                        onSelectEvent(evt.id);
                      }
                    }}
                  >
                    <div className="event-main">
                      <div className="event-meta">
                        <span
                          className={`chip ${
                            evt.type === 'gift'
                              ? 'amber'
                              : evt.type === 'follow'
                                ? 'emerald'
                                : evt.type === 'chat'
                                  ? 'sky'
                                  : ''
                          }`}
                        >
                          {evt.type === 'gift' && <Gift size={11} />}
                          {evt.type === 'follow' && <Heart size={11} />}
                          {evt.type === 'enter' && <UserPlus size={11} />}
                          {EVENT_LABELS[evt.type]}
                        </span>
                        <span className="event-user">{evt.user}</span>
                        <span className="event-time">{formatTime(evt.timestamp)}</span>
                        {evt.matchedFaqId && <span className="chip amber">命中 FAQ</span>}
                      </div>
                      <p className="event-text">{evt.content}</p>
                    </div>
                    <div className="event-actions" onClick={(e) => e.stopPropagation()}>
                      <button
                        type="button"
                        className="btn btn-sm btn-ghost"
                        title="立即朗读"
                        onClick={() =>
                          void handleSpeakText(
                            evt.type === 'chat' ? `${evt.user}说：${evt.content}` : `${evt.user}${evt.content}`,
                          )
                        }
                      >
                        <Volume2 size={13} />
                      </button>
                      {evt.type === 'chat' && (
                        <button
                          type="button"
                          className="btn btn-sm btn-ghost"
                          title="重新生成 AI 回复建议"
                          onClick={() => void handleSuggestForEvent(evt)}
                        >
                          <Sparkles size={13} />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </section>

        <section className="panel" aria-label="实时 AI 互动提词卡">
          <div className="panel-header">
            <h2 className="panel-title">
              <Sparkles size={15} />
              AI 实时互动提词
            </h2>
            <span className="chip">
              {config.ai.hasApiKey || config.ai.preset === 'ollama'
                ? `${config.ai.model || 'AI 已就绪'}`
                : '本地 FAQ + 智能模板'}
            </span>
          </div>
          <div className="panel-body">
            {displayQuestion ? (
              <div className="active-question-box">
                <small>
                  {manualResult ? '手动提问预览' : `来自观众「${activeChatEvent?.user || '观众'}」`}
                </small>
                <p>{displayQuestion}</p>
              </div>
            ) : (
              <div className="empty-state" style={{ padding: '24px 12px' }}>
                <p>有新弹幕时，这里会自动弹出 2–3 条口语回复建议</p>
                <small>点击「模拟弹幕」或在下方直接输入观众问题试试</small>
              </div>
            )}

            {generating && (
              <div className="inline-note" style={{ marginBottom: 12 }}>
                正在结合人设与 FAQ 生成回复建议…
              </div>
            )}

            <div className="suggestion-list">
              {displaySuggestions.map((sug, idx) => (
                <div key={`${sug.source}-${idx}`} className="suggestion-card">
                  <div className="suggestion-head">
                    <span className={`chip ${sug.source === 'faq' ? 'amber' : sug.source === 'ai' ? 'emerald' : ''}`}>
                      {sug.style}
                    </span>
                    <span className="field-hint">
                      {sug.source === 'faq' ? 'FAQ' : sug.source === 'ai' ? 'AI' : '快速建议'}
                    </span>
                  </div>
                  <p className="suggestion-text">{sug.text}</p>
                  <div className="suggestion-actions">
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => void handleCopy(sug.text)}
                    >
                      <Copy size={12} />
                      复制
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => void handleSpeakText(sug.text)}
                    >
                      <Volume2 size={12} />
                      朗读
                    </button>
                    {sug.source !== 'faq' && displayQuestion && (
                      <button
                        type="button"
                        className="btn btn-sm btn-ghost"
                        onClick={() => void onSaveFaqFromSuggestion(displayQuestion, sug.text)}
                      >
                        <BookmarkPlus size={12} />
                        存为 FAQ
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>

            <form className="manual-prompt-form" onSubmit={handleManualSuggest}>
              <input
                id="input-manual-question"
                type="text"
                className="input"
                placeholder="输入观众问题，立即生成回复建议…"
                value={manualQuestion}
                onChange={(e) => setManualQuestion(e.target.value)}
              />
              <button
                id="btn-manual-suggest"
                type="submit"
                className="btn btn-primary"
                disabled={generating || !manualQuestion.trim()}
              >
                生成
              </button>
            </form>
          </div>
        </section>
      </div>
    </>
  );
}
