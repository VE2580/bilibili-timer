let overlayEl = null;

// ========== 初始化 ==========

chrome.runtime.sendMessage({ action: 'getStatus' }, (response) => {
  if (chrome.runtime.lastError) return;
  if (response && response.remaining <= 0 && !response.isWhitelisted) {
    showOverlay();
  }
});

// ========== 消息监听 ==========

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  switch (msg.action) {
    case 'block':
      showOverlay();
      break;
    case 'unblock':
      hideOverlay();
      break;
  }
  sendResponse?.();
});

// ========== Overlay ==========

function createOverlay() {
  if (overlayEl) return;

  overlayEl = document.createElement('div');
  overlayEl.id = '__bili_timer_overlay__';
  overlayEl.innerHTML = `
    <div class="bt-overlay-bg"></div>
    <div class="bt-overlay-card">
      <div class="bt-overlay-icon">⏰</div>
      <div class="bt-overlay-title">今日B站娱乐时间已用完</div>
      <div class="bt-overlay-sub">每天限制 45 分钟，明天 0 点自动重置</div>
      <div class="bt-overlay-hint">网课页面不受影响，你可以继续访问白名单中的课程</div>
    </div>
  `;
  document.documentElement.appendChild(overlayEl);
}

function showOverlay() {
  createOverlay();
  overlayEl.style.display = 'block';
  document.documentElement.style.overflow = 'hidden';
}

function hideOverlay() {
  if (overlayEl) {
    overlayEl.style.display = 'none';
  }
  document.documentElement.style.overflow = '';
}

// 防止用户通过DevTools删除overlay（MutationObserver监听）
function guardOverlay() {
  const observer = new MutationObserver(() => {
    if (overlayEl && overlayEl.style.display === 'block' && !document.getElementById('__bili_timer_overlay__')) {
      document.documentElement.appendChild(overlayEl);
    }
  });
  observer.observe(document.documentElement, { childList: true });
}
guardOverlay();
