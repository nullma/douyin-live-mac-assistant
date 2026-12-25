document.addEventListener('DOMContentLoaded', () => {
  const statusDot = document.getElementById('status-dot');
  const statusText = document.getElementById('status-text');
  const toggleEnabled = document.getElementById('toggle-enabled');
  const toggleKeepAlive = document.getElementById('toggle-keepalive');
  const serverUrlInput = document.getElementById('server-url');
  const customSelectorInput = document.getElementById('custom-selector');
  const feedback = document.getElementById('feedback');
  const openConsole = document.getElementById('open-console');
  const btnTest = document.getElementById('btn-test');
  const form = document.getElementById('settings-form');

  const statEnter = document.getElementById('stat-enter');
  const statChat = document.getElementById('stat-chat');
  const statGift = document.getElementById('stat-gift');
  const statFollow = document.getElementById('stat-follow');

  function renderStatus(state) {
    toggleEnabled.checked = Boolean(state.enabled);
    toggleKeepAlive.checked = state.keepAlive !== undefined ? Boolean(state.keepAlive) : true;
    serverUrlInput.value = state.serverUrl || 'http://127.0.0.1:18765';
    customSelectorInput.value = state.customSelector || '';
    openConsole.href = state.serverUrl || 'http://127.0.0.1:18765';

    statEnter.textContent = String(state.stats?.enter || 0);
    statChat.textContent = String(state.stats?.chat || 0);
    statGift.textContent = String(state.stats?.gift || 0);
    statFollow.textContent = String(state.stats?.follow || 0);

    statusDot.classList.remove('connected', 'paused');
    if (!state.enabled) {
      statusDot.classList.add('paused');
      statusText.textContent = '监听已暂停';
    } else if (state.connected) {
      statusDot.classList.add('connected');
      statusText.textContent = '已连接本地 Mac 伴侣';
    } else {
      statusText.textContent = state.lastError || '未检测到本地服务，请先运行 npm start';
    }
  }

  function showFeedback(text, isError = false) {
    feedback.textContent = text;
    feedback.classList.toggle('error', isError);
  }

  function refresh() {
    chrome.runtime.sendMessage({ type: 'GET_STATE' }, (resp) => {
      if (chrome.runtime.lastError || !resp) return;
      renderStatus(resp);
    });
  }

  toggleEnabled.addEventListener('change', async () => {
    await chrome.storage.local.set({ enabled: toggleEnabled.checked });
    showFeedback(toggleEnabled.checked ? '已恢复监听' : '已暂停监听');
    refresh();
  });

  toggleKeepAlive.addEventListener('change', async () => {
    await chrome.storage.local.set({ keepAlive: toggleKeepAlive.checked });
    showFeedback(toggleKeepAlive.checked ? '已开启防休眠与自动续播' : '已关闭防休眠与自动续播');
    refresh();
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const serverUrl = serverUrlInput.value.trim().replace(/\/+$/, '') || 'http://127.0.0.1:18765';
    const customSelector = customSelectorInput.value.trim();
    await chrome.storage.local.set({ serverUrl, customSelector });
    openConsole.href = serverUrl;
    showFeedback('配置已保存');
  });

  btnTest.addEventListener('click', () => {
    showFeedback('正在发送测试事件…');
    chrome.runtime.sendMessage({ type: 'SEND_TEST' }, (resp) => {
      if (resp?.ok) {
        showFeedback('测试成功！伴侣控制台应已收到消息');
      } else {
        showFeedback(resp?.error || '连接失败，请确认本地服务已启动', true);
      }
      refresh();
    });
  });

  refresh();
});
