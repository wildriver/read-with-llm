import {
  DEFAULT_SETTINGS,
  DEFAULT_TARGETS,
  SAMPLE_PAPER_LABEL,
  SAMPLE_PAPER_URL,
  STORAGE_KEY,
  buildLauncherUrl,
  classifyPaperUrl,
  resolveTargetBaseUrl,
  validateAppBaseUrl,
} from './url-utils.js';

const elements = {
  paperUrlInput: document.getElementById('paper-url-input'),
  clearUrlBtn: document.getElementById('clear-url-btn'),
  providerPill: document.getElementById('provider-pill'),
  statusPill: document.getElementById('status-pill'),
  statusPillText: document.getElementById('status-pill-text'),
  normalizedRow: document.getElementById('normalized-row'),
  normalizedUrl: document.getElementById('normalized-url'),
  statusMessage: document.getElementById('status-message'),
  primaryActionBtn: document.getElementById('primary-action-btn'),
  primaryActionLabel: document.getElementById('primary-action-label'),
  secondaryActions: document.getElementById('secondary-actions'),
  protectedActions: document.getElementById('protected-actions'),
  openPdfPageBtn: document.getElementById('open-pdf-page-btn'),
  openAppOnlyBtn: document.getElementById('open-app-only-btn'),
  sampleActionBtn: document.getElementById('sample-action-btn'),
  sampleActionLabel: document.getElementById('sample-action-label'),
  targetSegments: document.getElementById('target-segments'),
  customTargetToggle: document.getElementById('custom-target-toggle'),
  customTargetPanel: document.getElementById('custom-target-panel'),
  customBaseUrlInput: document.getElementById('custom-base-url-input'),
  customUrlError: document.getElementById('custom-url-error'),
  targetDescription: document.getElementById('target-description'),
};

const VALID_PRESET_IDS = new Set(DEFAULT_TARGETS.map((target) => target.id));

const state = {
  paperUrl: '',
  targetId: DEFAULT_SETTINGS.targetId,
  customBaseUrl: DEFAULT_SETTINGS.customBaseUrl,
  lastPresetTargetId: DEFAULT_SETTINGS.targetId,
  userEditedUrl: false,
  userEditedSettings: false,
};

let highlightTimerId = null;

function hasChromeSyncStorage() {
  return (
    typeof chrome !== 'undefined' &&
    Boolean(chrome.storage?.sync) &&
    typeof chrome.storage.sync.get === 'function' &&
    typeof chrome.storage.sync.set === 'function'
  );
}

function sanitizeSettings(raw) {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_SETTINGS };
  }

  const candidateId = typeof raw.targetId === 'string' ? raw.targetId : DEFAULT_SETTINGS.targetId;
  const targetId =
    candidateId === 'custom' || VALID_PRESET_IDS.has(candidateId)
      ? candidateId
      : DEFAULT_SETTINGS.targetId;
  const customBaseUrl = typeof raw.customBaseUrl === 'string' ? raw.customBaseUrl : '';

  return { targetId, customBaseUrl };
}

