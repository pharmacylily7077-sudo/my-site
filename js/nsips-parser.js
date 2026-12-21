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

  function toHalfWidth(str) {
    return String(str || '')
      .replace(/[０-９Ａ-Ｚａ-ｚ]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
      .replace(/．/g, '.')
      .replace(/[－−―]/g, '-')
      .replace(/　/g, ' ');
  }

  function parseNsipsFileNameMeta(fileName) {
    if (!fileName) return {};
    const base = String(fileName).replace(/^.*[\\/]/, '');
    const m = base.match(/^\s*([A-Z])(\d{2})(\d{8})(\d{5})(\d*)/i);
    if (!m) return {};
    const prefix = m[1].toUpperCase();
    let eventType = '';
    if (prefix === 'A') eventType = '新規受付';
    else if (prefix === 'B' || prefix === 'U') eventType = '修正/再送';
    else if (prefix === 'C') eventType = '再出力';
    else if (prefix === 'D') eventType = '取消';

    const rxDate = normalizeDate(m[3]);
    const trimmedSeq = m[4].replace(/^0+/, '');
    const queueNumber = trimmedSeq || '0';
    return {
      prefix,
      eventType,
      rxDate,
      queueNumber,
    };
  }

  function normalizeDate(raw) {
    if (!raw) return '';
    const hw = toHalfWidth(raw).trim();
    const digits = hw.replace(/[^\d]/g, '');
    if (digits.length === 8) {
      return `${digits.slice(0, 4)}-${digits.slice(4, 6)}-${digits.slice(6, 8)}`;
    }
    if (digits.length === 7) {
      // Wareki fallback e.g. 5081221 -> Reiwa
      return hw;
    }
    return hw;
  }

  function normalizeTime(raw) {
    if (!raw) return '';
    const hw = toHalfWidth(raw).trim();
    const digits = hw.replace(/[^\d]/g, '');
    if (digits.length >= 4) {
      return `${digits.slice(0, 2)}:${digits.slice(2, 4)}`;
    }
    return hw;
  }

  function parseSex(raw) {
    const v = toHalfWidth(raw).trim();
    if (v === '1' || v === 'M' || v === '男') return '男性';
    if (v === '2' || v === 'F' || v === '女') return '女性';
    return v || '';
  }

  function mapDosageClass(raw) {
    const v = toHalfWidth(raw).trim();
    if (v === '1') return '内服';
    if (v === '2') return '頓服';
    if (v === '3') return '外用';
    if (v === '4') return '内滴';
    if (v === '5') return '注射';
    if (v === '6') return '医療材料';
    if (v === '9') return 'その他';
    return v || '内服';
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
    const fnMeta = parseNsipsFileNameMeta(fileMeta.fileName);
    const rx = {
      id: fileMeta.id || fileMeta.fileName || `rx_${Date.now()}`,
      sourceFile: fileMeta.fileName || 'manual-import.csv',
      receivedAt: fileMeta.receivedAt || new Date().toISOString(),
      format: 'NSIPS',
      eventType: fnMeta.eventType || '新規/更新',
      queueNumber: fileMeta.queueNumber || fnMeta.queueNumber || '',
      receptionTime: '',
      rxDate: fnMeta.rxDate || '',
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
    const CLINIC_RE = /病院|クリニック|医院|診療所|センター|メディカル|医療法人|内科|外科|小児科|皮膚科|眼科|耳鼻|整形|歯科|産婦人科|精神科|循環器|消化器|呼吸器|泌尿器|脳神経|薬局/;
    const NON_CLINIC_RE = /^(社保|国保|後期|生保|労災|自費|本人|家族|前期|高齢|入院|外来|新規|更新|男|女)$/;
    const USAGE_RE = /日|回|食|朝|昼|夕|就寝|寝|頓|塗|点眼|点鼻|貼|吸入|週|隔日|必要|痛|熱|外用|随時|起床|うがい|毎/;
    const UNIT_RE = /^(錠|ｶﾌﾟｾﾙ|カプセル|包|袋|本|枚|個|缶|瓶|筒|キット|シート|滴|g|ｇ|mg|ｍｇ|mL|ｍｌ|ml|μg|単位|％|%|回|管|V|A|P)$/i;
    const HAS_JP_RE = /[\u3040-\u309F\u30A0-\u30FF\u4E00-\u9FFF]/;
    const HAS_KANJI_OR_KANA_FULL_RE = /[\u3040-\u309F\u30A1-\u30FA\u4E00-\u9FFF]/;
    const PURE_KATA_RE = /^[\u30A0-\u30FF\uFF66-\uFF9F\s・ー]+$/;

    for (const cols of rows) {
      const recType = (cols[0] || '').trim().toUpperCase();

      if (recType === '0' || recType.startsWith('NSIPS')) {
        rx.format = cols[0] || 'NSIPS';
        if (cols[1] && !fnMeta.eventType) rx.eventType = mapEventCode(cols[1]);
        else if (cols[1] && /^(1|2|3|NEW|UPD|DEL)$/i.test(cols[1])) rx.eventType = mapEventCode(cols[1]);
        if (cols[2]) rx.rxDate = normalizeDate(cols[2]) || rx.rxDate;
        if (cols[3]) rx.receptionTime = normalizeTime(cols[3]) || rx.receptionTime;
      } else if (recType === '1' || recType === 'PT') {
        // 1, patientId, name, kana, sex, birthDate, zip/phone...
        rx.patient.id = cols[1] || rx.patient.id;
        rx.patient.name = cols[2] || rx.patient.name;
        rx.patient.kana = cols[3] || rx.patient.kana;
        rx.patient.sex = parseSex(cols[4]);
        rx.patient.birthDate = normalizeDate(cols[5]);
        rx.patient.ageCategory = calcAgeCategory(rx.patient.birthDate);
      } else if (recType === '2' || recType === 'HD') {
        if (cols.length <= 10) {
          // Simplified NSIPS: 2, rxNo, rxDate, rxTime, clinicName, clinicCode, doctorName, dept
          rx.queueNumber = cols[1] || rx.queueNumber;
          rx.rxDate = normalizeDate(cols[2]) || rx.rxDate;
          rx.receptionTime = normalizeTime(cols[3]) || rx.receptionTime;
          rx.clinic.name = cols[4] || rx.clinic.name;
          rx.clinic.code = cols[5] || rx.clinic.code;
          rx.clinic.doctor = cols[6] || rx.clinic.doctor;
          rx.clinic.department = cols[7] || rx.clinic.department;
        } else {
          // Official NSIPS Ver.1.04 (15-35+ columns)
          const c2 = toHalfWidth(cols[2] || '').trim();
          const c1 = toHalfWidth(cols[1] || '').trim();
          if (c2 && /^\d{1,7}$/.test(c2) && !/^20\d{6}$/.test(c2)) {
            rx.queueNumber = c2.replace(/^0+/, '') || '0';
          } else if (c1 && /^\d{1,7}$/.test(c1) && !/^20\d{6}$/.test(c1)) {
            rx.queueNumber = c1.replace(/^0+/, '') || '0';
          }

          let dateIdx = -1;
          for (let i = 1; i < Math.min(cols.length, 11); i++) {
            const v = toHalfWidth(cols[i] || '').replace(/[^\d]/g, '');
            if (/^20\d{6}$/.test(v)) {
              rx.rxDate = normalizeDate(v);
              dateIdx = i;
              break;
            }
          }

          for (let i = 1; i < Math.min(cols.length, 13); i++) {
            if (i === dateIdx) continue;
            const rawV = toHalfWidth(cols[i] || '').trim();
            if (rawV === rx.patient.id || rawV === rx.queueNumber) continue;
            if (/^(?:[01]\d|2[0-3]):?[0-5]\d(?::?[0-5]\d)?$/.test(rawV) && rawV.replace(/:/g, '').length >= 4 && rawV.replace(/:/g, '').length <= 6) {
              rx.receptionTime = normalizeTime(rawV);
              break;
            }
          }

          // Clinic name
          let clinicIdx = -1;
          for (let i = 6; i < Math.min(cols.length, 29); i++) {
            const v = (cols[i] || '').trim();
            if (v && CLINIC_RE.test(v)) {
              rx.clinic.name = v;
              clinicIdx = i;
              break;
            }
          }
          if (!rx.clinic.name) {
            for (let i = 10; i < Math.min(cols.length, 25); i++) {
              const v = (cols[i] || '').trim();
              if (v && v.length >= 2 && HAS_KANJI_OR_KANA_FULL_RE.test(v) && !NON_CLINIC_RE.test(v) && !/^\d+$/.test(toHalfWidth(v))) {
                rx.clinic.name = v;
                clinicIdx = i;
                break;
              }
            }
          }

          // Clinic code near clinic name
          for (let i = 6; i < Math.min(cols.length, 23); i++) {
            const v = toHalfWidth(cols[i] || '').trim();
            if (/^\d{7,10}$/.test(v)) {
              rx.clinic.code = v;
              break;
            }
          }

          // Department & Doctor after clinic name
          const scanStart = clinicIdx >= 0 ? clinicIdx + 1 : 12;
          for (let i = scanStart; i < Math.min(cols.length, scanStart + 7); i++) {
            const v = (cols[i] || '').trim();
            if (!v) continue;
            if (!rx.clinic.department && /科$/.test(v) && v.length <= 15) {
              rx.clinic.department = v;
              continue;
            }
            if (
              !rx.clinic.doctor &&
              v.length >= 2 &&
              v.length <= 12 &&
              HAS_KANJI_OR_KANA_FULL_RE.test(v) &&
              !PURE_KATA_RE.test(v) &&
              !/科$/.test(v) &&
              !/^\d+$/.test(toHalfWidth(v)) &&
              !/^20\d{6}$/.test(toHalfWidth(v).replace(/[^\d]/g, '')) &&
              !NON_CLINIC_RE.test(v) &&
              !CLINIC_RE.test(v)
            ) {
              rx.clinic.doctor = v;
            }
          }
        }
      } else if (recType === '3' || recType === 'RP') {
        const rpNo = cols[1] || String(rx.rps.length + 1);
        const dosageClass = mapDosageClass(cols[2]);
        if (cols.length <= 7) {
          // Simplified NSIPS: 3, rpNo, dosageClass, usageText, daysOrTimes, unitText
          const rp = {
            rpNo,
            dosageClass,
            usage: cols[3] || '',
            days: cols[4] || '',
            daysUnit: cols[5] || (dosageClass === '頓服' ? '回分' : '日分'),
          };
          rpMap.set(rpNo, rp);
          rx.rps.push(rp);
        } else {
          // Official NSIPS Ver.1.04
          let usage = '';
          let usageIdx = -1;
          for (let i = 3; i < Math.min(cols.length, 11); i++) {
            const v = (cols[i] || '').trim();
            if (v && USAGE_RE.test(v) && HAS_JP_RE.test(v)) {
              usage = v;
              usageIdx = i;
              break;
            }
          }
          if (!usage) {
            const c4 = (cols[4] || '').trim();
            if (c4 && HAS_JP_RE.test(c4) && !/^\d+$/.test(toHalfWidth(c4))) {
              usage = c4;
              usageIdx = 4;
            } else {
              for (let i = 3; i < Math.min(cols.length, 11); i++) {
                const v = (cols[i] || '').trim();
                if (v && HAS_JP_RE.test(v) && !/^\d+$/.test(toHalfWidth(v))) {
                  usage = v;
                  usageIdx = i;
                  break;
                }
              }
            }
          }

          let days = '';
          let daysUnit = '';
          const startDays = usageIdx >= 0 ? Math.max(usageIdx + 1, 5) : 5;
          for (let i = startDays; i < Math.min(cols.length, 10); i++) {
            const v = toHalfWidth(cols[i] || '').trim();
            if (/^\d{1,3}$/.test(v)) {
              const n = Number(v);
              if (n >= 1 && n <= 365) {
                days = String(n);
                const nextV = (cols[i + 1] || '').trim();
                if (nextV && /^(日分|回分|週分|個|本|枚|袋|包)$/.test(nextV)) {
                  daysUnit = nextV;
                }
                break;
              }
            }
          }
          if (!days) {
            const c4 = toHalfWidth(cols[4] || '').trim();
            if (/^\d{1,3}$/.test(c4)) {
              const n = Number(c4);
              if (n >= 1 && n <= 365) days = String(n);
            }
          }
          if (!daysUnit) {
            if (dosageClass === '頓服') daysUnit = '回分';
            else if (dosageClass === '外用' || dosageClass === '注射') daysUnit = '個/本';
            else daysUnit = '日分';
          }

          const rp = {
            rpNo,
            dosageClass,
            usage,
            days,
            daysUnit,
          };
          rpMap.set(rpNo, rp);
          rx.rps.push(rp);
        }
      } else if (recType === '4' || recType === 'DR') {
        const rpNo = cols[1] || '1';
        const rp = rpMap.get(rpNo) || {};

        if (cols.length <= 9) {
          // Simplified NSIPS: 4, rpNo, seq, drugCode, drugName, dose, unit, genericNote, comment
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
        } else {
          // Official NSIPS Ver.1.04 (up to 25+ columns)
          let code = '';
          for (let i = 3; i < Math.min(cols.length, 9); i++) {
            const v = toHalfWidth(cols[i] || '').trim();
            if (/^[0-9A-Z]{7,14}$/i.test(v)) {
              code = v;
              break;
            }
          }

          let drugName = '';
          for (let i = 4; i < Math.min(cols.length, 13); i++) {
            const v = (cols[i] || '').trim();
            if (v.length >= 2 && HAS_KANJI_OR_KANA_FULL_RE.test(v)) {
              drugName = v;
              break;
            }
          }
          if (!drugName) {
            for (let i = 4; i < Math.min(cols.length, 13); i++) {
              const v = (cols[i] || '').trim();
              if (v.length >= 2 && !/^[0-9A-Z]{7,14}$/i.test(toHalfWidth(v))) {
                drugName = v;
                break;
              }
            }
          }
          if (!drugName) drugName = code || '不明薬品';

          // Official Item 17 (cols[16], 服用量) & Item 19 (cols[18], 服用単位)
          let dose = '';
          let unit = '';
          const c16 = toHalfWidth(cols[16] || '').trim();
          const c18 = (cols[18] || '').trim();
          if (c16 && /^\d+(?:\.\d+)?$/.test(c16) && Number(c16) > 0 && c18 && UNIT_RE.test(c18)) {
            dose = c16;
            unit = c18;
          } else {
            const c15 = toHalfWidth(cols[15] || '').trim();
            const c17 = (cols[17] || '').trim();
            if (c15 && /^\d+(?:\.\d+)?$/.test(c15) && Number(c15) > 0 && c17 && UNIT_RE.test(c17)) {
              dose = c15;
              unit = c17;
            } else {
              for (let i = 5; i < Math.min(cols.length, 20); i++) {
                const v = toHalfWidth(cols[i] || '').trim();
                if (/^\d+(?:\.\d+)?$/.test(v) && Number(v) > 0) {
                  const u1 = (cols[i + 1] || '').trim();
                  const u2 = (cols[i + 2] || '').trim();
                  if (u1 && UNIT_RE.test(u1)) {
                    dose = v;
                    unit = u1;
                    break;
                  }
                  if (u2 && UNIT_RE.test(u2)) {
                    dose = v;
                    unit = u2;
                    break;
                  }
                }
              }
            }
          }

          const oneDoseFlag = toHalfWidth(cols[19] || '').trim();
          const oneDosePackage = oneDoseFlag === '1' || oneDoseFlag === '2';
          const days = rp.days ? `${rp.days}${rp.daysUnit || '日分'}` : '';

          rx.drugs.push({
            id: `${rx.id}_d_${rx.drugs.length + 1}`,
            rpNo,
            seq: cols[2] || String(rx.drugs.length + 1),
            code,
            name: drugName,
            doseText: `${dose}${unit}`.trim(),
            dose,
            unit,
            dosageClass: rp.dosageClass || '内服',
            usageText: rp.usage || '',
            daysText: days,
            oneDosePackage,
            note: oneDosePackage ? '一包化' : '',
          });
        }
      } else if (
        recType === '5' ||
        recType === '6' ||
        recType === '7' ||
        recType === 'NT' ||
        recType === 'CM'
      ) {
        const noteText = cols
          .slice(1)
          .map((s) => s.trim())
          .filter((s) => s && !/^\d+$/.test(toHalfWidth(s)))
          .join(' ');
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
    parseNsipsFileNameMeta,
    parsePrescriptionText,
    normalizeDate,
    normalizeTime,
  };
});
