importScripts('core.js');

const core = globalThis.DouyinCompanionCore;
const KEEPALIVE_ALARM = 'companion-keepalive';
const HEARTBEAT_TTL_MS = 90000;
const AI_TTS_TIMEOUT_MS = 12000;

const EMPTY_STATS = {
  enter: 0,
  chat: 0,
  gift: 0,
  follow: 0,
  like: 0,
};

let powerAwakeActive = false;

async function getConfig() {
  const keys = Object.keys(core.DEFAULT_CONFIG);
  const stored = await chrome.storage.local.get(keys);
  return core.mergeConfig(stored);
}

async function getStats() {
  const data = await chrome.storage.local.get(['stats']);
  return { ...EMPTY_STATS, ...(data.stats || {}) };
}

async function getActiveTabsMap() {
  const data = await chrome.storage.local.get(['activeTabs']);
  const raw = data.activeTabs && typeof data.activeTabs === 'object' ? data.activeTabs : {};
  const now = Date.now();
  const pruned = {};
  let changed = false;

  for (const [idStr, info] of Object.entries(raw)) {
    if (!info || typeof info !== 'object') {
      changed = true;
      continue;
    }
    if (now - (Number(info.lastSeenAt) || 0) > HEARTBEAT_TTL_MS) {
      changed = true;
      continue;
    }
    pruned[idStr] = info;
  }

  if (changed) {
    await chrome.storage.local.set({ activeTabs: pruned });
  }
  return pruned;
}

function pickPrimaryTab(tabsMap) {
  let best = null;
  for (const info of Object.values(tabsMap)) {
    if (!best || (info.containerLocked && !best.containerLocked)) {
      best = info;
    } else if (
      Boolean(info.containerLocked) === Boolean(best.containerLocked) &&
      (Number(info.lastSeenAt) || 0) > (Number(best.lastSeenAt) || 0)
    ) {
      best = info;
    }
  }
  return best;
}

function updateBadge(tabsMap, enabled) {
  if (!chrome?.action) return;
  if (!enabled) {
    void chrome.action.setBadgeText({ text: 'OFF' });
    void chrome.action.setBadgeBackgroundColor({ color: '#64748B' });
    return;
  }
  const list = Object.values(tabsMap);
  if (!list.length) {
    void chrome.action.setBadgeText({ text: '' });
    return;
  }
  const anyLocked = list.some((t) => t.containerLocked);
  void chrome.action.setBadgeText({ text: anyLocked ? 'ON' : '...' });
  void chrome.action.setBadgeBackgroundColor({ color: anyLocked ? '#10B981' : '#F59E0B' });
}

function syncPowerState(tabsMap, cfg) {
  const shouldKeepAwake = Boolean(cfg.enabled && cfg.keepAlive && Object.keys(tabsMap).length > 0);
  if (!chrome?.power) return;

  try {
    if (shouldKeepAwake) {
      chrome.power.requestKeepAwake('display');
      powerAwakeActive = true;
    } else if (powerAwakeActive) {
      chrome.power.releaseKeepAwake();
      powerAwakeActive = false;
    } else {
      chrome.power.releaseKeepAwake();
    }
  } catch {
    // Ignore unsupported power API errors
  }
}

async function refreshRuntimeState() {
  const [cfg, tabsMap] = await Promise.all([getConfig(), getActiveTabsMap()]);
  syncPowerState(tabsMap, cfg);
  updateBadge(tabsMap, cfg.enabled);
  return { cfg, tabsMap };
}

async function ensureKeepAliveAlarm() {
  if (!chrome?.alarms) return;
  try {
    const existing = await chrome.alarms.get(KEEPALIVE_ALARM);
    if (!existing) {
      chrome.alarms.create(KEEPALIVE_ALARM, { periodInMinutes: 1 });
    }
  } catch {
    // Ignore alarms errors
  }
}

function arrayBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode.apply(null, slice);
  }
  return btoa(binary);
}

