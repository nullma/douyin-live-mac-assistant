import { useState } from 'react';
import { BookMarked, Plus, Save, Search, Trash2, User } from 'lucide-react';
import type { AppConfigPublic, FaqItem, PersonaConfig, ReplySuggestion } from '../../../shared/types';
import { api } from '../services/api';

interface FaqPersonaViewProps {
  config: AppConfigPublic;
  faqs: FaqItem[];
  onConfigPatch: (patch: Parameters<typeof api.updateConfig>[0]) => Promise<void>;
  onFaqsChange: () => Promise<void>;
  onToast: (msg: string) => void;
}

export function FaqPersonaView({
  config,
  faqs,
  onConfigPatch,
  onFaqsChange,
  onToast,
}: FaqPersonaViewProps) {
  const [persona, setPersona] = useState<PersonaConfig>(config.persona);
  const [forbiddenRaw, setForbiddenRaw] = useState(config.persona.forbiddenWords.join('，'));
  const [savingPersona, setSavingPersona] = useState(false);

  // FAQ form
  const [editingId, setEditingId] = useState<string | null>(null);
  const [question, setQuestion] = useState('');
  const [keywordsRaw, setKeywordsRaw] = useState('');
  const [answer, setAnswer] = useState('');
  const [spokenTip, setSpokenTip] = useState('');
  const [category, setCategory] = useState('常见问题');

  // Matcher preview
  const [testInput, setTestInput] = useState('');
  const [testResult, setTestResult] = useState<{
    matchedFaq?: FaqItem | null;
    suggestions: ReplySuggestion[];
  } | null>(null);

  const handleSavePersona = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingPersona(true);
    try {
      const forbiddenWords = forbiddenRaw
        .split(/[,，、\n]/)
        .map((s) => s.trim())
        .filter(Boolean);
      await onConfigPatch({ persona: { ...persona, forbiddenWords } });
      onToast('主播人设已保存，后续 AI 建议将立即生效');
    } finally {
      setSavingPersona(false);
    }
  };

  const resetFaqForm = () => {
    setEditingId(null);
    setQuestion('');
    setKeywordsRaw('');
    setAnswer('');
    setSpokenTip('');
    setCategory('常见问题');
  };

  const handleSaveFaq = async (e: React.FormEvent) => {
    e.preventDefault();
    const keywords = keywordsRaw
      .split(/[,，、\s]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    try {
      if (editingId) {
        await api.updateFaq(editingId, { question, keywords, answer, spokenTip, category });
        onToast('FAQ 已更新');
      } else {
        await api.createFaq({ question, keywords, answer, spokenTip, category });
        onToast('FAQ 已添加');
      }
      resetFaqForm();
      await onFaqsChange();
    } catch (err) {
      onToast(err instanceof Error ? err.message : '保存 FAQ 失败');
    }
  };

  const handleEditFaq = (item: FaqItem) => {
    setEditingId(item.id);
    setQuestion(item.question);
    setKeywordsRaw(item.keywords.join(', '));
    setAnswer(item.answer);
    setSpokenTip(item.spokenTip || '');
    setCategory(item.category);
  };

  const handleTestMatch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!testInput.trim()) return;
    try {
      const res = await api.suggestReplies({ content: testInput.trim(), user: '测试观众' });
      setTestResult(res);
    } catch (err) {
      onToast(err instanceof Error ? err.message : '测试失败');
    }
  };

  return (
    <>
      <header className="page-header">
        <div>
          <h1>常见问答与人设</h1>
          <p className="page-subtitle">
            维护高频弹幕的标准回答（0 延迟本地关键词匹配），并定义主播口吻与禁用词
          </p>
        </div>
      </header>

      <div className="two-col-grid">
        <div className="form-stack">
          <section className="panel">
            <div className="panel-header">
              <h2 className="panel-title">
                <User size={15} />
                主播人设与违禁词
              </h2>
            </div>
            <form className="panel-body form-stack" onSubmit={handleSavePersona}>
              <div className="form-grid-2">
                <label className="field">
                  <span className="field-label">主播称呼</span>
                  <input
                    id="persona-name"
                    type="text"
                    className="input"
                    value={persona.streamerName}
                    onChange={(e) => setPersona({ ...persona, streamerName: e.target.value })}
                  />
                </label>
                <label className="field">
                  <span className="field-label">目标观众</span>
                  <input
                    id="persona-audience"
                    type="text"
                    className="input"
                    value={persona.targetAudience}
                    onChange={(e) => setPersona({ ...persona, targetAudience: e.target.value })}
                  />
                </label>
              </div>
              <label className="field">
                <span className="field-label">直播主题</span>
                <input
                  id="persona-topic"
                  type="text"
                  className="input"
                  value={persona.roomTopic}
                  onChange={(e) => setPersona({ ...persona, roomTopic: e.target.value })}
                />
              </label>
              <label className="field">
                <span className="field-label">说话风格</span>
                <textarea
                  id="persona-style"
                  className="textarea"
                  style={{ minHeight: 72 }}
                  value={persona.speakingStyle}
                  onChange={(e) => setPersona({ ...persona, speakingStyle: e.target.value })}
                />
              </label>
              <label className="field">
                <span className="field-label">核心亮点</span>
                <input
                  id="persona-highlight"
                  type="text"
                  className="input"
                  value={persona.highlightPoints}
                  onChange={(e) => setPersona({ ...persona, highlightPoints: e.target.value })}
                />
              </label>
              <label className="field">
                <span className="field-label">禁用词（逗号分隔）</span>
                <input
                  id="persona-forbidden"
                  type="text"
                  className="input"
                  value={forbiddenRaw}
                  onChange={(e) => setForbiddenRaw(e.target.value)}
                />
                <span className="field-hint">所有 AI 回复、脚本与公告输出都会自动避开并过滤这些词</span>
              </label>
              <button
                id="btn-save-persona"
                type="submit"
                className="btn btn-primary"
                disabled={savingPersona}
              >
                <Save size={14} />
                {savingPersona ? '保存中…' : '保存主播人设'}
              </button>
            </form>
          </section>

          <section className="panel">
            <div className="panel-header">
              <h2 className="panel-title">
                <Search size={15} />
                FAQ 命中预览测试
              </h2>
            </div>
            <div className="panel-body form-stack">
              <form className="command-group" onSubmit={handleTestMatch} style={{ flexWrap: 'nowrap' }}>
                <input
                  id="input-faq-test"
                  type="text"
                  className="input"
                  placeholder="模拟一条弹幕，如：Mac 直播用什么软件？"
                  value={testInput}
                  onChange={(e) => setTestInput(e.target.value)}
                />
                <button id="btn-faq-test" type="submit" className="btn">
                  测试
                </button>
              </form>
              {testResult && (
                <div className={`inline-note ${testResult.matchedFaq ? 'success' : ''}`}>
                  {testResult.matchedFaq ? (
                    <>
                      <strong>命中 FAQ：</strong>「{testResult.matchedFaq.question}」
                      <div style={{ marginTop: 4 }}>{testResult.matchedFaq.answer}</div>
                    </>
                  ) : (
                    '未命中精确 FAQ，将交由 AI 或通用口语规则回复。'
                  )}
                </div>
              )}
            </div>
          </section>
        </div>

        <div className="form-stack">
          <section className="panel">
            <div className="panel-header">
              <h2 className="panel-title">
                <Plus size={15} />
                {editingId ? '编辑常见问答' : '新增常见问答'}
              </h2>
              {editingId && (
                <button type="button" className="btn btn-sm btn-ghost" onClick={resetFaqForm}>
                  取消编辑
                </button>
              )}
            </div>
            <form className="panel-body form-stack" onSubmit={handleSaveFaq}>
              <div className="form-grid-2">
                <label className="field">
                  <span className="field-label">分类</span>
                  <input
                    id="faq-category"
                    type="text"
                    className="input"
                    value={category}
                    onChange={(e) => setCategory(e.target.value)}
                  />
                </label>
                <label className="field">
                  <span className="field-label">触发关键词（逗号分隔）</span>
                  <input
                    id="faq-keywords"
                    type="text"
                    className="input"
                    value={keywordsRaw}
                    onChange={(e) => setKeywordsRaw(e.target.value)}
                    placeholder="如：价格, 多少钱, 收费"
                  />
                </label>
              </div>
              <label className="field">
                <span className="field-label">观众常见问题</span>
                <input
                  id="faq-question"
                  type="text"
                  className="input"
                  value={question}
                  onChange={(e) => setQuestion(e.target.value)}
                  placeholder="例如：Mac 直播怎么同时听弹幕声音？"
                  required
                />
              </label>
              <label className="field">
                <span className="field-label">标准口语回答</span>
                <textarea
                  id="faq-answer"
                  className="textarea"
                  value={answer}
                  onChange={(e) => setAnswer(e.target.value)}
                  required
                />
              </label>
              <label className="field">
                <span className="field-label">追问 / 衔接提示（可选）</span>
                <input
                  id="faq-tip"
                  type="text"
                  className="input"
                  value={spokenTip}
                  onChange={(e) => setSpokenTip(e.target.value)}
                />
              </label>
              <button id="btn-save-faq" type="submit" className="btn btn-primary">
                <Save size={14} />
                {editingId ? '更新问答' : '添加到 FAQ 库'}
              </button>
            </form>
          </section>

          <section className="panel">
            <div className="panel-header">
              <h2 className="panel-title">
                <BookMarked size={15} />
                已有问答库（{faqs.length}）
              </h2>
            </div>
            <div className="panel-body">
              <div className="faq-list">
                {faqs.map((item) => (
                  <article key={item.id} className="faq-card">
                    <div className="card-meta-row">
                      <strong>{item.question}</strong>
                      <div className="command-group">
                        <span className="chip">{item.category}</span>
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() => handleEditFaq(item)}
                        >
                          编辑
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm btn-ghost btn-danger"
                          onClick={async () => {
                            await api.deleteFaq(item.id);
                            await onFaqsChange();
                            onToast('已删除 FAQ');
                          }}
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    </div>
                    <p className="suggestion-text">{item.answer}</p>
                    <div className="preset-row">
                      {item.keywords.map((kw) => (
                        <span key={kw} className="chip">
                          {kw}
                        </span>
                      ))}
                    </div>
                  </article>
                ))}
              </div>
            </div>
          </section>
        </div>
      </div>
    </>
  );
}
