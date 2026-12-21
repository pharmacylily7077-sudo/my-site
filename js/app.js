(function () {
  'use strict';

  const STORAGE_KEY_STATE = 'lily_ipad_connect_wf_v1';
  const STORAGE_KEY_SERVER = 'lily_ipad_connect_server_url';
  const STORAGE_KEY_THEME = 'lily_ipad_theme';
  const STORAGE_KEY_SOAP_VIEW = 'lily_ipad_soap_view';

  function isPublicOrigin() {
    const proto = window.location.protocol;
    const host = window.location.hostname || '';
    if (proto === 'file:') return false;
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '::1' ||
      /^192\.168\.\d+\.\d+$/.test(host) ||
      /^10\.\d+\.\d+\.\d+$/.test(host) ||
      /^172\.(1[6-9]|2\d|3[01])\.\d+\.\d+$/.test(host) ||
      host.endsWith('.local')
    ) {
      return false;
    }
    return true;
  }

  function loadUiPref(key, fallback) {
    try {
      const val = localStorage.getItem(key);
      return val || fallback;
    } catch (_) {
      return fallback;
    }
  }

  function saveUiPref(key, val) {
    try {
      localStorage.setItem(key, val);
    } catch (_) {}
  }

  const state = {
    mode: 'checking', // 'live' | 'browser-watch' | 'demo'
    privacyMode: isPublicOrigin(),
    theme: loadUiPref(STORAGE_KEY_THEME, 'dark'),
    soapView: loadUiPref(STORAGE_KEY_SOAP_VIEW, 'split'), // 'split' | 'full'
    sidebarCollapsed: false,
    serverBase: loadUiPref(STORAGE_KEY_SERVER, ''),
    prescriptions: [],
    selectedId: null,
    filter: 'all', // 'all' | 'pending' | 'sent'
    search: '',
    dateFilter: '', // '' means all dates
    showRaw: false,
    showPrevCompare: false,
    showHandwriting: false,
    hwColor: '#0f172a',
    hwWidth: 3,
    hwEraser: false,
    hwPencilOnly: false,
    voiceTarget: 'S',
    voiceInterim: '',
    voiceListening: false,
    soundEnabled: true,
    newlyAddedIds: new Set(),
    manualSoapOverrides: new Set(),
    localDirtyUntil: new Map(),
    eventSource: null,
    livePollTimer: null,
    dirHandle: null,
    ssdDirHandle: null,
    dirPollTimer: null,
    dirSeenSignatures: new Map(),
    simSeq: 10,
    nsipsDir: '',
    outboxDir: '',
    ssdDir: '',
    totalFiles: 0,
    autoCopyToPc: true,
    clipboardSupported: false,
    endpointHost: '',
    endpointInfo: '接続確認中...',
  };

  let activeHandwritingPad = null;
  let persistDebounceTimer = null;
  let hwPersistTimer = null;
  let voiceController = null;

  const els = {
    appShell: document.getElementById('appShell'),
    connectionBadge: document.getElementById('connectionBadge'),
    connectionLabel: document.getElementById('connectionLabel'),
    dateFilter: document.getElementById('dateFilter'),
    allDatesBtn: document.getElementById('allDatesBtn'),
    refreshBtn: document.getElementById('refreshBtn'),
    settingsBtn: document.getElementById('settingsBtn'),
    searchInput: document.getElementById('searchInput'),
    filterTabs: document.querySelectorAll('.filter-tab'),
    countAll: document.getElementById('countAll'),
    countPending: document.getElementById('countPending'),
    countSent: document.getElementById('countSent'),
    queueList: document.getElementById('queueList'),
    mobileBackBtn: document.getElementById('mobileBackBtn'),
    sidebarToggleBtn: document.getElementById('sidebarToggleBtn'),
    endpointText: document.getElementById('endpointText'),
    themeToggleBtn: document.getElementById('themeToggleBtn'),
    privacyToggleBtn: document.getElementById('privacyToggleBtn'),
    clearSessionBtn: document.getElementById('clearSessionBtn'),
    quickImportBtn: document.getElementById('quickImportBtn'),
    simulateBtn: document.getElementById('simulateBtn'),
    soundToggleBtn: document.getElementById('soundToggleBtn'),
    rawToggleBtn: document.getElementById('rawToggleBtn'),
    detailScroll: document.getElementById('detailScroll'),
    copySoapBtn: document.getElementById('copySoapBtn'),
    copyToPcBtn: document.getElementById('copyToPcBtn'),
    downloadJahisBtn: document.getElementById('downloadJahisBtn'),
    sendSoapBtn: document.getElementById('sendSoapBtn'),
    sendAndNextBtn: document.getElementById('sendAndNextBtn'),
    settingsModal: document.getElementById('settingsModal'),
    closeSettingsBtn: document.getElementById('closeSettingsBtn'),
    serverUrlInput: document.getElementById('serverUrlInput'),
    connectServerBtn: document.getElementById('connectServerBtn'),
    nsipsDirInput: document.getElementById('nsipsDirInput'),
    updateDirBtn: document.getElementById('updateDirBtn'),
    outboxDirInput: document.getElementById('outboxDirInput'),
    updateOutboxBtn: document.getElementById('updateOutboxBtn'),
    ssdDirInput: document.getElementById('ssdDirInput'),
    updateSsdBtn: document.getElementById('updateSsdBtn'),
    autoCopyToPcCheckbox: document.getElementById('autoCopyToPcCheckbox'),
    pickBrowserFolderBtn: document.getElementById('pickBrowserFolderBtn'),
    pickSsdFolderBtn: document.getElementById('pickSsdFolderBtn'),
    manualFileInput: document.getElementById('manualFileInput'),
    batchCsvBtn: document.getElementById('batchCsvBtn'),
    ssdArchiveBtn: document.getElementById('ssdArchiveBtn'),
    toast: document.getElementById('toast'),
  };

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  let toastTimer = null;
  function showToast(msg) {
    els.toast.textContent = msg;
    els.toast.classList.add('is-visible');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      els.toast.classList.remove('is-visible');
    }, 2800);
  }

  function applyTheme(theme) {
    state.theme = theme === 'light' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', state.theme);
    saveUiPref(STORAGE_KEY_THEME, state.theme);
    if (els.themeToggleBtn) {
      els.themeToggleBtn.textContent = state.theme === 'light' ? '🌙 ダーク' : '☀ ライト';
    }
  }

  function playArrivalChime() {
    if (!state.soundEnabled) return;
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      const ctx = new Ctx();
      const now = ctx.currentTime;
      [660, 880].forEach((freq, idx) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, now + idx * 0.11);
        gain.gain.setValueAtTime(0.06, now + idx * 0.11);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.11 + 0.22);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + idx * 0.11);
        osc.stop(now + idx * 0.11 + 0.23);
      });
    } catch (_) {}
  }

  function clearLocalWorkflowStorage() {
    try {
      localStorage.removeItem(STORAGE_KEY_STATE);
    } catch (_) {}
  }

  function loadLocalWorkflowMap() {
    if (state.privacyMode || isPublicOrigin()) {
      clearLocalWorkflowStorage();
      return {};
    }
    try {
      return JSON.parse(localStorage.getItem(STORAGE_KEY_STATE) || '{}');
    } catch (_) {
      return {};
    }
  }

  function saveLocalWorkflow(id, wf) {
    if (state.privacyMode || isPublicOrigin()) {
      return;
    }
    const map = loadLocalWorkflowMap();
    map[id] = wf;
    try {
      localStorage.setItem(STORAGE_KEY_STATE, JSON.stringify(map));
    } catch (_) {}
  }

  function getDisplayRx(rx) {
    if (!rx) return rx;
    return state.privacyMode ? window.ClinicalRules.anonymizePrescription(rx) : rx;
  }

  function getDiffInfo(rawRx) {
    if (!rawRx || !window.ClinicalRules.findPreviousPrescription) {
      return { prevRaw: null, prevDisplay: null, diff: null };
    }
    const prevRaw = window.ClinicalRules.findPreviousPrescription(rawRx, state.prescriptions);
    if (!prevRaw) return { prevRaw: null, prevDisplay: null, diff: null };
    const diff = window.ClinicalRules.comparePrescriptions(rawRx, prevRaw);
    const prevDisplay = prevRaw.id
      ? getDisplayRx(prevRaw)
      : state.privacyMode
      ? {
          ...prevRaw,
          clinic: prevRaw.clinic
            ? {
                ...prevRaw.clinic,
                doctor: prevRaw.clinic.doctor ? '担当Dr (匿名化)' : '',
              }
            : prevRaw.clinic,
        }
      : prevRaw;
    return { prevRaw, prevDisplay, diff };
  }

  function updatePrivacyUi() {
    if (!els.privacyToggleBtn) return;
    if (state.privacyMode) {
      els.privacyToggleBtn.textContent = '🔒 匿名化ON';
      els.privacyToggleBtn.classList.add('is-privacy-on');
    } else {
      els.privacyToggleBtn.textContent = '🔓 実名表示';
      els.privacyToggleBtn.classList.remove('is-privacy-on');
    }
  }

  function getApiBase() {
    return (state.serverBase || '').replace(/\/+$/, '');
  }

  function formatLiveEndpointText() {
    const hostDisplay = state.endpointHost || window.location.host || 'localhost';
    const dirLabel = state.nsipsDir || 'NSIPS';
    const loadedCount = state.prescriptions.length;
    const total = Number(state.totalFiles) || 0;
    const countSuffix =
      total > loadedCount ? ` (直近${loadedCount}件 / 全${total.toLocaleString()}件)` : total > 0 ? ` (${total}件)` : '';
    return `${hostDisplay} | 監視中: ${dirLabel}${countSuffix}`;
  }

  function updatePcTransferUi() {
    if (els.copyToPcBtn) {
      els.copyToPcBtn.style.display = state.mode === 'live' ? 'inline-flex' : 'none';
    }
    if (els.autoCopyToPcCheckbox) {
      els.autoCopyToPcCheckbox.checked = Boolean(state.autoCopyToPc);
    }
  }

  function updateConnectionUi(mode, label, endpoint) {
    state.mode = mode;
    state.endpointInfo = endpoint;
    els.connectionLabel.textContent = label;
    els.endpointText.textContent = endpoint;

    els.connectionBadge.classList.remove('is-demo', 'is-offline');
    if (mode === 'demo') {
      els.connectionBadge.classList.add('is-demo');
    } else if (mode === 'offline') {
      els.connectionBadge.classList.add('is-offline');
    }
    updatePcTransferUi();
  }

  function sortPrescriptions(list) {
    return list.slice().sort((a, b) => {
      const ta = `${a.rxDate || ''} ${a.receptionTime || ''}`;
      const tb = `${b.rxDate || ''} ${b.receptionTime || ''}`;
      if (tb !== ta) return tb.localeCompare(ta);
      return String(b.receivedAt || '').localeCompare(String(a.receivedAt || ''));
    });
  }

  function upsertPrescription(rx, isLiveArrival) {
    const idx = state.prescriptions.findIndex((p) => p.id === rx.id);
    if (idx >= 0) {
      state.prescriptions[idx] = rx;
    } else {
      state.prescriptions.unshift(rx);
      if (isLiveArrival) {
        state.newlyAddedIds.add(rx.id);
        playArrivalChime();
        const disp = getDisplayRx(rx);
        showToast(`新着NSIPS受信: ${disp.patient.name} 様`);
      }
    }
    state.prescriptions = sortPrescriptions(state.prescriptions);
    if (!state.selectedId && state.prescriptions.length > 0) {
      state.selectedId = state.prescriptions[0].id;
    }
  }

  function getFilteredPrescriptions() {
    const q = state.search.trim().toLowerCase();
    return state.prescriptions.filter((rx) => {
      const status = rx.workflow?.status || '未監査';
      if (state.filter === 'sent' && status !== '送信済') return false;
      if (state.filter === 'pending' && status === '送信済') return false;

      if (state.dateFilter && rx.rxDate && rx.rxDate !== state.dateFilter) {
        return false;
      }

      if (q) {
        const dRx = getDisplayRx(rx);
        const drugStr = (dRx.drugs || []).map((d) => d.name).join(' ').toLowerCase();
        const hay = `${dRx.patient?.name || ''} ${dRx.patient?.kana || ''} ${dRx.patient?.id || ''} ${dRx.clinic?.name || ''} ${drugStr}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }

  function renderQueue() {
    const all = state.prescriptions.filter(
      (rx) => !state.dateFilter || !rx.rxDate || rx.rxDate === state.dateFilter
    );
    const sentCount = all.filter((rx) => rx.workflow?.status === '送信済').length;
    const pendingCount = all.length - sentCount;

    els.countAll.textContent = String(all.length);
    els.countPending.textContent = String(pendingCount);
    els.countSent.textContent = String(sentCount);

    const list = getFilteredPrescriptions();
    if (list.length === 0) {
      els.queueList.innerHTML =
        '<div class="empty-state">該当する処方データがありません</div>';
      return;
    }

    els.queueList.innerHTML = list
      .map((rawRx) => {
        const rx = getDisplayRx(rawRx);
        const isSelected = rx.id === state.selectedId;
        const isNew = state.newlyAddedIds.has(rx.id);
        const status = rx.workflow?.status || '未監査';
        const statusClass =
          status === '送信済'
            ? 'pill-status-sent'
            : status === '鑑査済' || status === '鑑査中'
            ? 'pill-status-checking'
            : 'pill-status-pending';

        const cancelPill =
          rx.eventType === '取消' ? '<span class="pill pill-danger">取消</span>' : '';
        const pastedPill = rx.workflow?.pastedToPharmy
          ? '<span class="pill pill-status-pasted">✓ ファーミー転記済</span>'
          : '';

        const badgesHtml = (rx.badges || [])
          .slice(0, 3)
          .map((b) => {
            const cls =
              b.tone === 'danger'
                ? 'pill-danger'
                : b.tone === 'warning'
                ? 'pill-warning'
                : 'pill-caution';
            return `<span class="pill ${cls}">⚠ ${escapeHtml(b.label)}</span>`;
          })
          .join('');

        const drugPreview = (rx.drugs || []).map((d) => d.name).join(' ');
        const qNum = rx.queueNumber ? `#${rx.queueNumber}・` : '';

        return `
          <button
            type="button"
            class="queue-card ${isSelected ? 'is-selected' : ''} ${isNew ? 'is-new' : ''}"
            data-rx-id="${escapeHtml(rx.id)}"
          >
            <div class="queue-card-top">
              <span class="queue-name">${escapeHtml(rx.patient?.name || '氏名未設定')} 様</span>
              <span class="queue-meta">${escapeHtml(qNum)}${escapeHtml(rx.receptionTime || '')}</span>
            </div>
            <div class="badge-row">
              <span class="pill ${statusClass}">${status === '送信済' ? '✓ ' : ''}${escapeHtml(status)}</span>
              ${pastedPill}
              ${cancelPill}
              ${badgesHtml}
            </div>
            <div class="queue-drugs-preview">${escapeHtml(drugPreview || '薬品データなし')}</div>
          </button>
        `;
      })
      .join('');

    els.queueList.querySelectorAll('.queue-card').forEach((btn) => {
      btn.addEventListener('click', () => {
        selectPrescription(btn.getAttribute('data-rx-id'));
      });
    });
  }

  function selectPrescription(id) {
    if (!id) return;
    state.selectedId = id;
    state.newlyAddedIds.delete(id);
    els.appShell.classList.add('mobile-detail');
    renderQueue();
    renderDetail();
    els.detailScroll.scrollTop = 0;
  }

  function navigateRelative(delta) {
    const list = getFilteredPrescriptions();
    if (list.length === 0) return;
    const idx = list.findIndex((p) => p.id === state.selectedId);
    const nextIdx = idx < 0 ? 0 : (idx + delta + list.length) % list.length;
    selectPrescription(list[nextIdx].id);
  }

  function navigateToNextPending() {
    const list = getFilteredPrescriptions();
    const candidates = list.length > 0 ? list : state.prescriptions;
    if (candidates.length === 0) return false;
    const currIdx = candidates.findIndex((p) => p.id === state.selectedId);
    for (let offset = 1; offset <= candidates.length; offset++) {
      const target = candidates[(currIdx + offset) % candidates.length];
      if (target && target.workflow?.status !== '送信済') {
        selectPrescription(target.id);
        return true;
      }
    }
    return false;
  }

  function getSelectedRx() {
    return state.prescriptions.find((p) => p.id === state.selectedId) || null;
  }

  function getOrBuildSoapText(rawRx, diffOpt) {
    const wf = rawRx.workflow || {};
    if (wf.soapText && wf.soapText.trim().length > 0) {
      return wf.soapText;
    }
    const diff = diffOpt !== undefined ? diffOpt : getDiffInfo(rawRx).diff;
    return window.ClinicalRules.buildSoapDraft(getDisplayRx(rawRx), wf, {
      privacyMode: state.privacyMode,
      diff,
    });
  }

  function getCurrentSoapText(rawRx) {
    if (!rawRx) return '';
    if (state.soapView === 'split') {
      const sEl = document.getElementById('soapSectionS');
      const oEl = document.getElementById('soapSectionO');
      const aEl = document.getElementById('soapSectionA');
      const pEl = document.getElementById('soapSectionP');
      if (sEl && oEl && aEl && pEl) {
        return window.ClinicalRules.formatSoapSections({
          S: sEl.value,
          O: oEl.value,
          A: aEl.value,
          P: pEl.value,
        });
      }
    }
    const fullEl = document.getElementById('soapTextarea');
    if (fullEl) return fullEl.value;
    return getOrBuildSoapText(rawRx);
  }

  function syncSoapInputsInPlace(soapText) {
    const fullEl = document.getElementById('soapTextarea');
    if (fullEl) fullEl.value = soapText;
    const secs = window.ClinicalRules.parseSoapSections(soapText);
    ['S', 'O', 'A', 'P'].forEach((k) => {
      const el = document.getElementById(`soapSection${k}`);
      if (el) {
        el.value = secs[k] || '';
        autoResizeTextarea(el);
      }
    });
  }

  function autoResizeTextarea(el) {
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.max(88, Math.min(360, el.scrollHeight + 2))}px`;
  }

  function isWebSpeechMode() {
    return Boolean(
      voiceController &&
        typeof voiceController.isWebSpeechAvailable === 'function' &&
        voiceController.isWebSpeechAvailable()
    );
  }

  function updateVoiceButtonsUi() {
    const mainBtn = document.getElementById('voiceDictateBtn');
    const interimEl = document.getElementById('voiceInterimText');
    if (mainBtn) {
      mainBtn.classList.toggle('is-recording', state.voiceListening);
      mainBtn.textContent = state.voiceListening
        ? `⏹ 音声停止 (【${state.voiceTarget}】)`
        : isWebSpeechMode()
        ? '🎙 音声入力'
        : '🎙 キーボード音声入力';
    }
    if (interimEl) {
      interimEl.textContent = state.voiceInterim
        ? `認識中: ${state.voiceInterim}`
        : state.voiceListening
        ? `【${state.voiceTarget}】へ聞き取り中...`
        : '';
    }
    document.querySelectorAll('.voice-target-btn').forEach((btn) => {
      btn.classList.toggle('is-active', btn.getAttribute('data-voice-target') === state.voiceTarget);
    });
    document.querySelectorAll('.soap-inline-mic').forEach((btn) => {
      const key = btn.getAttribute('data-inline-mic');
      btn.classList.toggle('is-recording', state.voiceListening && state.voiceTarget === key);
    });
  }

  function appendTextToSoapSection(rawRx, sectionKey, addition, toastMsg) {
    if (!rawRx) return;
    const clean = String(addition || '').trim();
    if (!clean) return;
    const baseText = getCurrentSoapText(rawRx);
    const nextText = window.ClinicalRules.insertTextIntoSoapSection(baseText, sectionKey, clean);
    state.manualSoapOverrides.add(rawRx.id);
    const nextWf = { ...(rawRx.workflow || {}), soapText: nextText };
    persistWorkflow(rawRx, nextWf);
    syncSoapInputsInPlace(nextText);
    if (toastMsg) showToast(toastMsg);
  }

  function isEditingDetailInput() {
    const ae = document.activeElement;
    if (!ae || !els.detailScroll || !els.detailScroll.contains(ae)) return false;
    const tag = (ae.tagName || '').toUpperCase();
    return tag === 'TEXTAREA' || tag === 'INPUT' || ae.isContentEditable;
  }

  function isLocallyDirty(id) {
    return Boolean(id && (state.localDirtyUntil.get(id) || 0) > Date.now());
  }

  function sortObjKeys(obj) {
    if (!obj || typeof obj !== 'object') return {};
    const out = {};
    Object.keys(obj)
      .sort()
      .forEach((k) => {
        out[k] = obj[k];
      });
    return out;
  }

  function canonicalWorkflowKey(wf) {
    const w = wf || {};
    return JSON.stringify({
      status: w.status || '未監査',
      soapText: String(w.soapText || ''),
      checkedDrugs: sortObjKeys(w.checkedDrugs),
      selectedS: Array.isArray(w.selectedS) ? w.selectedS : [],
      selectedOP: Array.isArray(w.selectedOP) ? w.selectedOP : [],
      checkedKasan: Array.isArray(w.checkedKasan) ? w.checkedKasan : [],
      vitals: sortObjKeys(w.vitals),
      pastedToPharmy: Boolean(w.pastedToPharmy),
      hwLen: Array.isArray(w.handwritingStrokes) ? w.handwritingStrokes.length : 0,
    });
  }

  function focusSoapSectionInput(sectionKey) {
    const key = ['S', 'O', 'A', 'P'].includes(sectionKey) ? sectionKey : 'S';
    if (state.soapView === 'split') {
      const el = document.getElementById(`soapSection${key}`);
      if (el) {
        const trimmed = el.value.trim();
        if (
          (key === 'S' && trimmed === '体調確認中（様子・訴えチップをタップして追記）') ||
          (key === 'P' &&
            trimmed === '各薬剤の用法・用量および注意点を説明（指導チップをタップして追記）。')
        ) {
          el.value = '';
        }
        el.focus();
        try {
          el.setSelectionRange(el.value.length, el.value.length);
        } catch (_) {}
        return true;
      }
    }
    const quick = document.getElementById('quickNoteInput');
    if (quick) {
      quick.focus();
      return true;
    }
    const full = document.getElementById('soapTextarea');
    if (full) {
      full.focus();
      return true;
    }
    return false;
  }

  function schedulePersistWorkflow(rawRx, nextWf, delayMs) {
    rawRx.workflow = nextWf;
    if (rawRx && rawRx.id) {
      state.localDirtyUntil.set(rawRx.id, Date.now() + 4000);
    }
    if (persistDebounceTimer) clearTimeout(persistDebounceTimer);
    persistDebounceTimer = setTimeout(() => {
      persistWorkflow(rawRx, nextWf);
    }, delayMs || 450);
  }

  function destroyHandwritingPad() {
    if (activeHandwritingPad) {
      activeHandwritingPad.destroy();
      activeHandwritingPad = null;
    }
  }

  function renderPreviousCompareHtml(prevDisplay, diff) {
    if (!prevDisplay || !diff) return '';
    const summaryPillClass = diff.isDoPrescription ? 'diff-pill-do' : 'diff-pill-changed';
    const summaryText = diff.isDoPrescription ? '✓ 完全Do処方（変更なし）' : `⚡ ${diff.summaryLabel}`;
    const prevSoap = String(prevDisplay.workflow?.soapText || prevDisplay.soapText || '').trim();
    const prevPlanLine =
      prevSoap
        .split(/\r?\n/)
        .find((l) => l.startsWith('【P】')) || '';
    const prevDrugsHtml = (prevDisplay.drugs || [])
      .map((d) => `<span class="prev-drug-tag">${escapeHtml(d.name)} ${escapeHtml(d.doseText || '')}</span>`)
      .join('');

    const bodyHtml = state.showPrevCompare
      ? `
        <div class="prev-compare-body">
          <div class="chip-group-label">前回処方（${escapeHtml(prevDisplay.rxDate || '')}）</div>
          <div class="prev-drugs-list">${prevDrugsHtml || '<span class="prev-drug-tag">処方薬記録なし</span>'}</div>
          ${prevPlanLine ? `<div class="prev-plan-highlight">${escapeHtml(prevPlanLine)}</div>` : ''}
          ${prevSoap ? `<div class="prev-soap-box">${escapeHtml(prevSoap)}</div>` : ''}
        </div>
      `
      : '';

    return `
      <section class="prev-compare-card">
        <div class="prev-compare-summary">
          <div class="prev-compare-meta">
            <span class="pill ${summaryPillClass}">${escapeHtml(summaryText)}</span>
            <span>前回: ${escapeHtml(prevDisplay.rxDate || '日付不明')}</span>
          </div>
          <div class="prev-compare-actions">
            <button id="togglePrevCompareBtn" type="button" class="btn-secondary">${state.showPrevCompare ? '▲ 比較を閉じる' : '▼ 前回薬歴を比較'}</button>
            ${prevPlanLine ? '<button id="applyPrevPlanBtn" type="button" class="btn-accent-soft">📥 前回【P】を確認反映</button>' : ''}
            ${prevSoap ? '<button id="quotePrevSoapBtn" type="button" class="btn-secondary">📋 前回SOAP引用</button>' : ''}
          </div>
        </div>
        ${bodyHtml}
      </section>
    `;
  }

  function renderDetail() {
    destroyHandwritingPad();
    const rawRx = getSelectedRx();
    if (!rawRx) {
      els.detailScroll.innerHTML = '<div class="empty-state">処方データを選択してください</div>';
      els.sendSoapBtn.textContent = '🚀 薬歴へ送信・自動出力';
      return;
    }

    const rx = getDisplayRx(rawRx);
    const { prevDisplay, diff } = getDiffInfo(rawRx);
    const wf = rawRx.workflow || {
      checkedDrugs: {},
      selectedS: [],
      selectedOP: [],
      checkedKasan: [],
      vitals: {},
      handwritingStrokes: [],
      soapText: '',
      status: '未監査',
    };

    const filteredList = getFilteredPrescriptions();
    const posIdx = filteredList.findIndex((p) => p.id === rawRx.id);
    const pendingTotal = filteredList.filter((p) => p.workflow?.status !== '送信済').length;

    const totalDrugs = (rx.drugs || []).length;
    const checkedCount = (rx.drugs || []).filter((d) => wf.checkedDrugs?.[d.id]).length;
    const status = wf.status || '未監査';

    const statusBannerClass =
      status === '送信済'
        ? 'is-sent'
        : status === '鑑査済' || status === '鑑査中'
        ? 'is-checking'
        : 'is-pending';

    const statusText =
      status === '送信済' && wf.pastedToPharmy
        ? '✓ 送信済・ファーミー転記済'
        : status === '送信済'
        ? '✓ 送信済（薬歴連携完了・PCパレット待機中）'
        : status === '鑑査済'
        ? `✓ 鑑査確認完了（${checkedCount}/${totalDrugs}）`
        : `処方監査中（${checkedCount}/${totalDrugs}品目確認済）`;

    const cancelBannerHtml =
      rx.eventType === '取消' ? '<span class="pill pill-danger">取消処方</span>' : '';

    const riskBannerHtml = (rx.badges || [])
      .map((b) => {
        const cls =
          b.tone === 'danger'
            ? 'pill-danger'
            : b.tone === 'warning'
            ? 'pill-warning'
            : 'pill-caution';
        return `<span class="pill ${cls}">⚠ ${escapeHtml(b.label)}</span>`;
      })
      .join('');

    const drugCardsHtml = (rx.drugs || [])
      .map((drug) => {
        const isChecked = Boolean(wf.checkedDrugs?.[drug.id]);
        const dDiff = diff?.drugStatuses?.[drug.id];
        let diffPill = '';
        if (dDiff) {
          const dCls =
            dDiff.status === 'do'
              ? 'diff-pill-do'
              : dDiff.status === 'added'
              ? 'diff-pill-added'
              : 'diff-pill-changed';
          diffPill = `<span class="pill ${dCls}">${escapeHtml(dDiff.label)}</span>`;
        }
        const oneDosePill = drug.oneDosePackage
          ? '<span class="pill pill-caution">一包化</span>'
          : '';
        const alerts = (rx.drugAlerts?.[drug.id] || [])
          .map((a) => `<span class="pill pill-${a.tone}">${escapeHtml(a.label)}</span>`)
          .join('');

        return `
          <button
            type="button"
            class="drug-card ${isChecked ? 'is-checked' : ''}"
            data-drug-id="${escapeHtml(drug.id)}"
          >
            <span class="drug-check" aria-hidden="true">${isChecked ? '✓' : ''}</span>
            <span class="drug-body">
              <span class="drug-name">${escapeHtml(drug.name)}</span>
              <span class="drug-meta-row">
                ${drug.doseText ? `<span class="dose-badge">${escapeHtml(drug.doseText)}</span>` : ''}
                <span class="usage-text">${escapeHtml(drug.usageText || '')} ${escapeHtml(drug.daysText || '')}</span>
                ${diffPill}
                ${oneDosePill}
                ${alerts}
              </span>
            </span>
          </button>
        `;
      })
      .join('');

    const removedCalloutHtml =
      diff && diff.removedDrugs && diff.removedDrugs.length > 0
        ? `<div class="removed-drugs-callout">⚠ 前回あり・今回なし（中止/終了確認）: ${diff.removedDrugs
            .map((d) => escapeHtml(d.name))
            .join('、')}</div>`
        : '';

    const sChipsHtml = window.ClinicalRules.S_CHIPS.map((chip) => {
      const selected = (wf.selectedS || []).includes(chip.id);
      return `
        <button
          type="button"
          class="tap-chip ${selected ? 'is-selected' : ''}"
          data-s-chip="${escapeHtml(chip.id)}"
        >+ ${escapeHtml(chip.label)}</button>
      `;
    }).join('');

    const opChipsHtml = window.ClinicalRules.OP_CHIPS.map((chip) => {
      const selected = (wf.selectedOP || []).includes(chip.id);
      return `
        <button
          type="button"
          class="tap-chip ${selected ? 'is-selected' : ''}"
          data-op-chip="${escapeHtml(chip.id)}"
        >+ ${escapeHtml(chip.label)}</button>
      `;
    }).join('');

    const kasanCandidates = window.ClinicalRules.detectKasanCandidates(rx);
    const kasanChipsHtml = kasanCandidates
      .map((k) => {
        const selected = (wf.checkedKasan || []).includes(k.id);
        return `
          <button
            type="button"
            class="tap-chip ${selected ? 'is-selected' : ''}"
            data-kasan-chip="${escapeHtml(k.id)}"
          >${selected ? '✓ ' : '+ '}${escapeHtml(k.label)}</button>
        `;
      })
      .join('');

    const quickPhrasesHtml = (window.ClinicalRules.QUICK_VOICE_PHRASES || [])
      .map(
        (qp) => `
          <button
            type="button"
            class="quick-phrase-btn"
            data-qp-section="${escapeHtml(qp.section)}"
            data-qp-text="${escapeHtml(qp.text)}"
          >${escapeHtml(qp.label)} (${escapeHtml(qp.section)})</button>
        `
      )
      .join('');

    const soapValue = getOrBuildSoapText(rawRx, diff);
    const sections = window.ClinicalRules.parseSoapSections(soapValue);
    const vitals = wf.vitals || {};
    const strokeCount = (wf.handwritingStrokes || []).length;

    const soapEditorHtml =
      state.soapView === 'split'
        ? `
          <div class="soap-split-grid">
            <div class="soap-field-card">
              <div class="soap-field-header">
                <span class="soap-field-title"><span class="soap-letter-badge is-s">S</span>主観情報（訴え・様子）</span>
                <button type="button" class="soap-inline-mic ${state.voiceListening && state.voiceTarget === 'S' ? 'is-recording' : ''}" data-inline-mic="S" title="【S】へ音声入力">🎙</button>
              </div>
              <textarea id="soapSectionS" class="soap-section-textarea" data-soap-sec="S" spellcheck="false">${escapeHtml(sections.S)}</textarea>
            </div>
            <div class="soap-field-card">
              <div class="soap-field-header">
                <span class="soap-field-title"><span class="soap-letter-badge is-o">O</span>客観情報（処方・数値・監査）</span>
                <button type="button" class="soap-inline-mic ${state.voiceListening && state.voiceTarget === 'O' ? 'is-recording' : ''}" data-inline-mic="O" title="【O】へ音声入力">🎙</button>
              </div>
              <textarea id="soapSectionO" class="soap-section-textarea" data-soap-sec="O" spellcheck="false">${escapeHtml(sections.O)}</textarea>
            </div>
            <div class="soap-field-card">
              <div class="soap-field-header">
                <span class="soap-field-title"><span class="soap-letter-badge is-a">A</span>薬学的評価・算定根拠</span>
                <button type="button" class="soap-inline-mic ${state.voiceListening && state.voiceTarget === 'A' ? 'is-recording' : ''}" data-inline-mic="A" title="【A】へ音声入力">🎙</button>
              </div>
              <textarea id="soapSectionA" class="soap-section-textarea" data-soap-sec="A" spellcheck="false">${escapeHtml(sections.A)}</textarea>
            </div>
            <div class="soap-field-card">
              <div class="soap-field-header">
                <span class="soap-field-title"><span class="soap-letter-badge is-p">P</span>指導内容・次回確認計画</span>
                <button type="button" class="soap-inline-mic ${state.voiceListening && state.voiceTarget === 'P' ? 'is-recording' : ''}" data-inline-mic="P" title="【P】へ音声入力">🎙</button>
              </div>
              <textarea id="soapSectionP" class="soap-section-textarea" data-soap-sec="P" spellcheck="false">${escapeHtml(sections.P)}</textarea>
            </div>
          </div>
        `
        : `
          <div class="soap-editor-wrap">
            <div class="chip-group-label">▼ 完成SOAPテキスト（次回確認計画込み・編集可能）</div>
            <textarea id="soapTextarea" class="soap-textarea" spellcheck="false">${escapeHtml(soapValue)}</textarea>
          </div>
        `;

    const inkColors = [
      { value: '#0f172a', label: '黒インク' },
      { value: '#dc2626', label: '赤インク' },
      { value: '#059669', label: '緑インク' },
    ];
    const hwWidths = [
      { value: 2, label: '細' },
      { value: 3, label: '中' },
      { value: 6, label: '太' },
    ];

    const handwritingBodyHtml = state.showHandwriting
      ? `
        <div class="handwriting-toolbar">
          <div class="ink-group">
            ${inkColors
              .map(
                (c) => `<button type="button" class="ink-dot ${!state.hwEraser && state.hwColor === c.value ? 'is-active' : ''}" data-ink-color="${c.value}" style="background:${c.value};" title="${c.label}" aria-label="${c.label}"></button>`
              )
              .join('')}
          </div>
          ${hwWidths
            .map(
              (w) => `<button type="button" class="hw-tool-btn ${!state.hwEraser && state.hwWidth === w.value ? 'is-active' : ''}" data-hw-width="${w.value}">${w.label}</button>`
            )
            .join('')}
          <button id="hwEraserBtn" type="button" class="hw-tool-btn ${state.hwEraser ? 'is-active' : ''}">消しゴム</button>
          <button id="hwPencilOnlyBtn" type="button" class="hw-tool-btn ${state.hwPencilOnly ? 'is-active' : ''}">✏ Pencil専用</button>
          <button id="hwUndoBtn" type="button" class="hw-tool-btn">↩ 戻す</button>
          <button id="hwClearBtn" type="button" class="hw-tool-btn">🗑 消去</button>
          <button id="hwExportPngBtn" type="button" class="hw-tool-btn">🖼 PNG保存</button>
        </div>
        <div class="handwriting-canvas-wrap">
          <canvas id="handwritingCanvas" class="handwriting-canvas" aria-label="Apple Pencil 手書きメモ"></canvas>
        </div>
      `
      : '';

    const rawHtml = state.showRaw
      ? `
        <section class="section-card">
          <div class="section-header">
            <h3 class="section-title">受信生データ (${escapeHtml(rx.sourceFile || '')} / ${escapeHtml(rx.format || 'NSIPS')})</h3>
          </div>
          <pre class="raw-box">${escapeHtml((rx.rawLines || []).join('\n') || '生データなし')}</pre>
        </section>
      `
      : '';

    els.detailScroll.innerHTML = `
      <section class="patient-header">
        <div class="patient-title-row">
          <div class="patient-name-wrap">
            <h2 class="patient-name">${escapeHtml(rx.patient?.name || '')} 様</h2>
            <span class="patient-kana">(${escapeHtml(rx.patient?.kana || '')})</span>
            ${cancelBannerHtml}
          </div>
          <div class="patient-nav-row">
            <button id="prevPatientBtn" type="button" class="icon-btn" title="前の患者 (Alt+↑)">◀ 前</button>
            <span class="nav-pending-label">${posIdx >= 0 ? `${posIdx + 1}/${filteredList.length}` : ''} 未完了${pendingTotal}</span>
            <button id="nextPatientBtn" type="button" class="icon-btn" title="次の患者 (Alt+↓)">次 ▶</button>
          </div>
        </div>
        <div class="badge-row">${riskBannerHtml}</div>
        <div class="patient-sub-row">
          <span>ID: ${escapeHtml(rx.patient?.id || '---')}</span>
          <span>${escapeHtml(rx.patient?.ageCategory || '成人')}</span>
          <span>${escapeHtml(rx.rxDate || '')} ${escapeHtml(rx.receptionTime || '')}</span>
          <span class="clinic-chip">🏥 ${escapeHtml(rx.clinic?.name || '')}${rx.clinic?.doctor ? ` (${escapeHtml(rx.clinic.doctor)})` : ''}</span>
        </div>
        <div class="status-banner ${statusBannerClass}">${escapeHtml(statusText)}</div>
      </section>

      ${renderPreviousCompareHtml(prevDisplay, diff)}

      <section class="section-card">
        <div class="section-header">
          <h3 class="section-title">
            <span class="step-badge">1</span>
            <span>処方鑑査チェック（${checkedCount} / ${totalDrugs} 品目）</span>
          </h3>
          <button id="checkAllDrugsBtn" type="button" class="btn-secondary">✓ すべて確認済にする</button>
        </div>
        <div class="drug-grid">${drugCardsHtml || '<div class="empty-state">薬剤レコードがありません</div>'}</div>
        ${removedCalloutHtml}
      </section>

      <section class="section-card">
        <div class="section-header">
          <h3 class="section-title">
            <span class="step-badge">2</span>
            <span>投薬・服薬指導 & SOAP高速作成</span>
          </h3>
          <div class="section-header-actions">
            <button id="autoStablePresetBtn" type="button" class="btn-accent-soft">✨ 前回同様・オート完成</button>
            <button id="regenSoapBtn" type="button" class="btn-secondary">↻ SOAP自動再生成</button>
            <div class="segmented-control" role="group" aria-label="SOAP表示切替">
              <button type="button" class="segment-btn ${state.soapView === 'split' ? 'is-active' : ''}" data-soap-view="split">S/O/A/P分割</button>
              <button type="button" class="segment-btn ${state.soapView === 'full' ? 'is-active' : ''}" data-soap-view="full">一括テキスト</button>
            </div>
          </div>
        </div>

        <div class="voice-bar">
          <div class="voice-controls-row">
            <button id="voiceDictateBtn" type="button" class="btn-voice ${state.voiceListening ? 'is-recording' : ''}">
              ${
                state.voiceListening
                  ? `⏹ 音声停止 (【${escapeHtml(state.voiceTarget)}】)`
                  : isWebSpeechMode()
                  ? '🎙 音声入力'
                  : '🎙 キーボード音声入力'
              }
            </button>
            <div class="voice-target-group" role="group" aria-label="音声・メモ追記先">
              ${['S', 'O', 'A', 'P']
                .map(
                  (k) => `<button type="button" class="voice-target-btn ${state.voiceTarget === k ? 'is-active' : ''}" data-voice-target="${k}">${k}</button>`
                )
                .join('')}
            </div>
            <span id="voiceInterimText" class="voice-interim">${escapeHtml(state.voiceInterim)}</span>
          </div>
          ${
            isWebSpeechMode()
              ? ''
              : '<div class="voice-lan-hint">💡 LAN(http)接続中は、上のボタンまたは各枠をタップ → <strong>iPadキーボード右下の 🎙 マイク</strong>で音声入力できます（オフライン高精度）</div>'
          }
          <div class="quick-note-row">
            <input id="quickNoteInput" type="text" class="quick-note-input" placeholder="スクリブル / 音声入力 / 短文メモをここに入力して【${escapeHtml(state.voiceTarget)}】へ追記...">
            <button id="quickNoteAddBtn" type="button" class="btn-primary-sm">追記</button>
          </div>
          <div class="quick-phrase-strip">${quickPhrasesHtml}</div>
        </div>

        <div class="vitals-grid">
          <label class="vital-field">
            <span class="vital-label">血圧</span>
            <input type="text" class="vital-input" data-vital-key="bp" placeholder="例: 128/76" value="${escapeHtml(vitals.bp || '')}">
          </label>
          <label class="vital-field">
            <span class="vital-label">HbA1c</span>
            <input type="text" class="vital-input" data-vital-key="hba1c" placeholder="例: 6.8%" value="${escapeHtml(vitals.hba1c || '')}">
          </label>
          <label class="vital-field">
            <span class="vital-label">体重</span>
            <input type="text" class="vital-input" data-vital-key="weight" placeholder="例: 62kg" value="${escapeHtml(vitals.weight || '')}">
          </label>
          <label class="vital-field">
            <span class="vital-label">残薬</span>
            <input type="text" class="vital-input" data-vital-key="leftover" placeholder="例: 3日分 / なし" value="${escapeHtml(vitals.leftover || '')}">
          </label>
        </div>

        <div class="chip-group">
          <div class="chip-group-label">▼ 算定加算・算定根拠 (タップで個別指導対応文を【A】に自動追記)</div>
          <div class="chip-list">${kasanChipsHtml}</div>
        </div>

        <div class="chip-group">
          <div class="chip-group-label">▼ 患者様の様子・訴え (タップで【S】に追記)</div>
          <div class="chip-list">${sChipsHtml}</div>
        </div>

        <div class="chip-group">
          <div class="chip-group-label">▼ 確認・指導ポイント (タップで【O】【P】に追記)</div>
          <div class="chip-list">${opChipsHtml}</div>
        </div>

        ${soapEditorHtml}

        <div class="handwriting-panel">
          <div class="handwriting-header">
            <div style="display:flex; align-items:center; gap:8px;">
              <strong>✏ 手書きメモ（Apple Pencil対応）</strong>
              ${strokeCount > 0 ? `<span class="pill pill-status-checking" id="hwCountBadge">メモあり (${strokeCount})</span>` : '<span class="pill pill-status-pending" id="hwCountBadge">未記入</span>'}
            </div>
            <button id="toggleHandwritingBtn" type="button" class="btn-secondary">${state.showHandwriting ? '▲ メモを閉じる' : '▼ メモを開く'}</button>
          </div>
          ${handwritingBodyHtml}
        </div>
      </section>

      ${rawHtml}
    `;

    els.sendSoapBtn.textContent =
      status === '送信済' ? '🚀 再アップ (出力・完了済)' : '🚀 薬歴へ送信・自動出力';

    // Bind navigation
    const prevBtn = document.getElementById('prevPatientBtn');
    const nextBtn = document.getElementById('nextPatientBtn');
    if (prevBtn) prevBtn.addEventListener('click', () => navigateRelative(-1));
    if (nextBtn) nextBtn.addEventListener('click', () => navigateRelative(1));

    // Bind previous comparison actions
    const togglePrevBtn = document.getElementById('togglePrevCompareBtn');
    if (togglePrevBtn) {
      togglePrevBtn.addEventListener('click', () => {
        state.showPrevCompare = !state.showPrevCompare;
        renderDetail();
      });
    }
    const applyPrevPlanBtn = document.getElementById('applyPrevPlanBtn');
    if (applyPrevPlanBtn && prevDisplay) {
      applyPrevPlanBtn.addEventListener('click', () => {
        const prevSoap = String(prevDisplay.workflow?.soapText || prevDisplay.soapText || '');
        const pLine = prevSoap.split(/\r?\n/).find((l) => l.startsWith('【P】')) || '';
        const cleaned = pLine.replace(/^【P】\s*/, '').trim();
        if (cleaned) {
          appendTextToSoapSection(rawRx, 'S', `前回計画確認(${cleaned})。`, '前回【P】の確認事項を【S】へ反映しました');
        }
      });
    }
    const quotePrevSoapBtn = document.getElementById('quotePrevSoapBtn');
    if (quotePrevSoapBtn && prevDisplay) {
      quotePrevSoapBtn.addEventListener('click', () => {
        const prevSoap = String(prevDisplay.workflow?.soapText || prevDisplay.soapText || '').trim();
        if (!prevSoap) return;
        state.manualSoapOverrides.add(rawRx.id);
        const nextWf = { ...(rawRx.workflow || {}), soapText: prevSoap };
        persistWorkflow(rawRx, nextWf);
        syncSoapInputsInPlace(prevSoap);
        showToast('前回SOAPを引用しました（必要に応じて編集してください）');
      });
    }

    // Bind drug cards
    els.detailScroll.querySelectorAll('.drug-card').forEach((card) => {
      card.addEventListener('click', () => {
        const drugId = card.getAttribute('data-drug-id');
        toggleDrugCheck(rawRx, drugId);
      });
    });

    const checkAllBtn = document.getElementById('checkAllDrugsBtn');
    if (checkAllBtn) {
      checkAllBtn.addEventListener('click', () => checkAllDrugs(rawRx));
    }

    const autoStableBtn = document.getElementById('autoStablePresetBtn');
    if (autoStableBtn) {
      autoStableBtn.addEventListener('click', () => {
        state.manualSoapOverrides.delete(rawRx.id);
        const nextWf = window.ClinicalRules.applyStablePreset(
          getDisplayRx(rawRx),
          rawRx.workflow,
          { privacyMode: state.privacyMode, diff }
        );
        persistWorkflow(rawRx, nextWf);
        renderQueue();
        renderDetail();
        showToast('全品目チェック・加算根拠・SOAPを自動完成しました');
      });
    }

    const regenBtn = document.getElementById('regenSoapBtn');
    if (regenBtn) {
      regenBtn.addEventListener('click', () => {
        state.manualSoapOverrides.delete(rawRx.id);
        const draft = window.ClinicalRules.buildSoapDraft(getDisplayRx(rawRx), rawRx.workflow, {
          privacyMode: state.privacyMode,
          diff,
        });
        persistWorkflow(rawRx, { ...(rawRx.workflow || {}), soapText: draft });
        syncSoapInputsInPlace(draft);
        showToast('SOAPを再生成しました');
      });
    }

    // Bind SOAP view segmented control
    els.detailScroll.querySelectorAll('[data-soap-view]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const currentText = getCurrentSoapText(rawRx);
        rawRx.workflow = { ...(rawRx.workflow || {}), soapText: currentText };
        state.soapView = btn.getAttribute('data-soap-view');
        saveUiPref(STORAGE_KEY_SOAP_VIEW, state.soapView);
        renderDetail();
      });
    });

    // Bind voice bar controls
    const voiceBtn = document.getElementById('voiceDictateBtn');
    if (voiceBtn && voiceController) {
      voiceBtn.addEventListener('mousedown', (e) => e.preventDefault());
      voiceBtn.addEventListener('click', () => {
        voiceController.toggle(state.voiceTarget);
      });
    }
    els.detailScroll.querySelectorAll('[data-voice-target]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const key = btn.getAttribute('data-voice-target');
        state.voiceTarget = key;
        if (voiceController) voiceController.setTarget(key);
        const qInput = document.getElementById('quickNoteInput');
        if (qInput) qInput.placeholder = `スクリブル / 音声入力 / 短文メモをここに入力して【${key}】へ追記...`;
        updateVoiceButtonsUi();
      });
    });
    els.detailScroll.querySelectorAll('[data-inline-mic]').forEach((btn) => {
      btn.addEventListener('mousedown', (e) => e.preventDefault());
      btn.addEventListener('click', () => {
        const key = btn.getAttribute('data-inline-mic');
        state.voiceTarget = key;
        if (voiceController) voiceController.toggle(key);
        updateVoiceButtonsUi();
      });
    });

    const quickNoteInput = document.getElementById('quickNoteInput');
    const quickNoteAddBtn = document.getElementById('quickNoteAddBtn');
    const submitQuickNote = () => {
      if (!quickNoteInput) return;
      const val = quickNoteInput.value.trim();
      if (!val) return;
      appendTextToSoapSection(rawRx, state.voiceTarget, val, `【${state.voiceTarget}】へ追記しました`);
      quickNoteInput.value = '';
    };
    if (quickNoteAddBtn) quickNoteAddBtn.addEventListener('click', submitQuickNote);
    if (quickNoteInput) {
      quickNoteInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !e.isComposing) {
          e.preventDefault();
          submitQuickNote();
        }
      });
    }

    els.detailScroll.querySelectorAll('[data-qp-text]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const sec = btn.getAttribute('data-qp-section') || state.voiceTarget;
        const txt = btn.getAttribute('data-qp-text') || '';
        appendTextToSoapSection(rawRx, sec, txt, `【${sec}】へ定型文を追記しました`);
      });
    });

    // Bind vitals inputs (no full re-render on typing to preserve iPad focus)
    els.detailScroll.querySelectorAll('[data-vital-key]').forEach((input) => {
      const updateVitals = (shouldPersistNow) => {
        const key = input.getAttribute('data-vital-key');
        const nextVitals = { ...(rawRx.workflow?.vitals || {}), [key]: input.value };
        const nextWf = { ...(rawRx.workflow || {}), vitals: nextVitals };
        if (!state.manualSoapOverrides.has(rawRx.id)) {
          const draft = window.ClinicalRules.buildSoapDraft(getDisplayRx(rawRx), nextWf, {
            privacyMode: state.privacyMode,
            diff,
          });
          nextWf.soapText = draft;
          syncSoapInputsInPlace(draft);
        }
        if (shouldPersistNow) persistWorkflow(rawRx, nextWf);
        else schedulePersistWorkflow(rawRx, nextWf, 400);
      };
      input.addEventListener('input', () => updateVitals(false));
      input.addEventListener('blur', () => updateVitals(true));
    });

    // Bind chips
    els.detailScroll.querySelectorAll('[data-kasan-chip]').forEach((chipBtn) => {
      chipBtn.addEventListener('click', () => {
        toggleChip(rawRx, 'checkedKasan', chipBtn.getAttribute('data-kasan-chip'));
      });
    });
    els.detailScroll.querySelectorAll('[data-s-chip]').forEach((chipBtn) => {
      chipBtn.addEventListener('click', () => {
        toggleChip(rawRx, 'selectedS', chipBtn.getAttribute('data-s-chip'));
      });
    });
    els.detailScroll.querySelectorAll('[data-op-chip]').forEach((chipBtn) => {
      chipBtn.addEventListener('click', () => {
        toggleChip(rawRx, 'selectedOP', chipBtn.getAttribute('data-op-chip'));
      });
    });

    // Bind split or full SOAP textareas
    if (state.soapView === 'split') {
      els.detailScroll.querySelectorAll('[data-soap-sec]').forEach((ta) => {
        autoResizeTextarea(ta);
        ta.addEventListener('input', () => {
          autoResizeTextarea(ta);
          state.manualSoapOverrides.add(rawRx.id);
          const merged = getCurrentSoapText(rawRx);
          schedulePersistWorkflow(rawRx, { ...(rawRx.workflow || {}), soapText: merged }, 450);
        });
        ta.addEventListener('blur', () => {
          const merged = getCurrentSoapText(rawRx);
          persistWorkflow(rawRx, { ...(rawRx.workflow || {}), soapText: merged });
        });
      });
    } else {
      const textarea = document.getElementById('soapTextarea');
      if (textarea) {
        textarea.addEventListener('input', () => {
          state.manualSoapOverrides.add(rawRx.id);
          schedulePersistWorkflow(rawRx, { ...(rawRx.workflow || {}), soapText: textarea.value }, 450);
        });
        textarea.addEventListener('blur', () => {
          persistWorkflow(rawRx, { ...(rawRx.workflow || {}), soapText: textarea.value });
        });
      }
    }

    // Bind handwriting panel
    const toggleHwBtn = document.getElementById('toggleHandwritingBtn');
    if (toggleHwBtn) {
      toggleHwBtn.addEventListener('click', () => {
        state.showHandwriting = !state.showHandwriting;
        renderDetail();
      });
    }

    if (state.showHandwriting && window.IpadInput) {
      const canvas = document.getElementById('handwritingCanvas');
      const hwBadge = document.getElementById('hwCountBadge');
      const updateHwBadge = (strokes) => {
        if (!hwBadge) return;
        const count = (strokes || []).length;
        if (count > 0) {
          hwBadge.textContent = `メモあり (${count})`;
          hwBadge.className = 'pill pill-status-checking';
        } else {
          hwBadge.textContent = '未記入';
          hwBadge.className = 'pill pill-status-pending';
        }
      };

      activeHandwritingPad = window.IpadInput.mountHandwritingPad(canvas, {
        initialStrokes: wf.handwritingStrokes || [],
        getColor: () => state.hwColor,
        getWidth: () => state.hwWidth,
        isEraser: () => state.hwEraser,
        isPencilOnly: () => state.hwPencilOnly,
        onChange: (nextStrokes) => {
          updateHwBadge(nextStrokes);
          const nextWf = { ...(rawRx.workflow || {}), handwritingStrokes: nextStrokes };
          rawRx.workflow = nextWf;
          if (hwPersistTimer) clearTimeout(hwPersistTimer);
          hwPersistTimer = setTimeout(() => persistWorkflow(rawRx, nextWf), 450);
        },
      });

      els.detailScroll.querySelectorAll('[data-ink-color]').forEach((btn) => {
        btn.addEventListener('click', () => {
          state.hwColor = btn.getAttribute('data-ink-color');
          state.hwEraser = false;
          els.detailScroll.querySelectorAll('[data-ink-color]').forEach((b) => b.classList.toggle('is-active', b === btn));
          const eraserBtn = document.getElementById('hwEraserBtn');
          if (eraserBtn) eraserBtn.classList.remove('is-active');
        });
      });
      els.detailScroll.querySelectorAll('[data-hw-width]').forEach((btn) => {
        btn.addEventListener('click', () => {
          state.hwWidth = Number(btn.getAttribute('data-hw-width')) || 3;
          state.hwEraser = false;
          els.detailScroll.querySelectorAll('[data-hw-width]').forEach((b) => b.classList.toggle('is-active', b === btn));
          const eraserBtn = document.getElementById('hwEraserBtn');
          if (eraserBtn) eraserBtn.classList.remove('is-active');
        });
      });

      const eraserBtn = document.getElementById('hwEraserBtn');
      if (eraserBtn) {
        eraserBtn.addEventListener('click', () => {
          state.hwEraser = !state.hwEraser;
          eraserBtn.classList.toggle('is-active', state.hwEraser);
        });
      }
      const pencilOnlyBtn = document.getElementById('hwPencilOnlyBtn');
      if (pencilOnlyBtn) {
        pencilOnlyBtn.addEventListener('click', () => {
          state.hwPencilOnly = !state.hwPencilOnly;
          pencilOnlyBtn.classList.toggle('is-active', state.hwPencilOnly);
          showToast(state.hwPencilOnly ? 'Apple Pencil専用モードON（手のひら誤反応を防止）' : '指・Pencil両用モードに切替');
        });
      }
      const undoBtn = document.getElementById('hwUndoBtn');
      if (undoBtn) {
        undoBtn.addEventListener('click', () => activeHandwritingPad && activeHandwritingPad.undo());
      }
      const clearBtn = document.getElementById('hwClearBtn');
      if (clearBtn) {
        clearBtn.addEventListener('click', () => activeHandwritingPad && activeHandwritingPad.clear());
      }
      const exportPngBtn = document.getElementById('hwExportPngBtn');
      if (exportPngBtn) {
        exportPngBtn.addEventListener('click', () => {
          if (!activeHandwritingPad) return;
          const dataUrl = activeHandwritingPad.exportPngDataUrl();
          const a = document.createElement('a');
          a.href = dataUrl;
          const safeId = String(rawRx.id || Date.now()).replace(/[^\w.-]/g, '_');
          a.download = `memo_${safeId}.png`;
          document.body.appendChild(a);
          a.click();
          document.body.removeChild(a);
          showToast('手書きメモをPNG画像で保存しました');
        });
      }
    }
  }

  async function persistWorkflow(rx, nextWorkflow) {
    rx.workflow = nextWorkflow;
    if (rx && rx.id) {
      state.localDirtyUntil.set(rx.id, Date.now() + 4000);
    }
    saveLocalWorkflow(rx.id, nextWorkflow);

    if (state.mode === 'live') {
      try {
        await fetch(`${getApiBase()}/api/prescriptions/${encodeURIComponent(rx.id)}/state`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(nextWorkflow),
        });
      } catch (_) {}
    }
  }

  function computeAuditStatus(rx, checkedDrugs, currentStatus) {
    if (currentStatus === '送信済') return '送信済';
    const total = (rx.drugs || []).length;
    const count = (rx.drugs || []).filter((d) => checkedDrugs[d.id]).length;
    if (total > 0 && count === total) return '鑑査済';
    if (count > 0) return '鑑査中';
    return '未監査';
  }

  function toggleDrugCheck(rx, drugId) {
    const wf = rx.workflow || { checkedDrugs: {}, selectedS: [], selectedOP: [], soapText: '', status: '未監査' };
    const checkedDrugs = { ...(wf.checkedDrugs || {}), [drugId]: !wf.checkedDrugs?.[drugId] };
    const status = computeAuditStatus(rx, checkedDrugs, wf.status);
    const nextWf = { ...wf, checkedDrugs, status };
    if (!state.manualSoapOverrides.has(rx.id)) {
      const { diff } = getDiffInfo(rx);
      nextWf.soapText = window.ClinicalRules.buildSoapDraft(getDisplayRx(rx), nextWf, {
        privacyMode: state.privacyMode,
        diff,
      });
    }
    persistWorkflow(rx, nextWf);
    renderQueue();
    renderDetail();
  }

  function checkAllDrugs(rx) {
    const wf = rx.workflow || { checkedDrugs: {}, selectedS: [], selectedOP: [], soapText: '', status: '未監査' };
    const checkedDrugs = {};
    (rx.drugs || []).forEach((d) => {
      checkedDrugs[d.id] = true;
    });
    const status = computeAuditStatus(rx, checkedDrugs, wf.status);
    const nextWf = { ...wf, checkedDrugs, status };
    if (!state.manualSoapOverrides.has(rx.id)) {
      const { diff } = getDiffInfo(rx);
      nextWf.soapText = window.ClinicalRules.buildSoapDraft(getDisplayRx(rx), nextWf, {
        privacyMode: state.privacyMode,
        diff,
      });
    }
    persistWorkflow(rx, nextWf);
    renderQueue();
    renderDetail();
    showToast('全品目を監査確認済にしました');
  }

  function toggleChip(rx, field, chipId) {
    const wf = rx.workflow || { checkedDrugs: {}, selectedS: [], selectedOP: [], soapText: '', status: '未監査' };
    const list = Array.isArray(wf[field]) ? wf[field].slice() : [];
    const idx = list.indexOf(chipId);
    if (idx >= 0) {
      list.splice(idx, 1);
    } else {
      list.push(chipId);
    }
    const nextWf = { ...wf, [field]: list };
    if (!state.manualSoapOverrides.has(rx.id)) {
      const { diff } = getDiffInfo(rx);
      nextWf.soapText = window.ClinicalRules.buildSoapDraft(getDisplayRx(rx), nextWf, {
        privacyMode: state.privacyMode,
        diff,
      });
    }
    persistWorkflow(rx, nextWf);
    renderDetail();
  }

  async function copySoapToClipboard() {
    const rx = getSelectedRx();
    if (!rx) return;
    const text = getCurrentSoapText(rx);
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        const ta = document.createElement('textarea');
        ta.value = text;
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
      }
      showToast('SOAP薬歴をiPadクリップボードにコピーしました');
    } catch (_) {
      showToast('コピーに失敗しました（テキストを選択してコピーしてください）');
    }
  }

  async function copySoapToPcClipboard() {
    const rawRx = getSelectedRx();
    if (!rawRx) return;
    if (state.mode !== 'live') {
      showToast('LANサーバー接続時にファーミーPCへ直接コピーできます');
      return;
    }
    const text = getCurrentSoapText(rawRx);
    if (!text.trim()) {
      showToast('コピーするSOAPが空です');
      return;
    }
    const disp = getDisplayRx(rawRx);
    try {
      const res = await fetch(`${getApiBase()}/api/clipboard`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text,
          id: disp.id,
          patientName: disp.patient?.name || '',
          patientId: disp.patient?.id || '',
          section: 'FULL',
          label: 'iPad手動コピー(全文)',
        }),
      });
      if (!res.ok) throw new Error('clipboard request failed');
      const data = await res.json();
      if (data.hostClipboard) {
        showToast('ファーミーPCへコピーしました（ファーミーで Ctrl+V）');
      } else {
        showToast('PC転記パレットへ送りました（パレットからコピーまたは Ctrl+V）');
      }
    } catch (_) {
      showToast('PCへのコピーに失敗しました（サーバー接続を確認してください）');
    }
  }

  function downloadBlob(data, mimeType, fileName) {
    const blob = new Blob([data], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  async function writeToBrowserSsdFolder(rx, wf) {
    if (!state.ssdDirHandle) return false;
    try {
      const safeId = String(rx.id || `rx_${Date.now()}`).replace(/[^\w.-]/g, '_');
      const ym = String(rx.rxDate || new Date().toISOString().slice(0, 10)).slice(0, 7) || 'archive';
      const monthDir = await state.ssdDirHandle.getDirectoryHandle(ym, { create: true });

      const csvHandle = await monthDir.getFileHandle(`CZK_${safeId}.csv`, { create: true });
      const csvWriter = await csvHandle.createWritable();
      await csvWriter.write(window.JahisExport.buildJahisCzkCsv(rx, wf, { shiftJis: true }));
      await csvWriter.close();

      const txtHandle = await monthDir.getFileHandle(`SOAP_${safeId}.txt`, { create: true });
      const txtWriter = await txtHandle.createWritable();
      await txtWriter.write(window.JahisExport.buildYakurekiText(rx, wf));
      await txtWriter.close();
      return true;
    } catch (err) {
      console.warn('SSD folder write error:', err);
      return false;
    }
  }

  function downloadCurrentJahisCsv() {
    const rawRx = getSelectedRx();
    if (!rawRx) return;
    const rx = getDisplayRx(rawRx);
    const wf = {
      ...(rawRx.workflow || {}),
      soapText: getCurrentSoapText(rawRx),
    };
    const bytes = window.JahisExport.buildJahisCzkCsv(rx, wf, { shiftJis: true });
    const safeId = String(rx.id || Date.now()).replace(/[^\w.-]/g, '_');
    downloadBlob(bytes, 'text/csv;charset=shift_jis', `CZK_${safeId}.csv`);
    showToast('JAHIS連携CSV (Shift-JIS) を保存しました（「ファイル」からSSDへ保存可能）');
  }

  function downloadBatchCsv() {
    const sent = state.prescriptions.filter((p) => p.workflow?.status === '送信済');
    const targets = sent.length > 0 ? sent : state.prescriptions;
    if (targets.length === 0) {
      showToast('出力対象の処方データがありません');
      return;
    }
    const list = targets.map((r) => getDisplayRx(r));
    const csv = window.JahisExport.buildBatchExportCsv(list);
    const ymd = new Date().toISOString().slice(0, 10);
    downloadBlob(csv, 'text/csv;charset=utf-8', `yakureki_${ymd}.csv`);
    showToast(`${list.length}件の薬歴まとめCSVを出力しました`);
  }

  function downloadSsdArchiveTxt() {
    const sent = state.prescriptions.filter((p) => p.workflow?.status === '送信済');
    const targets = sent.length > 0 ? sent : state.prescriptions;
    if (targets.length === 0) {
      showToast('保存対象の薬歴がありません');
      return;
    }
    const blocks = targets.map((r) => {
      const disp = getDisplayRx(r);
      return window.JahisExport.buildYakurekiText(disp, disp.workflow || r.workflow || {});
    });
    const ymd = new Date().toISOString().slice(0, 10);
    downloadBlob(blocks.join('\r\n'), 'text/plain;charset=utf-8', `yakureki_SSD_${ymd}.txt`);
    showToast(`SSD保存用アーカイブ (${targets.length}件) を出力しました`);
  }

  async function markPrescriptionSent(advanceToNext) {
    const rawRx = getSelectedRx();
    if (!rawRx) return;
    if (persistDebounceTimer) clearTimeout(persistDebounceTimer);
    if (hwPersistTimer) clearTimeout(hwPersistTimer);

    const soapText = getCurrentSoapText(rawRx);
    const checkedDrugs = { ...(rawRx.workflow?.checkedDrugs || {}) };
    (rawRx.drugs || []).forEach((d) => {
      checkedDrugs[d.id] = true;
    });
    const nextWf = {
      ...(rawRx.workflow || {}),
      checkedDrugs,
      soapText,
      status: '送信済',
      sentAt: new Date().toISOString(),
      pastedToPharmy: false,
    };
    await persistWorkflow(rawRx, nextWf);

    const disp = getDisplayRx(rawRx);
    let exportedToServer = false;
    let savedToSsd = false;
    let copiedToPc = false;

    if (state.mode === 'live') {
      try {
        const jahisCsv = window.JahisExport.buildJahisCzkCsv(disp, nextWf, { shiftJis: false });
        const yakurekiText = window.JahisExport.buildYakurekiText(disp, nextWf);
        const safeId = String(disp.id || Date.now()).replace(/[^\w.-]/g, '_');
        const ymd = new Date().toISOString().slice(0, 10).replace(/-/g, '');
        const indexLine = `${disp.queueNumber || '1'},1,${ymd},CZK_${safeId}.csv\r\n`;

        const res = await fetch(`${getApiBase()}/api/export-yakureki`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            id: disp.id,
            prescription: disp,
            workflow: nextWf,
            soapText,
            copyToPcClipboard: state.autoCopyToPc,
            jahisCsv,
            indexLine,
            yakurekiText,
          }),
        });
        if (res.ok) {
          const resJson = await res.json();
          exportedToServer = Boolean(resJson.ok);
          savedToSsd = Boolean(resJson.ssdDir);
          copiedToPc = Boolean(resJson.copiedToPc);
        }
      } catch (_) {}
    }

    if (state.ssdDirHandle) {
      const ok = await writeToBrowserSsdFolder(disp, nextWf);
      if (ok) savedToSsd = true;
    }

    let movedNext = false;
    if (advanceToNext) {
      movedNext = navigateToNextPending();
    }
    if (!movedNext) {
      renderQueue();
      renderDetail();
    }

    const baseMsg =
      exportedToServer && savedToSsd
        ? `${disp.patient?.name || ''} 様：共有フォルダ＆SSDへ出力`
        : exportedToServer
        ? `${disp.patient?.name || ''} 様：JAHIS出力＆完了`
        : savedToSsd
        ? `${disp.patient?.name || ''} 様：SSD保存＆完了`
        : `${disp.patient?.name || ''} 様：完了`;
    const pcSuffix = copiedToPc ? '・PC自動コピー済(Ctrl+V)' : '';
    if (advanceToNext) {
      showToast(
        movedNext
          ? `${baseMsg}${pcSuffix} → 次の未完了患者を開きました`
          : `${baseMsg}${pcSuffix}（未完了はすべて完了しました！）`
      );
    } else {
      showToast(`${baseMsg}${pcSuffix}`);
    }
  }

  // Live SSE / Polling Connection
  function disconnectLive() {
    if (state.eventSource) {
      state.eventSource.close();
      state.eventSource = null;
    }
    if (state.livePollTimer) {
      clearInterval(state.livePollTimer);
      state.livePollTimer = null;
    }
  }

  function applyApiPayload(data, notifyNew) {
    const dirChanged = Boolean(data.nsipsDir && state.nsipsDir && data.nsipsDir !== state.nsipsDir);
    if (data.nsipsDir) state.nsipsDir = data.nsipsDir;
    if (data.outboxDir) state.outboxDir = data.outboxDir;
    if (typeof data.ssdDir === 'string') state.ssdDir = data.ssdDir;
    if (typeof data.totalFiles === 'number') state.totalFiles = data.totalFiles;
    if (typeof data.autoCopyOnExport === 'boolean') {
      state.autoCopyToPc = data.autoCopyOnExport;
      updatePcTransferUi();
    }

    const effectiveNotify = dirChanged ? false : notifyNew;
    const savedMap = loadLocalWorkflowMap();
    let incoming = [];

    if (Array.isArray(data.prescriptions)) {
      incoming = data.prescriptions;
    } else if (Array.isArray(data.rawFiles)) {
      const wfMap = data.workflowState || {};
      incoming = data.rawFiles
        .map((rf) => {
          const parsed = window.NsipsParser.parsePrescriptionText(rf.text || '', {
            id: rf.id,
            fileName: rf.fileName,
            receivedAt: rf.receivedAt,
          });
          if (!parsed) return null;
          const analysis = window.ClinicalRules.analyzePrescription(parsed);
          const wf = wfMap[parsed.id] || savedMap[parsed.id] || {
            checkedDrugs: {},
            selectedS: [],
            selectedOP: [],
            soapText: '',
            status: '未監査',
          };
          return {
            ...parsed,
            badges: analysis.badges,
            drugAlerts: analysis.drugAlerts,
            workflow: wf,
          };
        })
        .filter(Boolean);
    }

    const prevIds = new Set(state.prescriptions.map((p) => p.id));
    const prevSelectedId = state.selectedId;
    let changed = dirChanged;
    let selectedChanged = false;

    if (effectiveNotify) {
      for (const rx of incoming) {
        if (!prevIds.has(rx.id)) {
          upsertPrescription(rx, true);
          changed = true;
          if (state.selectedId !== prevSelectedId) selectedChanged = true;
        } else {
          const existing = state.prescriptions.find((p) => p.id === rx.id);
          if (existing) {
            const drugsChanged = JSON.stringify(existing.drugs) !== JSON.stringify(rx.drugs);
            const wfChanged =
              canonicalWorkflowKey(existing.workflow) !== canonicalWorkflowKey(rx.workflow);
            if (drugsChanged || wfChanged) {
              if (
                rx.id === state.selectedId &&
                (isEditingDetailInput() || isLocallyDirty(rx.id))
              ) {
                if (
                  Boolean(rx.workflow?.pastedToPharmy) !==
                  Boolean(existing.workflow?.pastedToPharmy)
                ) {
                  existing.workflow = {
                    ...(existing.workflow || {}),
                    pastedToPharmy: Boolean(rx.workflow?.pastedToPharmy),
                    pastedAt: rx.workflow?.pastedAt || '',
                  };
                  changed = true;
                }
              } else {
                upsertPrescription(rx, false);
                changed = true;
                if (rx.id === state.selectedId) selectedChanged = true;
              }
            }
          }
        }
      }
    } else {
      state.prescriptions = sortPrescriptions(incoming);
      if (!state.selectedId || !state.prescriptions.some((p) => p.id === state.selectedId)) {
        state.selectedId = state.prescriptions[0]?.id || null;
      }
      changed = true;
      selectedChanged = true;
    }

    if (state.mode === 'live') {
      els.endpointText.textContent = formatLiveEndpointText();
    }

    if (changed) {
      renderQueue();
    }
    if (selectedChanged && !isEditingDetailInput()) {
      renderDetail();
    }
  }

  async function pollLiveServer(base, notifyNew) {
    try {
      const res = await fetch(`${base}/api/prescriptions`);
      if (!res.ok) return;
      const data = await res.json();
      applyApiPayload(data, notifyNew);
    } catch (_) {}
  }

  async function tryConnectLiveServer(customBase) {
    if (typeof customBase === 'string') {
      state.serverBase = customBase.trim();
      saveUiPref(STORAGE_KEY_SERVER, state.serverBase);
    }
    const base = getApiBase();

    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 1800);
      const res = await fetch(`${base}/api/health`, { signal: controller.signal });
      clearTimeout(timer);
      if (!res.ok) throw new Error('Health check failed');
      const health = await res.json();
      if (!health.ok) throw new Error('Invalid health');

      state.nsipsDir = health.nsipsDir || '';
      state.outboxDir = health.outboxDir || '';
      state.ssdDir = health.ssdDir || '';
      state.totalFiles = typeof health.totalFiles === 'number' ? health.totalFiles : 0;
      state.clipboardSupported = Boolean(health.clipboardSupported);
      if (typeof health.autoCopyOnExport === 'boolean') {
        state.autoCopyToPc = health.autoCopyOnExport;
      }
      state.endpointHost =
        (health.localIps && health.localIps[0]) || window.location.host || 'localhost';

      updateConnectionUi('live', 'LIVE', formatLiveEndpointText());

      if (health.sse === false) {
        disconnectLive();
        await pollLiveServer(base, false);
        state.livePollTimer = setInterval(() => pollLiveServer(base, true), health.pollMs || 1500);
      } else {
        connectSse(base);
      }
      return true;
    } catch (_) {
      return false;
    }
  }

  function connectSse(base) {
    disconnectLive();
    const es = new EventSource(`${base}/api/events`);
    state.eventSource = es;

    es.addEventListener('snapshot', (ev) => {
      const data = JSON.parse(ev.data);
      applyApiPayload(data, false);
    });

    es.addEventListener('rx_added', (ev) => {
      const data = JSON.parse(ev.data);
      if (data.prescription) {
        const prevSelectedId = state.selectedId;
        upsertPrescription(data.prescription, true);
        renderQueue();
        if (state.selectedId !== prevSelectedId && !isEditingDetailInput()) {
          renderDetail();
        }
      }
    });

    es.addEventListener('rx_updated', (ev) => {
      const data = JSON.parse(ev.data);
      if (data.prescription) {
        upsertPrescription(data.prescription, false);
        renderQueue();
        if (state.selectedId === data.prescription.id && !isEditingDetailInput()) {
          renderDetail();
        }
      }
    });

    es.addEventListener('state_updated', (ev) => {
      const data = JSON.parse(ev.data);
      const target = state.prescriptions.find((p) => p.id === data.id);
      if (target && data.workflow) {
        if (
          state.selectedId === data.id &&
          (isEditingDetailInput() || isLocallyDirty(data.id))
        ) {
          target.workflow = {
            ...(target.workflow || {}),
            pastedToPharmy: Boolean(data.workflow.pastedToPharmy),
            pastedAt: data.workflow.pastedAt || '',
          };
          renderQueue();
          return;
        }
        target.workflow = data.workflow;
        renderQueue();
        if (state.selectedId === data.id && !isEditingDetailInput()) {
          renderDetail();
        }
      }
    });

    es.onerror = () => {
      els.connectionLabel.textContent = '再接続中...';
      els.connectionBadge.classList.add('is-offline');
    };

    es.onopen = () => {
      els.connectionLabel.textContent = 'LIVE';
      els.connectionBadge.classList.remove('is-offline', 'is-demo');
    };
  }

  // Browser Direct Folder Watcher (File System Access API)
  async function startBrowserFolderWatch() {
    if (!window.showDirectoryPicker) {
      showToast('このブラウザはフォルダ監視に非対応です（LANサーバーまたはファイル取込をご使用ください）');
      return;
    }
    try {
      const picked = await window.showDirectoryPicker({ mode: 'read' });
      let targetDir = picked;
      try {
        targetDir = await picked.getDirectoryHandle('DATA');
      } catch (_) {}

      disconnectLive();
      if (state.dirPollTimer) clearInterval(state.dirPollTimer);
      state.dirHandle = targetDir;
      state.dirSeenSignatures.clear();
      state.prescriptions = [];
      state.selectedId = null;

      updateConnectionUi('browser-watch', 'フォルダ監視', `ローカル直結: ${picked.name}/${targetDir.name}`);
      await scanBrowserDirectory(false);
      state.dirPollTimer = setInterval(() => scanBrowserDirectory(true), 2000);
      els.settingsModal.classList.remove('is-open');
      showToast(`フォルダ「${picked.name}」のリアルタイム監視を開始しました`);
    } catch (err) {
      if (err.name !== 'AbortError') {
        showToast('フォルダを選択できませんでした');
      }
    }
  }

  async function scanBrowserDirectory(notifyNew) {
    if (!state.dirHandle) return;
    const savedMap = loadLocalWorkflowMap();
    let changed = false;

    for await (const entry of state.dirHandle.values()) {
      if (entry.kind !== 'file') continue;
      if (!/\.(txt|csv|dat|nsips)$/i.test(entry.name) || entry.name.startsWith('.')) continue;

      const file = await entry.getFile();
      const sig = `${file.lastModified}:${file.size}`;
      if (state.dirSeenSignatures.get(entry.name) === sig) continue;

      const buf = new Uint8Array(await file.arrayBuffer());
      const text = window.NsipsParser.decodeBytes(buf);
      const baseId = entry.name.replace(/\.[^.]+$/, '');
      const parsed = window.NsipsParser.parsePrescriptionText(text, {
        id: baseId,
        fileName: entry.name,
        receivedAt: new Date(file.lastModified).toISOString(),
      });
      if (!parsed) continue;

      state.dirSeenSignatures.set(entry.name, sig);
      const analysis = window.ClinicalRules.analyzePrescription(parsed);
      const wf = savedMap[parsed.id] || {
        checkedDrugs: {},
        selectedS: [],
        selectedOP: [],
        soapText: '',
        status: '未監査',
      };
      const enriched = {
        ...parsed,
        badges: analysis.badges,
        drugAlerts: analysis.drugAlerts,
        workflow: wf,
      };
      upsertPrescription(enriched, notifyNew);
      changed = true;
    }

    if (changed) {
      renderQueue();
      if (!isEditingDetailInput()) {
        renderDetail();
      }
    }
  }

  async function ingestManualFiles(fileList) {
    const savedMap = loadLocalWorkflowMap();
    let imported = 0;

    for (const file of Array.from(fileList)) {
      const buf = new Uint8Array(await file.arrayBuffer());
      const text = window.NsipsParser.decodeBytes(buf);

      if (state.mode === 'live') {
        const b64 = btoa(String.fromCharCode(...buf));
        await fetch(`${getApiBase()}/api/upload-nsips`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ fileName: file.name, base64: b64 }),
        });
        imported++;
        continue;
      }

      const baseId = file.name.replace(/\.[^.]+$/, '');
      const parsed = window.NsipsParser.parsePrescriptionText(text, {
        id: baseId,
        fileName: file.name,
        receivedAt: new Date(file.lastModified || Date.now()).toISOString(),
      });
      if (!parsed) continue;

      const safeParsed =
        state.privacyMode && isPublicOrigin()
          ? window.ClinicalRules.anonymizePrescription(parsed)
          : parsed;

      const analysis = window.ClinicalRules.analyzePrescription(safeParsed);
      const enriched = {
        ...safeParsed,
        badges: analysis.badges,
        drugAlerts: analysis.drugAlerts,
        workflow: savedMap[safeParsed.id] || {
          checkedDrugs: {},
          selectedS: [],
          selectedOP: [],
          soapText: '',
          status: '未監査',
        },
      };
      upsertPrescription(enriched, true);
      state.selectedId = enriched.id;
      imported++;
    }

    if (imported > 0) {
      renderQueue();
      renderDetail();
      els.settingsModal.classList.remove('is-open');
      showToast(
        state.privacyMode
          ? `${imported}件を匿名化して取り込みました（端末保存オフ）`
          : `${imported}件のNSIPSデータを取り込みました`
      );
    } else {
      showToast('有効なNSIPS/JAHISデータが見つかりませんでした');
    }
  }

  async function simulateNewNsips() {
    if (state.mode === 'live') {
      try {
        const res = await fetch(`${getApiBase()}/api/simulate`, { method: 'POST' });
        if (res.ok) return;
      } catch (_) {}
    }

    state.simSeq += 1;
    const now = new Date();
    const ymd = now.toISOString().slice(0, 10).replace(/-/g, '');
    const hm = `${String(now.getHours()).padStart(2, '0')}${String(now.getMinutes()).padStart(2, '0')}`;
    const sampleCsv = [
      `NSIPS1,1,${ymd},${hm}`,
      `1,00008${state.simSeq},中村 陽子 (テスト新着),ナカムラ ヨウコ,2,19680915`,
      `2,${state.simSeq},${ymd},${hm},あおば内科消化器クリニック,1310099,吉田 慎吾,内科`,
      '3,1,内服,1日1回朝食後,14,日分',
      '4,1,1,622219701,イグザレルト錠15mg,1,錠',
      '3,2,内服,1日3回毎食後,14,日分',
      '4,2,1,612320102,レバミピド錠100mg「サワイ」,3,錠',
      '3,3,外用,1日1回就寝前 皮下注射,1,本',
      '4,3,1,2492414G1,トルリシティ皮下注0.75mgアテオス,1,本',
    ].join('\n');

    const parsed = window.NsipsParser.parsePrescriptionText(sampleCsv, {
      id: `sim_${ymd}_${state.simSeq}`,
      fileName: `${ymd}${hm}_${state.simSeq}.txt`,
      receivedAt: now.toISOString(),
    });

    if (parsed) {
      const analysis = window.ClinicalRules.analyzePrescription(parsed);
      const enriched = {
        ...parsed,
        badges: analysis.badges,
        drugAlerts: analysis.drugAlerts,
        workflow: {
          checkedDrugs: {},
          selectedS: [],
          selectedOP: [],
          soapText: '',
          status: '未監査',
        },
      };
      upsertPrescription(enriched, true);
      state.selectedId = enriched.id;
      renderQueue();
      renderDetail();
    }
  }

  function loadDemoMode() {
    const labelSuffix = state.privacyMode ? '匿名化ON・端末保存オフ' : '歯車からLAN接続可能';
    updateConnectionUi('demo', 'デモ稼働', `オフライン / デモモード (${labelSuffix})`);
    const savedMap = loadLocalWorkflowMap();
    const list = window.DemoNsipsData.getInitialList().map((rx) => ({
      ...rx,
      workflow: savedMap[rx.id] || rx.workflow,
    }));
    state.prescriptions = sortPrescriptions(list);
    state.selectedId = state.prescriptions[0]?.id || null;
    renderQueue();
    renderDetail();
  }

  function initVoiceController() {
    if (!window.IpadInput || typeof window.IpadInput.createVoiceController !== 'function') return;
    voiceController = window.IpadInput.createVoiceController({
      onStateChange: ({ listening, target }) => {
        state.voiceListening = listening;
        if (target) state.voiceTarget = target;
        updateVoiceButtonsUi();
      },
      onInterim: (text) => {
        state.voiceInterim = text;
        updateVoiceButtonsUi();
      },
      onResult: (text, target) => {
        const rawRx = getSelectedRx();
        if (!rawRx) return;
        appendTextToSoapSection(rawRx, target || state.voiceTarget, text, `音声入力を【${target || state.voiceTarget}】へ追記しました`);
      },
      onUnsupported: () => {
        focusSoapSectionInput(state.voiceTarget);
        showToast(
          `【${state.voiceTarget}】欄を開きました → iPadキーボード右下の 🎙 マイクを押して話してください`
        );
      },
      onError: (err) => {
        showToast(`音声認識エラー: ${err}`);
      },
    });
  }

  function bindEvents() {
    els.searchInput.addEventListener('input', (e) => {
      state.search = e.target.value;
      renderQueue();
    });

    els.dateFilter.addEventListener('change', (e) => {
      state.dateFilter = e.target.value;
      renderQueue();
    });

    els.allDatesBtn.addEventListener('click', () => {
      state.dateFilter = '';
      els.dateFilter.value = '';
      renderQueue();
    });

    els.filterTabs.forEach((tab) => {
      tab.addEventListener('click', () => {
        els.filterTabs.forEach((t) => t.classList.remove('is-active'));
        tab.classList.add('is-active');
        state.filter = tab.getAttribute('data-filter');
        renderQueue();
      });
    });

    els.refreshBtn.addEventListener('click', async () => {
      if (state.mode === 'live') {
        await pollLiveServer(getApiBase(), false);
        showToast('NSIPSフォルダを再スキャンしました');
      } else if (state.mode === 'browser-watch') {
        await scanBrowserDirectory(true);
        showToast('フォルダを再スキャンしました');
      } else {
        showToast('デモデータを再表示しました');
      }
    });

    els.mobileBackBtn.addEventListener('click', () => {
      els.appShell.classList.remove('mobile-detail');
    });

    if (els.sidebarToggleBtn) {
      els.sidebarToggleBtn.addEventListener('click', () => {
        state.sidebarCollapsed = !state.sidebarCollapsed;
        els.appShell.classList.toggle('sidebar-collapsed', state.sidebarCollapsed);
        els.sidebarToggleBtn.textContent = state.sidebarCollapsed ? '☰ 一覧を表示' : '☰ 一覧';
      });
    }

    if (els.themeToggleBtn) {
      els.themeToggleBtn.addEventListener('click', () => {
        applyTheme(state.theme === 'light' ? 'dark' : 'light');
      });
    }

    els.rawToggleBtn.addEventListener('click', () => {
      state.showRaw = !state.showRaw;
      els.rawToggleBtn.textContent = state.showRaw ? '生NSIPSを隠す' : '生NSIPSデータ';
      renderDetail();
    });

    els.soundToggleBtn.addEventListener('click', () => {
      state.soundEnabled = !state.soundEnabled;
      els.soundToggleBtn.textContent = state.soundEnabled ? '🔔 通知音 ON' : '🔕 通知音 OFF';
    });

    els.privacyToggleBtn.addEventListener('click', () => {
      if (state.privacyMode && isPublicOrigin()) {
        const ok = window.confirm(
          '公開サイト上です。実名表示に切り替えますか？（端末への保存は引き続きオフになります）'
        );
        if (!ok) return;
      }
      state.privacyMode = !state.privacyMode;
      if (state.privacyMode) {
        clearLocalWorkflowStorage();
      }
      for (const rx of state.prescriptions) {
        if (!state.manualSoapOverrides.has(rx.id) && rx.workflow) {
          const { diff } = getDiffInfo(rx);
          rx.workflow.soapText = window.ClinicalRules.buildSoapDraft(
            getDisplayRx(rx),
            rx.workflow,
            { privacyMode: state.privacyMode, diff }
          );
        }
      }
      updatePrivacyUi();
      renderQueue();
      renderDetail();
      showToast(
        state.privacyMode
          ? '匿名化モードON（氏名・IDをマスクし端末保存を停止しました）'
          : '実名表示に切り替えました'
      );
    });

    els.clearSessionBtn.addEventListener('click', () => {
      clearLocalWorkflowStorage();
      state.manualSoapOverrides.clear();
      state.newlyAddedIds.clear();
      if (state.mode === 'demo') {
        loadDemoMode();
      } else {
        state.prescriptions = [];
        state.selectedId = null;
        renderQueue();
        renderDetail();
      }
      showToast('表示データと端末保存履歴をすべて消去しました');
    });

    els.quickImportBtn.addEventListener('click', () => {
      els.manualFileInput.click();
    });

    els.simulateBtn.addEventListener('click', simulateNewNsips);
    els.copySoapBtn.addEventListener('click', copySoapToClipboard);
    if (els.copyToPcBtn) {
      els.copyToPcBtn.addEventListener('click', copySoapToPcClipboard);
    }
    els.downloadJahisBtn.addEventListener('click', downloadCurrentJahisCsv);
    els.sendSoapBtn.addEventListener('click', () => markPrescriptionSent(false));
    if (els.sendAndNextBtn) {
      els.sendAndNextBtn.addEventListener('click', () => markPrescriptionSent(true));
    }
    els.batchCsvBtn.addEventListener('click', downloadBatchCsv);
    els.ssdArchiveBtn.addEventListener('click', downloadSsdArchiveTxt);

    // Keyboard shortcuts (for iPad Smart/Magic Keyboard & PC)
    document.addEventListener('keydown', (e) => {
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key === 'Enter') {
        e.preventDefault();
        markPrescriptionSent(e.shiftKey);
      } else if (mod && e.shiftKey && e.key.toLowerCase() === 'c') {
        e.preventDefault();
        copySoapToClipboard();
      } else if (mod && e.shiftKey && e.key.toLowerCase() === 'a') {
        e.preventDefault();
        const btn = document.getElementById('autoStablePresetBtn');
        if (btn) btn.click();
      } else if (e.altKey && e.key === 'ArrowDown') {
        e.preventDefault();
        navigateRelative(1);
      } else if (e.altKey && e.key === 'ArrowUp') {
        e.preventDefault();
        navigateRelative(-1);
      }
    });

    // Modal
    const openModal = () => {
      els.serverUrlInput.value = state.serverBase;
      els.nsipsDirInput.value = state.nsipsDir || '';
      els.outboxDirInput.value = state.outboxDir || '';
      els.ssdDirInput.value = state.ssdDir || '';
      if (els.autoCopyToPcCheckbox) {
        els.autoCopyToPcCheckbox.checked = Boolean(state.autoCopyToPc);
      }
      els.settingsModal.classList.add('is-open');
    };
    if (els.autoCopyToPcCheckbox) {
      els.autoCopyToPcCheckbox.addEventListener('change', async () => {
        const enabled = Boolean(els.autoCopyToPcCheckbox.checked);
        state.autoCopyToPc = enabled;
        if (state.mode === 'live') {
          try {
            await fetch(`${getApiBase()}/api/config`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ autoCopyOnExport: enabled }),
            });
          } catch (_) {}
        }
        showToast(
          enabled
            ? 'iPad送信時のファーミーPC自動コピーをONにしました'
            : 'iPad送信時のファーミーPC自動コピーをOFFにしました'
        );
      });
    }
    els.settingsBtn.addEventListener('click', openModal);
    els.connectionBadge.addEventListener('click', openModal);
    els.closeSettingsBtn.addEventListener('click', () => {
      els.settingsModal.classList.remove('is-open');
    });
    els.settingsModal.addEventListener('click', (e) => {
      if (e.target === els.settingsModal) {
        els.settingsModal.classList.remove('is-open');
      }
    });

    els.connectServerBtn.addEventListener('click', async () => {
      const ok = await tryConnectLiveServer(els.serverUrlInput.value);
      if (ok) {
        els.settingsModal.classList.remove('is-open');
        showToast('LANサーバーとLIVE接続しました');
      } else {
        showToast('サーバーに接続できません（URLと起動状態を確認してください）');
      }
    });

    els.updateDirBtn.addEventListener('click', async () => {
      const dir = els.nsipsDirInput.value.trim();
      if (!dir) return;
      try {
        const res = await fetch(`${getApiBase()}/api/config`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ nsipsDir: dir }),
        });
        const data = await res.json();
        if (!res.ok || !data.ok) {
          showToast(data.error || 'フォルダ変更に失敗しました');
          return;
        }
        state.nsipsDir = data.nsipsDir;
        if (typeof data.totalFiles === 'number') state.totalFiles = data.totalFiles;
        state.selectedId = null;
        await pollLiveServer(getApiBase(), false);
        updateConnectionUi('live', 'LIVE', formatLiveEndpointText());
        els.settingsModal.classList.remove('is-open');
        showToast(`監視フォルダを変更しました (${data.count}件読込 / 全${data.totalFiles ?? data.count}件)`);
      } catch (_) {
        showToast('先にLANサーバーへ接続してください');
      }
    });

    els.updateOutboxBtn.addEventListener('click', async () => {
      const dir = els.outboxDirInput.value.trim();
      if (!dir) return;
      try {
        const res = await fetch(`${getApiBase()}/api/config`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ outboxDir: dir }),
        });
        const data = await res.json();
        if (!res.ok || !data.ok) {
          showToast(data.error || '出力先変更に失敗しました');
          return;
        }
        state.outboxDir = data.outboxDir;
        els.settingsModal.classList.remove('is-open');
        showToast(`薬歴出力フォルダを変更しました: ${data.outboxDir}`);
      } catch (_) {
        showToast('先にLANサーバーへ接続してください');
      }
    });

    els.updateSsdBtn.addEventListener('click', async () => {
      const dir = els.ssdDirInput.value.trim();
      try {
        const res = await fetch(`${getApiBase()}/api/config`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ssdDir: dir }),
        });
        const data = await res.json();
        if (!res.ok || !data.ok) {
          showToast(data.error || 'SSD先変更に失敗しました');
          return;
        }
        state.ssdDir = data.ssdDir || '';
        els.settingsModal.classList.remove('is-open');
        showToast(
          state.ssdDir ? `外付けSSD保存先を設定しました: ${state.ssdDir}` : '外付けSSD保存を解除しました'
        );
      } catch (_) {
        showToast('先にLANサーバーへ接続してください');
      }
    });

    els.pickBrowserFolderBtn.addEventListener('click', startBrowserFolderWatch);

    els.pickSsdFolderBtn.addEventListener('click', async () => {
      if (!window.showDirectoryPicker) {
        showToast('iPad Safari等は下の「📊 完了分まとめCSV保存」「💾 SSD保存用アーカイブ」をご利用ください');
        return;
      }
      try {
        const handle = await window.showDirectoryPicker({ mode: 'readwrite' });
        state.ssdDirHandle = handle;
        els.settingsModal.classList.remove('is-open');
        showToast(`SSD/フォルダ「${handle.name}」を自動保存先に設定しました`);
      } catch (err) {
        if (err.name !== 'AbortError') {
          showToast('保存フォルダを設定できませんでした');
        }
      }
    });

    els.manualFileInput.addEventListener('change', (e) => {
      if (e.target.files && e.target.files.length > 0) {
        ingestManualFiles(e.target.files);
        e.target.value = '';
      }
    });

    // Drag and drop NSIPS files anywhere
    document.addEventListener('dragover', (e) => {
      e.preventDefault();
    });
    document.addEventListener('drop', (e) => {
      e.preventDefault();
      if (e.dataTransfer?.files && e.dataTransfer.files.length > 0) {
        ingestManualFiles(e.dataTransfer.files);
      }
    });

    if (isPublicOrigin()) {
      window.addEventListener('pagehide', clearLocalWorkflowStorage);
    }
  }

  async function init() {
    applyTheme(state.theme);
    if (state.privacyMode || isPublicOrigin()) {
      clearLocalWorkflowStorage();
    }
    updatePrivacyUi();
    initVoiceController();
    bindEvents();
    const connected = await tryConnectLiveServer();
    if (!connected) {
      loadDemoMode();
    }
  }

  init();
})();
