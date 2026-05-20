const MAX_DAILY_SECONDS = 45*60; // 45分钟
const CHECK_INTERVAL = 1 / 12; // 每5秒检查一次 (分钟)
const DEFAULT_WHITELIST = ['https://www.bilibili.com/video/BV1yT411H7YK'];

// 内存中的计时状态（不持久化，SW重启后重建）
let timerState = {
  activeTabId: null,
  activeStartTime: null,
  isWhitelisted: false,
  dailyTimeUsed: 0,
  whitelist: [...DEFAULT_WHITELIST],
};

// ========== 初始化 ==========

async function init() {
  await loadAll();
  chrome.alarms.create('dailyReset', {
    when: getNextMidnight(),
    periodInMinutes: 24 * 60,
  });
  chrome.alarms.create('periodicCheck', {
    periodInMinutes: CHECK_INTERVAL,
  });
  chrome.alarms.create('periodicSave', {
    periodInMinutes: 0.5, // 每30秒持久化一次
  });

  // 恢复时检查当前活跃标签页
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (tab) await handleTabChange(tab.id, tab.url);
  } catch (_) { /* 窗口可能不存在 */ }
}

init();

// ========== 事件监听 ==========

chrome.tabs.onActivated.addListener(async (activeInfo) => {
  try {
    const tab = await chrome.tabs.get(activeInfo.tabId);
    await handleTabChange(tab.id, tab.url);
  } catch (_) { /* tab可能已关闭 */ }
});

chrome.tabs.onUpdated.addListener(async (tabId, changeInfo, tab) => {
  if (changeInfo.url || changeInfo.status === 'complete') {
    if (tabId === timerState.activeTabId) {
      await handleTabChange(tabId, tab.url);
    }
  }
});

chrome.tabs.onRemoved.addListener((tabId) => {
  if (tabId === timerState.activeTabId) {
    saveElapsedTime();
    timerState.activeTabId = null;
    timerState.activeStartTime = null;
    timerState.isWhitelisted = false;
    persistTimer();
  }
});

chrome.windows.onFocusChanged.addListener(async (windowId) => {
  saveElapsedTime();
  if (windowId === chrome.windows.WINDOW_ID_NONE) {
    timerState.activeStartTime = null;
  } else {
    try {
      const [tab] = await chrome.tabs.query({ active: true, windowId });
      if (tab) await handleTabChange(tab.id, tab.url);
    } catch (_) { /* 窗口可能不存在 */ }
  }
});

chrome.alarms.onAlarm.addListener(async (alarm) => {
  switch (alarm.name) {
    case 'dailyReset':
      await dailyReset();
      break;
    case 'periodicCheck':
      await periodicCheck();
      break;
    case 'periodicSave':
      persistTimer();
      break;
  }
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  switch (msg.action) {
    case 'getStatus':
      sendResponse(getStatus(sender.tab?.url));
      break;
    case 'getPopupData':
      handleGetPopupData(sender, sendResponse);
      return true; // 异步响应
    case 'addWhitelist':
      addWhitelist(msg.url);
      sendResponse({ success: true });
      break;
    case 'removeWhitelist':
      removeWhitelist(msg.url);
      sendResponse({ success: true });
      break;
    case 'resetTimer':
      timerState.dailyTimeUsed = 0;
      persistTimer();
      unblockAllBilibiliTabs();
      sendResponse({ success: true });
      break;
  }
});

// ========== 核心逻辑 ==========

async function handleTabChange(tabId, url) {
  saveElapsedTime();

  const isBilibili = url && url.includes('bilibili.com');
  const isWhitelisted = isBilibili && matchWhitelist(url);

  timerState.activeTabId = tabId;
  timerState.isWhitelisted = isWhitelisted;

  if (isBilibili && !isWhitelisted) {
    timerState.activeStartTime = Date.now();
  } else {
    timerState.activeStartTime = null;
  }

  if (isBilibili && !isWhitelisted && timerState.dailyTimeUsed >= MAX_DAILY_SECONDS) {
    await blockTab(tabId);
  } else if (isWhitelisted || !isBilibili) {
    await unblockTab(tabId);
  }

  updateBadge();
}

function saveElapsedTime() {
  if (timerState.activeStartTime && !timerState.isWhitelisted) {
    const elapsed = (Date.now() - timerState.activeStartTime) / 1000;
    timerState.dailyTimeUsed += elapsed;
    timerState.activeStartTime = Date.now();
  }
}

function matchWhitelist(url) {
  return timerState.whitelist.some((pattern) => {
    // 支持前缀匹配：包含该pattern即视为白名单
    return url.includes(pattern) || url.startsWith(pattern);
  });
}

