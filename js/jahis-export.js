(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.JahisExport = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  let cachedSjisMap = null;

  function getShiftJisMap() {
    if (cachedSjisMap) return cachedSjisMap;
    const dec = new TextDecoder('shift_jis');
    const map = new Map();

    for (let b = 0; b <= 0x7f; b++) {
      map.set(String.fromCharCode(b), [b]);
    }
    for (let b = 0xa1; b <= 0xdf; b++) {
      const ch = dec.decode(Uint8Array.of(b));
      if (ch && !map.has(ch)) map.set(ch, [b]);
    }

    const leads = [];
    for (let l = 0x81; l <= 0x9f; l++) leads.push(l);
    for (let l = 0xe0; l <= 0xfc; l++) leads.push(l);

    for (const l of leads) {
      for (let t = 0x40; t <= 0xfc; t++) {
        if (t === 0x7f) continue;
        const ch = dec.decode(Uint8Array.of(l, t));
        if (ch && ch !== '\ufffd' && !map.has(ch)) {
          map.set(ch, [l, t]);
        }
      }
    }

    cachedSjisMap = map;
    return map;
  }

  function encodeShiftJis(text) {
    const map = getShiftJisMap();
    const out = [];
    for (const ch of String(text || '')) {
      if (ch === '\n') {
        if (out[out.length - 1] !== 0x0d) out.push(0x0d);
        out.push(0x0a);
        continue;
      }
      const bytes = map.get(ch);
      if (bytes) {
        for (let i = 0; i < bytes.length; i++) out.push(bytes[i]);
      } else {
        out.push(0x3f); // '?'
      }
    }
    return Uint8Array.from(out);
  }

  function csvCell(val) {
    const s = String(val === undefined || val === null ? '' : val).replace(/\r?\n/g, ' ');
    if (s.includes(',') || s.includes('"')) {
      return `"${s.replace(/"/g, '""')}"`;
    }
    return s;
  }

  function formatYmd(dateStr) {
    const digits = String(dateStr || '').replace(/[^\d]/g, '');
    if (digits.length >= 8) return digits.slice(0, 8);
    return new Date().toISOString().slice(0, 10).replace(/-/g, '');
  }

  /**
   * Build JAHIS 調剤結果連携データ (JAHISCZK01) CSV lines.
   */
  function buildJahisCzkCsv(rx, workflow, options) {
    const wf = workflow || rx.workflow || {};
    const soap = String(wf.soapText || '').trim();
    const ymd = formatYmd(rx.rxDate);
    const drugSummary = (rx.drugs || [])
      .map((d) => `${d.name} ${d.doseText} ${d.usageText} ${d.daysText}`.trim())
      .join(' / ');

    const soapSingleLine = soap.replace(/\r?\n/g, ' ');
    const planLine =
      soap
        .split(/\r?\n/)
        .find((l) => l.startsWith('【P】')) || '次回経過確認';

    const lines = [
      'JAHISCZK01',
      [
        '981',
        rx.queueNumber || '1',
        ymd,
        rx.patient?.id || '',
        rx.patient?.name || '',
        rx.clinic?.name || '',
        wf.status || '送信済',
      ]
        .map(csvCell)
        .join(','),
      ['4', ymd, drugSummary].map(csvCell).join(','),
      ['411', '1', soapSingleLine].map(csvCell).join(','),
      ['501', '1', planLine].map(csvCell).join(','),
    ];

    if ((wf.checkedKasan || []).length > 0) {
      lines.push(['511', '1', wf.checkedKasan.join('|')].map(csvCell).join(','));
    }

    const csvText = lines.join('\r\n') + '\r\n';
    if (options && options.shiftJis) {
      return encodeShiftJis(csvText);
    }
    return csvText;
  }

  function buildYakurekiText(rx, workflow) {
    const wf = workflow || rx.workflow || {};
    const header = [
      `========================================`,
      `受付日: ${rx.rxDate || ''} ${rx.receptionTime || ''}  受付番号: ${rx.queueNumber || '-'}`,
      `患者ID: ${rx.patient?.id || ''}  氏名: ${rx.patient?.name || ''} 様`,
      `医療機関: ${rx.clinic?.name || ''} ${rx.clinic?.doctor ? `(${rx.clinic.doctor})` : ''}`,
      `処方薬:`,
      ...(rx.drugs || []).map(
        (d, i) => `  ${i + 1}. ${d.name} ${d.doseText} / ${d.usageText} ${d.daysText}`.trim()
      ),
      `状態: ${wf.status || '未監査'}`,
      ...((wf.handwritingStrokes || []).length > 0
        ? [`手書きメモ: あり (${wf.handwritingStrokes.length}ストローク)`]
        : []),
      `----------------------------------------`,
      wf.soapText || '',
      `========================================`,
    ];
    return header.join('\r\n') + '\r\n';
  }

  function buildBatchExportCsv(prescriptions, options) {
    const header = ['受付日', '時刻', '患者ID', '患者名', '医療機関', '状態', '処方薬', 'SOAP記録'];
    const rows = [header.map(csvCell).join(',')];

    for (const rx of prescriptions || []) {
      const wf = rx.workflow || {};
      const drugs = (rx.drugs || []).map((d) => `${d.name}(${d.doseText})`).join(' / ');
      rows.push(
        [
          rx.rxDate || '',
          rx.receptionTime || '',
          rx.patient?.id || '',
          rx.patient?.name || '',
          rx.clinic?.name || '',
          wf.status || '未監査',
          drugs,
          wf.soapText || '',
        ]
          .map(csvCell)
          .join(',')
      );
    }

    const csvText = rows.join('\r\n') + '\r\n';
    if (options && options.shiftJis) {
      return encodeShiftJis(csvText);
    }
    // UTF-8 with BOM for Excel/Japanese compatibility
    return '\uFEFF' + csvText;
  }

  return {
    encodeShiftJis,
    buildJahisCzkCsv,
    buildYakurekiText,
    buildBatchExportCsv,
  };
});