async function synthesizeAiTts(payload) {
  const cfg = await getConfig();
  const text = core.cleanupText(payload?.text || '');
  if (!text) return { ok: false, error: '合成文本为空' };

  const preset = payload?.preset || cfg.aiPreset || 'siliconflow';
  const apiKey = String(payload?.apiKey ?? cfg.aiApiKey ?? '').trim();
  if (!apiKey) return { ok: false, error: '尚未填写 AI 语音 API Key' };

  const rate = core.clamp(Number(payload?.rate ?? cfg.rate ?? 1.08), 0.7, 1.8);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), AI_TTS_TIMEOUT_MS);

  try {
    let res;
    if (preset === 'azure') {
      const region = String(payload?.azureRegion ?? cfg.azureRegion ?? 'eastasia')
        .trim()
        .toLowerCase();
      if (!/^[a-z0-9-]+$/.test(region)) {
        return { ok: false, error: 'Azure 区域格式无效（例如 eastasia）' };
      }
      const voice = String(
        payload?.azureVoice ?? cfg.azureVoice ?? core.AI_TTS_PRESETS.azure.defaultVoice,
      ).trim();
      const ratePct = Math.round((rate - 1) * 100);
      const rateAttr = ratePct >= 0 ? `+${ratePct}%` : `${ratePct}%`;
      const langMatch = voice.match(/^([a-z]{2}-[A-Z]{2})/);
      const xmlLang = langMatch ? langMatch[1] : 'zh-CN';
      const ssml = `<speak version='1.0' xml:lang='${core.escapeXml(xmlLang)}'><voice xml:lang='${core.escapeXml(xmlLang)}' name='${core.escapeXml(voice)}'><prosody rate='${core.escapeXml(rateAttr)}'>${core.escapeXml(text)}</prosody></voice></speak>`;

      res = await fetch(`https://${region}.tts.speech.microsoft.com/cognitiveservices/v1`, {
        method: 'POST',
        headers: {
          'Ocp-Apim-Subscription-Key': apiKey,
          'Content-Type': 'application/ssml+xml',
          'X-Microsoft-OutputFormat': 'audio-24khz-48kbitrate-mono-mp3',
        },
        body: ssml,
        signal: controller.signal,
      });
    } else {
      const presetInfo = core.AI_TTS_PRESETS[preset] || core.AI_TTS_PRESETS.siliconflow;
      const baseUrl = String(payload?.aiBaseUrl ?? cfg.aiBaseUrl ?? presetInfo.baseUrl).trim();
      if (!/^https?:\/\//i.test(baseUrl)) {
        return { ok: false, error: 'AI 语音接口地址必须以 http:// 或 https:// 开头' };
      }
      const model = String(payload?.aiModel ?? cfg.aiModel ?? presetInfo.model).trim();
      const voice = String(payload?.aiVoice ?? cfg.aiVoice ?? presetInfo.defaultVoice).trim();

      res = await fetch(baseUrl, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model,
          input: text,
          voice,
          response_format: 'mp3',
          speed: core.clamp(rate, 0.25, 4.0),
        }),
        signal: controller.signal,
      });
    }

    if (!res.ok) {
      let detail = '';
      try {
        detail = (await res.text()).slice(0, 140);
      } catch {
        detail = '';
      }
      return { ok: false, error: `AI 语音接口返回 HTTP ${res.status}${detail ? `：${detail}` : ''}` };
    }

    const buf = await res.arrayBuffer();
    if (!buf.byteLength) return { ok: false, error: 'AI 语音返回空音频' };
    const base64 = arrayBufferToBase64(buf);
    return { ok: true, dataUrl: `data:audio/mpeg;base64,${base64}` };
  } catch (err) {
    const msg =
      err?.name === 'AbortError'
        ? 'AI 语音请求超时'
        : err instanceof Error
          ? err.message
          : 'AI 语音请求失败';
    return { ok: false, error: msg };
  } finally {
    clearTimeout(timer);
  }
}