async function blockTab(tabId) {
  try {
    await chrome.tabs.sendMessage(tabId, { action: 'block' });
  } catch (_) { /* content script 可能未加载 */ }
}

async function unblockTab(tabId) {
  try {
    await chrome.tabs.sendMessage(tabId, { action: 'unblock' });
  } catch (_) { /* content script 可能未加载 */ }
}

async function unblockAllBilibiliTabs() {
  try {
    const tabs = await chrome.tabs.query({ url: '*://*.bilibili.com/*' });
    for (const tab of tabs) {
      await unblockTab(tab.id);
    }
  } catch (_) { /* 忽略错误 */ }
}

async function blockAllNonWhitelistTabs() {
  try {
    const tabs = await chrome.tabs.query({ url: '*://*.bilibili.com/*' });
    for (const tab of tabs) {
      if (tab.url && !matchWhitelist(tab.url)) {
        await blockTab(tab.id);
      }
    }
  } catch (_) { /* 忽略错误 */ }
}

async function periodicCheck() {
  saveElapsedTime();

  if (timerState.dailyTimeUsed >= MAX_DAILY_SECONDS && timerState.activeTabId != null) {
    await blockTab(timerState.activeTabId);
    await blockAllNonWhitelistTabs();
  }
}

async function dailyReset() {
  timerState.dailyTimeUsed = 0;
  await persistTimer();
  await unblockAllBilibiliTabs();
  updateBadge();
}

function updateBadge() {
  saveElapsedTime();
  const totalUsed = timerState.dailyTimeUsed;
  const remaining = Math.max(0, MAX_DAILY_SECONDS - totalUsed);
  const min = Math.floor(remaining / 60);

  let text, color;
  if (remaining <= 0) {
    text = '0';
    color = '#e53935';
  } else if (remaining <= 300) {
    text = String(min);
    color = '#fb8c00';
  } else {
    text = String(min);
    color = '#43a047';
  }

  chrome.action.setBadgeText({ text });
  chrome.action.setBadgeBackgroundColor({ color });
}

// ========== 数据获取 ==========

async function handleGetPopupData(sender, sendResponse) {
  let url = sender.tab?.url;
  if (!url) {
    // popup没有tab，查询当前活跃标签页的URL
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      url = tab?.url;
    } catch (_) { /* 忽略 */ }
  }
  sendResponse(getPopupData(url));
}

function getStatus(url) {
  saveElapsedTime();
  const currentElapsed = timerState.activeStartTime && !timerState.isWhitelisted
    ? (Date.now() - timerState.activeStartTime) / 1000
    : 0;
  const totalUsed = timerState.dailyTimeUsed + currentElapsed;
  const remaining = Math.max(0, MAX_DAILY_SECONDS - totalUsed);
  const isWhitelisted = url ? matchWhitelist(url) : false;

  return {
    remaining: Math.floor(remaining),
    totalUsed: Math.floor(totalUsed),
    maxDaily: MAX_DAILY_SECONDS,
    isCounting: !!timerState.activeStartTime,
    isWhitelisted,
    isBlocked: !isWhitelisted && remaining <= 0 && url && url.includes('bilibili.com'),
  };
}

function getPopupData(url) {
  const status = getStatus(url);
  return {
    ...status,
    whitelist: [...timerState.whitelist],
  };
}

function addWhitelist(url) {
  if (!timerState.whitelist.includes(url)) {
    timerState.whitelist.push(url);
    persistSettings();
  }
}

function removeWhitelist(url) {
  if (url !== DEFAULT_WHITELIST[0]) { // 不允许删除默认网课
    timerState.whitelist = timerState.whitelist.filter((w) => w !== url);
    persistSettings();
  }
}

// ========== 持久化 ==========

async function loadAll() {
  const today = getTodayString();

  const [timerResult, settingsResult] = await chrome.storage.local.get(['timerData', 'settings']);

  if (timerResult.timerData && timerResult.timerData.date === today) {
    timerState.dailyTimeUsed = timerResult.timerData.dailyTimeUsed || 0;
  } else {
    timerState.dailyTimeUsed = 0;
  }

  if (settingsResult.settings && Array.isArray(settingsResult.settings.whitelist)) {
    timerState.whitelist = settingsResult.settings.whitelist;
  }
}

async function persistTimer() {
  await chrome.storage.local.set({
    timerData: {
      date: getTodayString(),
      dailyTimeUsed: timerState.dailyTimeUsed,
    },
  });
}

async function persistSettings() {
  await chrome.storage.local.set({
    settings: { whitelist: timerState.whitelist },
  });
}

// ========== 工具函数 ==========

function getTodayString() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

function getNextMidnight() {
  const now = new Date();
  const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 0, 0);
  return midnight.getTime();
}
