(() => {
  const DEFAULT_SELECTORS = [
    '[class*="webcast-chatroom___items"]',
    '[class*="webcast-chatroom___list"]',
    '[data-e2e="chat-list"]',
    '[class*="chat-list"]',
    '[class*="chatroom"] [class*="items"]',
  ];

  const BOTTOM_ENTER_SELECTORS = [
    '[class*="webcast-chatroom___bottom-message"]',
    '[class*="bottom-message"]',
  ];

  const BENIGN_RESUME_REGEX = /^(继续观看|继续播放|点击继续观看|点击播放)$/;
  const SENSITIVE_TEXT_REGEX = /(验证|滑块|登录|验证码|安全)/;
  const USER_PAUSE_GRACE_MS = 5 * 60 * 1000;

  const processedNodes = new WeakSet();
  const fingerprintCache = new Map();
  const FINGERPRINT_TTL_MS = 4000;

  let observer = null;
  let observedContainer = null;
  let bottomObserver = null;
  let observedBottom = null;
  let customSelector = '';
  let pillEl = null;
  let isEnabled = true;
  let keepAlive = true;
  let contextInvalidated = false;

  // Keep-alive handles
  let wakeLockSentinel = null;
  let webLockRelease = null;
  let webLockActive = false;
  let lastUserPauseAt = 0;

  function loadSettings() {
    if (!chrome?.storage?.local) return;
    try {
      chrome.storage.local.get(['customSelector', 'enabled', 'keepAlive'], (res) => {
        if (chrome.runtime?.lastError) return;
        customSelector = typeof res.customSelector === 'string' ? res.customSelector.trim() : '';
        isEnabled = res.enabled !== undefined ? Boolean(res.enabled) : true;
        keepAlive = res.keepAlive !== undefined ? Boolean(res.keepAlive) : true;
        rebindObserver();
        syncKeepAlive();
      });
    } catch {
      markInvalidated();
    }
  }

  if (chrome?.storage?.onChanged) {
    try {
      chrome.storage.onChanged.addListener((changes) => {
        if (changes.customSelector) {
          customSelector = String(changes.customSelector.newValue || '').trim();
          rebindObserver();
        }
        if (changes.enabled) {
          isEnabled = Boolean(changes.enabled.newValue);
          updatePill(isEnabled ? 'pending' : 'paused');
          syncKeepAlive();
        }
        if (changes.keepAlive) {
          keepAlive = Boolean(changes.keepAlive.newValue);
          syncKeepAlive();
        }
      });
    } catch {
      markInvalidated();
    }
  }

  // Respect explicit user pause clicks on video / player controls
  document.addEventListener(
    'click',
    (e) => {
      const target = e.target;
      if (!target || typeof target.closest !== 'function') return;
      if (target.closest('video, [class*="pause"], [aria-label*="暂停"], [title*="暂停"]')) {
        lastUserPauseAt = Date.now();
      }
    },
    true,
  );

  function markInvalidated() {
    contextInvalidated = true;
    releaseKeepAlive();
    updatePill('invalidated');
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
      }
    }
  }

  async function acquireWakeLock() {
    if (!isEnabled || !keepAlive || contextInvalidated) return;
    if (document.visibilityState !== 'visible') return;
    if (wakeLockSentinel) return;
    try {
      if (!navigator.wakeLock?.request) return;
      const sentinel = await navigator.wakeLock.request('screen');
      wakeLockSentinel = sentinel;
      sentinel.addEventListener('release', () => {
        if (wakeLockSentinel === sentinel) wakeLockSentinel = null;
      });
    } catch {
      // Ignore if wake lock is unsupported or denied
    }
  }

  function acquireWebLock() {
    if (!isEnabled || !keepAlive || contextInvalidated) return;
    if (webLockActive || !navigator.locks?.request) return;
    webLockActive = true;
    navigator.locks
      .request('douyin-companion-keepalive', () => {
        return new Promise((resolve) => {
          webLockRelease = resolve;
          if (!isEnabled || !keepAlive || contextInvalidated) {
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
    if (isEnabled && keepAlive && !contextInvalidated) {
      void acquireWakeLock();
      acquireWebLock();
    } else {
      releaseKeepAlive();
    }
  }

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      syncKeepAlive();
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

  function checkAndResumeIdlePause() {
    if (!isEnabled || !keepAlive || contextInvalidated) return;

    // 1. Click benign idle-watch resume button only (never touch CAPTCHA/verification/login UI)
    const buttons = document.querySelectorAll('button, [role="button"], a');
    for (let i = 0; i < buttons.length; i += 1) {
      const btn = buttons[i];
      if (!isElementVisible(btn)) continue;
      const text = cleanupText(btn.innerText || btn.textContent);
      if (!BENIGN_RESUME_REGEX.test(text)) continue;

      const dialog = btn.closest('[role="dialog"], [class*="modal"], [class*="popup"], [class*="dialog"]');
      const contextText = cleanupText(dialog?.innerText || dialog?.textContent || '');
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
        video.muted = true;
        void video.play().catch(() => {});
        break;
      }
    }
  }

  function ensurePill() {
    if (pillEl && document.body?.contains(pillEl)) return pillEl;
    if (!document.body) return null;

    const el = document.createElement('button');
    el.id = 'douyin-mac-companion-pill';
    el.type = 'button';
    el.title = '抖音直播伴侣助手监听状态（点击可隐藏）';
    Object.assign(el.style, {
      position: 'fixed',
      right: '16px',
      bottom: '16px',
      zIndex: '2147483640',
      display: 'inline-flex',
      alignItems: 'center',
      gap: '6px',
      padding: '6px 12px',
      borderRadius: '999px',
      border: '1px solid rgba(255,255,255,0.14)',
      background: 'rgba(15, 17, 21, 0.88)',
      color: '#F8FAFC',
      fontSize: '12px',
      fontFamily: '-apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif',
      cursor: 'pointer',
      backdropFilter: 'blur(10px)',
      boxShadow: '0 6px 18px rgba(0,0,0,0.3)',
    });
    el.addEventListener('click', () => {
      el.style.display = 'none';
    });
    document.body.appendChild(el);
    pillEl = el;
    return el;
  }

  function updatePill(state) {
    const el = ensurePill();
    if (!el || el.style.display === 'none') return;
    if (state === 'invalidated') {
      el.style.display = 'inline-flex';
      el.innerHTML =
        '<span style="width:7px;height:7px;border-radius:50%;background:#F43F5E;display:inline-block;"></span><span>扩展已更新，请刷新页面</span>';
      return;
    }
    const dotColor =
      state === 'connected' ? '#10B981' : state === 'paused' ? '#94A3B8' : '#F59E0B';
    const label =
      state === 'connected'
        ? '伴侣已连接'
        : state === 'paused'
          ? '监听已暂停'
          : '等待本地服务';
    el.innerHTML = `<span style="width:7px;height:7px;border-radius:50%;background:${dotColor};display:inline-block;"></span><span>${label}</span>`;
  }

  function findFirstMatching(selectors) {
    for (const sel of selectors) {
      try {
        const el = document.querySelector(sel);
        if (el) return el;
      } catch {
        // Ignore invalid custom CSS selector
      }
    }
    return null;
  }

  function findChatContainer() {
    const list = customSelector ? [customSelector, ...DEFAULT_SELECTORS] : DEFAULT_SELECTORS;
    return findFirstMatching(list);
  }

  function cleanupText(raw) {
    return (raw || '').replace(/\s+/g, ' ').trim();
  }

  function parseText(rawText, skipNodeCheck = false, node = null) {
    if (!skipNodeCheck && node && processedNodes.has(node)) return null;
    const text = cleanupText(rawText);
    if (!text || text.length < 2 || text.length > 260) return null;

    // Skip obvious system banners or duplicate timestamps
    if (/^(欢迎来到直播间|抖音严禁|请文明发言)/.test(text)) return null;

    if (!skipNodeCheck && node) {
      processedNodes.add(node);
    }

    const now = Date.now();
    const last = fingerprintCache.get(text);
    if (last && now - last < FINGERPRINT_TTL_MS) return null;
    fingerprintCache.set(text, now);
    if (fingerprintCache.size > 400) {
      for (const [key, ts] of fingerprintCache.entries()) {
        if (now - ts > FINGERPRINT_TTL_MS * 2) fingerprintCache.delete(key);
      }
    }

    const roomTitle = cleanupText(document.title).slice(0, 120);

    // 1. Gift message
    const giftMatch = text.match(/^(.{1,24}?)\s*(?:送出了|送出)\s*(.+?)(?:\s*[x×]\s*(\d+))?$/);
    if (giftMatch) {
      return {
        type: 'gift',
        user: cleanupUser(giftMatch[1]),
        giftName: cleanupText(giftMatch[2]),
        giftCount: giftMatch[3] ? Number(giftMatch[3]) : 1,
        content: `送出了 ${cleanupText(giftMatch[2])}`,
        roomTitle,
      };
    }

    // 2. Follow message
    const followMatch = text.match(/^(.{1,24}?)\s*(?:关注了主播|关注了你)/);
    if (followMatch) {
      return {
        type: 'follow',
        user: cleanupUser(followMatch[1]),
        content: '关注了主播',
        roomTitle,
      };
    }

    // 3. Enter-room message
    const enterMatch = text.match(/^(.{1,24}?)\s*(?:来了|进入直播间|进入了直播间|加入了直播间)$/);
    if (enterMatch) {
      return {
        type: 'enter',
        user: cleanupUser(enterMatch[1]),
        content: '进入了直播间',
        roomTitle,
      };
    }

    // 4. Like message
    const likeMatch = text.match(/^(.{1,24}?)\s*(?:为主播点了赞|点赞了|点了个赞)$/);
    if (likeMatch) {
      return {
        type: 'like',
        user: cleanupUser(likeMatch[1]),
        content: '为主播点了赞',
        roomTitle,
      };
    }

    // 5. Normal chat message (split on first colon or Chinese colon)
    const chatMatch = text.match(/^(.{1,24}?)[：:]\s*(.+)$/);
    if (chatMatch) {
      const user = cleanupUser(chatMatch[1]);
      const content = cleanupText(chatMatch[2]);
      if (user && content) {
        return {
          type: 'chat',
          user,
          content,
          roomTitle,
        };
      }
    }

    return null;
  }

  function parseRow(node) {
    if (!node || node.nodeType !== Node.ELEMENT_NODE) return null;
    return parseText(node.innerText || node.textContent, false, node);
  }

  function cleanupUser(raw) {
    return (
      cleanupText(raw)
        .replace(/^LV\d+\s*/i, '')
        .replace(/^\d+级\s*/, '')
        .slice(0, 32) || '观众'
    );
  }

  function sendEvent(evt) {
    if (!isEnabled || contextInvalidated) return;
    safeSendMessage({ type: 'LIVE_EVENT', event: evt }, (resp) => {
      if (resp?.ok) updatePill('connected');
    });
  }

  function scanInitialRows(container) {
    // Mark existing historical rows as already processed so opening a tab doesn't flood TTS
    const children = container.children;
    for (let i = 0; i < children.length; i += 1) {
      processedNodes.add(children[i]);
    }
  }

  function handleMutations(mutations) {
    if (!isEnabled || contextInvalidated) return;
    for (const m of mutations) {
      for (const added of m.addedNodes) {
        const evt = parseRow(added);
        if (evt) {
          sendEvent(evt);
        } else if (added.nodeType === Node.ELEMENT_NODE && added.children?.length) {
          for (const child of added.children) {
            const childEvt = parseRow(child);
            if (childEvt) sendEvent(childEvt);
          }
        }
      }
    }
  }

  function handleBottomMutations() {
    if (!isEnabled || contextInvalidated || !observedBottom) return;
    const evt = parseText(observedBottom.innerText || observedBottom.textContent, true, null);
    if (evt) sendEvent(evt);
  }

  function rebindObserver() {
    if (contextInvalidated) return;

    // 1. Main chatroom list (also rebind when detached by Douyin SPA re-render)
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
    safeSendMessage(
      {
        type: 'HEARTBEAT',
        roomTitle: document.title || '',
        roomUrl: location.href || '',
      },
      (resp, errMsg) => {
        if (errMsg || !resp) {
          updatePill('pending');
          return;
        }
        if (!resp.enabled) {
          updatePill('paused');
        } else if (resp.connected) {
          updatePill('connected');
        } else {
          updatePill('pending');
        }
      },
    );
  }

  loadSettings();
  ensurePill();
  updatePill('pending');
  sendHeartbeat();
  syncKeepAlive();

  // Periodically rebind detached SPA containers, heartbeat, and guard against benign idle pause
  setInterval(rebindObserver, 3000);
  setInterval(sendHeartbeat, 10000);
  setInterval(checkAndResumeIdlePause, 15000);
})();