async function forwardToLocalServer(serverUrl, path, body) {
  const cleanBase = String(serverUrl || core.DEFAULT_CONFIG.serverUrl).replace(/\/+$/, '');
  try {
    await fetch(`${cleanBase}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  } catch {
    // Optional local server sync must never break standalone extension operation
  }
}

async function findFallbackDouyinTab() {
  if (!chrome?.tabs?.query) return null;
  try {
    const tabs = await chrome.tabs.query({
      url: [
        'https://live.douyin.com/*',
        'https://anchor.douyin.com/*',
        'https://studio.douyin.com/*',
      ],
    });
    if (!tabs.length) return null;
    const active = tabs.find((t) => t.active) || tabs[0];
    return active || null;
  } catch {
    return null;
  }
}

chrome.runtime.onInstalled.addListener(async () => {
  const existing = await chrome.storage.local.get(null);
  const merged = core.mergeConfig(existing);
  await chrome.storage.local.set({
    ...merged,
    stats: { ...EMPTY_STATS, ...(existing.stats || {}) },
    activeTabs: {},
  });
  await refreshRuntimeState();
  await ensureKeepAliveAlarm();
});

if (chrome?.runtime?.onStartup) {
  chrome.runtime.onStartup.addListener(async () => {
    await chrome.storage.local.set({ activeTabs: {} });
    await refreshRuntimeState();
    await ensureKeepAliveAlarm();
  });
}

if (chrome?.tabs?.onRemoved) {
  chrome.tabs.onRemoved.addListener(async (tabId) => {
    const tabsMap = await getActiveTabsMap();
    const key = String(tabId);
    if (tabsMap[key]) {
      delete tabsMap[key];
      await chrome.storage.local.set({ activeTabs: tabsMap });
    }
    const cfg = await getConfig();
    syncPowerState(tabsMap, cfg);
    updateBadge(tabsMap, cfg.enabled);
  });
}

if (chrome?.storage?.onChanged) {
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    if (changes.enabled || changes.keepAlive) {
      void refreshRuntimeState();
    }
  });
}

if (chrome?.alarms?.onAlarm) {
  chrome.alarms.onAlarm.addListener(async (alarm) => {
    if (alarm.name !== KEEPALIVE_ALARM) return;
    await refreshRuntimeState();
  });
}

void ensureKeepAliveAlarm();
void refreshRuntimeState();

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || typeof message !== 'object') return false;

  if (message.type === 'TAB_HEARTBEAT') {
    (async () => {
      const cfg = await getConfig();
      const tabId = sender?.tab?.id;
      const tabsMap = await getActiveTabsMap();

      if (typeof tabId === 'number') {
        tabsMap[String(tabId)] = {
          tabId,
          windowId: sender?.tab?.windowId,
          roomTitle: core.cleanupText(message.roomTitle).slice(0, 120),
          roomUrl: String(message.roomUrl || ''),
          containerLocked: Boolean(message.containerLocked),
          pipOpen: Boolean(message.pipOpen),
          lastSeenAt: Date.now(),
        };
        await chrome.storage.local.set({ activeTabs: tabsMap });

        if (cfg.enabled && cfg.keepAlive && chrome?.tabs?.update) {
          try {
            await chrome.tabs.update(tabId, { autoDiscardable: false });
          } catch {
            // Tab may have been closed or API unavailable
          }
        }
      }

      syncPowerState(tabsMap, cfg);
      updateBadge(tabsMap, cfg.enabled);

      if (cfg.syncLocalServer && cfg.enabled) {
        void forwardToLocalServer(cfg.serverUrl, '/api/extension/heartbeat', {
          roomTitle: message.roomTitle || '',
          roomUrl: message.roomUrl || '',
          version: chrome.runtime.getManifest().version,
        });
      }

      sendResponse({
        ok: true,
        enabled: cfg.enabled,
        keepAlive: cfg.keepAlive,
      });
    })();
    return true;
  }

  if (message.type === 'RECORD_EVENT' && message.event) {
    (async () => {
      const cfg = await getConfig();
      const evt = message.event;
      const stats = await getStats();
      if (evt.type in stats) {
        stats[evt.type] = (stats[evt.type] || 0) + 1;
        await chrome.storage.local.set({ stats });
      }
      if (cfg.syncLocalServer && cfg.enabled) {
        void forwardToLocalServer(cfg.serverUrl, '/api/events', {
          ...evt,
          source: 'extension',
        });
      }
      sendResponse({ ok: true, stats });
    })();
    return true;
  }

  if (message.type === 'SYNTHESIZE_AI_TTS') {
    (async () => {
      const result = await synthesizeAiTts(message.payload || {});
      sendResponse(result);
    })();
    return true;
  }

  if (message.type === 'GET_STATE') {
    (async () => {
      const [config, stats, tabsMap] = await Promise.all([
        getConfig(),
        getStats(),
        getActiveTabsMap(),
      ]);
      let activeTab = pickPrimaryTab(tabsMap);
      if (!activeTab) {
        const fallback = await findFallbackDouyinTab();
        if (fallback && typeof fallback.id === 'number') {
          activeTab = {
            tabId: fallback.id,
            windowId: fallback.windowId,
            roomTitle: fallback.title || '抖音直播间',
            roomUrl: fallback.url || '',
            containerLocked: false,
            pipOpen: false,
            lastSeenAt: 0,
          };
        }
      }
      sendResponse({
        config,
        stats,
        activeTab,
        activeTabCount: Object.keys(tabsMap).length,
        connected: Object.keys(tabsMap).length > 0,
      });
    })();
    return true;
  }

  if (message.type === 'RESET_STATS') {
    (async () => {
      await chrome.storage.local.set({ stats: { ...EMPTY_STATS } });
      sendResponse({ ok: true, stats: { ...EMPTY_STATS } });
    })();
    return true;
  }

  if (message.type === 'RELAY_TO_LIVE_TAB') {
    (async () => {
      const tabsMap = await getActiveTabsMap();
      let target = pickPrimaryTab(tabsMap);
      if (!target) {
        const fallback = await findFallbackDouyinTab();
        if (fallback && typeof fallback.id === 'number') {
          target = { tabId: fallback.id, windowId: fallback.windowId };
        }
      }
      if (!target || typeof target.tabId !== 'number') {
        sendResponse({ ok: false, error: '请先在浏览器打开抖音直播间页面' });
        return;
      }

      const action = message.action;
      if (action === 'FOCUS_TAB') {
        try {
          await chrome.tabs.update(target.tabId, { active: true });
          if (typeof target.windowId === 'number' && chrome?.windows?.update) {
            await chrome.windows.update(target.windowId, { focused: true });
          }
          sendResponse({ ok: true, tabId: target.tabId });
        } catch {
          sendResponse({ ok: false, error: '无法切换到直播间标签页，请刷新直播间重试' });
        }
        return;
      }

      try {
        if (action === 'START_PICKER' && chrome?.tabs?.update) {
          await chrome.tabs.update(target.tabId, { active: true });
          if (typeof target.windowId === 'number' && chrome?.windows?.update) {
            await chrome.windows.update(target.windowId, { focused: true });
          }
        }
        const resp = await chrome.tabs.sendMessage(target.tabId, {
          type: action,
          ...(message.payload || {}),
        });
        sendResponse({ ok: true, data: resp });
      } catch {
        sendResponse({ ok: false, error: '未能联系到直播间页面，请刷新该直播间标签页' });
      }
    })();
    return true;
  }

  return false;
});
