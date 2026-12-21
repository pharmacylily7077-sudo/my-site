(function () {
  'use strict';

  const STORAGE_KEY_STATE = 'lily_ipad_connect_wf_v1';
  const STORAGE_KEY_SERVER = 'lily_ipad_connect_server_url';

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

  const state = {
    mode: 'checking', // 'live' | 'browser-watch' | 'demo'
    privacyMode: isPublicOrigin(),
    serverBase: localStorage.getItem(STORAGE_KEY_SERVER) || '',
    prescriptions: [],
    selectedId: null,
    filter: 'all', // 'all' | 'pending' | 'sent'
    search: '',
    dateFilter: '', // '' means all dates
    showRaw: false,
    soundEnabled: true,
    newlyAddedIds: new Set(),
    manualSoapOverrides: new Set(),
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
    endpointInfo: '接続確認中...',
  };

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
    endpointText: document.getElementById('endpointText'),
    privacyToggleBtn: document.getElementById('privacyToggleBtn'),
    clearSessionBtn: document.getElementById('clearSessionBtn'),
    quickImportBtn: document.getElementById('quickImportBtn'),
    simulateBtn: document.getElementById('simulateBtn'),
    soundToggleBtn: document.getElementById('soundToggleBtn'),
    rawToggleBtn: document.getElementById('rawToggleBtn'),
    detailScroll: document.getElementById('detailScroll'),
    copySoapBtn: document.getElementById('copySoapBtn'),
    downloadJahisBtn: document.getElementById('downloadJahisBtn'),
    sendSoapBtn: document.getElementById('sendSoapBtn'),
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
    }, 2600);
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
              ${badgesHtml}
            </div>
            <div class="queue-drugs-preview">${escapeHtml(drugPreview || '薬品データなし')}</div>
          </button>
        `;
      })
      .join('');

    els.queueList.querySelectorAll('.queue-card').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.selectedId = btn.getAttribute('data-rx-id');
        state.newlyAddedIds.delete(state.selectedId);
        els.appShell.classList.add('mobile-detail');
        renderQueue();
        renderDetail();
      });
    });
  }

  function getSelectedRx() {
    return state.prescriptions.find((p) => p.id === state.selectedId) || null;
  }

  function getOrBuildSoapText(rx) {
    const wf = rx.workflow || {};
    if (wf.soapText && wf.soapText.trim().length > 0) {
      return wf.soapText;
    }
    return window.ClinicalRules.buildSoapDraft(getDisplayRx(rx), wf, {
      privacyMode: state.privacyMode,
    });
  }

  function renderDetail() {
    const rawRx = getSelectedRx();
    if (!rawRx) {
      els.detailScroll.innerHTML = '<div class="empty-state">処方データを選択してください</div>';
      els.sendSoapBtn.textContent = '🚀 薬歴へ送信・完了にする';
      return;
    }
    const rx = getDisplayRx(rawRx);

    const wf = rx.workflow || {
      checkedDrugs: {},
      selectedS: [],
      selectedOP: [],
      soapText: '',
      status: '未監査',
    };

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
      status === '送信済'
        ? '✓ 送信済（薬歴連携完了）'
        : status === '鑑査済'
        ? `✓ 鑑査確認完了（${checkedCount}/${totalDrugs}）`
        : `処方監査中（${checkedCount}/${totalDrugs}品目確認済）`;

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
                ${alerts}
              </span>
            </span>
          </button>
        `;
      })
      .join('');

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

    const soapValue = getOrBuildSoapText(rx);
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
          </div>
          <div class="badge-row">${riskBannerHtml}</div>
        </div>
        <div class="patient-sub-row">
          <span>ID: ${escapeHtml(rx.patient?.id || '---')}</span>
          <span>${escapeHtml(rx.patient?.ageCategory || '成人')}</span>
          <span>${escapeHtml(rx.rxDate || '')} ${escapeHtml(rx.receptionTime || '')}</span>
          <span class="clinic-chip">🏥 ${escapeHtml(rx.clinic?.name || '')}${rx.clinic?.doctor ? ` (${escapeHtml(rx.clinic.doctor)})` : ''}</span>
        </div>
        <div class="status-banner ${statusBannerClass}">${escapeHtml(statusText)}</div>
      </section>

      <section class="section-card">
        <div class="section-header">
          <h3 class="section-title">
            <span class="step-badge">1</span>
            <span>処方鑑査チェック（${checkedCount} / ${totalDrugs} 品目）</span>
          </h3>
          <button id="checkAllDrugsBtn" type="button" class="btn-secondary">✓ すべて確認済にする</button>
        </div>
        <div class="drug-grid">${drugCardsHtml || '<div class="empty-state">薬剤レコードがありません</div>'}</div>
      </section>

      <section class="section-card">
        <div class="section-header">
          <h3 class="section-title">
            <span class="step-badge">2</span>
            <span>投薬・服薬指導 & SOAP自動作成 (タップで即反映)</span>
          </h3>
          <div style="display:flex; gap:8px; flex-wrap:wrap;">
            <button id="autoStablePresetBtn" type="button" class="btn-accent-soft">✨ 前回同様・オート完成</button>
            <button id="regenSoapBtn" type="button" class="btn-secondary">↻ SOAP自動再生成</button>
          </div>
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

        <div class="soap-editor-wrap">
          <div class="chip-group-label">▼ 完成SOAPテキスト（次回確認計画込み・編集可能）</div>
          <textarea id="soapTextarea" class="soap-textarea" spellcheck="false">${escapeHtml(soapValue)}</textarea>
        </div>
      </section>

      ${rawHtml}
    `;

    els.sendSoapBtn.textContent =
      status === '送信済' ? '🚀 再アップ (共有出力・完了済)' : '🚀 薬歴へ送信・自動出力';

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
          { privacyMode: state.privacyMode }
        );
        persistWorkflow(rawRx, nextWf);
        renderQueue();
        renderDetail();
        showToast('全品目チェック・加算根拠・SOAPを自動完成しました');
      });
    }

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

    const regenBtn = document.getElementById('regenSoapBtn');
    if (regenBtn) {
      regenBtn.addEventListener('click', () => {
        state.manualSoapOverrides.delete(rawRx.id);
        const draft = window.ClinicalRules.buildSoapDraft(getDisplayRx(rawRx), rawRx.workflow, {
          privacyMode: state.privacyMode,
        });
        persistWorkflow(rawRx, { ...rawRx.workflow, soapText: draft });
        renderDetail();
        showToast('SOAPを再生成しました');
      });
    }

    const textarea = document.getElementById('soapTextarea');
    if (textarea) {
      textarea.addEventListener('input', () => {
        state.manualSoapOverrides.add(rawRx.id);
        rawRx.workflow.soapText = textarea.value;
      });
      textarea.addEventListener('blur', () => {
        persistWorkflow(rawRx, { ...rawRx.workflow, soapText: textarea.value });
      });
    }
  }

  async function persistWorkflow(rx, nextWorkflow) {
    rx.workflow = nextWorkflow;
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
      nextWf.soapText = window.ClinicalRules.buildSoapDraft(getDisplayRx(rx), nextWf, {
        privacyMode: state.privacyMode,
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
      nextWf.soapText = window.ClinicalRules.buildSoapDraft(getDisplayRx(rx), nextWf, {
        privacyMode: state.privacyMode,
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
      nextWf.soapText = window.ClinicalRules.buildSoapDraft(getDisplayRx(rx), nextWf, {
        privacyMode: state.privacyMode,
      });
    }
    persistWorkflow(rx, nextWf);
    renderDetail();
  }

  async function copySoapToClipboard() {
    const rx = getSelectedRx();
    if (!rx) return;
    const text = getOrBuildSoapText(rx);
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
    const textarea = document.getElementById('soapTextarea');
    const wf = {
      ...(rawRx.workflow || {}),
      soapText: textarea ? textarea.value : getOrBuildSoapText(rawRx),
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

  async function markPrescriptionSent() {
    const rawRx = getSelectedRx();
    if (!rawRx) return;
    const textarea = document.getElementById('soapTextarea');
    const soapText = textarea ? textarea.value : getOrBuildSoapText(rawRx);
    const checkedDrugs = { ...(rawRx.workflow?.checkedDrugs || {}) };
    (rawRx.drugs || []).forEach((d) => {
      checkedDrugs[d.id] = true;
    });
    const nextWf = {
      ...(rawRx.workflow || {}),
      checkedDrugs,
      soapText,
      status: '送信済',
    };
    await persistWorkflow(rawRx, nextWf);

    const disp = getDisplayRx(rawRx);
    let exportedToServer = false;
    let savedToSsd = false;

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
            jahisCsv,
            indexLine,
            yakurekiText,
          }),
        });
        if (res.ok) {
          const resJson = await res.json();
          exportedToServer = Boolean(resJson.ok);
          savedToSsd = Boolean(resJson.ssdDir);
        }
      } catch (_) {}
    }

    if (state.ssdDirHandle) {
      const ok = await writeToBrowserSsdFolder(disp, nextWf);
      if (ok) savedToSsd = true;
    }

    renderQueue();
    renderDetail();

    if (exportedToServer && savedToSsd) {
      showToast(`${disp.patient?.name || ''} 様：共有フォルダ＆SSDへ自動出力しました`);
    } else if (exportedToServer) {
      showToast(`${disp.patient?.name || ''} 様：JAHIS薬歴ファイルを共有フォルダへ出力しました`);
    } else if (savedToSsd) {
      showToast(`${disp.patient?.name || ''} 様：SSDフォルダへ自動保存しました`);
    } else {
      showToast(`${disp.patient?.name || ''} 様の薬歴を完了にしました`);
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
    let changed = incoming.length !== state.prescriptions.length;

    if (notifyNew) {
      for (const rx of incoming) {
        if (!prevIds.has(rx.id)) {
          upsertPrescription(rx, true);
          changed = true;
        } else {
          const existing = state.prescriptions.find((p) => p.id === rx.id);
          if (
            existing &&
            (JSON.stringify(existing.drugs) !== JSON.stringify(rx.drugs) ||
              JSON.stringify(existing.workflow) !== JSON.stringify(rx.workflow))
          ) {
            upsertPrescription(rx, false);
            changed = true;
          }
        }
      }
    } else {
      state.prescriptions = sortPrescriptions(incoming);
      if (!state.selectedId || !state.prescriptions.some((p) => p.id === state.selectedId)) {
        state.selectedId = state.prescriptions[0]?.id || null;
      }
      changed = true;
    }

    if (changed) {
      renderQueue();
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
      localStorage.setItem(STORAGE_KEY_SERVER, state.serverBase);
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

      const hostDisplay =
        (health.localIps && health.localIps[0]) || window.location.host || 'localhost';
      updateConnectionUi('live', 'LIVE', `${hostDisplay} | 監視中: ${health.nsipsDir}`);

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
        upsertPrescription(data.prescription, true);
        renderQueue();
        renderDetail();
      }
    });

    es.addEventListener('rx_updated', (ev) => {
      const data = JSON.parse(ev.data);
      if (data.prescription) {
        upsertPrescription(data.prescription, false);
        renderQueue();
        if (state.selectedId === data.prescription.id) renderDetail();
      }
    });

    es.addEventListener('state_updated', (ev) => {
      const data = JSON.parse(ev.data);
      const target = state.prescriptions.find((p) => p.id === data.id);
      if (target && data.workflow) {
        target.workflow = data.workflow;
        renderQueue();
        if (state.selectedId === data.id) renderDetail();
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
      renderDetail();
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
        await pollLiveServer(getApiBase(), true);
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
          rx.workflow.soapText = window.ClinicalRules.buildSoapDraft(
            getDisplayRx(rx),
            rx.workflow,
            { privacyMode: state.privacyMode }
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
    els.downloadJahisBtn.addEventListener('click', downloadCurrentJahisCsv);
    els.sendSoapBtn.addEventListener('click', markPrescriptionSent);
    els.batchCsvBtn.addEventListener('click', downloadBatchCsv);
    els.ssdArchiveBtn.addEventListener('click', downloadSsdArchiveTxt);

    // Modal
    const openModal = () => {
      els.serverUrlInput.value = state.serverBase;
      els.nsipsDirInput.value = state.nsipsDir || '';
      els.outboxDirInput.value = state.outboxDir || '';
      els.ssdDirInput.value = state.ssdDir || '';
      els.settingsModal.classList.add('is-open');
    };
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
        updateConnectionUi('live', 'LIVE', `${window.location.host} | 監視中: ${data.nsipsDir}`);
        els.settingsModal.classList.remove('is-open');
        showToast(`監視フォルダを変更しました (${data.count}件)`);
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
    if (state.privacyMode || isPublicOrigin()) {
      clearLocalWorkflowStorage();
    }
    updatePrivacyUi();
    bindEvents();
    const connected = await tryConnectLiveServer();
    if (!connected) {
      loadDemoMode();
    }
  }

  init();
})();