async function loadSettings() {
  if (hasChromeSyncStorage()) {
    try {
      const stored = await chrome.storage.sync.get(STORAGE_KEY);
      return sanitizeSettings(stored?.[STORAGE_KEY]);
    } catch {
      return { ...DEFAULT_SETTINGS };
    }
  }

  try {
    const raw = window.localStorage?.getItem(STORAGE_KEY);
    if (!raw) {
      return { ...DEFAULT_SETTINGS };
    }
    return sanitizeSettings(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

async function saveSettings(settings) {
  const payload = {
    targetId: settings.targetId,
    customBaseUrl: settings.customBaseUrl,
  };

  if (hasChromeSyncStorage()) {
    try {
      await chrome.storage.sync.set({ [STORAGE_KEY]: payload });
    } catch {
      // Ignore storage quota or transient sync errors in popup UI.
    }
    return;
  }

  try {
    window.localStorage?.setItem(STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // Ignore restricted localStorage contexts.
  }
}

async function getActiveTabHttpUrl() {
  if (
    typeof chrome === 'undefined' ||
    !chrome.tabs ||
    typeof chrome.tabs.query !== 'function'
  ) {
    return '';
  }

  try {
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    const tab = Array.isArray(tabs) ? tabs[0] : null;
    const candidate =
      typeof tab?.url === 'string' && tab.url.length > 0
        ? tab.url
        : typeof tab?.pendingUrl === 'string'
          ? tab.pendingUrl
          : '';
    return /^https?:\/\//i.test(candidate) ? candidate : '';
  } catch {
    return '';
  }
}

async function openTab(url) {
  if (!url) {
    return;
  }

  if (
    typeof chrome !== 'undefined' &&
    chrome.tabs &&
    typeof chrome.tabs.create === 'function'
  ) {
    try {
      await chrome.tabs.create({ url });
      window.close();
      return;
    } catch {
      // Fall through to window.open if tabs.create fails.
    }
  }

  window.open(url, '_blank', 'noopener,noreferrer');
}

function getTargetState() {
  const currentSettings = {
    targetId: state.targetId,
    customBaseUrl: state.customBaseUrl,
  };

  if (state.targetId === 'custom') {
    const validation = validateAppBaseUrl(state.customBaseUrl);
    if (!validation.ok) {
      return {
        isValid: false,
        baseUrl: '',
        error: validation.error,
        description: '',
      };
    }
    return {
      isValid: true,
      baseUrl: resolveTargetBaseUrl(currentSettings),
      error: '',
      description: `接続先: ${validation.normalizedUrl}`,
    };
  }

  const preset =
    DEFAULT_TARGETS.find((target) => target.id === state.targetId) ?? DEFAULT_TARGETS[0];

  return {
    isValid: true,
    baseUrl: resolveTargetBaseUrl(currentSettings),
    error: '',
    description: preset ? preset.description : '',
  };
}

function shouldShowProviderLabel(classified) {
  if (!classified || classified.status === 'empty' || classified.provider === 'none') {
    return false;
  }
  const label = typeof classified.providerLabel === 'string' ? classified.providerLabel.trim() : '';
  if (!label) {
    return false;
  }
  return label !== classified.badgeText;
}

function renderTargetSegments() {
  elements.targetSegments.textContent = '';

  for (const target of DEFAULT_TARGETS) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'segment-btn';
    button.dataset.targetId = target.id;
    button.textContent = target.shortLabel || target.label;
    button.title = `${target.label} (${target.baseUrl})`;
    button.setAttribute('aria-pressed', 'false');
    button.addEventListener('click', () => {
      selectTarget(target.id);
    });
    elements.targetSegments.appendChild(button);
  }
}

function render() {
  const classified = classifyPaperUrl(state.paperUrl);
  const targetState = getTargetState();

  // Clear button visibility
  elements.clearUrlBtn.hidden = state.paperUrl.length === 0;

  // Status & provider pills
  elements.statusPill.dataset.status = classified.status;
  elements.statusPillText.textContent = classified.badgeText;

  if (shouldShowProviderLabel(classified)) {
    elements.providerPill.textContent = classified.providerLabel;
    elements.providerPill.hidden = false;
  } else {
    elements.providerPill.textContent = '';
    elements.providerPill.hidden = true;
  }

  // Normalized PDF URL preview
  const showNormalized =
    Boolean(classified.resolvedPdfUrl) && classified.resolvedPdfUrl !== classified.originalUrl;
  elements.normalizedRow.hidden = !showNormalized;
  if (showNormalized && classified.resolvedPdfUrl) {
    elements.normalizedUrl.textContent = classified.resolvedPdfUrl;
    elements.normalizedUrl.title = classified.resolvedPdfUrl;
  } else {
    elements.normalizedUrl.textContent = '';
    elements.normalizedUrl.removeAttribute('title');
  }

  // Guidance message
  elements.statusMessage.dataset.status = classified.status;
  elements.statusMessage.textContent = classified.message || '';

  // Primary action button
  elements.primaryActionLabel.textContent = classified.canOpenWithUrlParam
    ? 'Read with LLM で開く'
    : 'アプリを開く';
  elements.primaryActionBtn.disabled = !targetState.isValid;

  // Contextual secondary actions
  const showProtectedActions =
    classified.status === 'protected' && Boolean(classified.resolvedPdfUrl);
  const showSampleAction =
    classified.status === 'empty' ||
    classified.status === 'unsupported' ||
    classified.status === 'direct-candidate';

  elements.protectedActions.hidden = !showProtectedActions;
  elements.openAppOnlyBtn.disabled = !targetState.isValid;
  elements.sampleActionBtn.hidden = !showSampleAction;
  elements.secondaryActions.hidden = !showProtectedActions && !showSampleAction;

  // Destination selector controls
  const isCustom = state.targetId === 'custom';
  elements.customTargetToggle.setAttribute('aria-pressed', String(isCustom));
  elements.customTargetPanel.hidden = !isCustom;

  const segmentButtons = elements.targetSegments.querySelectorAll('.segment-btn');
  for (const button of segmentButtons) {
    const isActive = !isCustom && button.dataset.targetId === state.targetId;
    button.setAttribute('aria-pressed', String(isActive));
  }

  if (isCustom && !targetState.isValid) {
    elements.customBaseUrlInput.classList.add('is-invalid');
    elements.customBaseUrlInput.setAttribute('aria-invalid', 'true');
    elements.customUrlError.textContent = targetState.error;
    elements.customUrlError.hidden = false;
    elements.targetDescription.hidden = true;
  } else {
    elements.customBaseUrlInput.classList.remove('is-invalid');
    elements.customBaseUrlInput.setAttribute('aria-invalid', 'false');
    elements.customUrlError.textContent = '';
    elements.customUrlError.hidden = true;
    elements.targetDescription.textContent = targetState.description;
    elements.targetDescription.hidden = !targetState.description;
  }
}

function selectTarget(targetId) {
  state.userEditedSettings = true;
  state.targetId = targetId;
  if (targetId !== 'custom' && VALID_PRESET_IDS.has(targetId)) {
    state.lastPresetTargetId = targetId;
  }
  render();
  void saveSettings(state);
}

function triggerPrimaryHighlight() {
  if (highlightTimerId !== null) {
    window.clearTimeout(highlightTimerId);
  }
  elements.primaryActionBtn.classList.remove('is-highlighted');
  // Force reflow so rapid re-triggers replay the subtle pulse.
  void elements.primaryActionBtn.offsetWidth;
  elements.primaryActionBtn.classList.add('is-highlighted');
  highlightTimerId = window.setTimeout(() => {
    elements.primaryActionBtn.classList.remove('is-highlighted');
    highlightTimerId = null;
  }, 750);
}

function handlePrimaryAction() {
  const targetState = getTargetState();
  if (!targetState.isValid) {
    elements.customBaseUrlInput.focus();
    return;
  }

  const classified = classifyPaperUrl(state.paperUrl);
  const destinationUrl = classified.canOpenWithUrlParam
    ? buildLauncherUrl(targetState.baseUrl, state.paperUrl)
    : buildLauncherUrl(targetState.baseUrl);

  void openTab(destinationUrl);
}

function bindEvents() {
  elements.paperUrlInput.addEventListener('input', (event) => {
    state.userEditedUrl = true;
    state.paperUrl = event.target.value;
    render();
  });

  elements.paperUrlInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.isComposing) {
      event.preventDefault();
      handlePrimaryAction();
    }
  });

  elements.clearUrlBtn.addEventListener('click', () => {
    state.userEditedUrl = true;
    state.paperUrl = '';
    elements.paperUrlInput.value = '';
    render();
    elements.paperUrlInput.focus();
  });

  elements.primaryActionBtn.addEventListener('click', () => {
    handlePrimaryAction();
  });

  elements.openPdfPageBtn.addEventListener('click', () => {
    const classified = classifyPaperUrl(state.paperUrl);
    if (classified.resolvedPdfUrl) {
      void openTab(classified.resolvedPdfUrl);
    }
  });

  elements.openAppOnlyBtn.addEventListener('click', () => {
    const targetState = getTargetState();
    if (!targetState.isValid) {
      return;
    }
    void openTab(buildLauncherUrl(targetState.baseUrl));
  });

  elements.sampleActionBtn.addEventListener('click', () => {
    state.userEditedUrl = true;
    state.paperUrl = SAMPLE_PAPER_URL;
    elements.paperUrlInput.value = SAMPLE_PAPER_URL;
    render();

    if (!elements.primaryActionBtn.disabled) {
      elements.primaryActionBtn.focus();
      triggerPrimaryHighlight();
    }
  });

  elements.customTargetToggle.addEventListener('click', () => {
    if (state.targetId === 'custom') {
      selectTarget(state.lastPresetTargetId || DEFAULT_SETTINGS.targetId);
      return;
    }

    selectTarget('custom');
    elements.customBaseUrlInput.focus();
  });

  elements.customBaseUrlInput.addEventListener('input', (event) => {
    state.userEditedSettings = true;
    state.customBaseUrl = event.target.value;
    render();
    void saveSettings(state);
  });

  elements.customBaseUrlInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.isComposing) {
      event.preventDefault();
      handlePrimaryAction();
    }
  });
}

async function init() {
  elements.sampleActionLabel.textContent = `サンプル論文で試す（${SAMPLE_PAPER_LABEL}）`;
  renderTargetSegments();
  bindEvents();
  render();

  const [loadedSettings, activeTabUrl] = await Promise.all([
    loadSettings(),
    getActiveTabHttpUrl(),
  ]);

  if (!state.userEditedSettings) {
    state.targetId = loadedSettings.targetId;
    state.customBaseUrl = loadedSettings.customBaseUrl;
    if (loadedSettings.targetId !== 'custom' && VALID_PRESET_IDS.has(loadedSettings.targetId)) {
      state.lastPresetTargetId = loadedSettings.targetId;
    }
    elements.customBaseUrlInput.value = state.customBaseUrl;
  }

  if (!state.userEditedUrl && activeTabUrl) {
    state.paperUrl = activeTabUrl;
    elements.paperUrlInput.value = activeTabUrl;
  }

  render();
}

void init();
