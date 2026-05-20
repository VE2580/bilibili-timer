const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => document.querySelectorAll(sel);

let popupData = null;
let intervalId = null;

// ========== 初始化 ==========

chrome.runtime.sendMessage({ action: 'getPopupData' }, (data) => {
  if (chrome.runtime.lastError) return;
  popupData = data;
  renderAll();
  intervalId = setInterval(tick, 1000);
});

// ========== 渲染 ==========

function renderAll() {
  renderTimer();
  renderStatus();
  renderWhitelist();
}

function renderTimer() {
  const remaining = popupData.remaining;
  const used = popupData.totalUsed;
  const pct = popupData.maxDaily > 0 ? (used / popupData.maxDaily) * 100 : 0;

  $('#remaining').textContent = formatTime(remaining);
  $('#detail').textContent = `已用 ${formatTime(used)} / ${formatTime(popupData.maxDaily)}`;
  $('#timerBar').style.width = `${Math.min(100, pct)}%`;

  if (remaining <= 0) {
    $('#remaining').classList.add('critical');
  } else if (remaining <= 300) {
    $('#remaining').classList.add('warning');
  } else {
    $('#remaining').classList.remove('critical', 'warning');
  }
}

function renderStatus() {
  const statusDot = $('.status-dot');
  const statusText = $('.status-text');
  const isBilibili = popupData.isWhitelisted !== undefined;

  statusDot.className = 'status-dot';
  statusText.className = 'status-text';

  if (!isBilibili || popupData.isWhitelisted === undefined) {
    statusDot.classList.add('gray');
    statusText.textContent = '非B站页面';
  } else if (popupData.isWhitelisted) {
    statusDot.classList.add('green');
    statusText.textContent = '白名单 — 不计时';
  } else if (popupData.isBlocked) {
    statusDot.classList.add('red');
    statusText.textContent = '已屏蔽 — 今日时间用完';
  } else if (popupData.isCounting) {
    statusDot.classList.add('orange');
    statusText.textContent = '计时中…';
  } else {
    statusDot.classList.add('gray');
    statusText.textContent = '未活跃';
  }
}

function renderWhitelist() {
  const list = $('#whitelist');
  list.innerHTML = '';

  popupData.whitelist.forEach((url) => {
    const li = document.createElement('li');
    li.className = 'whitelist-item';
    li.innerHTML = `
      <span class="whitelist-url" title="${esc(url)}">${esc(url)}</span>
      <button class="whitelist-remove" data-url="${esc(url)}" ${popupData.whitelist.length <= 1 ? 'disabled' : ''}>×</button>
    `;
    list.appendChild(li);
  });

  // 删除按钮事件
  list.querySelectorAll('.whitelist-remove').forEach((btn) => {
    btn.addEventListener('click', () => {
      const url = btn.dataset.url;
      chrome.runtime.sendMessage({ action: 'removeWhitelist', url }, () => {
        // 从本地数据中移除
        popupData.whitelist = popupData.whitelist.filter((w) => w !== url);
        renderWhitelist();
      });
    });
  });
}

// ========== 计时更新（每秒向background拉取最新数据） ==========

function tick() {
  chrome.runtime.sendMessage({ action: 'getPopupData' }, (data) => {
    if (chrome.runtime.lastError || !data) return;
    popupData = data;
    renderTimer();
    renderStatus();
  });
}

// ========== 按钮事件 ==========

$('#btnAdd').addEventListener('click', () => {
  const input = $('#newWhitelist');
  const url = input.value.trim();
  if (!url) return;

  chrome.runtime.sendMessage({ action: 'addWhitelist', url }, () => {
    popupData.whitelist.push(url);
    input.value = '';
    renderWhitelist();
  });
});

$('#newWhitelist').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') $('#btnAdd').click();
});

$('#btnReset').addEventListener('click', () => {
  chrome.runtime.sendMessage({ action: 'resetTimer' }, () => {
    chrome.runtime.sendMessage({ action: 'getPopupData' }, (data) => {
      if (!chrome.runtime.lastError && data) {
        popupData = data;
        renderAll();
      }
    });
  });
});

// ========== 工具 ==========

function formatTime(seconds) {
  const s = Math.max(0, Math.floor(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;

  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
  }
  return `${m}:${String(sec).padStart(2, '0')}`;
}

function esc(str) {
  const div = document.createElement('div');
  div.textContent = str;
  return div.innerHTML;
}
