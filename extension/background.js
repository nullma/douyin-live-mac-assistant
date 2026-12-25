const DEFAULT_SETTINGS = {
  serverUrl: 'http://127.0.0.1:18765',
  enabled: true,
  keepAlive: true,
  customSelector: '',
};

const KEEPALIVE_ALARM = 'companion-keepalive';

const EMPTY_STATS = {
  enter: 0,
  chat: 0,
  gift: 0,
  follow: 0,
};

let connected = false;

async function getSettings() {
  const data = await chrome.storage.local.get([
    'serverUrl',
    'enabled',
    'keepAlive',
    'customSelector',
  ]);
  return {
    serverUrl: (data.serverUrl || DEFAULT_SETTINGS.serverUrl).replace(/\/+$/, ''),
    enabled: data.enabled !== undefined ? Boolean(data.enabled) : DEFAULT_SETTINGS.enabled,
    keepAlive: data.keepAlive !== undefined ? Boolean(data.keepAlive) : DEFAULT_SETTINGS.keepAlive,
    customSelector: typeof data.customSelector === 'string' ? data.customSelector.trim() : '',
  };
}

async function ensureKeepAliveAlarm() {
  if (!chrome?.alarms) return;
  try {
    const existing = await chrome.alarms.get(KEEPALIVE_ALARM);
    if (!existing) {
      chrome.alarms.create(KEEPALIVE_ALARM, { periodInMinutes: 1 });
    }
  } catch {
    // Ignore alarms API errors
  }
}

async function getStats() {
  const data = await chrome.storage.local.get(['stats']);
  return { ...EMPTY_STATS, ...(data.stats || {}) };
}

function updateBadge(isConnected, isEnabled) {
  if (!isEnabled) {
    chrome.action.setBadgeText({ text: 'OFF' });
    chrome.action.setBadgeBackgroundColor({ color: '#64748B' });
    return;
  }
  if (isConnected) {
    chrome.action.setBadgeText({ text: 'ON' });
    chrome.action.setBadgeBackgroundColor({ color: '#10B981' });
  } else {
    chrome.action.setBadgeText({ text: '!' });
    chrome.action.setBadgeBackgroundColor({ color: '#F59E0B' });
  }
}

async function postJson(path, body) {
  const settings = await getSettings();
  const url = `${settings.serverUrl}${path}`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }
  return res.json();
}

chrome.runtime.onInstalled.addListener(async () => {
  const settings = await getSettings();
  await chrome.storage.local.set({
    serverUrl: settings.serverUrl,
    enabled: settings.enabled,
    keepAlive: settings.keepAlive,
    customSelector: settings.customSelector,
    connected: false,
    stats: EMPTY_STATS,
  });
  updateBadge(false, settings.enabled);
  await ensureKeepAliveAlarm();
});

if (chrome?.runtime?.onStartup) {
  chrome.runtime.onStartup.addListener(async () => {
    const settings = await getSettings();
    updateBadge(false, settings.enabled);
    await ensureKeepAliveAlarm();
  });
}

if (chrome?.alarms?.onAlarm) {
  chrome.alarms.onAlarm.addListener(async (alarm) => {
    if (alarm.name !== KEEPALIVE_ALARM) return;
    const settings = await getSettings();
    const extra = await chrome.storage.local.get(['connected']);
    updateBadge(Boolean(extra.connected), settings.enabled);
  });
}

void ensureKeepAliveAlarm();

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || typeof message !== 'object') return false;

  if (message.type === 'HEARTBEAT') {
    (async () => {
      const settings = await getSettings();
      if (!settings.enabled) {
        updateBadge(false, false);
        sendResponse({ ok: false, enabled: false, connected: false });
        return;
      }
      try {
        await postJson('/api/extension/heartbeat', {
          roomTitle: message.roomTitle || '',
          roomUrl: message.roomUrl || '',
          version: chrome.runtime.getManifest().version,
        });
        connected = true;
        await chrome.storage.local.set({ connected: true, lastError: '' });
        updateBadge(true, true);
        sendResponse({ ok: true, enabled: true, connected: true });
      } catch (err) {
        connected = false;
        const msg = err instanceof Error ? err.message : '无法连接本地伴侣服务';
        await chrome.storage.local.set({ connected: false, lastError: msg });
        updateBadge(false, true);
        sendResponse({ ok: false, enabled: true, connected: false, error: msg });
      }
    })();
    return true;
  }

  if (message.type === 'LIVE_EVENT' && message.event) {
    (async () => {
      const settings = await getSettings();
      if (!settings.enabled) {
        sendResponse({ ok: false, skipped: true });
        return;
      }
      try {
        await postJson('/api/events', {
          ...message.event,
          source: 'extension',
        });
        connected = true;
        const stats = await getStats();
        const kind = message.event.type;
        if (kind === 'enter' || kind === 'chat' || kind === 'gift' || kind === 'follow') {
          stats[kind] = (stats[kind] || 0) + 1;
        }
        await chrome.storage.local.set({ connected: true, lastError: '', stats });
        updateBadge(true, true);
        sendResponse({ ok: true });
      } catch (err) {
        connected = false;
        const msg = err instanceof Error ? err.message : '发送失败';
        await chrome.storage.local.set({ connected: false, lastError: msg });
        updateBadge(false, true);
        sendResponse({ ok: false, error: msg });
      }
    })();
    return true;
  }

  if (message.type === 'SEND_TEST') {
    (async () => {
      try {
        await postJson('/api/events', {
          type: 'chat',
          user: '扩展自检',
          content: 'Chrome 扩展与 Mac 伴侣助手连接成功！',
          source: 'extension',
        });
        connected = true;
        await chrome.storage.local.set({ connected: true, lastError: '' });
        updateBadge(true, true);
        sendResponse({ ok: true });
      } catch (err) {
        connected = false;
        const msg = err instanceof Error ? err.message : '无法连接本地伴侣服务';
        await chrome.storage.local.set({ connected: false, lastError: msg });
        updateBadge(false, true);
        sendResponse({ ok: false, error: msg });
      }
    })();
    return true;
  }

  if (message.type === 'GET_STATE') {
    (async () => {
      const settings = await getSettings();
      const stats = await getStats();
      const extra = await chrome.storage.local.get(['lastError', 'connected']);
      sendResponse({
        ...settings,
        stats,
        connected: Boolean(extra.connected ?? connected),
        lastError: extra.lastError || '',
      });
    })();
    return true;
  }

  return false;
});
