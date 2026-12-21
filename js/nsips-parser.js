(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.NsipsParser = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  /**
   * Decode raw bytes (Uint8Array / Buffer) from Shift-JIS (CP932) or UTF-8.
   */
  function decodeBytes(bytes) {
    const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    if (u8.length >= 3 && u8[0] === 0xef && u8[1] === 0xbb && u8[2] === 0xbf) {
      return new TextDecoder('utf-8').decode(u8.slice(3));
    }

    // Try strict UTF-8 first; if invalid sequences appear, decode as Shift-JIS
    try {
      const utf8Text = new TextDecoder('utf-8', { fatal: true }).decode(u8);
      // Even if valid ASCII/UTF-8, check if it looks fine
      return utf8Text;
    } catch (_) {
      return new TextDecoder('shift_jis').decode(u8);
    }
  }

  /**
   * Parse a CSV line supporting quoted fields and escaped quotes.
   */
  function parseCsvLine(line) {
    const fields = [];
    let current = '';
    let inQuotes = false;

    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (inQuotes) {
        if (ch === '"') {
          if (i + 1 < line.length && line[i + 1] === '"') {
            current += '"';
            i++;
          } else {
            inQuotes = false;
          }
        } else {
          current += ch;
        }
      } else if (ch === '"') {
        inQuotes = true;
      } else if (ch === ',') {
        fields.push(current.trim());
        current = '';
      } else {
        current += ch;
      }
    }
    fields.push(current.trim());
    return fields;
  }

  function normalizeDate(raw) {
    if (!raw) return '';
    const digits = String(raw).replace(/[^\d]/g, '');
    if (digits.length === 8) {
      return `${digits.slice(0, 4)}-${digits.slice(4, 6)}-${digits.slice(6, 8)}`;
    }
    if (digits.length === 7) {
      // Wareki fallback e.g. 5081221 -> Reiwa
      return raw;
    }
    return raw;
  }

  function normalizeTime(raw) {
    if (!raw) return '';
    const digits = String(raw).replace(/[^\d]/g, '');
    if (digits.length >= 4) {
      return `${digits.slice(0, 2)}:${digits.slice(2, 4)}`;
    }
    return raw;
  }

  function parseSex(raw) {
    const v = String(raw || '').trim();
    if (v === '1' || v === 'M' || v === '男') return '男性';
    if (v === '2' || v === 'F' || v === '女') return '女性';
    return v || '';
  }

  function calcAgeCategory(birthDateStr) {
    if (!birthDateStr || birthDateStr.length < 8) return '成人';
    const norm = normalizeDate(birthDateStr);
    const d = new Date(norm);
    if (Number.isNaN(d.getTime())) return '成人';
    const now = new Date();
    let age = now.getFullYear() - d.getFullYear();
    const m = now.getMonth() - d.getMonth();
    if (m < 0 || (m === 0 && now.getDate() < d.getDate())) age--;
    if (age < 15) return `小児 (${age}歳)`;
    if (age >= 75) return `後期高齢 (${age}歳)`;
    if (age >= 65) return `高齢 (${age}歳)`;
    return `成人 (${age}歳)`;
  }

  /**
   * Parse NSIPS INDEX file metadata if available.
   * Typical NSIPS INDEX filename: YYYYMMDDHHMMSS_EVENT_NO.txt or similar,
   * content: CSV with prescription ID, event code, timestamp, data filename.
   */
  function parseIndexFile(text, fileName) {
    const lines = text
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    const entries = [];
    for (const line of lines) {
      const cols = parseCsvLine(line);
      entries.push({
        raw: cols,
        eventId: cols[0] || fileName || '',
        eventType: cols[1] || '',
        timestamp: cols[2] || '',
        dataFile: cols[3] || cols[0] || '',
      });
    }
    return entries;
  }

  /**
   * Parse NSIPS / JAHIS prescription data file into normalized prescription object.
   * Supports:
   *  - Standard NSIPS CSV records:
   *    - Header: "NSIPS..." or "0,..."
   *    - "1": Patient record (1, patientId, name, kana, sex, birthDate, ...)
   *    - "2": Prescription/Clinic record (2, rxNumber, rxDate, rxTime, clinicName, clinicCode, doctorName, dept, ...)
   *    - "3": RP / Usage record (3, rpNo, dosageClass, usageName, daysOrTimes, unit, ...)
   *    - "4": Drug item record (4, rpNo, seq, yjCode/hotCode, drugName, amount, unit, genericFlag, note, ...)
   *    - "5": Note / Comment record (5, noteType, text)
   *  - JAHIS Prescription TC / Electronic Rx records:
   *    - "JAHIS..." header
   *    - "11" Patient Name, "12" Sex, "13" Birthdate, "14" Patient ID / Kana
   *    - "1" Clinic, "5" Doctor, "51" Prescription Date
   *    - "101" RP Usage, "201" Drug Item
   *    - "81" Note
   */
  function parsePrescriptionText(text, meta) {
    const fileMeta = meta || {};
    const lines = text
      .split(/\r?\n/)
      .map((l) => l.replace(/\r$/, ''))
      .filter((l) => l.trim().length > 0);

    if (lines.length === 0) {
      return null;
    }

    const rows = lines.map(parseCsvLine);
    const firstTag = (rows[0][0] || '').toUpperCase();
    const isJahis =
      firstTag.startsWith('JAHIS') ||
      rows.some((r) => r[0] === '11' || r[0] === '101' || r[0] === '201');

    if (isJahis) {
      return parseJahisRows(rows, lines, fileMeta);
    }
    return parseNsipsRows(rows, lines, fileMeta);
  }

  function parseNsipsRows(rows, rawLines, fileMeta) {
    const rx = {
      id: fileMeta.id || fileMeta.fileName || `rx_${Date.now()}`,
      sourceFile: fileMeta.fileName || 'manual-import.csv',
      receivedAt: fileMeta.receivedAt || new Date().toISOString(),
      format: 'NSIPS',
      eventType: '新規/更新',
      queueNumber: fileMeta.queueNumber || '',
      receptionTime: '',
      rxDate: '',
      patient: {
        id: '',
        name: '',
        kana: '',
        sex: '',
        birthDate: '',
        ageCategory: '成人',
      },
      clinic: {
        name: '',
        code: '',
        doctor: '',
        department: '',
      },
      rps: [],
      drugs: [],
      notes: [],
      rawLines,
    };

    const rpMap = new Map();

    for (const cols of rows) {
      const recType = (cols[0] || '').trim().toUpperCase();

      if (recType === '0' || recType.startsWith('NSIPS')) {
        rx.format = cols[0] || 'NSIPS';
        if (cols[1]) rx.eventType = mapEventCode(cols[1]);
        if (cols[2]) rx.rxDate = normalizeDate(cols[2]);
        if (cols[3]) rx.receptionTime = normalizeTime(cols[3]);
      } else if (recType === '1' || recType === 'PT') {
        // 1, patientId, name, kana, sex, birthDate, zip/phone...
        rx.patient.id = cols[1] || rx.patient.id;
        rx.patient.name = cols[2] || rx.patient.name;
        rx.patient.kana = cols[3] || rx.patient.kana;
        rx.patient.sex = parseSex(cols[4]);
        rx.patient.birthDate = normalizeDate(cols[5]);
        rx.patient.ageCategory = calcAgeCategory(rx.patient.birthDate);
      } else if (recType === '2' || recType === 'HD') {
        // 2, rxNo, rxDate, rxTime, clinicName, clinicCode, doctorName, dept
        rx.queueNumber = cols[1] || rx.queueNumber;
        rx.rxDate = normalizeDate(cols[2]) || rx.rxDate;
        rx.receptionTime = normalizeTime(cols[3]) || rx.receptionTime;
        rx.clinic.name = cols[4] || rx.clinic.name;
        rx.clinic.code = cols[5] || rx.clinic.code;
        rx.clinic.doctor = cols[6] || rx.clinic.doctor;
        rx.clinic.department = cols[7] || rx.clinic.department;
      } else if (recType === '3' || recType === 'RP') {
        // 3, rpNo, dosageClass, usageText, daysOrTimes, unitText
        const rpNo = cols[1] || String(rx.rps.length + 1);
        const rp = {
          rpNo,
          dosageClass: cols[2] || '内服',
          usage: cols[3] || '',
          days: cols[4] || '',
          daysUnit: cols[5] || (cols[2] === '頓服' ? '回分' : '日分'),
        };
        rpMap.set(rpNo, rp);
        rx.rps.push(rp);
      } else if (recType === '4' || recType === 'DR') {
        // 4, rpNo, seq, drugCode, drugName, dose, unit, genericNote, comment
        const rpNo = cols[1] || '1';
        const rp = rpMap.get(rpNo) || {};
        const drugName = cols[4] || cols[3] || '不明薬品';
        const dose = cols[5] || '';
        const unit = cols[6] || '';
        const usage = rp.usage || cols[7] || '';
        const days = rp.days ? `${rp.days}${rp.daysUnit || '日分'}` : cols[8] || '';

        rx.drugs.push({
          id: `${rx.id}_d_${rx.drugs.length + 1}`,
          rpNo,
          seq: cols[2] || String(rx.drugs.length + 1),
          code: cols[3] || '',
          name: drugName,
          doseText: `${dose}${unit}`.trim(),
          dose,
          unit,
          dosageClass: rp.dosageClass || '内服',
          usageText: usage,
          daysText: days,
          note: cols[8] || cols[7] || '',
        });
      } else if (recType === '5' || recType === 'NT' || recType === 'CM') {
        const noteText = cols.slice(1).filter(Boolean).join(' ');
        if (noteText) rx.notes.push(noteText);
      }
    }

    return finalizePrescription(rx);
  }

  function parseJahisRows(rows, rawLines, fileMeta) {
    const rx = {
      id: fileMeta.id || fileMeta.fileName || `jahis_${Date.now()}`,
      sourceFile: fileMeta.fileName || 'jahis-import.csv',
      receivedAt: fileMeta.receivedAt || new Date().toISOString(),
      format: 'JAHIS',
      eventType: '新規',
      queueNumber: fileMeta.queueNumber || '',
      receptionTime: '',
      rxDate: '',
      patient: {
        id: '',
        name: '',
        kana: '',
        sex: '',
        birthDate: '',
        ageCategory: '成人',
      },
      clinic: {
        name: '',
        code: '',
        doctor: '',
        department: '',
      },
      rps: [],
      drugs: [],
      notes: [],
      rawLines,
    };

    const rpMap = new Map();

    for (const cols of rows) {
      const recType = (cols[0] || '').trim();
      if (recType.toUpperCase().startsWith('JAHIS')) {
        rx.format = cols[0];
      } else if (recType === '1') {
        rx.clinic.code = cols[2] || '';
        rx.clinic.name = cols[3] || rx.clinic.name;
      } else if (recType === '5') {
        rx.clinic.department = cols[2] || '';
        rx.clinic.doctor = cols[3] || rx.clinic.doctor;
      } else if (recType === '11') {
        rx.patient.id = cols[1] || '';
        rx.patient.name = cols[2] || '';
        rx.patient.kana = cols[3] || '';
      } else if (recType === '12') {
        rx.patient.sex = parseSex(cols[1]);
      } else if (recType === '13') {
        rx.patient.birthDate = normalizeDate(cols[1]);
        rx.patient.ageCategory = calcAgeCategory(rx.patient.birthDate);
      } else if (recType === '51') {
        rx.rxDate = normalizeDate(cols[1]);
        rx.receptionTime = normalizeTime(cols[2]) || rx.receptionTime;
      } else if (recType === '101') {
        const rpNo = cols[1] || String(rx.rps.length + 1);
        const dosageClass = cols[2] === '2' ? '頓服' : cols[2] === '3' ? '外用' : '内服';
        const rp = {
          rpNo,
          dosageClass,
          usage: cols[4] || cols[3] || '',
          days: cols[5] || '',
          daysUnit: dosageClass === '頓服' ? '回分' : dosageClass === '外用' ? '個/本' : '日分',
        };
        rpMap.set(rpNo, rp);
        rx.rps.push(rp);
      } else if (recType === '201') {
        const rpNo = cols[1] || '1';
        const rp = rpMap.get(rpNo) || {};
        const drugName = cols[5] || cols[4] || '不明薬品';
        const dose = cols[6] || '';
        const unit = cols[7] || '';
        rx.drugs.push({
          id: `${rx.id}_d_${rx.drugs.length + 1}`,
          rpNo,
          seq: cols[2] || String(rx.drugs.length + 1),
          code: cols[4] || '',
          name: drugName,
          doseText: `${dose}${unit}`.trim(),
          dose,
          unit,
          dosageClass: rp.dosageClass || '内服',
          usageText: rp.usage || '',
          daysText: rp.days ? `${rp.days}${rp.daysUnit || '日分'}` : '',
          note: cols[8] || '',
        });
      } else if (recType === '81' || recType === '181') {
        const t = cols.slice(1).filter(Boolean).join(' ');
        if (t) rx.notes.push(t);
      }
    }

    return finalizePrescription(rx);
  }

  function mapEventCode(code) {
    const c = String(code || '').trim();
    if (c === '1' || c === 'NEW') return '新規受付';
    if (c === '2' || c === 'UPD') return '修正/再送';
    if (c === '3' || c === 'DEL') return '取消';
    return c || '新規';
  }

  function finalizePrescription(rx) {
    if (!rx.patient.name && rx.drugs.length === 0) {
      return null;
    }
    if (!rx.rxDate) {
      rx.rxDate = new Date().toISOString().slice(0, 10);
    }
    if (!rx.receptionTime) {
      const d = new Date(rx.receivedAt);
      rx.receptionTime = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    }
    if (!rx.patient.name) rx.patient.name = '氏名未設定';
    if (!rx.clinic.name) rx.clinic.name = '処方元医療機関';

    return rx;
  }

  return {
    decodeBytes,
    parseCsvLine,
    parseIndexFile,
    parsePrescriptionText,
    normalizeDate,
    normalizeTime,
  };
});
