/**
 * MV3 service worker: context-menu entries that open a link / the current page
 * in Read with LLM (`<app>/?url=<resolved PDF URL>`).
 */
import { buildLauncherUrl, DEFAULT_SETTINGS, resolveTargetBaseUrl, STORAGE_KEY } from './url-utils.js';

const MENU_OPEN_LINK = 'open-link-in-read-with-llm';
const MENU_OPEN_PAGE = 'open-page-in-read-with-llm';

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: MENU_OPEN_LINK,
      contexts: ['link'],
      title: 'リンクを Read with LLM で開く',
    });
    chrome.contextMenus.create({
      id: MENU_OPEN_PAGE,
      contexts: ['page'],
      title: 'このページを Read with LLM で開く',
    });
  });
});

async function loadSettings() {
  try {
    const stored = await chrome.storage.sync.get([STORAGE_KEY]);
    const value = stored?.[STORAGE_KEY];
    return value && typeof value === 'object' ? { ...DEFAULT_SETTINGS, ...value } : { ...DEFAULT_SETTINGS };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId !== MENU_OPEN_LINK && info.menuItemId !== MENU_OPEN_PAGE) return;
  void (async () => {
    try {
      const settings = await loadSettings();
      const baseUrl = resolveTargetBaseUrl(settings);
      const rawUrl = info.menuItemId === MENU_OPEN_LINK ? info.linkUrl : info.pageUrl || tab?.url || '';
      const launcherUrl = buildLauncherUrl(baseUrl, rawUrl || '');
      await chrome.tabs.create({ url: launcherUrl });
    } catch (err) {
      console.error('[Read with LLM Launcher] failed to open the app', err);
    }
  })();
});
