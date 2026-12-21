(function () {
  'use strict';

  const STORAGE_KEY_THEME = 'lily_ipad_theme';
  const STORAGE_KEY_STRIP_PREFIX = 'lily_pc_strip_prefix';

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
      return val === null ? fallback : val;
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
    mode: 'checking', // 'live' | 'demo'
    privacyMode: isPublicOrigin(),
    theme: loadUiPref(STORAGE_KEY_THEME, 'dark'),
    stripSectionPrefix: loadUiPref(STORAGE_KEY_STRIP_PREFIX, '1') !== '0',
    autoCopyOnExport: true,
    soundEnabled: false,
    todayOnly: false,
    filter: 'unpasted', // 'unpasted' | 'pasted' | 'all'
    search: '',
    prescriptions: [],
    activeId: null,
    copiedSectionsByRx: new Map(), // id -> Set<'FULL'|'S'|'O'|'A'|'P'|'ID'>
    lastClipboard: null,
    eventSource: null,
    pollTimer: null,
    knownSentIds: new Set(),
    initialLoadDone: false,
  };

  const els = {
    connBadge: document.getElementById('pcConnBadge'),
    connLabel: document.getElementById('pcConnLabel'),
    soundBtn: document.getElementById('pcSoundBtn'),
    themeBtn: document.getElementById('pcThemeBtn'),
    privacyBtn: document.getElementById('pcPrivacyBtn'),
    refreshBtn: document.getElementById('pcRefreshBtn'),
    clipboardBanner: document.getElementById('clipboardBanner'),
    clipPatientText: document.getElementById('clipPatientText'),
    clipDetailText: document.getElementById('clipDetailText'),
    autoCopyToggle: document.getElementById('pcAutoCopyToggle'),
    copyNextBtn: document.getElementById('copyNextBtn'),
    copyNextLabel: document.getElementById('copyNextLabel'),
    copyNextCount: document.getElementById('copyNextCount'),
    searchInput: document.getElementById('pcSearchInput'),
    todayToggle: document.getElementById('pcTodayToggle'),
    stripPrefixToggle: document.getElementById('pcStripPrefixToggle'),
    filterTabs: document.querySelectorAll('[data-pc-filter]'),
    countUnpasted: document.getElementById('pcCountUnpasted'),
    countPasted: document.getElementById('pcCountPasted'),
    countAll: document.getElementById('pcCountAll'),
    queueList: document.getElementById('pcQueueList'),
    toast: document.getElementById('pcToast'),
  };

  let toastTimer = null;
  function showToast(msg) {
    els.toast.textContent = msg;
    els.toast.classList.add('is-visible');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      els.toast.classList.remove('is-visible');
    }, 2400);
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function applyTheme(theme) {
    state.theme = theme === 'light' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', state.theme);
    saveUiPref(STORAGE_KEY_THEME, state.theme);
    els.themeBtn.textContent = state.theme === 'light' ? '🌙 ダーク' : '☀ ライト';
  }

  function updatePrivacyUi() {
    els.privacyBtn.textContent = state.privacyMode ? '🔒 匿名化ON' : '🔓 実名';
    els.privacyBtn.classList.toggle('is-privacy-on', state.privacyMode);
  }

  function updateSoundUi() {
    els.soundBtn.textContent = state.soundEnabled ? '🔔 通知音ON' : '🔕 通知音OFF';
    els.soundBtn.classList.toggle('is-active', state.soundEnabled);
  }

  function playArrivalChime() {
    if (!state.soundEnabled) return;
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      const ctx = new Ctx();
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(784, now);
      gain.gain.setValueAtTime(0.05, now);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.18);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.2);
    } catch (_) {}
  }

  function getDisplayRx(rx) {
    if (!rx) return rx;
    return state.privacyMode && window.ClinicalRules
      ? window.ClinicalRules.anonymizePrescription(rx)
      : rx;
  }

  function getSoapForRx(rawRx) {
    const wf = rawRx.workflow || {};
    if (wf.soapText && String(wf.soapText).trim().length > 0) {
      return String(wf.soapText).trim();
    }
    if (window.ClinicalRules && window.ClinicalRules.buildSoapDraft) {
      return window.ClinicalRules.buildSoapDraft(getDisplayRx(rawRx), wf, {
        privacyMode: state.privacyMode,
      });
    }
    return '';
  }

  function getTodayYmd() {
    const d = new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }

  function isSentStatus(rx) {
    return rx.workflow?.status === '送信済';
  }

  function isPasted(rx) {
    return Boolean(rx.workflow?.pastedToPharmy);
  }

  function sortForPalette(list) {
    return list.slice().sort((a, b) => {
      const aSent = isSentStatus(a) ? 1 : 0;
      const bSent = isSentStatus(b) ? 1 : 0;
      if (bSent !== aSent) return bSent - aSent;
      const ta = String(a.workflow?.sentAt || a.workflow?.updatedAt || a.receivedAt || '');
      const tb = String(b.workflow?.sentAt || b.workflow?.updatedAt || b.receivedAt || '');
      if (tb !== ta) return tb.localeCompare(ta);
      return `${b.rxDate || ''} ${b.receptionTime || ''}`.localeCompare(
        `${a.rxDate || ''} ${a.receptionTime || ''}`
      );
    });
  }

  function getBaseList() {
    const today = getTodayYmd();
    const q = state.search.trim().toLowerCase();
    return sortForPalette(state.prescriptions).filter((rx) => {
      if (state.todayOnly && rx.rxDate && rx.rxDate !== today) return false;
      if (q) {
        const dRx = getDisplayRx(rx);
        const hay = `${dRx.patient?.name || ''} ${dRx.patient?.kana || ''} ${dRx.patient?.id || ''} ${dRx.clinic?.name || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }

  function getFilteredCounts(baseList) {
    let unpasted = 0;
    let pasted = 0;
    for (const rx of baseList) {
      if (isPasted(rx)) {
        pasted++;
      } else if (isSentStatus(rx)) {
        unpasted++;
      }
    }
    return { unpasted, pasted, all: baseList.length };
  }

  function getVisibleList(baseList) {
    if (state.filter === 'unpasted') {
      return baseList.filter((rx) => isSentStatus(rx) && !isPasted(rx));
    }
    if (state.filter === 'pasted') {
      return baseList.filter((rx) => isPasted(rx));
    }
    return baseList;
  }

  function formatTimeLabel(isoStr) {
    if (!isoStr) return '';
    try {
      const d = new Date(isoStr);
      if (Number.isNaN(d.getTime())) return '';
      return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`;
    } catch (_) {
      return '';
    }
  }

  function renderClipboardBanner(flash) {
    const meta = state.lastClipboard;
    if (!meta) {
      els.clipPatientText.textContent = '待機中（iPad送信または下のボタンで同期）';
      els.clipDetailText.textContent = 'まだコピーされていません';
      return;
    }
    const pName = meta.patientName
      ? `${meta.patientName} 様`
      : meta.id
      ? `ID: ${meta.id}`
      : 'テキスト';
    const timeStr = formatTimeLabel(meta.copiedAt);
    els.clipPatientText.textContent = `${pName} / ${meta.label || meta.section || '全文'}`;
    els.clipDetailText.textContent = `${timeStr ? `${timeStr} ・ ` : ''}${meta.charCount || 0}文字 ・ ${meta.preview || ''}`;

    if (flash) {
      els.clipboardBanner.classList.remove('is-flash');
      void els.clipboardBanner.offsetWidth;
      els.clipboardBanner.classList.add('is-flash');
    }
  }

  function updateSpeedBar(unpastedList) {
    const count = unpastedList.length;
    els.copyNextCount.textContent = String(count);
    if (count === 0) {
      els.copyNextLabel.textContent = '✓ 未転記はありません';
      els.copyNextBtn.disabled = true;
      return;
    }
    els.copyNextBtn.disabled = false;
    const activeCopied =
      state.activeId &&
      unpastedList.some((r) => r.id === state.activeId) &&
      (state.copiedSectionsByRx.get(state.activeId)?.size || 0) > 0;
    els.copyNextLabel.textContent = activeCopied
      ? '⏭ 転記済にして次をコピー'
      : '📋 先頭の未転記をコピー';
  }

  function renderList() {
    const baseList = getBaseList();
    const counts = getFilteredCounts(baseList);
    els.countUnpasted.textContent = String(counts.unpasted);
    els.countPasted.textContent = String(counts.pasted);
    els.countAll.textContent = String(counts.all);

    const unpastedList = baseList.filter((rx) => isSentStatus(rx) && !isPasted(rx));
    updateSpeedBar(unpastedList);

    const visible = getVisibleList(baseList);
    if (visible.length === 0) {
      const msg =
        state.filter === 'unpasted'
          ? '未転記のiPad送信済データはありません。\n（「すべて」タブで作成前・監査中の処方を確認できます）'
          : state.filter === 'pasted'
          ? '転記済のデータはまだありません。'
          : '該当する処方データがありません。';
      els.queueList.innerHTML = `<div class="empty-state">${escapeHtml(msg).replace(/\n/g, '<br>')}</div>`;
      return;
    }

    if (!state.activeId || !visible.some((r) => r.id === state.activeId)) {
      state.activeId = visible[0].id;
    }

    els.queueList.innerHTML = visible
      .map((rawRx) => {
        const disp = getDisplayRx(rawRx);
        const isActive = rawRx.id === state.activeId;
        const pasted = isPasted(rawRx);
        const sent = isSentStatus(rawRx);
        const status = rawRx.workflow?.status || '未監査';

        let statusClass = 'status-pending';
        let statusLabel = status;
        if (pasted) {
          statusClass = 'status-pasted';
          statusLabel = '✓ 転記済';
        } else if (sent) {
          statusClass = 'status-unpasted';
          statusLabel = '未転記';
        } else if (status === '鑑査済' || status === '鑑査中') {
          statusClass = 'status-draft';
        }

        const soapText = getSoapForRx(rawRx);
        const sections = window.ClinicalRules
          ? window.ClinicalRules.parseSoapSections(soapText)
          : { S: '', O: '', A: '', P: '' };
        const copiedSet = state.copiedSectionsByRx.get(rawRx.id) || new Set();
        const drugCount = (rawRx.drugs || []).length;
        const timeText = rawRx.receptionTime || formatTimeLabel(rawRx.workflow?.sentAt);

        const secButtons = ['S', 'O', 'A', 'P']
          .map((key) => {
            const hasText = Boolean(String(sections[key] || '').trim());
            const isCopied = copiedSet.has(key);
            return `<button type="button" class="btn-soap-sec sec-${key.toLowerCase()} ${isCopied ? 'is-copied' : ''}" data-action="copy-sec" data-rx-id="${escapeHtml(rawRx.id)}" data-sec="${key}" ${hasText ? '' : 'disabled'} title="【${key}】をPCへコピー">${isCopied ? `✓${key}` : key}</button>`;
          })
          .join('');

        return `
          <article class="paste-card ${isActive ? 'is-active' : ''} ${pasted ? 'is-pasted' : ''}" data-card-id="${escapeHtml(rawRx.id)}">
            <div class="card-head">
              <div class="patient-info">
                <div class="patient-name">${escapeHtml(disp.patient?.name || '氏名未設定')} 様</div>
                <div class="patient-sub">
                  ${disp.patient?.kana ? `<span>${escapeHtml(disp.patient.kana)}</span>` : ''}
                  ${disp.patient?.id ? `<button type="button" class="id-copy-btn" data-action="copy-id" data-rx-id="${escapeHtml(rawRx.id)}" title="患者IDをコピーしてファーミー検索">ID:${escapeHtml(disp.patient.id)} 📋</button>` : ''}
                </div>
              </div>
              <span class="status-pill ${statusClass}">${escapeHtml(statusLabel)}</span>
            </div>

            <div class="patient-sub">
              ${timeText ? `<span>${escapeHtml(timeText)}</span>` : ''}
              ${disp.clinic?.name ? `<span>🏥 ${escapeHtml(disp.clinic.name)}</span>` : ''}
              <span>${drugCount}品目</span>
            </div>

            <div class="card-actions">
              <button type="button" class="btn-copy-full ${copiedSet.has('FULL') ? 'is-copied' : ''}" data-action="copy-full" data-rx-id="${escapeHtml(rawRx.id)}">${copiedSet.has('FULL') ? '✓ 全文コピー済' : '📋 全文コピー'}</button>
              <div class="soap-btns">${secButtons}</div>
              <button type="button" class="btn-mark-pasted ${pasted ? 'is-undo' : ''}" data-action="toggle-pasted" data-rx-id="${escapeHtml(rawRx.id)}">${pasted ? '↩ 戻す' : '✓ 転記済'}</button>
            </div>

            <div class="soap-preview ${isActive ? 'is-expanded' : 'is-compact'}">${escapeHtml(soapText || '（SOAP未入力）')}</div>
          </article>
        `;
      })
      .join('');

    els.queueList.querySelectorAll('.paste-card').forEach((card) => {
      card.addEventListener('click', (e) => {
        if (e.target.closest('button')) return;
        const id = card.getAttribute('data-card-id');
        if (id && id !== state.activeId) {
          state.activeId = id;
          renderList();
        }
      });
    });

    els.queueList.querySelectorAll('[data-action]').forEach((btn) => {
      btn.addEventListener('click', async (e) => {
        e.stopPropagation();
        const action = btn.getAttribute('data-action');
        const id = btn.getAttribute('data-rx-id');
        const rx = state.prescriptions.find((p) => p.id === id);
        if (!rx) return;

        if (action === 'copy-full') {
          await copyToPharmyClipboard(rx, 'FULL');
        } else if (action === 'copy-sec') {
          await copyToPharmyClipboard(rx, btn.getAttribute('data-sec'));
        } else if (action === 'copy-id') {
          await copyToPharmyClipboard(rx, 'ID');
        } else if (action === 'toggle-pasted') {
          await setPastedState(rx, !isPasted(rx));
        }
      });
    });
  }

  async function browserCopyFallback(text) {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch (_) {}
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      document.body.removeChild(ta);
      return ok;
    } catch (_) {
      return false;
    }
  }

  async function copyToPharmyClipboard(rawRx, sectionKey) {
    const disp = getDisplayRx(rawRx);
    let text = '';
    let label = '全文';

    if (sectionKey === 'ID') {
      text = String(disp.patient?.id || '').trim();
      label = '患者ID';
    } else if (sectionKey === 'FULL') {
      text = getSoapForRx(rawRx);
      label = '全文';
    } else if (['S', 'O', 'A', 'P'].includes(sectionKey)) {
      const fullSoap = getSoapForRx(rawRx);
      const secs = window.ClinicalRules.parseSoapSections(fullSoap);
      const body = String(secs[sectionKey] || '').trim();
      if (!body) {
        showToast(`【${sectionKey}】の内容が空です`);
        return false;
      }
      text = state.stripSectionPrefix ? body : `【${sectionKey}】${body}`;
      label = `【${sectionKey}】`;
    }

    if (!text) {
      showToast('コピーする内容が空です');
      return false;
    }

    let serverOk = false;
    if (state.mode === 'live') {
      try {
        const res = await fetch('/api/clipboard', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            text,
            id: disp.id,
            patientName: disp.patient?.name || '',
            patientId: disp.patient?.id || '',
            section: sectionKey,
            label,
          }),
        });
        if (res.ok) {
          const data = await res.json();
          serverOk = Boolean(data.ok);
          if (data.lastClipboard) {
            state.lastClipboard = data.lastClipboard;
          }
        }
      } catch (_) {}
    }

    const browserOk = await browserCopyFallback(text);

    if (!serverOk && !browserOk) {
      showToast('コピーに失敗しました');
      return false;
    }

    if (!state.lastClipboard || !serverOk) {
      state.lastClipboard = {
        id: disp.id,
        patientName: disp.patient?.name || '',
        patientId: disp.patient?.id || '',
        section: sectionKey,
        label,
        copiedAt: new Date().toISOString(),
        charCount: text.length,
        preview: text.replace(/\s+/g, ' ').trim().slice(0, 90),
      };
    }

    if (!state.copiedSectionsByRx.has(rawRx.id)) {
      state.copiedSectionsByRx.set(rawRx.id, new Set());
    }
    state.copiedSectionsByRx.get(rawRx.id).add(sectionKey);
    state.activeId = rawRx.id;

    renderClipboardBanner(true);
    renderList();
    showToast(`${disp.patient?.name || ''} 様（${label}）をコピー → ファーミーで Ctrl+V`);
    return true;
  }

  async function setPastedState(rawRx, isPastedNext) {
    const pastedAt = isPastedNext ? new Date().toISOString() : '';
    const nextWf = {
      ...(rawRx.workflow || {}),
      pastedToPharmy: isPastedNext,
      pastedAt,
    };
    rawRx.workflow = nextWf;

    if (state.mode === 'live') {
      try {
        await fetch(`/api/prescriptions/${encodeURIComponent(rawRx.id)}/state`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ pastedToPharmy: isPastedNext, pastedAt }),
        });
      } catch (_) {}
    }

    const disp = getDisplayRx(rawRx);
    renderList();
    showToast(
      isPastedNext
        ? `✓ ${disp.patient?.name || ''} 様を「転記済」にしました`
        : `↩ ${disp.patient?.name || ''} 様を「未転記」に戻しました`
    );
  }

  async function completeActiveAndCopyNext() {
    const unpasted = getBaseList().filter((rx) => isSentStatus(rx) && !isPasted(rx));
    if (unpasted.length === 0) {
      showToast('未転記のデータはありません');
      return;
    }

    const activeIdx = unpasted.findIndex((r) => r.id === state.activeId);
    const activeRx = activeIdx >= 0 ? unpasted[activeIdx] : null;
    const activeCopied =
      activeRx && (state.copiedSectionsByRx.get(activeRx.id)?.size || 0) > 0;

    if (activeRx && activeCopied) {
      await setPastedState(activeRx, true);
      const remaining = getBaseList().filter((rx) => isSentStatus(rx) && !isPasted(rx));
      if (remaining.length > 0) {
        await copyToPharmyClipboard(remaining[0], 'FULL');
      } else {
        showToast('🎉 未転記の薬歴をすべて転記済にしました！');
      }
    } else {
      const target = activeRx || unpasted[0];
      await copyToPharmyClipboard(target, 'FULL');
    }
  }

  function applyApiData(data) {
    if (typeof data.autoCopyOnExport === 'boolean') {
      state.autoCopyOnExport = data.autoCopyOnExport;
      els.autoCopyToggle.checked = state.autoCopyOnExport;
    }

    if (data.lastClipboard) {
      const prevTs = state.lastClipboard?.copiedAt || '';
      const nextTs = data.lastClipboard.copiedAt || '';
      const isNewClip = Boolean(nextTs && nextTs !== prevTs);
      state.lastClipboard = data.lastClipboard;
      renderClipboardBanner(isNewClip);
    }

    const wfMap = data.workflowState || {};
    let list = [];
    if (Array.isArray(data.prescriptions)) {
      list = data.prescriptions;
    } else if (Array.isArray(data.rawFiles) && window.NsipsParser) {
      list = data.rawFiles
        .map((rf) => {
          const parsed = window.NsipsParser.parsePrescriptionText(rf.text || '', {
            id: rf.id,
            fileName: rf.fileName,
            receivedAt: rf.receivedAt,
          });
          if (!parsed) return null;
          const wf = wfMap[parsed.id] || { status: '未監査' };
          return { ...parsed, workflow: wf };
        })
        .filter(Boolean);
    }

    let newSentArrived = false;
    for (const rx of list) {
      if (isSentStatus(rx) && !isPasted(rx)) {
        if (state.initialLoadDone && !state.knownSentIds.has(rx.id)) {
          newSentArrived = true;
        }
        state.knownSentIds.add(rx.id);
      }
    }
    state.initialLoadDone = true;

    state.prescriptions = list;
    renderList();

    if (newSentArrived) {
      playArrivalChime();
    }
  }

  async function pollServer() {
    try {
      const res = await fetch('/api/prescriptions');
      if (!res.ok) return;
      const data = await res.json();
      applyApiData(data);
    } catch (_) {}
  }

  function disconnectLive() {
    if (state.eventSource) {
      state.eventSource.close();
      state.eventSource = null;
    }
    if (state.pollTimer) {
      clearInterval(state.pollTimer);
      state.pollTimer = null;
    }
  }

  function connectSse() {
    disconnectLive();
    const es = new EventSource('/api/events');
    state.eventSource = es;

    es.addEventListener('snapshot', (ev) => {
      const data = JSON.parse(ev.data);
      applyApiData(data);
    });
    es.addEventListener('rx_added', (ev) => {
      const data = JSON.parse(ev.data);
      if (data.prescription) {
        state.prescriptions.unshift(data.prescription);
        renderList();
      }
    });
    es.addEventListener('rx_updated', (ev) => {
      const data = JSON.parse(ev.data);
      if (!data.prescription) return;
      const idx = state.prescriptions.findIndex((p) => p.id === data.prescription.id);
      if (idx >= 0) state.prescriptions[idx] = data.prescription;
      else state.prescriptions.unshift(data.prescription);
      renderList();
    });
    es.addEventListener('state_updated', (ev) => {
      const data = JSON.parse(ev.data);
      const target = state.prescriptions.find((p) => p.id === data.id);
      if (target && data.workflow) {
        const wasSent = isSentStatus(target);
        target.workflow = data.workflow;
        if (!wasSent && isSentStatus(target) && !isPasted(target)) {
          playArrivalChime();
          const disp = getDisplayRx(target);
          showToast(`iPad送信受信: ${disp.patient?.name || ''} 様`);
        }
        renderList();
      }
    });
    es.addEventListener('clipboard_updated', (ev) => {
      const data = JSON.parse(ev.data);
      if (data.lastClipboard) {
        state.lastClipboard = data.lastClipboard;
        renderClipboardBanner(true);
      }
    });
    es.onerror = () => {
      els.connLabel.textContent = '再接続中';
      els.connBadge.classList.add('is-demo');
    };
    es.onopen = () => {
      els.connLabel.textContent = 'LIVE';
      els.connBadge.classList.remove('is-demo');
    };
  }

  function loadDemoMode() {
    state.mode = 'demo';
    els.connLabel.textContent = 'デモ';
    els.connBadge.classList.add('is-demo');
    state.prescriptions = window.DemoNsipsData ? window.DemoNsipsData.getInitialList() : [];
    renderList();
    renderClipboardBanner(false);
  }

  function bindEvents() {
    els.themeBtn.addEventListener('click', () => {
      applyTheme(state.theme === 'light' ? 'dark' : 'light');
    });

    els.privacyBtn.addEventListener('click', () => {
      state.privacyMode = !state.privacyMode;
      updatePrivacyUi();
      renderList();
      showToast(state.privacyMode ? '匿名化ON' : '実名表示ON');
    });

    els.soundBtn.addEventListener('click', () => {
      state.soundEnabled = !state.soundEnabled;
      updateSoundUi();
      showToast(state.soundEnabled ? '新着通知音ON' : '新着通知音OFF');
    });

    els.refreshBtn.addEventListener('click', async () => {
      if (state.mode === 'live') {
        await pollServer();
        showToast('最新状態に更新しました');
      } else {
        renderList();
        showToast('デモリストを更新しました');
      }
    });

    els.autoCopyToggle.addEventListener('change', async () => {
      const enabled = Boolean(els.autoCopyToggle.checked);
      state.autoCopyOnExport = enabled;
      if (state.mode === 'live') {
        try {
          await fetch('/api/config', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ autoCopyOnExport: enabled }),
          });
        } catch (_) {}
      }
      showToast(enabled ? 'iPad送信時のPC自動コピーをONにしました' : 'iPad送信時のPC自動コピーをOFFにしました');
    });

    els.stripPrefixToggle.checked = state.stripSectionPrefix;
    els.stripPrefixToggle.addEventListener('change', () => {
      state.stripSectionPrefix = Boolean(els.stripPrefixToggle.checked);
      saveUiPref(STORAGE_KEY_STRIP_PREFIX, state.stripSectionPrefix ? '1' : '0');
    });

    els.copyNextBtn.addEventListener('click', completeActiveAndCopyNext);

    els.searchInput.addEventListener('input', (e) => {
      state.search = e.target.value;
      renderList();
    });

    els.todayToggle.addEventListener('click', () => {
      state.todayOnly = !state.todayOnly;
      els.todayToggle.classList.toggle('is-active', state.todayOnly);
      renderList();
    });

    els.filterTabs.forEach((tab) => {
      tab.addEventListener('click', () => {
        els.filterTabs.forEach((t) => t.classList.remove('is-active'));
        tab.classList.add('is-active');
        state.filter = tab.getAttribute('data-pc-filter');
        renderList();
      });
    });

    document.addEventListener('keydown', (e) => {
      const tag = (e.target && e.target.tagName) || '';
      if (tag === 'INPUT' || tag === 'TEXTAREA' || e.metaKey || e.ctrlKey || e.altKey) return;
      const key = e.key.toLowerCase();
      const activeRx = state.prescriptions.find((p) => p.id === state.activeId);

      if (key === 'n') {
        e.preventDefault();
        completeActiveAndCopyNext();
      } else if ((key === 'f' || key === '1') && activeRx) {
        e.preventDefault();
        copyToPharmyClipboard(activeRx, 'FULL');
      } else if (['s', 'o', 'a', 'p'].includes(key) && activeRx) {
        e.preventDefault();
        copyToPharmyClipboard(activeRx, key.toUpperCase());
      }
    });
  }

  async function init() {
    applyTheme(state.theme);
    updatePrivacyUi();
    updateSoundUi();
    bindEvents();

    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 1600);
      const res = await fetch('/api/health', { signal: controller.signal });
      clearTimeout(timer);
      if (!res.ok) throw new Error('offline');
      const health = await res.json();
      if (!health.ok) throw new Error('bad health');

      state.mode = 'live';
      els.connLabel.textContent = 'LIVE';
      els.connBadge.classList.remove('is-demo');
      if (typeof health.autoCopyOnExport === 'boolean') {
        state.autoCopyOnExport = health.autoCopyOnExport;
        els.autoCopyToggle.checked = state.autoCopyOnExport;
      }
      if (health.lastClipboard) {
        state.lastClipboard = health.lastClipboard;
        renderClipboardBanner(false);
      }

      if (health.sse === false) {
        await pollServer();
        state.pollTimer = setInterval(pollServer, health.pollMs || 1500);
      } else {
        await pollServer();
        connectSse();
      }
    } catch (_) {
      loadDemoMode();
    }
  }

  init();
})();
