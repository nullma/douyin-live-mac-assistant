import { useState } from 'react';
import { BookOpen, Copy, Save, Sparkles, Trash2, Volume2, Wand2 } from 'lucide-react';
import type {
  AnnouncementPolishResponse,
  AppConfigPublic,
  ScriptGenerateResponse,
  ScriptItem,
} from '../../../shared/types';
import { api } from '../services/api';

type StudioTab = 'script' | 'polish' | 'library';

interface AiStudioViewProps {
  config: AppConfigPublic;
  scripts: ScriptItem[];
  onScriptsChange: () => Promise<void>;
  onToast: (msg: string) => void;
}

const SCENARIOS = ['开播暖场', '新人欢迎', '干货讲解', '引导关注', '冷场救场', '下播预告'];
const TONES = ['轻松自然', '真诚亲切', '克制干货', '幽默风趣', '简洁利落'];

export function AiStudioView({
  config,
  scripts,
  onScriptsChange,
  onToast,
}: AiStudioViewProps) {
  const [tab, setTab] = useState<StudioTab>('script');

  // Script generator state
  const [scenario, setScenario] = useState('开播暖场');
  const [topic, setTopic] = useState('Mac 直播如何用语音播报听见进房和弹幕');
  const [tone, setTone] = useState('轻松自然');
  const [durationSec, setDurationSec] = useState(60);
  const [scriptResult, setScriptResult] = useState<ScriptGenerateResponse | null>(null);
  const [scriptLoading, setScriptLoading] = useState(false);

  // Announcement polisher state
  const [usage, setUsage] = useState<'直播间置顶公告' | '直播标题' | '粉丝群开播通知'>(
    '直播间置顶公告',
  );
  const [polishTone, setPolishTone] = useState('真诚克制');
  const [draft, setDraft] = useState(
    '今晚八点半直播聊 Mac 直播怎么听弹幕和进房提醒，免费开源工具直接演示，有问题公屏问。',
  );
  const [polishResult, setPolishResult] = useState<AnnouncementPolishResponse | null>(null);
  const [polishLoading, setPolishLoading] = useState(false);

  // Library search
  const [search, setSearch] = useState('');

  const handleGenerateScript = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!topic.trim()) return;
    setScriptLoading(true);
    try {
      const res = await api.generateScript({ scenario, topic, tone, durationSec });
      setScriptResult(res);
    } catch (err) {
      onToast(err instanceof Error ? err.message : '生成话术失败');
    } finally {
      setScriptLoading(false);
    }
  };

  const handleSaveScript = async (title: string, scen: string, t: string, content: string) => {
    try {
      await api.createScript({ title, scenario: scen, tone: t, content });
      await onScriptsChange();
      onToast('已保存到我的话术库');
    } catch (err) {
      onToast(err instanceof Error ? err.message : '保存失败');
    }
  };

  const handlePolish = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!draft.trim()) return;
    setPolishLoading(true);
    try {
      const res = await api.polishAnnouncement({ draft, usage, tone: polishTone });
      setPolishResult(res);
    } catch (err) {
      onToast(err instanceof Error ? err.message : '润色失败');
    } finally {
      setPolishLoading(false);
    }
  };

  const handleCopy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      onToast('已复制到剪贴板');
    } catch {
      onToast('复制失败，请手动复制');
    }
  };

  const handleSpeak = async (text: string) => {
    try {
      await api.speak(text.replace(/\[[^\]]+\]/g, ''));
      onToast('已加入播报队列试听');
    } catch (err) {
      onToast(err instanceof Error ? err.message : '朗读失败');
    }
  };

  const filteredScripts = scripts.filter((s) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      s.title.toLowerCase().includes(q) ||
      s.scenario.toLowerCase().includes(q) ||
      s.content.toLowerCase().includes(q)
    );
  });

  return (
    <>
      <header className="page-header">
        <div>
          <h1>AI 话术与公告工坊</h1>
          <p className="page-subtitle">
            根据主播人设「{config.persona.streamerName}」与禁用词规则生成口播脚本、置顶公告与直播标题
          </p>
        </div>
        <div className="header-actions">
          <div className="segmented" role="tablist" aria-label="工坊模块切换">
            <button
              id="studio-tab-script"
              type="button"
              role="tab"
              aria-selected={tab === 'script'}
              className={`seg-btn ${tab === 'script' ? 'active' : ''}`}
              onClick={() => setTab('script')}
            >
              话术脚本生成
            </button>
            <button
              id="studio-tab-polish"
              type="button"
              role="tab"
              aria-selected={tab === 'polish'}
              className={`seg-btn ${tab === 'polish' ? 'active' : ''}`}
              onClick={() => setTab('polish')}
            >
              公告与标题润色
            </button>
            <button
              id="studio-tab-library"
              type="button"
              role="tab"
              aria-selected={tab === 'library'}
              className={`seg-btn ${tab === 'library' ? 'active' : ''}`}
              onClick={() => setTab('library')}
            >
              我的话术库 ({scripts.length})
            </button>
          </div>
        </div>
      </header>

      {tab === 'script' && (
        <div className="two-col-grid">
          <section className="panel">
            <div className="panel-header">
              <h2 className="panel-title">
                <Sparkles size={15} />
                脚本参数设置
              </h2>
              <span className="chip">
                {config.ai.hasApiKey || config.ai.preset === 'ollama' ? 'AI 模型直连' : '离线智能模板'}
              </span>
            </div>
            <form className="panel-body form-stack" onSubmit={handleGenerateScript}>
              <div className="form-grid-2">
                <label className="field">
                  <span className="field-label">直播场景</span>
                  <select
                    id="script-scenario"
                    className="select"
                    value={scenario}
                    onChange={(e) => setScenario(e.target.value)}
                  >
                    {SCENARIOS.map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="field">
                  <span className="field-label">语气风格</span>
                  <select
                    id="script-tone"
                    className="select"
                    value={tone}
                    onChange={(e) => setTone(e.target.value)}
                  >
                    {TONES.map((t) => (
                      <option key={t} value={t}>
                        {t}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <label className="field">
                <span className="field-label">具体主题或卖点</span>
                <textarea
                  id="script-topic"
                  className="textarea"
                  value={topic}
                  onChange={(e) => setTopic(e.target.value)}
                  placeholder="例如：今晚演示 Mac + OBS + 本地语音播报三件套，帮助新手不漏弹幕"
                  required
                />
              </label>

              <label className="field">
                <span className="field-label">目标口播时长：{durationSec} 秒</span>
                <input
                  id="script-duration"
                  type="range"
                  min={20}
                  max={180}
                  step={10}
                  value={durationSec}
                  onChange={(e) => setDurationSec(Number(e.target.value))}
                />
                <span className="field-hint">自动加入语气与停顿节奏提示，照着念更自然</span>
              </label>

              <button
                id="btn-generate-script"
                type="submit"
                className="btn btn-primary"
                disabled={scriptLoading || !topic.trim()}
              >
                <Sparkles size={14} />
                {scriptLoading ? '正在生成脚本…' : '生成口播话术'}
              </button>
            </form>
          </section>

          <section className="panel">
            <div className="panel-header">
              <h2 className="panel-title">生成结果预览</h2>
              {scriptResult && (
                <span className={`chip ${scriptResult.source === 'ai' ? 'emerald' : ''}`}>
                  {scriptResult.source === 'ai' ? 'AI 生成' : '本地模板'} · 约{' '}
                  {scriptResult.estimatedDurationSec} 秒
                </span>
              )}
            </div>
            <div className="panel-body">
              {!scriptResult ? (
                <div className="empty-state">
                  <p>在左侧选好场景与主题，点击「生成口播话术」</p>
                  <small>未配置 API Key 也可直接生成带停顿提示的可用口播稿</small>
                </div>
              ) : (
                <div className="form-stack">
                  <div className="card-meta-row">
                    <strong>{scriptResult.title}</strong>
                    <div className="command-group">
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => void handleCopy(scriptResult.content)}
                      >
                        <Copy size={12} />
                        复制
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => void handleSpeak(scriptResult.content)}
                      >
                        <Volume2 size={12} />
                        试听
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm btn-primary"
                        onClick={() =>
                          void handleSaveScript(
                            scriptResult.title,
                            scenario,
                            tone,
                            scriptResult.content,
                          )
                        }
                      >
                        <Save size={12} />
                        存进话术库
                      </button>
                    </div>
                  </div>
                  <pre className="output-pre">{scriptResult.content}</pre>
                </div>
              )}
            </div>
          </section>
        </div>
      )}

      {tab === 'polish' && (
        <div className="two-col-grid">
          <section className="panel">
            <div className="panel-header">
              <h2 className="panel-title">
                <Wand2 size={15} />
                公告 / 标题草稿
              </h2>
            </div>
            <form className="panel-body form-stack" onSubmit={handlePolish}>
              <div className="form-grid-2">
                <label className="field">
                  <span className="field-label">使用位置</span>
                  <select
                    id="polish-usage"
                    className="select"
                    value={usage}
                    onChange={(e) =>
                      setUsage(e.target.value as '直播间置顶公告' | '直播标题' | '粉丝群开播通知')
                    }
                  >
                    <option value="直播间置顶公告">直播间置顶公告</option>
                    <option value="直播标题">直播标题</option>
                    <option value="粉丝群开播通知">粉丝群开播通知</option>
                  </select>
                </label>
                <label className="field">
                  <span className="field-label">目标语气</span>
                  <input
                    id="polish-tone"
                    type="text"
                    className="input"
                    value={polishTone}
                    onChange={(e) => setPolishTone(e.target.value)}
                    placeholder="如：真诚克制 / 利落直接"
                  />
                </label>
              </div>

              <label className="field">
                <span className="field-label">原始草稿（{draft.length} 字）</span>
                <textarea
                  id="polish-draft"
                  className="textarea"
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  placeholder="粘贴你随手写的公告或直播标题…"
                  required
                />
              </label>

              <button
                id="btn-polish-announcement"
                type="submit"
                className="btn btn-primary"
                disabled={polishLoading || !draft.trim()}
              >
                <Wand2 size={14} />
                {polishLoading ? '正在润色…' : '一键润色 3 个版本'}
              </button>
            </form>
          </section>

          <section className="panel">
            <div className="panel-header">
              <h2 className="panel-title">润色版本对比</h2>
              {polishResult && (
                <span className={`chip ${polishResult.source === 'ai' ? 'emerald' : ''}`}>
                  {polishResult.source === 'ai' ? 'AI 润色' : '本地规则润色'}
                </span>
              )}
            </div>
            <div className="panel-body">
              {!polishResult ? (
                <div className="empty-state">
                  <p>输入草稿后将输出 3 个不同侧重点的版本</p>
                  <small>自动过滤人设禁用词，并标注字数方便手机端排版</small>
                </div>
              ) : (
                <div className="variant-list">
                  {polishResult.variants.map((v, idx) => (
                    <div key={`${v.title}-${idx}`} className="variant-card">
                      <div className="card-meta-row">
                        <strong>{v.title}</strong>
                        <span className="chip">{v.charCount} 字</span>
                      </div>
                      <p className="suggestion-text">{v.text}</p>
                      <span className="field-hint">亮点：{v.highlight}</span>
                      <div className="suggestion-actions">
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() => void handleCopy(v.text)}
                        >
                          <Copy size={12} />
                          复制
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() =>
                            void handleSaveScript(`${usage} · ${v.title}`, usage, polishTone, v.text)
                          }
                        >
                          <Save size={12} />
                          存进话术库
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </section>
        </div>
      )}

      {tab === 'library' && (
        <section className="panel">
          <div className="panel-header">
            <h2 className="panel-title">
              <BookOpen size={15} />
              已保存的话术与公告
            </h2>
            <input
              id="input-script-search"
              type="text"
              className="input"
              style={{ width: 240, height: 32 }}
              placeholder="搜索标题、场景或正文…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <div className="panel-body">
            {filteredScripts.length === 0 ? (
              <div className="empty-state">
                <p>还没有匹配的话术</p>
                <small>在「话术脚本生成」或「公告润色」中点击保存即可归档到这里</small>
              </div>
            ) : (
              <div className="library-list">
                {filteredScripts.map((item) => (
                  <article key={item.id} className="library-card">
                    <div className="card-meta-row">
                      <div className="command-group">
                        <strong>{item.title}</strong>
                        <span className="chip">{item.scenario}</span>
                        <span className="chip">{item.tone}</span>
                      </div>
                      <div className="command-group">
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() => void handleCopy(item.content)}
                        >
                          <Copy size={12} />
                          复制
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() => void handleSpeak(item.content)}
                        >
                          <Volume2 size={12} />
                          朗读
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm btn-ghost btn-danger"
                          title="删除话术"
                          onClick={async () => {
                            await api.deleteScript(item.id);
                            await onScriptsChange();
                            onToast('已删除话术');
                          }}
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    </div>
                    <pre className="output-pre">{item.content}</pre>
                  </article>
                ))}
              </div>
            )}
          </div>
        </section>
      )}
    </>
  );
}
