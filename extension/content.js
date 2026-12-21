(() => {
  const DEFAULT_SELECTORS = [
    '[class*="webcast-chatroom___items"]',
    '[class*="webcast-chatroom___list"]',
    '[data-e2e="chat-list"]',
    '[class*="chat-list"]',
    '[class*="chatroom"] [class*="items"]',
  ];

  const processedNodes = new WeakSet();
  const fingerprintCache = new Map();
  const FINGERPRINT_TTL_MS = 4000;

  let observer = null;
  let observedContainer = null;
  let customSelector = '';
  let pillEl = null;
  let isEnabled = true;

  function loadSettings() {
    if (!chrome?.storage?.local) return;
    chrome.storage.local.get(['customSelector', 'enabled'], (res) => {
      customSelector = typeof res.customSelector === 'string' ? res.customSelector.trim() : '';
      isEnabled = res.enabled !== undefined ? Boolean(res.enabled) : true;
      rebindObserver();
    });
  }

  if (chrome?.storage?.onChanged) {
    chrome.storage.onChanged.addListener((changes) => {
      if (changes.customSelector) {
        customSelector = String(changes.customSelector.newValue || '').trim();
        rebindObserver();
      }
      if (changes.enabled) {
        isEnabled = Boolean(changes.enabled.newValue);
        updatePill(isEnabled ? 'pending' : 'paused');
      }
    });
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

  function findChatContainer() {
    const list = customSelector ? [customSelector, ...DEFAULT_SELECTORS] : DEFAULT_SELECTORS;
    for (const sel of list) {
      try {
        const el = document.querySelector(sel);
        if (el) return el;
      } catch {
        // Ignore invalid custom CSS selector
      }
    }
    return null;
  }

  function cleanupText(raw) {
    return (raw || '').replace(/\s+/g, ' ').trim();
  }

  function parseRow(node) {
    if (!node || node.nodeType !== Node.ELEMENT_NODE) return null;
    if (processedNodes.has(node)) return null;
    const text = cleanupText(node.innerText || node.textContent);
    if (!text || text.length < 2 || text.length > 260) return null;

    // Skip obvious system banners or duplicate timestamps
    if (/^(欢迎来到直播间|抖音严禁|请文明发言)/.test(text)) return null;

    processedNodes.add(node);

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

  function cleanupUser(raw) {
    return cleanupText(raw)
      .replace(/^LV\d+\s*/i, '')
      .replace(/^\d+级\s*/, '')
      .slice(0, 32) || '观众';
  }

  function sendEvent(evt) {
    if (!isEnabled || !chrome?.runtime?.sendMessage) return;
    chrome.runtime.sendMessage({ type: 'LIVE_EVENT', event: evt }, (resp) => {
      if (chrome.runtime.lastError) return;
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
    if (!isEnabled) return;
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

  function rebindObserver() {
    const container = findChatContainer();
    if (!container || container === observedContainer) return;

    if (observer) observer.disconnect();
    observedContainer = container;
    scanInitialRows(container);

    observer = new MutationObserver(handleMutations);
    observer.observe(container, { childList: true, subtree: true });
  }

  function sendHeartbeat() {
    if (!chrome?.runtime?.sendMessage) return;
    chrome.runtime.sendMessage(
      {
        type: 'HEARTBEAT',
        roomTitle: document.title || '',
        roomUrl: location.href || '',
      },
      (resp) => {
        if (chrome.runtime.lastError) {
          updatePill('pending');
          return;
        }
        if (!resp?.enabled) {
          updatePill('paused');
        } else if (resp?.connected) {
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

  // Periodically retry binding chat container (Douyin SPA re-mounts chatroom on navigation)
  setInterval(rebindObserver, 3000);
  setInterval(sendHeartbeat, 10000);
})();
