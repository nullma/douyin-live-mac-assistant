import { useEffect, useState } from 'react';
import { CheckCircle2, Copy, Save, Settings2, Sparkles, Terminal, Volume2 } from 'lucide-react';
import {
  AI_PROVIDER_PRESETS,
  NEURAL_TTS_PRESETS,
  type AiProviderPreset,
  type AppConfigPublic,
  type BridgeStatus,
  type MacVoiceInfo,
  type NeuralTtsProvider,
  type SoundPreset,
  type TtsEngineMode,
} from '../../../shared/types';
import { api } from '../services/api';
import { listBrowserChineseVoices } from '../services/browserAudio';

interface SetupSettingsViewProps {
  status: BridgeStatus;
  config: AppConfigPublic;
  onConfigPatch: (patch: Parameters<typeof api.updateConfig>[0]) => Promise<void>;
  onToast: (msg: string) => void;
}

const SOUND_OPTIONS: Array<{ value: SoundPreset; label: string }> = [
  { value: 'tink', label: 'Tink（清脆双音）' },
  { value: 'glass', label: 'Glass（柔和玻璃）' },
  { value: 'ping', label: 'Ping（上扬提醒）' },
  { value: 'pop', label: 'Pop（轻快短音）' },
  { value: 'none', label: '无提示音' },
];

