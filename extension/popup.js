document.addEventListener('DOMContentLoaded', () => {
  const core = globalThis.DouyinCompanionCore;
  if (!core) return;

  const statusDot = document.getElementById('status-dot');
  const statusText = document.getElementById('status-text');
  const toggleEnabled = document.getElementById('toggle-enabled');

  const btnFocusTab = document.getElementById('btn-focus-tab');
  const btnOpenDouyin = document.getElementById('btn-open-douyin');
  const btnPick = document.getElementById('btn-pick');
  const btnPreview = document.getElementById('btn-preview');
  const btnResetStats = document.getElementById('btn-reset-stats');

  const statEnter = document.getElementById('stat-enter');
  const statChat = document.getElementById('stat-chat');
  const statGift = document.getElementById('stat-gift');
  const statFollow = document.getElementById('stat-follow');

  const segButtons = Array.from(document.querySelectorAll('.seg-btn'));
  const browserVoiceSection = document.getElementById('browser-voice-section');
  const aiEngineHint = document.getElementById('ai-engine-hint');
  const voiceSelect = document.getElementById('voice-select');
  const edgeTip = document.getElementById('edge-tip');

  const rateInput = document.getElementById('rate-input');
  const rateVal = document.getElementById('rate-val');
  const volInput = document.getElementById('vol-input');
  const volVal = document.getElementById('vol-val');

  const chkEnter = document.getElementById('chk-enter');
  const chkChat = document.getElementById('chk-chat');
  const chkGift = document.getElementById('chk-gift');
  const chkFollow = document.getElementById('chk-follow');
  const chkChime = document.getElementById('chk-chime');
  const chkMuteVideo = document.getElementById('chk-mute-video');
  const chkKeepAlive = document.getElementById('chk-keepalive');

  const advForm = document.getElementById('advanced-form');
  const enterCooldownInput = document.getElementById('enter-cooldown');
  const selectReadLike = document.getElementById('select-read-like');
  const blockedUsersInput = document.getElementById('blocked-users');
  const blockedKeywordsInput = document.getElementById('blocked-keywords');
  const tplEnter = document.getElementById('tpl-enter');
  const tplChat = document.getElementById('tpl-chat');
  const tplGift = document.getElementById('tpl-gift');

  const aiPresetSelect = document.getElementById('ai-preset');
  const aiApiKeyInput = document.getElementById('ai-api-key');
  const aiAzureFields = document.getElementById('ai-azure-fields');
  const azureRegionInput = document.getElementById('azure-region');
  const azureVoiceSelect = document.getElementById('azure-voice');
  const aiOpenAiFields = document.getElementById('ai-openai-fields');
  const aiBaseUrlInput = document.getElementById('ai-base-url');
  const aiModelInput = document.getElementById('ai-model');
  const aiVoiceInput = document.getElementById('ai-voice');
  const aiVoiceDatalist = document.getElementById('ai-voice-options');

  const customSelectorInput = document.getElementById('custom-selector');
  const chkSyncLocal = document.getElementById('chk-sync-local');
  const localUrlWrap = document.getElementById('local-url-wrap');
  const serverUrlInput = document.getElementById('server-url');

  const feedback = document.getElementById('feedback');

  let currentConfig = core.mergeConfig(null);
  let hasLiveTab = false;
  let cachedVoices = [];
  let previewAudio = null;

  function showFeedback(text, isError = false) {
    feedback.textContent = text;
    feedback.classList.toggle('error', isError);
  }

  async function savePatch(patch, toastText) {
    currentConfig = core.mergeConfig({ ...currentConfig, ...patch });
    await chrome.storage.local.set(patch);
    if (toastText) showFeedback(toastText);
  }

  function populateAzureVoices(selected) {
    azureVoiceSelect.textContent = '';
    for (const v of core.AI_TTS_PRESETS.azure.voices) {
      const opt = document.createElement('option');
      opt.value = v.id;
      opt.textContent = v.label;
      azureVoiceSelect.append(opt);
    }
    azureVoiceSelect.value = selected || core.AI_TTS_PRESETS.azure.defaultVoice;
  }

  function populateOpenAiVoiceOptions(presetKey) {
    aiVoiceDatalist.textContent = '';
    const preset = core.AI_TTS_PRESETS[presetKey] || core.AI_TTS_PRESETS.siliconflow;
    for (const v of preset.voices) {
      const opt = document.createElement('option');
      opt.value = v.id;
      opt.label = v.label;
      aiVoiceDatalist.append(opt);
    }
  }

  function syncAiPresetVisibility(presetKey, applyDefaults = false) {
    const isAzure = presetKey === 'azure';
    aiAzureFields.classList.toggle('hidden', !isAzure);
    aiOpenAiFields.classList.toggle('hidden', isAzure);
    if (isAzure) {
      populateAzureVoices(applyDefaults ? core.AI_TTS_PRESETS.azure.defaultVoice : currentConfig.azureVoice);
    } else {
      const preset = core.AI_TTS_PRESETS[presetKey] || core.AI_TTS_PRESETS.siliconflow;
      populateOpenAiVoiceOptions(presetKey);
      if (applyDefaults) {
        aiBaseUrlInput.value = preset.baseUrl;
        aiModelInput.value = preset.model;
        aiVoiceInput.value = preset.defaultVoice;
      }
    }
  }

  function syncEngineUI(engine) {
    for (const btn of segButtons) {
      btn.classList.toggle('active', btn.dataset.engine === engine);
    }
    browserVoiceSection.classList.toggle('hidden', engine !== 'browser');
    aiEngineHint.classList.toggle('hidden', engine !== 'ai');
  }

  function loadVoices() {
    if (typeof window.speechSynthesis?.getVoices !== 'function') return;
    const list = window.speechSynthesis.getVoices();
    if (!list || !list.length) return;
    cachedVoices = list;
    const { voices: ranked, hasNaturalVoice } = core.rankBrowserVoices(list);
    voiceSelect.textContent = '';

    const autoOpt = document.createElement('option');
    autoOpt.value = '';
    autoOpt.textContent = '自动优选最佳中文发音人';
    voiceSelect.append(autoOpt);

    const zhList = ranked.filter((v) => v.isChinese);
    const items = zhList.length ? zhList : ranked.slice(0, 20);
    for (const entry of items) {
      const opt = document.createElement('option');
      opt.value = entry.name;
      opt.textContent = entry.label;
      voiceSelect.append(opt);
    }
    voiceSelect.value = currentConfig.voiceName || '';

    const isEdge = /Edg\//.test(navigator.userAgent);
    edgeTip.classList.toggle('hidden', isEdge || hasNaturalVoice);
  }

  function renderState(state) {
    currentConfig = core.mergeConfig(state.config);
    hasLiveTab = Boolean(state.activeTab && state.activeTab.tabId);

    // Header
    toggleEnabled.checked = Boolean(currentConfig.enabled);
    statusDot.classList.remove('connected', 'paused');
    if (!currentConfig.enabled) {
      statusDot.classList.add('paused');
      statusText.textContent = '语音播报已暂停';
    } else if (hasLiveTab && state.activeTab.containerLocked) {
      statusDot.classList.add('connected');
      const shortTitle = (state.activeTab.roomTitle || '抖音直播间').replace(/\s*-\s*抖音直播.*$/, '');
      statusText.textContent = `已锁定公屏 · ${shortTitle}`;
    } else if (hasLiveTab) {
      statusText.textContent = '已检测到直播间，寻找公屏中…';
    } else {
      statusText.textContent = '请先打开抖音直播间页面';
    }

    // Action bar
    btnFocusTab.classList.toggle('hidden', !hasLiveTab);
    btnPick.classList.toggle('hidden', !hasLiveTab);
    btnOpenDouyin.classList.toggle('hidden', hasLiveTab);

    // Stats
    statEnter.textContent = String(state.stats?.enter || 0);
    statChat.textContent = String(state.stats?.chat || 0);
    statGift.textContent = String(state.stats?.gift || 0);
    statFollow.textContent = String(state.stats?.follow || 0);

    // Core voice panel
    syncEngineUI(currentConfig.ttsEngine);
    voiceSelect.value = currentConfig.voiceName || '';
    rateInput.value = String(currentConfig.rate);
    rateVal.textContent = `${Number(currentConfig.rate).toFixed(2)}×`;
    volInput.value = String(currentConfig.volume);
    volVal.textContent = `${Math.round(Number(currentConfig.volume) * 100)}%`;

    chkEnter.checked = Boolean(currentConfig.readEnter);
    chkChat.checked = Boolean(currentConfig.readChat);
    chkGift.checked = Boolean(currentConfig.readGift);
    chkFollow.checked = Boolean(currentConfig.readFollow);
    chkChime.checked = Boolean(currentConfig.playChime);
    chkMuteVideo.checked = Boolean(currentConfig.autoMuteVideo);
    chkKeepAlive.checked = Boolean(currentConfig.keepAlive);

    // Advanced fields
    enterCooldownInput.value = String(currentConfig.enterCooldownSec);
    selectReadLike.value = currentConfig.readLike ? '1' : '0';
    blockedUsersInput.value = currentConfig.blockedUsers || '';
    blockedKeywordsInput.value = currentConfig.blockedKeywords || '';
    tplEnter.value = currentConfig.templates.enter || core.DEFAULT_TEMPLATES.enter;
    tplChat.value = currentConfig.templates.chat || core.DEFAULT_TEMPLATES.chat;
    tplGift.value = currentConfig.templates.gift || core.DEFAULT_TEMPLATES.gift;

    aiPresetSelect.value = currentConfig.aiPreset || 'siliconflow';
    aiApiKeyInput.value = currentConfig.aiApiKey || '';
    azureRegionInput.value = currentConfig.azureRegion || 'eastasia';
    aiBaseUrlInput.value = currentConfig.aiBaseUrl || core.AI_TTS_PRESETS.siliconflow.baseUrl;
    aiModelInput.value = currentConfig.aiModel || core.AI_TTS_PRESETS.siliconflow.model;
    aiVoiceInput.value = currentConfig.aiVoice || core.AI_TTS_PRESETS.siliconflow.defaultVoice;
    syncAiPresetVisibility(aiPresetSelect.value, false);

    customSelectorInput.value = currentConfig.customSelector || '';
    chkSyncLocal.checked = Boolean(currentConfig.syncLocalServer);
    localUrlWrap.classList.toggle('hidden', !currentConfig.syncLocalServer);
    serverUrlInput.value = currentConfig.serverUrl || core.DEFAULT_CONFIG.serverUrl;

    loadVoices();
  }

  function refresh() {
    chrome.runtime.sendMessage({ type: 'GET_STATE' }, (resp) => {
      if (chrome.runtime.lastError || !resp) return;
      renderState(resp);
    });
  }

  function previewVoiceLocally(sampleText) {
    const text = sampleText || '你好呀，欢迎来到我的直播间！语音播报测试正常。';
    if (previewAudio) {
      previewAudio.pause();
      previewAudio = null;
    }

    if (currentConfig.ttsEngine === 'ai' && String(currentConfig.aiApiKey || '').trim()) {
      showFeedback('正在请求 AI 语音试听…');
      chrome.runtime.sendMessage(
        {
          type: 'SYNTHESIZE_AI_TTS',
          payload: {
            text,
            preset: currentConfig.aiPreset,
            apiKey: currentConfig.aiApiKey,
            aiBaseUrl: currentConfig.aiBaseUrl,
            aiModel: currentConfig.aiModel,
            aiVoice: currentConfig.aiVoice,
            azureRegion: currentConfig.azureRegion,
            azureVoice: currentConfig.azureVoice,
            rate: currentConfig.rate,
          },
        },
        (resp) => {
          if (chrome.runtime.lastError || !resp?.ok || !resp.dataUrl) {
            showFeedback(resp?.error || 'AI 试听失败，已切回浏览器语音试听', true);
            speakBrowserPreview(text);
            return;
          }
          previewAudio = new Audio(resp.dataUrl);
          previewAudio.volume = core.clamp(currentConfig.volume, 0, 1);
          previewAudio.play().catch(() => {
            showFeedback('浏览器阻止了播放，请再点一次试听', true);
          });
          showFeedback('正在播放 AI 云端语音试听');
        },
      );
      return;
    }

    speakBrowserPreview(text);
  }

  function speakBrowserPreview(text) {
    if (!window.speechSynthesis || typeof window.SpeechSynthesisUtterance !== 'function') {
      showFeedback('当前浏览器不支持语音合成', true);
      return;
    }
    window.speechSynthesis.cancel();
    const list = cachedVoices.length ? cachedVoices : window.speechSynthesis.getVoices();
    const chosen = core.pickBestVoice(list, currentConfig.voiceName);
    const utter = new SpeechSynthesisUtterance(text);
    if (chosen) {
      utter.voice = chosen;
      utter.lang = chosen.lang || 'zh-CN';
    } else {
      utter.lang = 'zh-CN';
    }
    utter.rate = core.clamp(currentConfig.rate, 0.7, 1.8);
    utter.volume = core.clamp(currentConfig.volume, 0, 1);
    window.speechSynthesis.speak(utter);
    showFeedback(chosen ? `正在试听：${chosen.name}` : '正在使用系统默认语音试听');
  }

  // Event bindings
  toggleEnabled.addEventListener('change', async () => {
    await savePatch({ enabled: toggleEnabled.checked }, toggleEnabled.checked ? '已开启语音播报' : '已暂停语音播报');
    refresh();
  });

  btnFocusTab.addEventListener('click', () => {
    chrome.runtime.sendMessage({ type: 'RELAY_TO_LIVE_TAB', action: 'FOCUS_TAB' }, (resp) => {
      if (!resp?.ok) showFeedback(resp?.error || '切换失败', true);
    });
  });

  btnPick.addEventListener('click', () => {
    chrome.runtime.sendMessage({ type: 'RELAY_TO_LIVE_TAB', action: 'START_PICKER' }, (resp) => {
      if (resp?.ok) {
        window.close();
      } else {
        showFeedback(resp?.error || '请刷新直播间后再试', true);
      }
    });
  });

  btnPreview.addEventListener('click', () => previewVoiceLocally());

  btnResetStats.addEventListener('click', () => {
    chrome.runtime.sendMessage({ type: 'RESET_STATS' }, () => {
      showFeedback('统计已清零');
      refresh();
    });
  });

  for (const btn of segButtons) {
    btn.addEventListener('click', async () => {
      const engine = btn.dataset.engine === 'ai' ? 'ai' : 'browser';
      syncEngineUI(engine);
      await savePatch({ ttsEngine: engine });
    });
  }

  voiceSelect.addEventListener('change', async () => {
    await savePatch({ voiceName: voiceSelect.value }, '已切换发音人');
  });

  rateInput.addEventListener('input', () => {
    rateVal.textContent = `${Number(rateInput.value).toFixed(2)}×`;
  });
  rateInput.addEventListener('change', async () => {
    await savePatch({ rate: Number(rateInput.value) });
  });

  volInput.addEventListener('input', () => {
    volVal.textContent = `${Math.round(Number(volInput.value) * 100)}%`;
  });
  volInput.addEventListener('change', async () => {
    await savePatch({ volume: Number(volInput.value) });
  });

  const toggleBindings = [
    [chkEnter, 'readEnter'],
    [chkChat, 'readChat'],
    [chkGift, 'readGift'],
    [chkFollow, 'readFollow'],
    [chkChime, 'playChime'],
    [chkMuteVideo, 'autoMuteVideo'],
    [chkKeepAlive, 'keepAlive'],
  ];
  for (const [el, key] of toggleBindings) {
    el.addEventListener('change', async () => {
      await savePatch({ [key]: el.checked });
    });
  }

  aiPresetSelect.addEventListener('change', () => {
    syncAiPresetVisibility(aiPresetSelect.value, true);
  });

  chkSyncLocal.addEventListener('change', () => {
    localUrlWrap.classList.toggle('hidden', !chkSyncLocal.checked);
  });

  async function ensureCustomOriginPermission(rawUrl) {
    if (!chrome?.permissions?.request) return true;
    try {
      const u = new URL(rawUrl);
      const pattern = `${u.protocol}//${u.hostname}/*`;
      const builtIn = [
        'https://api.siliconflow.cn/*',
        'https://api.openai.com/*',
        'http://127.0.0.1/*',
        'http://localhost/*',
      ];
      if (builtIn.includes(pattern) || u.hostname.endsWith('.tts.speech.microsoft.com')) {
        return true;
      }
      const already = await chrome.permissions.contains({ origins: [pattern] });
      if (already) return true;
      return await chrome.permissions.request({ origins: [pattern] });
    } catch {
      return false;
    }
  }

  advForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const aiPreset = aiPresetSelect.value || 'siliconflow';
    const aiBaseUrl = aiBaseUrlInput.value.trim() || core.AI_TTS_PRESETS.siliconflow.baseUrl;

    if (aiPreset !== 'azure' && aiApiKeyInput.value.trim()) {
      const granted = await ensureCustomOriginPermission(aiBaseUrl);
      if (!granted) {
        showFeedback('未授予自定义语音域名访问权限，请允许后重试', true);
        return;
      }
    }

    const patch = {
      enterCooldownSec: core.clamp(Math.round(Number(enterCooldownInput.value) || 0), 0, 600),
      readLike: selectReadLike.value === '1',
      blockedUsers: blockedUsersInput.value.trim(),
      blockedKeywords: blockedKeywordsInput.value.trim(),
      templates: {
        ...currentConfig.templates,
        enter: tplEnter.value.trim() || core.DEFAULT_TEMPLATES.enter,
        chat: tplChat.value.trim() || core.DEFAULT_TEMPLATES.chat,
        gift: tplGift.value.trim() || core.DEFAULT_TEMPLATES.gift,
      },
      aiPreset,
      aiApiKey: aiApiKeyInput.value.trim(),
      azureRegion: azureRegionInput.value.trim() || 'eastasia',
      azureVoice: azureVoiceSelect.value || core.AI_TTS_PRESETS.azure.defaultVoice,
      aiBaseUrl,
      aiModel: aiModelInput.value.trim() || core.AI_TTS_PRESETS.siliconflow.model,
      aiVoice: aiVoiceInput.value.trim() || core.AI_TTS_PRESETS.siliconflow.defaultVoice,
      customSelector: customSelectorInput.value.trim(),
      syncLocalServer: chkSyncLocal.checked,
      serverUrl: serverUrlInput.value.trim().replace(/\/+$/, '') || core.DEFAULT_CONFIG.serverUrl,
    };

    await savePatch(patch, '高级设置已保存并立即生效');
  });

  if (window.speechSynthesis) {
    loadVoices();
    window.speechSynthesis.addEventListener?.('voiceschanged', loadVoices);
  }

  refresh();
});
