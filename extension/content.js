(() => {
  'use strict';

  if (globalThis.__douyinCompanionContentLoaded) return;
  globalThis.__douyinCompanionContentLoaded = true;

  const core = globalThis.DouyinCompanionCore;
  if (!core) return;

  const DEFAULT_SELECTORS = [
    '[class*="webcast-chatroom___items"]',
    '[class*="webcast-chatroom___list"]',
    '[data-e2e="chat-list"]',
    '[class*="webcast-chatroom"] [class*="list"]',
    '[class*="chatroom"] [class*="items"]',
    '[class*="chat-list"]',
    '[class*="danmu-list"]',
    '[class*="comment-list"]',
  ];

  const BOTTOM_ENTER_SELECTORS = [
    '[class*="webcast-chatroom___bottom-message"]',
    '[class*="bottom-message"]',
    '[class*="enter-room"]',
    '[class*="enter_room"]',
    '[class*="room-enter"]',
    '[class*="webcast-chatroom___enter"]',
  ];

  const BENIGN_RESUME_REGEX = /^(继续观看|继续播放|点击继续观看|点击播放)$/;
  const SENSITIVE_TEXT_REGEX = /(验证|滑块|登录|验证码|安全|人机)/;
  const USER_PAUSE_GRACE_MS = 5 * 60 * 1000;
  const MAX_RECENT_EVENTS = 60;
  const MAX_WALK_DEPTH = 4;

  let config = core.mergeConfig(null);
  let contextInvalidated = false;
  let lastRoomUrl = location.href;

  // Observer state
  let observer = null;
  let observedContainer = null;
  let bottomObserver = null;
  let observedBottom = null;
  const processedNodes = new WeakSet();
  const lastTextByNode = new WeakMap();
  const dedup = core.createDeduplicator(4500);

  // Event & speech state
  let sessionCount = 0;
  const recentEvents = [];
  const enterCooldownMap = new Map();
  let enterBatchUsers = [];
  let enterBatchTimer = null;
  const speechQueue = core.createPriorityQueue(14);
  let isSpeaking = false;
  let currentWatchdog = null;
  let currentAudio = null;
  let speakGen = 0;
  let cachedVoices = [];
  let audioLocked = false;
  let lastTtsNotice = '';
  let tipDismissed = false;

  // Web Audio chime & silent keepalive
  let audioCtx = null;
  let keepAliveOsc = null;
  let keepAliveGain = null;

  // Keep-alive handles
  let wakeLockSentinel = null;
  let webLockRelease = null;
  let webLockActive = false;
  let lastUserPauseAt = 0;

  // UI handles
  let pillHost = null;
  let pillShadow = null;
  let pillRefs = null;
  let pillCollapsed = false;

  let pipWindow = null;
  let inlineHudHost = null;
  let activeHud = null; // { doc, isPip, refs }

  // Picker handles
  let pickerActive = false;
  let pickerCleanup = null;

  // ---------------------------------------------------------------------------
  // Storage & Messaging
  // ---------------------------------------------------------------------------

  function markInvalidated() {
    contextInvalidated = true;
    releaseKeepAlive();
    stopSilentKeepAlive();
    if (pickerActive && pickerCleanup) pickerCleanup();
    updateAllUI();
  }

  function safeSendMessage(payload, callback) {
    if (contextInvalidated || !chrome?.runtime?.sendMessage) return;
    try {
      chrome.runtime.sendMessage(payload, (resp) => {
        if (chrome.runtime.lastError) {
          const msg = chrome.runtime.lastError.message || '';
          if (msg.includes('Extension context invalidated')) {
            markInvalidated();
            return;
          }
          callback?.(null, msg);
          return;
        }
        callback?.(resp, null);
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('Extension context invalidated')) {
        markInvalidated();
      } else {
        callback?.(null, msg);
      }
    }
  }

  function saveConfigPatch(patch) {
    config = core.mergeConfig({ ...config, ...patch });
    updateAllUI();
    syncKeepAlive();
    syncSilentKeepAlive();
    if (patch.customSelector !== undefined) {
      rebindObserver(true);
    }
    if (patch.autoMuteVideo) {
      applyAutoMuteVideo();
    }
    if (contextInvalidated || !chrome?.storage?.local) return;
    try {
      void chrome.storage.local.set(patch).catch(() => {});
    } catch {
      markInvalidated();
    }
  }

  function loadSettings() {
    if (!chrome?.storage?.local) return;
    try {
      chrome.storage.local.get(Object.keys(core.DEFAULT_CONFIG), (res) => {
        if (chrome.runtime?.lastError) return;
        config = core.mergeConfig(res);
        rebindObserver(false);
        syncKeepAlive();
        syncSilentKeepAlive();
        applyAutoMuteVideo();
        updateAllUI();
      });
    } catch {
      markInvalidated();
    }
  }

  if (chrome?.storage?.onChanged) {
    try {
      chrome.storage.onChanged.addListener((changes, area) => {
        if (area !== 'local') return;
        const patch = {};
        for (const [k, change] of Object.entries(changes)) {
          if (k in core.DEFAULT_CONFIG) {
            patch[k] = change.newValue;
          }
        }
        if (!Object.keys(patch).length) return;
        const selectorChanged = 'customSelector' in patch;
        config = core.mergeConfig({ ...config, ...patch });
        if (selectorChanged) {
          rebindObserver(true);
        }
        syncKeepAlive();
        syncSilentKeepAlive();
        if (patch.autoMuteVideo) applyAutoMuteVideo();
        updateAllUI();
      });
    } catch {
      markInvalidated();
    }
  }

  // Respect explicit user pause clicks on video controls
  document.addEventListener(
    'click',
    (e) => {
      unlockAudio();
      const target = e.target;
      if (!target || typeof target.closest !== 'function') return;
      if (target.closest('video, [class*="pause"], [aria-label*="暂停"], [title*="暂停"]')) {
        lastUserPauseAt = Date.now();
      }
    },
    true,
  );

  document.addEventListener('keydown', () => unlockAudio(), { capture: true, passive: true });

  // ---------------------------------------------------------------------------
  // Keep-Alive & Benign Idle-Pause Guard
  // ---------------------------------------------------------------------------

  async function acquireWakeLock() {
    if (!config.enabled || !config.keepAlive || contextInvalidated) return;
    if (document.visibilityState !== 'visible' || wakeLockSentinel) return;
    try {
      if (!navigator.wakeLock?.request) return;
      const sentinel = await navigator.wakeLock.request('screen');
      wakeLockSentinel = sentinel;
      sentinel.addEventListener('release', () => {
        if (wakeLockSentinel === sentinel) wakeLockSentinel = null;
      });
    } catch {
      // Ignore denied wake lock
    }
  }

  function acquireWebLock() {
    if (!config.enabled || !config.keepAlive || contextInvalidated) return;
    if (webLockActive || !navigator.locks?.request) return;
    webLockActive = true;
    navigator.locks
      .request('douyin-companion-keepalive', () => {
        return new Promise((resolve) => {
          webLockRelease = resolve;
          if (!config.enabled || !config.keepAlive || contextInvalidated) {
            webLockRelease = null;
            webLockActive = false;
            resolve();
          }
        });
      })
      .catch(() => {
        webLockActive = false;
        webLockRelease = null;
      });
  }

  function releaseKeepAlive() {
    if (wakeLockSentinel) {
      const s = wakeLockSentinel;
      wakeLockSentinel = null;
      void s.release().catch(() => {});
    }
    if (webLockRelease) {
      const rel = webLockRelease;
      webLockRelease = null;
      webLockActive = false;
      rel();
    }
  }

  function syncKeepAlive() {
    if (config.enabled && config.keepAlive && !contextInvalidated) {
      void acquireWakeLock();
      acquireWebLock();
    } else {
      releaseKeepAlive();
    }
  }

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      syncKeepAlive();
      sendHeartbeat();
    }
  });

  function isElementVisible(el) {
    if (!el || !el.isConnected) return false;
    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) {
      return false;
    }
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  function applyAutoMuteVideo() {
    if (!config.autoMuteVideo) return;
    const videos = document.querySelectorAll('video');
    for (let i = 0; i < videos.length; i += 1) {
      if (!videos[i].muted) videos[i].muted = true;
    }
  }

  function checkAndResumeIdlePause() {
    if (!config.enabled || !config.keepAlive || contextInvalidated) return;

    // 1. Only click benign idle-watch resume buttons (never touch CAPTCHA/verification/login UI)
    const buttons = document.querySelectorAll('button, [role="button"], a');
    for (let i = 0; i < buttons.length; i += 1) {
      const btn = buttons[i];
      if (!isElementVisible(btn)) continue;
      if (pillHost && pillHost.contains(btn)) continue;
      if (inlineHudHost && inlineHudHost.contains(btn)) continue;
      const text = core.cleanupText(btn.innerText || btn.textContent);
      if (!BENIGN_RESUME_REGEX.test(text)) continue;

      const dialog = btn.closest(
        '[role="dialog"], [class*="modal"], [class*="popup"], [class*="dialog"]',
      );
      const contextText = core.cleanupText(dialog?.innerText || dialog?.textContent || '');
      if (contextText && SENSITIVE_TEXT_REGEX.test(contextText)) {
        continue;
      }
      btn.click();
      return;
    }

    // 2. Resume auto-paused live <video> if user did not manually pause recently
    if (Date.now() - lastUserPauseAt < USER_PAUSE_GRACE_MS) return;
    const videos = document.querySelectorAll('video');
    for (let i = 0; i < videos.length; i += 1) {
      const video = videos[i];
      if (video.paused && !video.ended && video.readyState >= 2) {
        if (config.autoMuteVideo) video.muted = true;
        void video.play().catch(() => {});
        break;
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Web Audio Chime & Silent Keep-Alive
  // ---------------------------------------------------------------------------

  function ensureAudioContext() {
    if (audioCtx) return audioCtx;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return null;
    try {
      audioCtx = new AudioCtx();
    } catch {
      return null;
    }
    return audioCtx;
  }

  function unlockAudio() {
    const ctx = ensureAudioContext();
    if (ctx && ctx.state === 'suspended') {
      void ctx
        .resume()
        .then(() => {
          if (audioLocked) {
            audioLocked = false;
            updateAllUI();
          }
          syncSilentKeepAlive();
        })
        .catch(() => {});
    } else if (ctx && ctx.state === 'running') {
      if (audioLocked) {
        audioLocked = false;
        updateAllUI();
      }
      syncSilentKeepAlive();
    }
  }

  function syncSilentKeepAlive() {
    const shouldRun = Boolean(
      config.enabled && config.keepAlive && !contextInvalidated && audioCtx && audioCtx.state === 'running',
    );
    if (!shouldRun) {
      stopSilentKeepAlive();
      return;
    }
    if (keepAliveOsc) return;
    try {
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      gain.gain.value = 0;
      osc.frequency.value = 200;
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      osc.start();
      keepAliveOsc = osc;
      keepAliveGain = gain;
    } catch {
      stopSilentKeepAlive();
    }
  }

  function stopSilentKeepAlive() {
    if (keepAliveOsc) {
      try {
        keepAliveOsc.stop();
        keepAliveOsc.disconnect();
      } catch {
        // Ignore
      }
      keepAliveOsc = null;
    }
    if (keepAliveGain) {
      try {
        keepAliveGain.disconnect();
      } catch {
        // Ignore
      }
      keepAliveGain = null;
    }
  }

  function playChime(type) {
    if (!config.playChime || config.muted || config.volume <= 0) return;
    const ctx = ensureAudioContext();
    if (!ctx) return;
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
      if (ctx.state === 'suspended') return;
    }

    const baseGain = 0.08 * core.clamp(config.volume, 0, 1);
    const notes =
      type === 'gift'
        ? [587.33, 783.99, 987.77]
        : type === 'enter'
          ? [523.25, 659.25]
          : type === 'follow'
            ? [659.25]
            : null;
    if (!notes) return;

    const now = ctx.currentTime;
    notes.forEach((freq, idx) => {
      try {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, now + idx * 0.09);
        gain.gain.setValueAtTime(0.0001, now + idx * 0.09);
        gain.gain.exponentialRampToValueAtTime(baseGain, now + idx * 0.09 + 0.015);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.09 + 0.24);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + idx * 0.09);
        osc.stop(now + idx * 0.09 + 0.28);
      } catch {
        // Ignore
      }
    });
  }

  // ---------------------------------------------------------------------------
  // Voice Loading & TTS Engine (Browser Native + Optional AI Cloud)
  // ---------------------------------------------------------------------------

  function refreshVoices() {
    if (typeof window.speechSynthesis?.getVoices !== 'function') return [];
    const list = window.speechSynthesis.getVoices();
    if (list && list.length) {
      cachedVoices = list;
      updateVoiceSelects();
    }
    return cachedVoices;
  }

  if (window.speechSynthesis) {
    refreshVoices();
    window.speechSynthesis.addEventListener?.('voiceschanged', refreshVoices);
    setTimeout(refreshVoices, 300);
    setTimeout(refreshVoices, 1000);
    setTimeout(refreshVoices, 2500);
  }

  function clearCurrentWatchdog() {
    if (currentWatchdog) {
      clearTimeout(currentWatchdog);
      currentWatchdog = null;
    }
  }

  function stopCurrentPlayback() {
    speakGen += 1;
    clearCurrentWatchdog();
    if (currentAudio) {
      try {
        currentAudio.pause();
        currentAudio.src = '';
      } catch {
        // Ignore
      }
      currentAudio = null;
    }
    try {
      window.speechSynthesis?.cancel();
    } catch {
      // Ignore
    }
    isSpeaking = false;
  }

  function skipCurrentAndNext() {
    stopCurrentPlayback();
    pumpQueue();
  }

  function finishSpeaking(gen) {
    if (gen !== speakGen) return;
    clearCurrentWatchdog();
    currentAudio = null;
    isSpeaking = false;
    setTimeout(pumpQueue, 80);
  }

  function speakWithBrowser(text, gen) {
    if (!window.speechSynthesis || typeof window.SpeechSynthesisUtterance !== 'function') {
      finishSpeaking(gen);
      return;
    }

    const voices = cachedVoices.length ? cachedVoices : refreshVoices();
    const chosen = core.pickBestVoice(voices, config.voiceName);
    const utter = new SpeechSynthesisUtterance(text);
    if (chosen) {
      utter.voice = chosen;
      utter.lang = chosen.lang || 'zh-CN';
    } else {
      utter.lang = 'zh-CN';
    }
    utter.rate = core.clamp(config.rate, 0.7, 1.8);
    utter.volume = core.clamp(config.volume, 0, 1);

    const watchdogMs = Math.max(7000, text.length * 500);
    currentWatchdog = setTimeout(() => {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // Ignore
      }
      finishSpeaking(gen);
    }, watchdogMs);

    utter.onend = () => finishSpeaking(gen);
    utter.onerror = (ev) => {
      const code = ev?.error || '';
      if (code === 'not-allowed') {
        audioLocked = true;
        updateAllUI();
      }
      finishSpeaking(gen);
    };

    try {
      window.speechSynthesis.speak(utter);
    } catch {
      finishSpeaking(gen);
    }
  }

  function speakWithAi(text, gen) {
    const apiKey = String(config.aiApiKey || '').trim();
    if (!apiKey) {
      lastTtsNotice = '未填 AI 语音 Key，已自动切回浏览器语音';
      updateAllUI();
      speakWithBrowser(text, gen);
      return;
    }

    safeSendMessage(
      {
        type: 'SYNTHESIZE_AI_TTS',
        payload: {
          text,
          preset: config.aiPreset,
          apiKey,
          aiBaseUrl: config.aiBaseUrl,
          aiModel: config.aiModel,
          aiVoice: config.aiVoice,
          azureRegion: config.azureRegion,
          azureVoice: config.azureVoice,
          rate: config.rate,
        },
      },
      (resp, errMsg) => {
        if (gen !== speakGen) return;
        if (!resp?.ok || !resp.dataUrl) {
          lastTtsNotice = resp?.error || errMsg || 'AI 语音失败，已回退浏览器语音';
          updateAllUI();
          speakWithBrowser(text, gen);
          return;
        }

        if (lastTtsNotice) {
          lastTtsNotice = '';
          updateAllUI();
        }

        const audio = new Audio(resp.dataUrl);
        audio.volume = core.clamp(config.volume, 0, 1);
        currentAudio = audio;

        const watchdogMs = Math.max(10000, text.length * 600);
        currentWatchdog = setTimeout(() => {
          try {
            audio.pause();
          } catch {
            // Ignore
          }
          finishSpeaking(gen);
        }, watchdogMs);

        audio.addEventListener('ended', () => finishSpeaking(gen), { once: true });
        audio.addEventListener('error', () => speakWithBrowser(text, gen), { once: true });

        audio.play().catch((err) => {
          if (gen !== speakGen) return;
          if (err?.name === 'NotAllowedError') {
            audioLocked = true;
            updateAllUI();
            finishSpeaking(gen);
            return;
          }
          speakWithBrowser(text, gen);
        });
      },
    );
  }

  function pumpQueue() {
    if (isSpeaking || contextInvalidated) return;
    const item = speechQueue.dequeue();
    if (!item) return;

    if (item.type !== 'preview' && (!config.enabled || config.muted)) {
      pumpQueue();
      return;
    }

    isSpeaking = true;
    const gen = ++speakGen;

    if (item.chimeType) {
      playChime(item.chimeType);
    }

    if (config.ttsEngine === 'ai' && String(config.aiApiKey || '').trim()) {
      speakWithAi(item.text, gen);
    } else {
      speakWithBrowser(item.text, gen);
    }
  }

  function enqueueSpeech(type, text, chimeType = null, interrupt = false) {
    const clean = core.cleanupText(text);
    if (!clean) return;
    if (interrupt) {
      stopCurrentPlayback();
      speechQueue.enqueue({ type, text: clean, chimeType });
    } else {
      speechQueue.enqueue({ type, text: clean, chimeType });
    }
    pumpQueue();
  }

  // Keep SpeechSynthesis from staying silently paused on Chrome/macOS
  setInterval(() => {
    try {
      if (window.speechSynthesis?.speaking && window.speechSynthesis?.paused) {
        window.speechSynthesis.resume();
      }
    } catch {
      // Ignore
    }
  }, 4000);

  // ---------------------------------------------------------------------------
  // Event Intake, Enter Batching & Cooldown
  // ---------------------------------------------------------------------------

  function flushEnterBatch() {
    if (enterBatchTimer) {
      clearTimeout(enterBatchTimer);
      enterBatchTimer = null;
    }
    const users = enterBatchUsers.slice();
    enterBatchUsers = [];
    if (!users.length || !config.enabled || config.muted || !config.readEnter) return;

    const text = core.formatBatchEnterText(users, config);
    if (text) {
      enqueueSpeech('enter', text, 'enter', false);
    }
  }

  function recordEvent(evt) {
    if (!evt || contextInvalidated) return;
    sessionCount += 1;

    const entry = {
      ...evt,
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      ts: Date.now(),
      timeLabel: new Date().toLocaleTimeString('zh-CN', {
        hour12: false,
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      }),
    };
    recentEvents.unshift(entry);
    if (recentEvents.length > MAX_RECENT_EVENTS) {
      recentEvents.length = MAX_RECENT_EVENTS;
    }

    updateAllUI();
    safeSendMessage({ type: 'RECORD_EVENT', event: evt });

    if (!config.enabled || config.muted) return;
    if (!core.shouldReadEvent(evt, config)) return;
    if (core.isBlockedEvent(evt, config)) return;

    if (evt.type === 'enter') {
      const now = Date.now();
      const userKey = core.cleanupText(evt.user).toLowerCase();
      const cooldownMs = (Number(config.enterCooldownSec) || 0) * 1000;
      if (cooldownMs > 0 && userKey) {
        const last = enterCooldownMap.get(userKey);
        if (last && now - last < cooldownMs) return;
        enterCooldownMap.set(userKey, now);
        if (enterCooldownMap.size > 600) {
          for (const [k, ts] of enterCooldownMap.entries()) {
            if (now - ts > Math.max(cooldownMs, 60000) * 2) enterCooldownMap.delete(k);
          }
        }
      }

      if (!enterBatchUsers.includes(evt.user)) {
        enterBatchUsers.push(evt.user);
      }
      const batchMs = Number(config.enterBatchWindowMs) || 0;
      if (batchMs <= 0) {
        flushEnterBatch();
      } else if (!enterBatchTimer) {
        enterBatchTimer = setTimeout(flushEnterBatch, batchMs);
      }
      return;
    }

    const text = core.formatSpeechText(evt, config);
    if (text) {
      const chime = evt.type === 'gift' || evt.type === 'follow' ? evt.type : null;
      enqueueSpeech(evt.type, text, chime, false);
    }
  }

  // ---------------------------------------------------------------------------
  // Multi-Strategy Live Chat Capture
  // ---------------------------------------------------------------------------

  function isOwnUiNode(el) {
    if (!el) return false;
    if (pillHost && (el === pillHost || pillHost.contains(el))) return true;
    if (inlineHudHost && (el === inlineHudHost || inlineHudHost.contains(el))) return true;
    return false;
  }

  function findFirstMatching(selectors) {
    for (const sel of selectors) {
      if (!sel) continue;
      try {
        const el = document.querySelector(sel);
        if (el && !isOwnUiNode(el)) return el;
      } catch {
        // Ignore invalid CSS selector
      }
    }
    return null;
  }

  function findChatContainerHeuristic() {
    const candidates = document.querySelectorAll('div, ul, section');
    let bestEl = null;
    let bestScore = 0;
    let bestArea = Infinity;
    const roomTitle = document.title || '';

    for (let i = 0; i < candidates.length; i += 1) {
      const el = candidates[i];
      if (isOwnUiNode(el)) continue;
      const rect = el.getBoundingClientRect();
      if (rect.height < 120 || rect.width < 180 || rect.height > window.innerHeight * 0.98) continue;

      const style = window.getComputedStyle(el);
      const isScrollable =
        style.overflowY === 'auto' ||
        style.overflowY === 'scroll' ||
        el.scrollHeight > el.clientHeight + 12;
      if (!isScrollable) continue;

      // Sample tail children (or grandchildren) to avoid scanning huge pages
      const children = el.children;
      if (!children || children.length < 2) continue;

      let score = 0;
      const start = Math.max(0, children.length - 14);
      for (let j = start; j < children.length; j += 1) {
        const raw = children[j].innerText || children[j].textContent || '';
        if (core.parseLiveLine(raw, roomTitle)) {
          score += 1;
        }
      }

      const area = rect.width * rect.height;
      if (score >= 2 && (score > bestScore || (score === bestScore && area < bestArea))) {
        bestScore = score;
        bestArea = area;
        bestEl = el;
      }
    }

    return bestEl;
  }

  function findChatContainer() {
    const selectors = config.customSelector
      ? [config.customSelector, ...DEFAULT_SELECTORS]
      : DEFAULT_SELECTORS;
    const direct = findFirstMatching(selectors);
    if (direct) return direct;
    return findChatContainerHeuristic();
  }

  function processElementNode(node, skipIfUnchanged = false, depth = 0) {
    if (!node || node.nodeType !== Node.ELEMENT_NODE) return;
    if (isOwnUiNode(node)) return;

    const raw = node.innerText || node.textContent || '';
    const text = core.cleanupText(raw);
    if (!text) return;

    if (skipIfUnchanged) {
      if (lastTextByNode.get(node) === text) return;
    } else if (processedNodes.has(node) && lastTextByNode.get(node) === text) {
      return;
    }

    const evt = core.parseLiveLine(text, document.title || '');
    if (evt) {
      processedNodes.add(node);
      lastTextByNode.set(node, text);
      if (!dedup.isDuplicate(evt)) {
        recordEvent(evt);
      }
      return;
    }

    // If wrapper didn't parse directly, walk children (up to depth 4)
    if (depth < MAX_WALK_DEPTH && node.children?.length) {
      processedNodes.add(node);
      lastTextByNode.set(node, text);
      for (let i = 0; i < node.children.length; i += 1) {
        processElementNode(node.children[i], skipIfUnchanged, depth + 1);
      }
    }
  }

  function scanInitialRows(container) {
    const children = container.children;
    for (let i = 0; i < children.length; i += 1) {
      const child = children[i];
      processedNodes.add(child);
      lastTextByNode.set(child, core.cleanupText(child.innerText || child.textContent || ''));
    }
  }

  function handleMutations(mutations) {
    if (contextInvalidated) return;
    for (const m of mutations) {
      for (let i = 0; i < m.addedNodes.length; i += 1) {
        const added = m.addedNodes[i];
        if (added.nodeType === Node.ELEMENT_NODE) {
          processElementNode(added, false, 0);
        }
      }
    }
  }

  function handleBottomMutations() {
    if (contextInvalidated || !observedBottom) return;
    const raw = observedBottom.innerText || observedBottom.textContent || '';
    const evt = core.parseLiveLine(raw, document.title || '');
    if (evt && !dedup.isDuplicate(evt)) {
      recordEvent(evt);
    }
  }

  function scanTailRows() {
    if (contextInvalidated || !observedContainer || !observedContainer.isConnected) return;
    const children = observedContainer.children;
    if (!children?.length) return;
    const start = Math.max(0, children.length - 6);
    for (let i = start; i < children.length; i += 1) {
      processElementNode(children[i], true, 0);
    }
  }

  function detachObservers() {
    if (observer) {
      observer.disconnect();
      observer = null;
    }
    observedContainer = null;
    if (bottomObserver) {
      bottomObserver.disconnect();
      bottomObserver = null;
    }
    observedBottom = null;
  }

  function rebindObserver(forceRebind = false) {
    if (contextInvalidated) return;

    // Detect SPA room navigation
    if (location.href !== lastRoomUrl) {
      lastRoomUrl = location.href;
      forceRebind = true;
      enterCooldownMap.clear();
      dedup.clear();
    }

    if (forceRebind) {
      detachObservers();
    }

    // 1. Main chatroom list
    const container = findChatContainer();
    if (observedContainer && !observedContainer.isConnected) {
      if (observer) observer.disconnect();
      observer = null;
      observedContainer = null;
    }
    if (container && container !== observedContainer) {
      if (observer) observer.disconnect();
      observedContainer = container;
      scanInitialRows(container);

      observer = new MutationObserver(handleMutations);
      observer.observe(container, { childList: true, subtree: true });
      updateAllUI();
    }

    // 2. Bottom enter-room banner (mutates text in-place)
    const bottom = findFirstMatching(BOTTOM_ENTER_SELECTORS);
    if (observedBottom && !observedBottom.isConnected) {
      if (bottomObserver) bottomObserver.disconnect();
      bottomObserver = null;
      observedBottom = null;
    }
    if (bottom && bottom !== observedBottom) {
      if (bottomObserver) bottomObserver.disconnect();
      observedBottom = bottom;
      bottomObserver = new MutationObserver(handleBottomMutations);
      bottomObserver.observe(bottom, {
        childList: true,
        subtree: true,
        characterData: true,
      });
    }
  }

  function sendHeartbeat() {
    if (contextInvalidated) return;
    safeSendMessage({
      type: 'TAB_HEARTBEAT',
      roomTitle: document.title || '',
      roomUrl: location.href || '',
      containerLocked: Boolean(observedContainer && observedContainer.isConnected),
      pipOpen: Boolean(pipWindow && !pipWindow.closed),
    });
  }

  // ---------------------------------------------------------------------------
  // Interactive Public Chat Area Picker
  // ---------------------------------------------------------------------------

  function generateSelectorForElement(el) {
    if (!el || el.nodeType !== Node.ELEMENT_NODE) return '';

    const dataE2e = el.getAttribute?.('data-e2e');
    if (dataE2e && /^[a-zA-Z0-9_-]+$/.test(dataE2e)) {
      return `[data-e2e="${dataE2e}"]`;
    }

    if (el.id && /^[a-zA-Z][a-zA-Z0-9_-]{1,40}$/.test(el.id) && !/\d{6,}/.test(el.id)) {
      return `#${el.id}`;
    }

    const classes = Array.from(el.classList || []).filter(
      (c) => c && c.length >= 4 && !/^\d+$/.test(c),
    );
    for (const cls of classes) {
      const cleaned = cls.replace(/--[a-zA-Z0-9]{4,}$/, '');
      if (cleaned.length >= 6) {
        const candidate = `[class*="${cleaned.replace(/"/g, '')}"]`;
        try {
          if (document.querySelectorAll(candidate).length <= 3) {
            return candidate;
          }
        } catch {
          // Ignore
        }
      }
    }

    if (classes.length) {
      return `[class*="${classes[0].replace(/"/g, '')}"]`;
    }

    // Short structural fallback
    const parts = [];
    let cur = el;
    let steps = 0;
    while (cur && cur.nodeType === Node.ELEMENT_NODE && steps < 4) {
      let seg = cur.tagName.toLowerCase();
      if (cur.parentElement) {
        const siblings = Array.from(cur.parentElement.children).filter(
          (s) => s.tagName === cur.tagName,
        );
        if (siblings.length > 1) {
          seg += `:nth-of-type(${siblings.indexOf(cur) + 1})`;
        }
      }
      parts.unshift(seg);
      if (cur.id) {
        parts[0] = `#${cur.id}`;
        break;
      }
      cur = cur.parentElement;
      steps += 1;
    }
    return parts.join(' > ');
  }

  function findBestPickerContainer(target) {
    let cur = target;
    for (let i = 0; i < 4 && cur && cur !== document.body; i += 1) {
      const style = window.getComputedStyle(cur);
      const rect = cur.getBoundingClientRect();
      if (
        (style.overflowY === 'auto' || style.overflowY === 'scroll') &&
        rect.height >= 80 &&
        cur.children.length >= 2
      ) {
        return cur;
      }
      cur = cur.parentElement;
    }
    return target;
  }

  function showToast(text, color = '#10B981') {
    const toast = document.createElement('div');
    toast.textContent = text;
    Object.assign(toast.style, {
      position: 'fixed',
      top: '20px',
      left: '50%',
      transform: 'translateX(-50%)',
      zIndex: '2147483647',
      background: 'rgba(15, 17, 21, 0.94)',
      color: '#F8FAFC',
      border: `1px solid ${color}`,
      borderRadius: '999px',
      padding: '8px 18px',
      fontSize: '13px',
      fontWeight: '600',
      fontFamily: '-apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif',
      boxShadow: '0 10px 28px rgba(0,0,0,0.45)',
    });
    document.documentElement.appendChild(toast);
    setTimeout(() => toast.remove(), 2600);
  }

  function startPicker() {
    if (pickerActive) return;
    pickerActive = true;

    const highlight = document.createElement('div');
    Object.assign(highlight.style, {
      position: 'fixed',
      pointerEvents: 'none',
      zIndex: '2147483646',
      border: '2px dashed #F43F5E',
      background: 'rgba(244, 63, 94, 0.14)',
      borderRadius: '8px',
      transition: 'all 0.06s ease-out',
      display: 'none',
    });

    const banner = document.createElement('div');
    Object.assign(banner.style, {
      position: 'fixed',
      top: '16px',
      left: '50%',
      transform: 'translateX(-50%)',
      zIndex: '2147483647',
      background: '#0F1115',
      color: '#F8FAFC',
      border: '1px solid rgba(244, 63, 94, 0.7)',
      borderRadius: '10px',
      padding: '10px 16px',
      fontSize: '13px',
      fontFamily: '-apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif',
      boxShadow: '0 12px 32px rgba(0,0,0,0.5)',
      display: 'flex',
      alignItems: 'center',
      gap: '12px',
    });
    const bannerText = document.createElement('span');
    bannerText.textContent = '请移动鼠标到直播间公屏弹幕区域并单击锁定（按 Esc 取消）';
    const cancelBtn = document.createElement('button');
    cancelBtn.textContent = '取消';
    Object.assign(cancelBtn.style, {
      background: '#1E222B',
      color: '#F8FAFC',
      border: '1px solid rgba(255,255,255,0.16)',
      borderRadius: '6px',
      padding: '4px 10px',
      cursor: 'pointer',
      fontSize: '12px',
    });
    banner.append(bannerText, cancelBtn);

    document.documentElement.append(highlight, banner);

    let currentTarget = null;

    function onMove(e) {
      const target = e.target;
      if (!target || banner.contains(target) || isOwnUiNode(target)) return;
      const picked = findBestPickerContainer(target);
      currentTarget = picked;
      const rect = picked.getBoundingClientRect();
      highlight.style.display = 'block';
      highlight.style.top = `${rect.top}px`;
      highlight.style.left = `${rect.left}px`;
      highlight.style.width = `${rect.width}px`;
      highlight.style.height = `${rect.height}px`;
    }

    function onClick(e) {
      if (banner.contains(e.target)) return;
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();

      const chosen = currentTarget || findBestPickerContainer(e.target);
      if (chosen && !isOwnUiNode(chosen)) {
        const selector = generateSelectorForElement(chosen);
        if (selector) {
          saveConfigPatch({ customSelector: selector });
          // Immediately bind the exact chosen DOM element as fallback even if selector is broad
          if (observer) observer.disconnect();
          observedContainer = chosen;
          scanInitialRows(chosen);
          observer = new MutationObserver(handleMutations);
          observer.observe(chosen, { childList: true, subtree: true });
          sendHeartbeat();
          updateAllUI();
          showToast('已锁定公屏区域！新消息将立即播报', '#10B981');
        }
      }
      cleanup();
    }

    function onKey(e) {
      if (e.key === 'Escape') {
        cleanup();
        showToast('已取消点选公屏', '#94A3B8');
      }
    }

    function cleanup() {
      pickerActive = false;
      pickerCleanup = null;
      document.removeEventListener('mousemove', onMove, true);
      document.removeEventListener('click', onClick, true);
      document.removeEventListener('keydown', onKey, true);
      highlight.remove();
      banner.remove();
    }

    cancelBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      cleanup();
    });

    pickerCleanup = cleanup;
    document.addEventListener('mousemove', onMove, true);
    document.addEventListener('click', onClick, true);
    document.addEventListener('keydown', onKey, true);
  }

  // ---------------------------------------------------------------------------
  // Shared HUD Styles & Renderer (Document PiP + In-Page Fallback)
  // ---------------------------------------------------------------------------

  const HUD_STYLES = `
    * { box-sizing: border-box; margin: 0; padding: 0; }
    html, body {
      height: 100%;
      background: #0f1115;
      color: #f3f4f6;
      font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif;
      font-size: 12px;
      overflow: hidden;
    }
    .hud {
      display: flex;
      flex-direction: column;
      height: 100%;
      background: #0f1115;
      color: #f3f4f6;
    }
    .hud-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 6px;
      padding: 8px 10px;
      background: #161920;
      border-bottom: 1px solid rgba(255,255,255,0.08);
      flex-shrink: 0;
    }
    .hud-title {
      display: flex;
      align-items: center;
      gap: 6px;
      font-weight: 600;
      font-size: 12px;
      min-width: 0;
    }
    .hud-title-text {
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .dot {
      width: 8px;
      height: 8px;
      border-radius: 50%;
      background: #f59e0b;
      flex-shrink: 0;
    }
    .dot.locked { background: #10b981; }
    .dot.paused { background: #64748b; }
    .dot.error { background: #f43f5e; }
    .head-btns { display: flex; gap: 4px; flex-shrink: 0; }
    .icon-btn {
      border: 1px solid rgba(255,255,255,0.12);
      background: #1e222b;
      color: #f3f4f6;
      border-radius: 6px;
      padding: 4px 7px;
      font-size: 11px;
      cursor: pointer;
    }
    .icon-btn:hover { background: #29303d; }
    .icon-btn.active {
      background: rgba(16,185,129,0.2);
      border-color: rgba(16,185,129,0.55);
      color: #6ee7b7;
    }
    .icon-btn.danger {
      background: rgba(244,63,94,0.2);
      border-color: rgba(244,63,94,0.55);
      color: #fda4af;
    }
    .chips {
      display: flex;
      flex-wrap: wrap;
      gap: 5px;
      padding: 7px 10px;
      background: #13161c;
      border-bottom: 1px solid rgba(255,255,255,0.06);
      flex-shrink: 0;
    }
    .chip {
      border: 1px solid rgba(255,255,255,0.1);
      background: #1b1f27;
      color: #94a3b8;
      border-radius: 999px;
      padding: 3px 8px;
      font-size: 11px;
      cursor: pointer;
    }
    .chip.on {
      background: rgba(244,63,94,0.18);
      border-color: rgba(244,63,94,0.5);
      color: #ffe4e6;
    }
    .banner {
      padding: 7px 10px;
      font-size: 11px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 6px;
      flex-shrink: 0;
      border-bottom: 1px solid rgba(255,255,255,0.06);
    }
    .banner.warn { background: rgba(245,158,11,0.15); color: #fde68a; }
    .banner.info { background: rgba(56,189,248,0.12); color: #bae6fd; }
    .banner button {
      background: rgba(255,255,255,0.12);
      border: none;
      color: inherit;
      border-radius: 5px;
      padding: 3px 7px;
      font-size: 11px;
      cursor: pointer;
      white-space: nowrap;
    }
    .feed {
      flex: 1;
      overflow-y: auto;
      padding: 8px 10px;
      display: flex;
      flex-direction: column;
      gap: 6px;
    }
    .feed-empty {
      margin: auto;
      text-align: center;
      color: #64748b;
      line-height: 1.6;
      padding: 18px;
    }
    .item {
      display: flex;
      gap: 6px;
      align-items: flex-start;
      padding: 6px 8px;
      border-radius: 8px;
      background: #161920;
      border: 1px solid rgba(255,255,255,0.05);
      cursor: pointer;
      line-height: 1.4;
    }
    .item:hover { background: #1e222b; }
    .badge {
      font-size: 10px;
      padding: 1px 5px;
      border-radius: 4px;
      flex-shrink: 0;
      margin-top: 1px;
      font-weight: 600;
    }
    .badge.enter { background: rgba(16,185,129,0.2); color: #6ee7b7; }
    .badge.chat { background: rgba(56,189,248,0.2); color: #7dd3fc; }
    .badge.gift { background: rgba(244,63,94,0.24); color: #fda4af; }
    .badge.follow { background: rgba(167,139,250,0.22); color: #ddd6fe; }
    .badge.like { background: rgba(148,163,184,0.2); color: #cbd5e1; }
    .item-body { min-width: 0; flex: 1; word-break: break-word; }
    .item-user { font-weight: 600; color: #f8fafc; margin-right: 4px; }
    .item-text { color: #cbd5e1; }
    .item-time { font-size: 10px; color: #64748b; flex-shrink: 0; }
    .hud-foot {
      padding: 8px 10px;
      background: #161920;
      border-top: 1px solid rgba(255,255,255,0.08);
      display: flex;
      flex-direction: column;
      gap: 6px;
      flex-shrink: 0;
    }
    .row {
      display: flex;
      align-items: center;
      gap: 6px;
    }
    select {
      flex: 1;
      min-width: 0;
      background: #1e222b;
      color: #f3f4f6;
      border: 1px solid rgba(255,255,255,0.12);
      border-radius: 6px;
      padding: 4px 6px;
      font-size: 11px;
    }
    .slider-wrap {
      flex: 1;
      display: flex;
      align-items: center;
      gap: 4px;
      font-size: 10px;
      color: #94a3b8;
    }
    .slider-wrap input[type="range"] {
      flex: 1;
      accent-color: #f43f5e;
      min-width: 40px;
    }
    .tip {
      font-size: 10px;
      color: #94a3b8;
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 6px;
    }
    .tip button {
      background: none;
      border: none;
      color: #64748b;
      cursor: pointer;
      font-size: 11px;
    }
  `;

  function el(doc, tag, className, text) {
    const node = doc.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function buildHudDom(rootDoc, mountParent, isPip) {
    const wrap = el(rootDoc, 'div', 'hud');

    // Header
    const head = el(rootDoc, 'div', 'hud-head');
    const title = el(rootDoc, 'div', 'hud-title');
    const dot = el(rootDoc, 'span', 'dot');
    const titleText = el(rootDoc, 'span', 'hud-title-text', '等待公屏…');
    title.append(dot, titleText);

    const headBtns = el(rootDoc, 'div', 'head-btns');
    const btnToggle = el(rootDoc, 'button', 'icon-btn active', '播报中');
    const btnMute = el(rootDoc, 'button', 'icon-btn', '🔊');
    btnMute.title = '静音 / 取消静音';
    const btnSkip = el(rootDoc, 'button', 'icon-btn', '跳过');
    btnSkip.title = '跳过当前正在读的消息';
    headBtns.append(btnToggle, btnMute, btnSkip);
    if (!isPip) {
      const btnClose = el(rootDoc, 'button', 'icon-btn', '×');
      btnClose.title = '关闭小窗';
      btnClose.addEventListener('click', () => closeInlineHud());
      headBtns.append(btnClose);
    }
    head.append(title, headBtns);

    // Filter chips
    const chipsBar = el(rootDoc, 'div', 'chips');
    const chipDefs = [
      { key: 'readEnter', label: '进房' },
      { key: 'readChat', label: '弹幕' },
      { key: 'readGift', label: '礼物' },
      { key: 'readFollow', label: '关注' },
      { key: 'playChime', label: '提示音' },
      { key: 'autoMuteVideo', label: '静音画面' },
    ];
    const chipButtons = {};
    for (const def of chipDefs) {
      const btn = el(rootDoc, 'button', 'chip', def.label);
      btn.addEventListener('click', () => {
        unlockAudio();
        saveConfigPatch({ [def.key]: !config[def.key] });
      });
      chipButtons[def.key] = btn;
      chipsBar.append(btn);
    }

    // Conditional banners
    const audioBanner = el(rootDoc, 'div', 'banner warn');
    audioBanner.style.display = 'none';
    const audioBannerText = el(rootDoc, 'span', '', '🔊 浏览器拦截了自动发声，点此激活语音');
    const audioBannerBtn = el(rootDoc, 'button', '', '激活');
    audioBanner.append(audioBannerText, audioBannerBtn);
    audioBanner.addEventListener('click', () => {
      unlockAudio();
      audioLocked = false;
      enqueueSpeech('preview', '语音已激活', 'enter', true);
      updateAllUI();
    });

    const lockBanner = el(rootDoc, 'div', 'banner info');
    lockBanner.style.display = 'none';
    const lockBannerText = el(rootDoc, 'span', '', '未自动识别公屏区域，请手动点选');
    const lockBannerBtn = el(rootDoc, 'button', '', '🎯 去点选');
    lockBannerBtn.addEventListener('click', () => {
      if (isPip) {
        try {
          window.focus();
        } catch {
          // Ignore
        }
      }
      startPicker();
    });
    lockBanner.append(lockBannerText, lockBannerBtn);

    const noticeBanner = el(rootDoc, 'div', 'banner warn');
    noticeBanner.style.display = 'none';
    const noticeText = el(rootDoc, 'span', '');
    const noticeClose = el(rootDoc, 'button', '', '×');
    noticeClose.addEventListener('click', () => {
      lastTtsNotice = '';
      updateAllUI();
    });
    noticeBanner.append(noticeText, noticeClose);

    // Feed
    const feed = el(rootDoc, 'div', 'feed');

    // Footer voice bar
    const foot = el(rootDoc, 'div', 'hud-foot');
    const voiceRow = el(rootDoc, 'div', 'row');
    const voiceSelect = el(rootDoc, 'select');
    voiceSelect.addEventListener('change', () => {
      unlockAudio();
      saveConfigPatch({ voiceName: voiceSelect.value });
    });
    const btnTest = el(rootDoc, 'button', 'icon-btn', '试听');
    btnTest.addEventListener('click', () => {
      unlockAudio();
      enqueueSpeech('preview', '你好呀，欢迎来到我的直播间！', 'enter', true);
    });
    const btnPick = el(rootDoc, 'button', 'icon-btn', '🎯');
    btnPick.title = '回到直播间手动点选公屏';
    btnPick.addEventListener('click', () => {
      if (isPip) {
        try {
          window.focus();
        } catch {
          // Ignore
        }
      }
      startPicker();
    });
    voiceRow.append(voiceSelect, btnTest, btnPick);

    const sliderRow = el(rootDoc, 'div', 'row');
    const rateWrap = el(rootDoc, 'label', 'slider-wrap');
    const rateLabel = el(rootDoc, 'span', '', '语速');
    const rateInput = el(rootDoc, 'input');
    rateInput.type = 'range';
    rateInput.min = '0.7';
    rateInput.max = '1.8';
    rateInput.step = '0.02';
    rateInput.addEventListener('input', () => {
      saveConfigPatch({ rate: Number(rateInput.value) });
    });
    rateWrap.append(rateLabel, rateInput);

    const volWrap = el(rootDoc, 'label', 'slider-wrap');
    const volLabel = el(rootDoc, 'span', '', '音量');
    const volInput = el(rootDoc, 'input');
    volInput.type = 'range';
    volInput.min = '0';
    volInput.max = '1';
    volInput.step = '0.05';
    volInput.addEventListener('input', () => {
      saveConfigPatch({ volume: Number(volInput.value) });
    });
    volWrap.append(volLabel, volInput);
    sliderRow.append(rateWrap, volWrap);

    const tipRow = el(rootDoc, 'div', 'tip');
    tipRow.style.display = 'none';
    const tipText = el(rootDoc, 'span', '', '💡 用 Edge 打开可免费享微软晓晓/云希自然音');
    const tipClose = el(rootDoc, 'button', '', '×');
    tipClose.addEventListener('click', () => {
      tipDismissed = true;
      updateAllUI();
    });
    tipRow.append(tipText, tipClose);

    foot.append(voiceRow, sliderRow, tipRow);

    btnToggle.addEventListener('click', () => {
      unlockAudio();
      saveConfigPatch({ enabled: !config.enabled });
    });
    btnMute.addEventListener('click', () => {
      unlockAudio();
      saveConfigPatch({ muted: !config.muted });
    });
    btnSkip.addEventListener('click', () => skipCurrentAndNext());

    wrap.append(head, chipsBar, audioBanner, lockBanner, noticeBanner, feed, foot);
    mountParent.append(wrap);

    return {
      dot,
      titleText,
      btnToggle,
      btnMute,
      chipButtons,
      audioBanner,
      lockBanner,
      noticeBanner,
      noticeText,
      feed,
      voiceSelect,
      rateInput,
      volInput,
      tipRow,
      rootDoc,
    };
  }

  function updateVoiceSelects() {
    if (!activeHud?.refs?.voiceSelect) return;
    const sel = activeHud.refs.voiceSelect;
    const doc = activeHud.refs.rootDoc;
    const { voices: ranked } = core.rankBrowserVoices(cachedVoices);
    sel.textContent = '';

    const autoOpt = doc.createElement('option');
    autoOpt.value = '';
    autoOpt.textContent = '自动优选最佳中文发音人';
    sel.append(autoOpt);

    const displayList = ranked.filter((v) => v.isChinese);
    const list = displayList.length ? displayList : ranked.slice(0, 20);
    for (const entry of list) {
      const opt = doc.createElement('option');
      opt.value = entry.name;
      opt.textContent = entry.label;
      sel.append(opt);
    }
    sel.value = config.voiceName || '';
  }

  function renderFeed(refs) {
    const doc = refs.rootDoc;
    const feed = refs.feed;
    feed.textContent = '';

    if (!recentEvents.length) {
      const empty = el(
        doc,
        'div',
        'feed-empty',
        observedContainer
          ? '已锁定公屏，等待新观众进房或发弹幕…\n（点击任意消息可重读）'
          : '正在寻找抖音公屏区域…\n也可点击底部 🎯 手动点选',
      );
      feed.append(empty);
      return;
    }

    const typeLabels = {
      enter: '进房',
      chat: '弹幕',
      gift: '礼物',
      follow: '关注',
      like: '赞',
    };

    for (const item of recentEvents) {
      const row = el(doc, 'div', 'item');
      row.title = '点击立即重读此条消息';
      row.addEventListener('click', () => {
        unlockAudio();
        const text = core.formatSpeechText(item, { ...config, blockedUsers: '', blockedKeywords: '' });
        if (text) enqueueSpeech('preview', text, null, true);
      });

      const badge = el(doc, 'span', `badge ${item.type}`, typeLabels[item.type] || '消息');
      const body = el(doc, 'div', 'item-body');
      body.append(
        el(doc, 'span', 'item-user', item.user || '观众'),
        el(doc, 'span', 'item-text', item.content || ''),
      );
      const time = el(doc, 'span', 'item-time', item.timeLabel || '');

      row.append(badge, body, time);
      feed.append(row);
    }
  }

  function openInlineHud() {
    if (inlineHudHost && inlineHudHost.isConnected) return;
    const host = document.createElement('div');
    host.id = 'douyin-companion-inline-hud';
    Object.assign(host.style, {
      position: 'fixed',
      right: '16px',
      bottom: '64px',
      width: '320px',
      height: '420px',
      zIndex: '2147483641',
      borderRadius: '12px',
      overflow: 'hidden',
      boxShadow: '0 18px 44px rgba(0,0,0,0.55)',
      border: '1px solid rgba(255,255,255,0.14)',
    });

    const shadow = host.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = HUD_STYLES;
    shadow.append(style);

    const refs = buildHudDom(document, shadow, false);
    document.documentElement.append(host);
    inlineHudHost = host;
    activeHud = { doc: document, isPip: false, refs };

    updateVoiceSelects();
    updateAllUI();
  }

  function closeInlineHud() {
    if (inlineHudHost) {
      inlineHudHost.remove();
      inlineHudHost = null;
    }
    if (activeHud && !activeHud.isPip) {
      activeHud = null;
    }
  }

  // Must be called synchronously inside user click handler to keep transient activation
  function openFloatingHudFromClick() {
    unlockAudio();
    if (pipWindow && !pipWindow.closed) {
      try {
        pipWindow.focus();
      } catch {
        // Ignore
      }
      return;
    }

    if (window.documentPictureInPicture && typeof window.documentPictureInPicture.requestWindow === 'function') {
      try {
        const promise = window.documentPictureInPicture.requestWindow({
          width: 340,
          height: 460,
        });
        promise
          .then((win) => {
            closeInlineHud();
            pipWindow = win;
            const pDoc = win.document;
            pDoc.title = '抖音直播悬浮小窗';
            const style = pDoc.createElement('style');
            style.textContent = HUD_STYLES;
            pDoc.head.append(style);
            const refs = buildHudDom(pDoc, pDoc.body, true);
            activeHud = { doc: pDoc, isPip: true, refs };
            win.addEventListener('pagehide', () => {
              pipWindow = null;
              if (activeHud?.isPip) activeHud = null;
              sendHeartbeat();
            });
            updateVoiceSelects();
            updateAllUI();
            sendHeartbeat();
          })
          .catch(() => {
            openInlineHud();
          });
        return;
      } catch {
        // Fall through to inline HUD
      }
    }

    openInlineHud();
  }

  // ---------------------------------------------------------------------------
  // Bottom-Right Shadow DOM Control Pill
  // ---------------------------------------------------------------------------

  const PILL_STYLES = `
    * { box-sizing: border-box; margin: 0; padding: 0; }
    .pill {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 6px 8px 6px 11px;
      border-radius: 999px;
      border: 1px solid rgba(255,255,255,0.16);
      background: rgba(15, 17, 21, 0.9);
      color: #f8fafc;
      font-size: 12px;
      font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif;
      backdrop-filter: blur(12px);
      box-shadow: 0 8px 24px rgba(0,0,0,0.4);
      user-select: none;
      cursor: grab;
    }
    .pill:active { cursor: grabbing; }
    .pill.collapsed {
      padding: 8px;
      gap: 0;
    }
    .dot {
      width: 8px;
      height: 8px;
      border-radius: 50%;
      background: #f59e0b;
      flex-shrink: 0;
    }
    .dot.locked { background: #10b981; }
    .dot.paused { background: #64748b; }
    .dot.error { background: #f43f5e; }
    .label {
      font-size: 11px;
      white-space: nowrap;
      margin-right: 2px;
    }
    .pbtn {
      border: 1px solid rgba(255,255,255,0.12);
      background: rgba(30,34,43,0.95);
      color: #f8fafc;
      border-radius: 999px;
      padding: 3px 8px;
      font-size: 11px;
      cursor: pointer;
      white-space: nowrap;
    }
    .pbtn:hover { background: #2c3342; }
    .pbtn.accent {
      background: #f43f5e;
      border-color: #f43f5e;
      color: #fff;
      font-weight: 500;
    }
    .pbtn.warn {
      background: rgba(245,158,11,0.22);
      border-color: rgba(245,158,11,0.6);
      color: #fde68a;
    }
    .collapsed .hide-when-collapsed { display: none; }
  `;

  function ensurePill() {
    if (pillHost && pillHost.isConnected) return;
    if (!document.body) return;

    const host = document.createElement('div');
    host.id = 'douyin-companion-pill-host';
    Object.assign(host.style, {
      position: 'fixed',
      right: '16px',
      bottom: '16px',
      zIndex: '2147483640',
    });

    const shadow = host.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = PILL_STYLES;

    const wrap = el(document, 'div', 'pill');
    const dot = el(document, 'span', 'dot');
    const label = el(document, 'span', 'label hide-when-collapsed', '寻找公屏…');

    const btnActivate = el(document, 'button', 'pbtn warn hide-when-collapsed', '点此激活语音');
    btnActivate.style.display = 'none';
    btnActivate.addEventListener('click', (e) => {
      e.stopPropagation();
      unlockAudio();
      audioLocked = false;
      enqueueSpeech('preview', '语音播报已激活', 'enter', true);
      updateAllUI();
    });

    const btnPip = el(document, 'button', 'pbtn accent hide-when-collapsed', '📌 悬浮小窗');
    btnPip.addEventListener('click', (e) => {
      e.stopPropagation();
      openFloatingHudFromClick();
    });

    const btnMute = el(document, 'button', 'pbtn hide-when-collapsed', '🔊');
    btnMute.title = '静音 / 恢复声音';
    btnMute.addEventListener('click', (e) => {
      e.stopPropagation();
      unlockAudio();
      saveConfigPatch({ muted: !config.muted });
    });

    const btnPick = el(document, 'button', 'pbtn hide-when-collapsed', '🎯');
    btnPick.title = '手动点选公屏弹幕区域';
    btnPick.addEventListener('click', (e) => {
      e.stopPropagation();
      startPicker();
    });

    const btnCollapse = el(document, 'button', 'pbtn hide-when-collapsed', '—');
    btnCollapse.title = '收起为小圆点';
    btnCollapse.addEventListener('click', (e) => {
      e.stopPropagation();
      pillCollapsed = true;
      updateAllUI();
    });

    // Click collapsed dot to expand
    wrap.addEventListener('click', () => {
      if (pillCollapsed) {
        pillCollapsed = false;
        updateAllUI();
      }
    });

    // Drag support
    let dragging = false;
    let moved = false;
    let startX = 0;
    let startY = 0;
    let origRight = 16;
    let origBottom = 16;

    wrap.addEventListener('pointerdown', (e) => {
      if (e.target.closest('button')) return;
      dragging = true;
      moved = false;
      startX = e.clientX;
      startY = e.clientY;
      const rect = host.getBoundingClientRect();
      origRight = window.innerWidth - rect.right;
      origBottom = window.innerHeight - rect.bottom;
      wrap.setPointerCapture?.(e.pointerId);
    });

    wrap.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      const dx = e.clientX - startX;
      const dy = e.clientY - startY;
      if (Math.abs(dx) > 4 || Math.abs(dy) > 4) moved = true;
      if (!moved) return;
      host.style.right = `${core.clamp(origRight - dx, 8, window.innerWidth - 60)}px`;
      host.style.bottom = `${core.clamp(origBottom - dy, 8, window.innerHeight - 40)}px`;
    });

    wrap.addEventListener('pointerup', () => {
      dragging = false;
    });

    wrap.append(dot, label, btnActivate, btnPip, btnMute, btnPick, btnCollapse);
    shadow.append(style, wrap);
    document.body.append(host);

    pillHost = host;
    pillShadow = shadow;
    pillRefs = { wrap, dot, label, btnActivate, btnMute, btnPip, btnPick };
  }

  function updateAllUI() {
    ensurePill();
    const locked = Boolean(observedContainer && observedContainer.isConnected);
    const { hasNaturalVoice } = core.rankBrowserVoices(cachedVoices);
    const isEdge = /Edg\//.test(navigator.userAgent);

    if (pillRefs) {
      pillRefs.wrap.classList.toggle('collapsed', pillCollapsed);
      pillRefs.dot.classList.remove('locked', 'paused', 'error');
      if (contextInvalidated) {
        pillRefs.dot.classList.add('error');
        pillRefs.label.textContent = '插件已更新，请刷新';
      } else if (!config.enabled) {
        pillRefs.dot.classList.add('paused');
        pillRefs.label.textContent = '已暂停';
      } else if (locked) {
        pillRefs.dot.classList.add('locked');
        pillRefs.label.textContent = sessionCount > 0 ? `监听中 · ${sessionCount}` : '监听中';
      } else {
        pillRefs.label.textContent = '寻找公屏…';
      }
      pillRefs.btnMute.textContent = config.muted ? '🔇' : '🔊';
      pillRefs.btnActivate.style.display =
        audioLocked && config.enabled && !config.muted && !contextInvalidated ? 'inline-block' : 'none';
    }

    if (activeHud?.refs) {
      const r = activeHud.refs;
      r.dot.classList.remove('locked', 'paused', 'error');
      if (contextInvalidated) {
        r.dot.classList.add('error');
        r.titleText.textContent = '插件已更新，请刷新直播间';
      } else if (!config.enabled) {
        r.dot.classList.add('paused');
        r.titleText.textContent = '播报已暂停';
      } else if (locked) {
        r.dot.classList.add('locked');
        r.titleText.textContent = `已锁定公屏 · ${sessionCount} 条`;
      } else {
        r.titleText.textContent = '寻找公屏中…';
      }

      r.btnToggle.textContent = config.enabled ? '播报中' : '已暂停';
      r.btnToggle.classList.toggle('active', Boolean(config.enabled));
      r.btnToggle.classList.toggle('danger', !config.enabled);
      r.btnMute.textContent = config.muted ? '🔇' : '🔊';

      for (const [k, btn] of Object.entries(r.chipButtons)) {
        btn.classList.toggle('on', Boolean(config[k]));
      }

      r.audioBanner.style.display =
        audioLocked && config.enabled && !config.muted ? 'flex' : 'none';
      r.lockBanner.style.display = !locked && !contextInvalidated ? 'flex' : 'none';
      if (lastTtsNotice) {
        r.noticeText.textContent = lastTtsNotice;
        r.noticeBanner.style.display = 'flex';
      } else {
        r.noticeBanner.style.display = 'none';
      }

      r.rateInput.value = String(config.rate);
      r.volInput.value = String(config.volume);
      if (r.voiceSelect.value !== (config.voiceName || '')) {
        r.voiceSelect.value = config.voiceName || '';
      }

      r.tipRow.style.display =
        !tipDismissed && !isEdge && !hasNaturalVoice && config.ttsEngine === 'browser'
          ? 'flex'
          : 'none';

      renderFeed(r);
    }
  }

  // ---------------------------------------------------------------------------
  // Runtime Message Listener (from Popup / Background)
  // ---------------------------------------------------------------------------

  if (chrome?.runtime?.onMessage) {
    chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
      if (!message || typeof message !== 'object') return false;
      if (message.type === 'START_PICKER') {
        startPicker();
        sendResponse({ ok: true });
        return false;
      }
      if (message.type === 'OPEN_PIP') {
        if (pipWindow && !pipWindow.closed) {
          try {
            pipWindow.focus();
          } catch {
            // Ignore
          }
          sendResponse({ ok: true, mode: 'pip' });
          return false;
        }
        // Relayed calls lack transient activation for Document PiP; open inline HUD smoothly
        openInlineHud();
        sendResponse({
          ok: true,
          mode: 'inline',
          note: '已打开页内小窗；点击直播间右下角「📌 悬浮小窗」可独立置顶浮在其他软件上',
        });
        return false;
      }
      if (message.type === 'TEST_SPEAK') {
        unlockAudio();
        const sample = message.text || '你好呀，欢迎来到我的直播间！语音播报测试正常。';
        enqueueSpeech('preview', sample, 'enter', true);
        sendResponse({ ok: true });
        return false;
      }
      if (message.type === 'SKIP_SPEAK') {
        skipCurrentAndNext();
        sendResponse({ ok: true });
        return false;
      }
      return false;
    });
  }

  // ---------------------------------------------------------------------------
  // Boot
  // ---------------------------------------------------------------------------

  loadSettings();
  ensurePill();
  updateAllUI();
  rebindObserver(false);
  sendHeartbeat();
  syncKeepAlive();

  setInterval(() => scanTailRows(), 1500);
  setInterval(() => rebindObserver(false), 3000);
  setInterval(() => sendHeartbeat(), 10000);
  setInterval(() => {
    applyAutoMuteVideo();
    checkAndResumeIdlePause();
  }, 15000);
})();