export function SetupSettingsView({
  status,
  config,
  onConfigPatch,
  onToast,
}: SetupSettingsViewProps) {
  const [macVoices, setMacVoices] = useState<MacVoiceInfo[]>([]);
  const [browserVoices, setBrowserVoices] = useState<SpeechSynthesisVoice[]>([]);

  // TTS form copy
  const [tts, setTts] = useState(config.tts);
  const [blockedUsersRaw, setBlockedUsersRaw] = useState(config.tts.blockedUsers.join(', '));
  const [blockedKeywordsRaw, setBlockedKeywordsRaw] = useState(
    config.tts.blockedKeywords.join(', '),
  );

  // Neural TTS form copy
  const [neuralProvider, setNeuralProvider] = useState<NeuralTtsProvider>(config.neuralTts.provider);
  const [neuralBaseUrl, setNeuralBaseUrl] = useState(config.neuralTts.baseUrl);
  const [neuralModel, setNeuralModel] = useState(config.neuralTts.model);
  const [neuralVoice, setNeuralVoice] = useState(config.neuralTts.voice);
  const [neuralRegion, setNeuralRegion] = useState(config.neuralTts.azureRegion);
  const [neuralSpeed, setNeuralSpeed] = useState(config.neuralTts.speed);
  const [neuralKeyInput, setNeuralKeyInput] = useState('');
  const [neuralTestMsg, setNeuralTestMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [testingNeural, setTestingNeural] = useState(false);

  // AI form copy
  const [preset, setPreset] = useState<AiProviderPreset>(config.ai.preset);
  const [baseUrl, setBaseUrl] = useState(config.ai.baseUrl);
  const [model, setModel] = useState(config.ai.model);
  const [apiKeyInput, setApiKeyInput] = useState('');
  const [autoSuggest, setAutoSuggest] = useState(config.ai.autoSuggestOnChat);
  const [aiTestMsg, setAiTestMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [testingAi, setTestingAi] = useState(false);

  useEffect(() => {
    void api.getVoices().then((res) => setMacVoices(res.voices)).catch(() => {});
    const updateBrowserVoices = () => setBrowserVoices(listBrowserChineseVoices());
    updateBrowserVoices();
    if ('speechSynthesis' in window) {
      window.speechSynthesis.addEventListener('voiceschanged', updateBrowserVoices);
      return () =>
        window.speechSynthesis.removeEventListener('voiceschanged', updateBrowserVoices);
    }
    return undefined;
  }, []);

  useEffect(() => {
    setTts(config.tts);
    setBlockedUsersRaw(config.tts.blockedUsers.join(', '));
    setBlockedKeywordsRaw(config.tts.blockedKeywords.join(', '));
  }, [config.tts]);

  const webhookCurl = `curl -X POST http://127.0.0.1:18765/api/events \\
  -H "Content-Type: application/json" \\
  -d '{"type":"chat","user":"测试观众","content":"Mac 听见了吗？"}'`;

  const parseTagList = (raw: string) =>
    raw
      .split(/[,，、\n]/)
      .map((s) => s.trim())
      .filter(Boolean);

  const buildNeuralPatch = () => ({
    provider: neuralProvider,
    baseUrl: neuralBaseUrl,
    model: neuralModel,
    voice: neuralVoice,
    azureRegion: neuralRegion,
    speed: neuralSpeed,
    ...(neuralKeyInput.trim() ? { apiKey: neuralKeyInput.trim() } : {}),
  });

  const handleSaveTts = async (e: React.FormEvent) => {
    e.preventDefault();
    const blockedUsers = parseTagList(blockedUsersRaw);
    const blockedKeywords = parseTagList(blockedKeywordsRaw);
    await onConfigPatch({ tts: { ...tts, blockedUsers, blockedKeywords } });
    onToast('播报与防刷屏设置已保存');
  };

  const handlePreviewSpeak = async () => {
    const blockedUsers = parseTagList(blockedUsersRaw);
    const blockedKeywords = parseTagList(blockedKeywordsRaw);
    await onConfigPatch({
      tts: { ...tts, blockedUsers, blockedKeywords },
      neuralTts: buildNeuralPatch(),
    });
    if (neuralKeyInput.trim()) setNeuralKeyInput('');
    try {
      await api.speak('欢迎新朋友来到直播间，当前发音人与语速已生效。', undefined, true);
    } catch (err) {
      onToast(err instanceof Error ? err.message : '试听失败');
    }
  };

  const handleSelectNeuralPreset = (nextProvider: NeuralTtsProvider) => {
    setNeuralProvider(nextProvider);
    setNeuralTestMsg(null);
    const found = NEURAL_TTS_PRESETS.find((p) => p.id === nextProvider);
    if (found && nextProvider !== 'custom') {
      setNeuralBaseUrl(found.baseUrl);
      setNeuralModel(found.defaultModel);
      setNeuralVoice(found.defaultVoice);
      if (found.defaultAzureRegion) {
        setNeuralRegion(found.defaultAzureRegion);
      }
    }
  };

  const handleSaveNeural = async (e: React.FormEvent) => {
    e.preventDefault();
    await onConfigPatch({
      tts: { ...tts, engineMode: 'neural' },
      neuralTts: buildNeuralPatch(),
    });
    setTts((prev) => ({ ...prev, engineMode: 'neural' }));
    setNeuralKeyInput('');
    onToast('已保存并启用 AI 真人语音（点击「试听当前设置」即可体验）');
  };

  const handleClearNeuralKey = async () => {
    await onConfigPatch({ neuralTts: { clearApiKey: true } });
    setNeuralKeyInput('');
    onToast('已清除本地保存的语音 API Key');
  };

  const handleTestNeural = async () => {
    setTestingNeural(true);
    setNeuralTestMsg(null);
    try {
      const res = await api.testNeuralTts(buildNeuralPatch());
      setNeuralTestMsg({
        ok: res.ok,
        text: res.ok ? `${res.message}（${res.latencyMs}ms）` : res.message,
      });
    } catch (err) {
      setNeuralTestMsg({ ok: false, text: err instanceof Error ? err.message : '测试失败' });
    } finally {
      setTestingNeural(false);
    }
  };

  const handleSelectPreset = (nextPreset: AiProviderPreset) => {
    setPreset(nextPreset);
    const found = AI_PROVIDER_PRESETS.find((p) => p.id === nextPreset);
    if (found && nextPreset !== 'custom') {
      setBaseUrl(found.baseUrl);
      setModel(found.defaultModel);
    }
  };

  const handleSaveAi = async (e: React.FormEvent) => {
    e.preventDefault();
    await onConfigPatch({
      ai: {
        preset,
        baseUrl,
        model,
        autoSuggestOnChat: autoSuggest,
        ...(apiKeyInput.trim() ? { apiKey: apiKeyInput.trim() } : {}),
      },
    });
    setApiKeyInput('');
    onToast('AI 模型配置已保存（密钥仅保留在本地）');
  };

  const handleClearKey = async () => {
    await onConfigPatch({ ai: { clearApiKey: true } });
    setApiKeyInput('');
    onToast('已清除本地保存的 API Key');
  };

  const handleTestAi = async () => {
    setTestingAi(true);
    setAiTestMsg(null);
    try {
      const res = await api.testAi({
        preset,
        baseUrl,
        model,
        ...(apiKeyInput.trim() ? { apiKey: apiKeyInput.trim() } : {}),
      });
      setAiTestMsg({
        ok: res.ok,
        text: res.ok ? `${res.message}（${res.latencyMs}ms）` : res.message,
      });
    } catch (err) {
      setAiTestMsg({ ok: false, text: err instanceof Error ? err.message : '测试失败' });
    } finally {
      setTestingAi(false);
    }
  };

  const activePresetMeta = AI_PROVIDER_PRESETS.find((p) => p.id === preset);
  const activeNeuralPreset = NEURAL_TTS_PRESETS.find((p) => p.id === neuralProvider);
  const macEngineActive = tts.engineMode === 'macos' && status.macSayAvailable;
  const browserEngineActive =
    tts.engineMode === 'browser' || (tts.engineMode === 'macos' && !status.macSayAvailable);
  const macVoiceMissing =
    macVoices.length > 0 &&
    Boolean(tts.macVoice) &&
    !macVoices.some((v) => v.name === tts.macVoice);

  return (
    <>
      <header className="page-header">
        <div>
          <h1>Mac 接入与设置</h1>
          <p className="page-subtitle">
            三步打通 macOS 后台播报与抖音网页端直播间，所有数据与 API Key 均仅保存在本机
          </p>
        </div>
        <div className="header-actions">
          <span className={`chip ${status.extensionConnected ? 'emerald' : 'amber'}`}>
            <CheckCircle2 size={13} />
            {status.extensionConnected ? 'Chrome 扩展在线' : '尚未检测到扩展心跳'}
          </span>
        </div>
      </header>

      <section className="panel" aria-label="Mac 三步接入指南">
        <div className="panel-header">
          <h2 className="panel-title">Mac 快速接入三步走</h2>
        </div>
        <div className="panel-body">
          <div className="steps-list">
            <div className="step-item">
              <div className="step-num">STEP 01</div>
              <h3>启动本地伴侣服务</h3>
              <p>
                在 Mac 上双击项目根目录的 <code>start-mac.command</code>，或运行{' '}
                <code>npm start</code>，服务默认监听 <code>127.0.0.1:18765</code>。
              </p>
            </div>
            <div className="step-item">
              <div className="step-num">STEP 02</div>
              <h3>加载 Chrome 监听扩展</h3>
              <p>
                打开 <code>chrome://extensions</code> → 开启右上角「开发者模式」→ 点击「加载已解压的扩展程序」，选择项目里的{' '}
                <code>extension/</code> 文件夹。
              </p>
            </div>
            <div className="step-item">
              <div className="step-num">STEP 03</div>
              <h3>打开直播间自动播报</h3>
              <p>
                用 Chrome 打开抖音直播间或主播后台（<code>live.douyin.com</code>），右下角出现「伴侣已连接」后，切到 OBS 或全屏应用也能通过耳机听见播报。
              </p>
            </div>
          </div>
        </div>
      </section>

      <div className="two-col-grid">
        <section className="panel">
          <div className="panel-header">
            <h2 className="panel-title">
              <Volume2 size={15} />
              语音播报与防刷屏策略
            </h2>
            <button
              id="btn-preview-tts"
              type="button"
              className="btn btn-sm"
              onClick={() => void handlePreviewSpeak()}
            >
              试听当前设置
            </button>
          </div>
          <form className="panel-body form-stack" onSubmit={handleSaveTts}>
            <div className="form-grid-2">
              <label className="field">
                <span className="field-label">默认播报引擎</span>
                <select
                  id="cfg-engine-mode"
                  className="select"
                  value={tts.engineMode}
                  onChange={(e) => {
                    const nextMode = e.target.value as TtsEngineMode;
                    setTts((prev) => ({ ...prev, engineMode: nextMode }));
                    void onConfigPatch({ tts: { engineMode: nextMode } });
                  }}
                >
                  <option value="neural">AI 真人语音（神经音色，最自然）</option>
                  <option value="macos">macOS 原生后台 say</option>
                  <option value="browser">浏览器 Web Speech</option>
                  <option value="chime-only">仅提示音</option>
                  <option value="muted">全部静音</option>
                </select>
              </label>
              <label className="field">
                <span className="field-label">
                  macOS 发音人（{macEngineActive ? '当前生效' : '仅 macOS 模式生效'}）
                </span>
                {macVoices.length > 0 ? (
                  <select
                    id="cfg-mac-voice"
                    className="select"
                    value={tts.macVoice}
                    onChange={(e) => {
                      const nextVoice = e.target.value;
                      setTts((prev) => ({ ...prev, macVoice: nextVoice }));
                      void onConfigPatch({ tts: { macVoice: nextVoice } });
                      onToast(`已切换 macOS 发音人为 ${nextVoice || '系统默认语音'}`);
                    }}
                  >
                    <option value="">跟随 macOS 系统默认语音</option>
                    {macVoiceMissing && (
                      <option value={tts.macVoice}>
                        {tts.macVoice}（未在当前系统列表中，建议重选）
                      </option>
                    )}
                    {macVoices.map((v) => (
                      <option key={`${v.name}-${v.locale}`} value={v.name}>
                        {v.name} ({v.locale})
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    id="cfg-mac-voice"
                    type="text"
                    className="input"
                    value={tts.macVoice}
                    onChange={(e) => setTts({ ...tts, macVoice: e.target.value })}
                    placeholder="Mac 推荐 Tingting / Meijia"
                  />
                )}
                <span className="field-hint">
                  觉得像机器人？在 Mac「系统设置 → 辅助功能 → 朗读内容 → 系统声音」下载「婷婷（增强）/ 丽丽（高级）」，刷新即可排在最前；或直接在右侧配置 AI 真人语音。
                </span>
              </label>
            </div>

            <div className="form-grid-2">
              <label className="field">
                <span className="field-label">
                  浏览器发音人（{browserEngineActive ? '当前生效' : '仅浏览器模式生效'}）
                </span>
                <select
                  id="cfg-browser-voice"
                  className="select"
                  value={tts.browserVoice}
                  onChange={(e) => {
                    const nextVoice = e.target.value;
                    setTts((prev) => ({ ...prev, browserVoice: nextVoice }));
                    void onConfigPatch({ tts: { browserVoice: nextVoice } });
                    onToast(`已切换浏览器发音人为 ${nextVoice || '自动选择中文语音'}`);
                  }}
                >
                  <option value="">自动选择中文语音</option>
                  {browserVoices.map((v) => (
                    <option key={`${v.name}-${v.lang}`} value={v.name}>
                      {v.name} ({v.lang})
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                <span className="field-label">语速：{tts.rate} WPM</span>
                <input
                  id="cfg-rate"
                  type="range"
                  min={110}
                  max={290}
                  step={5}
                  value={tts.rate}
                  onChange={(e) => setTts({ ...tts, rate: Number(e.target.value) })}
                />
              </label>
            </div>

            <div className="form-grid-2">
              <label className="field">
                <span className="field-label">进房提示音</span>
                <select
                  id="cfg-enter-sound"
                  className="select"
                  value={tts.enterSound}
                  onChange={(e) => setTts({ ...tts, enterSound: e.target.value as SoundPreset })}
                >
                  {SOUND_OPTIONS.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                <span className="field-label">弹幕提示音</span>
                <select
                  id="cfg-chat-sound"
                  className="select"
                  value={tts.chatSound}
                  onChange={(e) => setTts({ ...tts, chatSound: e.target.value as SoundPreset })}
                >
                  {SOUND_OPTIONS.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <div className="form-grid-2">
              <label className="field">
                <span className="field-label">同用户进房冷却（秒）</span>
                <input
                  id="cfg-cooldown"
                  type="number"
                  className="input"
                  min={0}
                  max={3600}
                  value={tts.enterCooldownSec}
                  onChange={(e) => setTts({ ...tts, enterCooldownSec: Number(e.target.value) })}
                />
              </label>
              <label className="field">
                <span className="field-label">多人进房合并窗口（毫秒）</span>
                <input
                  id="cfg-batch-window"
                  type="number"
                  className="input"
                  min={0}
                  max={15000}
                  step={500}
                  value={tts.enterBatchWindowMs}
                  onChange={(e) => setTts({ ...tts, enterBatchWindowMs: Number(e.target.value) })}
                />
              </label>
            </div>

            <label className="field">
              <span className="field-label">进房播报模板（支持 {'{user}'}）</span>
              <input
                id="cfg-tpl-enter"
                type="text"
                className="input"
                value={tts.templates.enter}
                onChange={(e) =>
                  setTts({ ...tts, templates: { ...tts.templates, enter: e.target.value } })
                }
              />
            </label>
            <label className="field">
              <span className="field-label">
                多人进房合并模板（支持 {'{users}'}、{'{count}'}）
              </span>
              <input
                id="cfg-tpl-enter-batch"
                type="text"
                className="input"
                value={tts.templates.enterBatch}
                onChange={(e) =>
                  setTts({ ...tts, templates: { ...tts.templates, enterBatch: e.target.value } })
                }
              />
            </label>
            <label className="field">
              <span className="field-label">弹幕播报模板（支持 {'{user}'}、{'{content}'}）</span>
              <input
                id="cfg-tpl-chat"
                type="text"
                className="input"
                value={tts.templates.chat}
                onChange={(e) =>
                  setTts({ ...tts, templates: { ...tts.templates, chat: e.target.value } })
                }
              />
            </label>
            <div className="form-grid-2">
              <label className="field">
                <span className="field-label">屏蔽用户（逗号分隔）</span>
                <input
                  id="cfg-blocked-users"
                  type="text"
                  className="input"
                  value={blockedUsersRaw}
                  onChange={(e) => setBlockedUsersRaw(e.target.value)}
                />
              </label>
              <label className="field">
                <span className="field-label">屏蔽关键词（逗号分隔）</span>
                <input
                  id="cfg-blocked-keywords"
                  type="text"
                  className="input"
                  value={blockedKeywordsRaw}
                  onChange={(e) => setBlockedKeywordsRaw(e.target.value)}
                />
              </label>
            </div>

            <button id="btn-save-tts" type="submit" className="btn btn-primary">
              <Save size={14} />
              保存播报设置
            </button>
          </form>
        </section>

        <div className="form-stack">
          <section className="panel" aria-label="AI 真人语音配置">
            <div className="panel-header">
              <h2 className="panel-title">
                <Sparkles size={15} />
                AI 真人语音配置（告别机械音）
              </h2>
              <span
                className={`chip ${
                  tts.engineMode === 'neural'
                    ? 'emerald'
                    : config.neuralTts.hasApiKey || neuralProvider === 'kokoro'
                      ? 'sky'
                      : ''
                }`}
              >
                {config.neuralTts.hasApiKey
                  ? `已保存 ${config.neuralTts.apiKeyPreview}`
                  : neuralProvider === 'kokoro'
                    ? '免 Key 本地模式'
                    : '未配置 Key'}
              </span>
            </div>
            <form className="panel-body form-stack" onSubmit={handleSaveNeural}>
              <div className="preset-row">
                {NEURAL_TTS_PRESETS.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    className={`preset-btn ${neuralProvider === item.id ? 'active' : ''}`}
                    onClick={() => handleSelectNeuralPreset(item.id)}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
              {activeNeuralPreset && (
                <p className="field-hint" style={{ margin: 0 }}>
                  {activeNeuralPreset.hint}
                </p>
              )}

              {neuralProvider === 'azure' ? (
                <label className="field">
                  <span className="field-label">Azure 区域（Region）</span>
                  <input
                    id="cfg-neural-region"
                    type="text"
                    className="input"
                    value={neuralRegion}
                    onChange={(e) => setNeuralRegion(e.target.value)}
                    placeholder="eastasia"
                  />
                </label>
              ) : (
                <div className="form-grid-2">
                  <label className="field">
                    <span className="field-label">API Base URL</span>
                    <input
                      id="cfg-neural-url"
                      type="url"
                      className="input"
                      value={neuralBaseUrl}
                      onChange={(e) => setNeuralBaseUrl(e.target.value)}
                      placeholder="https://api.siliconflow.cn/v1"
                    />
                  </label>
                  <label className="field">
                    <span className="field-label">模型名称</span>
                    <input
                      id="cfg-neural-model"
                      type="text"
                      className="input"
                      value={neuralModel}
                      onChange={(e) => setNeuralModel(e.target.value)}
                      placeholder="FunAudioLLM/CosyVoice2-0.5B"
                    />
                  </label>
                </div>
              )}

              <div className="form-grid-2">
                {activeNeuralPreset && activeNeuralPreset.voices.length > 0 && (
                  <label className="field">
                    <span className="field-label">推荐真人音色</span>
                    <select
                      id="cfg-neural-voice-preset"
                      className="select"
                      value={
                        activeNeuralPreset.voices.some((v) => v.id === neuralVoice)
                          ? neuralVoice
                          : ''
                      }
                      onChange={(e) => {
                        if (e.target.value) setNeuralVoice(e.target.value);
                      }}
                    >
                      <option value="">自定义音色 ID…</option>
                      {activeNeuralPreset.voices.map((v) => (
                        <option key={v.id} value={v.id}>
                          {v.label}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                <label className="field">
                  <span className="field-label">音色 ID（支持克隆音色）</span>
                  <input
                    id="cfg-neural-voice"
                    type="text"
                    className="input"
                    value={neuralVoice}
                    onChange={(e) => setNeuralVoice(e.target.value)}
                    placeholder="如 zh-CN-XiaoxiaoNeural"
                  />
                </label>
              </div>

              <div className="form-grid-2">
                <label className="field">
                  <span className="field-label">语速倍率：{neuralSpeed.toFixed(2)}x</span>
                  <input
                    id="cfg-neural-speed"
                    type="range"
                    min={0.7}
                    max={1.4}
                    step={0.05}
                    value={neuralSpeed}
                    onChange={(e) => setNeuralSpeed(Number(e.target.value))}
                  />
                </label>
                <label className="field">
                  <span className="field-label">
                    语音 API Key{neuralProvider === 'kokoro' ? '（本地免填）' : '（留空保留原密钥）'}
                  </span>
                  <input
                    id="cfg-neural-key"
                    type="password"
                    className="input"
                    value={neuralKeyInput}
                    onChange={(e) => setNeuralKeyInput(e.target.value)}
                    placeholder={config.neuralTts.hasApiKey ? '已安全保存，输入新密钥可覆盖' : 'sk-...'}
                  />
                </label>
              </div>

              {neuralTestMsg && (
                <div className={`inline-note ${neuralTestMsg.ok ? 'success' : 'error'}`}>
                  {neuralTestMsg.text}
                </div>
              )}

              <div className="command-group">
                <button id="btn-save-neural" type="submit" className="btn btn-primary">
                  <Save size={14} />
                  保存并启用真人语音
                </button>
                <button
                  id="btn-test-neural"
                  type="button"
                  className="btn"
                  disabled={testingNeural}
                  onClick={() => void handleTestNeural()}
                >
                  {testingNeural ? '测试中…' : '测试连接'}
                </button>
                {config.neuralTts.hasApiKey && (
                  <button
                    type="button"
                    className="btn btn-ghost btn-danger"
                    onClick={() => void handleClearNeuralKey()}
                  >
                    清除密钥
                  </button>
                )}
              </div>
            </form>
          </section>

          <section className="panel">
            <div className="panel-header">
              <h2 className="panel-title">
                <Settings2 size={15} />
                AI 模型接口配置
              </h2>
              <span className={`chip ${config.ai.hasApiKey || preset === 'ollama' ? 'emerald' : ''}`}>
                {config.ai.hasApiKey
                  ? `已保存 ${config.ai.apiKeyPreview}`
                  : preset === 'ollama'
                    ? '免 Key 本地模式'
                    : '未配置 Key（默认使用离线模板）'}
              </span>
            </div>
            <form className="panel-body form-stack" onSubmit={handleSaveAi}>
              <div className="preset-row">
                {AI_PROVIDER_PRESETS.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    className={`preset-btn ${preset === item.id ? 'active' : ''}`}
                    onClick={() => handleSelectPreset(item.id)}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
              {activePresetMeta && (
                <p className="field-hint" style={{ margin: 0 }}>
                  {activePresetMeta.hint}
                </p>
              )}

              <label className="field">
                <span className="field-label">API Base URL</span>
                <input
                  id="cfg-ai-url"
                  type="url"
                  className="input"
                  value={baseUrl}
                  onChange={(e) => setBaseUrl(e.target.value)}
                  placeholder="https://api.deepseek.com/v1"
                />
              </label>
              <label className="field">
                <span className="field-label">模型名称</span>
                <input
                  id="cfg-ai-model"
                  type="text"
                  className="input"
                  value={model}
                  onChange={(e) => setModel(e.target.value)}
                  placeholder="deepseek-chat"
                />
              </label>
              <label className="field">
                <span className="field-label">API Key（留空表示保留原密钥）</span>
                <input
                  id="cfg-ai-key"
                  type="password"
                  className="input"
                  value={apiKeyInput}
                  onChange={(e) => setApiKeyInput(e.target.value)}
                  placeholder={config.ai.hasApiKey ? '已安全保存，输入新密钥可覆盖' : 'sk-...'}
                />
              </label>
              <label className="toggle-label">
                <input
                  id="cfg-ai-autosuggest"
                  type="checkbox"
                  checked={autoSuggest}
                  onChange={(e) => setAutoSuggest(e.target.checked)}
                />
                收到新弹幕时自动生成回复建议
              </label>

              {aiTestMsg && (
                <div className={`inline-note ${aiTestMsg.ok ? 'success' : 'error'}`}>
                  {aiTestMsg.text}
                </div>
              )}

              <div className="command-group">
                <button id="btn-save-ai" type="submit" className="btn btn-primary">
                  <Save size={14} />
                  保存 AI 配置
                </button>
                <button
                  id="btn-test-ai"
                  type="button"
                  className="btn"
                  disabled={testingAi}
                  onClick={() => void handleTestAi()}
                >
                  {testingAi ? '测试中…' : '测试连接'}
                </button>
                {config.ai.hasApiKey && (
                  <button
                    type="button"
                    className="btn btn-ghost btn-danger"
                    onClick={() => void handleClearKey()}
                  >
                    清除密钥
                  </button>
                )}
              </div>
            </form>
          </section>

          <section className="panel">
            <div className="panel-header">
              <h2 className="panel-title">
                <Terminal size={15} />
                Webhook 第三方弹幕接入
              </h2>
              <button
                type="button"
                className="btn btn-sm"
                onClick={async () => {
                  await navigator.clipboard.writeText(webhookCurl).catch(() => {});
                  onToast('已复制 curl 示例');
                }}
              >
                <Copy size={12} />
                复制
              </button>
            </div>
            <div className="panel-body">
              <pre className="code-block">{webhookCurl}</pre>
            </div>
          </section>
        </div>
      </div>
    </>
  );
}
