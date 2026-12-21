'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const NsipsParser = require('../js/nsips-parser');
const ClinicalRules = require('../js/clinical-rules');

// 1. Test Shift-JIS sample decoding and parsing
const sampleFile = path.join(__dirname, '..', 'nsips-sample', 'DATA', '202612211040_06.txt');
const rawBytes = fs.readFileSync(sampleFile);
const decoded = NsipsParser.decodeBytes(rawBytes);
assert(decoded.includes('山田 花子'), 'Shift-JIS decoding should preserve patient name');
assert(decoded.includes('カルボシステイン錠500mg「トーワ」'), 'Shift-JIS decoding should preserve drug name');

const rx1 = NsipsParser.parsePrescriptionText(decoded, {
  id: '202612211040_06',
  fileName: '202612211040_06.txt',
});
assert(rx1, 'Parsed prescription should not be null');
assert.strictEqual(rx1.patient.name, '山田 花子');
assert.strictEqual(rx1.patient.id, '00001234');
assert.strictEqual(rx1.drugs.length, 4);
assert.strictEqual(rx1.drugs[0].doseText, '3錠');

// 2. Test clinical risk badge detection (insulin + anticoagulant + immuno)
const highRiskSample = fs.readFileSync(
  path.join(__dirname, '..', 'nsips-sample', 'DATA', '202612211030_05.txt')
);
const rx2 = NsipsParser.parsePrescriptionText(NsipsParser.decodeBytes(highRiskSample), {
  id: '202612211030_05',
  fileName: '202612211030_05.txt',
});
const analysis2 = ClinicalRules.analyzePrescription(rx2);
const labels2 = analysis2.badges.map((b) => b.label);
assert(labels2.includes('自己注射/低血糖注意'), 'Should detect insulin self-injection badge');
assert(labels2.includes('抗血栓薬(出血注意)'), 'Should detect antiplatelet badge');

// 3. Test JAHIS format parsing
const jahisCsv = [
  'JAHIS9',
  '1,1,1310001,東京さくらクリニック',
  '5,1,循環器内科,田中 太郎',
  '11,00005555,小林 健二,コバヤシ ケンジ',
  '12,1',
  '13,19550210',
  '51,20261221,1115',
  '101,1,1,1日2回朝夕食後,28',
  '201,1,1,1,622219701,エリキュース錠5mg,2,錠',
].join('\n');

const rxJahis = NsipsParser.parsePrescriptionText(jahisCsv, { id: 'jahis_test' });
assert.strictEqual(rxJahis.patient.name, '小林 健二');
assert.strictEqual(rxJahis.clinic.name, '東京さくらクリニック');
assert.strictEqual(rxJahis.drugs[0].name, 'エリキュース錠5mg');
const jahisBadges = ClinicalRules.analyzePrescription(rxJahis).badges.map((b) => b.label);
assert(jahisBadges.includes('抗凝固薬(出血注意)'), 'Should detect anticoagulant in JAHIS Rx');

// 4. Test SOAP generation
const soap = ClinicalRules.buildSoapDraft(rx1, {
  checkedDrugs: { [rx1.drugs[0].id]: true },
  selectedS: ['s_fine', 's_no_left'],
  selectedOP: ['op_notebook'],
});
assert(soap.includes('【S】'), 'SOAP must contain S section');
assert(soap.includes('【O】'), 'SOAP must contain O section');
assert(soap.includes('【A】'), 'SOAP must contain A section');
assert(soap.includes('【P】'), 'SOAP must contain P section');
assert(soap.includes('1/4品目確認中'), 'SOAP O section should reflect checked count');

// 5. Test PII anonymization
const masked = ClinicalRules.anonymizePrescription(rx1);
assert.strictEqual(masked.patient.name, '山○ 花○');
assert.strictEqual(masked.patient.id, '****1234');
assert.strictEqual(masked.patient.birthDate, '****-**-**');
assert(masked.rawLines.every((l) => !l.includes('山田 花子')), 'Raw lines must not contain unmasked patient name');
assert(masked.rawLines.every((l) => !l.includes('19840312')), 'Raw lines must not contain unmasked DOB');

const JahisExport = require('../js/jahis-export');

const privateSoap = ClinicalRules.buildSoapDraft(
  rx1,
  { checkedDrugs: {}, selectedS: [], selectedOP: [] },
  { privacyMode: true }
);
assert(!privateSoap.includes('鈴木 一郎'), 'Privacy SOAP must omit doctor name');

// 6. Test Kasan detection & 1-tap auto-SOAP preset
const kasan2 = ClinicalRules.detectKasanCandidates(rx2);
assert(
  kasan2.some((k) => k.id === 'kasan_highrisk'),
  'Insulin/antiplatelet Rx should suggest kasan_highrisk'
);
const presetWf = ClinicalRules.applyStablePreset(rx2, {});
assert.strictEqual(presetWf.status, '鑑査済');
assert(presetWf.checkedKasan.includes('kasan_highrisk'), 'Preset should select kasan_highrisk');
assert(presetWf.soapText.includes('特定薬剤管理指導加算1'), 'Preset SOAP should include kasan evidence');
assert(presetWf.soapText.includes('次回：'), 'Preset SOAP should include next-visit follow-up plan');

// 7. Test JAHIS Shift-JIS export roundtrip
const czkBytes = JahisExport.buildJahisCzkCsv(rx2, presetWf, { shiftJis: true });
assert(czkBytes instanceof Uint8Array);
const czkDecoded = NsipsParser.decodeBytes(czkBytes);
assert(czkDecoded.startsWith('JAHISCZK01'), 'JAHIS export must start with JAHISCZK01');
assert(czkDecoded.includes('佐藤 健一'), 'JAHIS Shift-JIS roundtrip should preserve patient name');

// 8. Test Pharmy A00/B00/D00 filename metadata extraction
const metaA = NsipsParser.parseNsipsFileNameMeta('A00202612210004400000.txt');
assert.strictEqual(metaA.eventType, '新規受付');
assert.strictEqual(metaA.rxDate, '2026-12-21');
assert.strictEqual(metaA.queueNumber, '44');

const metaB = NsipsParser.parseNsipsFileNameMeta('B00202404030000500000.txt');
assert.strictEqual(metaB.eventType, '修正/再送');
assert.strictEqual(metaB.rxDate, '2024-04-03');
assert.strictEqual(metaB.queueNumber, '5');

const metaD = NsipsParser.parseNsipsFileNameMeta('D00202612210000100000.txt');
assert.strictEqual(metaD.eventType, '取消');
assert.strictEqual(metaD.rxDate, '2026-12-21');
assert.strictEqual(metaD.queueNumber, '1');

// 9. Test official multi-column NSIPS Ver.1.04 CSV parsing (with Record 1, 2, 3, 4, oneDosePackage)
const nsips104Csv = [
  [
    '1', '00007777', '高橋 一郎', 'タカハシ イチロウ', '1', '19500315',
    '100-0001', '東京都千代田区1-1', '03-0000-0000', '', '', '', '', '', '',
  ].join(','),
  [
    '2', '1', '00044', '20261221', '1309', '社保', '', '1310999', '', '', '', '',
    'さくら総合病院', '', '内科', '鈴木 花子', '', '', '', '', '', '', '', '',
    '', '', '', '', '', '', '', '', '', '',
  ].join(','),
  [
    '3', '1', '1', '', '1日2回朝夕食後', '28', '日分', '', '', '',
  ].join(','),
  [
    '4', '1', '1', '622219701', 'エリキュース錠5mg', '', '', '', '', '',
    '', '', '', '', '', '', '2', '', '錠', '1', '', '',
  ].join(','),
].join('\n');

const rx104 = NsipsParser.parsePrescriptionText(nsips104Csv, {
  id: 'A00202612210004400000',
  fileName: 'A00202612210004400000.txt',
});
assert(rx104, 'NSIPS Ver.1.04 Rx should parse');
assert.strictEqual(rx104.eventType, '新規受付');
assert.strictEqual(rx104.queueNumber, '44');
assert.strictEqual(rx104.rxDate, '2026-12-21');
assert.strictEqual(rx104.receptionTime, '13:09');
assert.strictEqual(rx104.patient.name, '高橋 一郎');
assert.strictEqual(rx104.clinic.name, 'さくら総合病院');
assert.strictEqual(rx104.clinic.department, '内科');
assert.strictEqual(rx104.clinic.doctor, '鈴木 花子');
assert.strictEqual(rx104.drugs.length, 1);
assert.strictEqual(rx104.drugs[0].dosageClass, '内服');
assert.strictEqual(rx104.drugs[0].usageText, '1日2回朝夕食後');
assert.strictEqual(rx104.drugs[0].daysText, '28日分');
assert.strictEqual(rx104.drugs[0].doseText, '2錠');
assert.strictEqual(rx104.drugs[0].oneDosePackage, true);

// 10. Test SOAP section parsing, formatting, insertion & voice normalization
const voiceNorm = ClinicalRules.normalizeVoiceTranscript('血圧 は 安定 句点 残薬 なし');
assert(voiceNorm.includes('。'), 'Voice normalizer should convert 句点 to 。');
assert(!voiceNorm.includes('残薬 なし'), 'Voice normalizer should collapse Japanese gaps');

const parsedSec = ClinicalRules.parseSoapSections(soap);
assert(parsedSec.S.length > 0 && parsedSec.O.length > 0 && parsedSec.A.length > 0 && parsedSec.P.length > 0);
const mergedSec = ClinicalRules.formatSoapSections(parsedSec);
assert(mergedSec.includes('【S】') && mergedSec.includes('【P】'));

const replacedPlaceholder = ClinicalRules.insertTextIntoSoapSection(
  '【S】体調確認中（様子・訴えチップをタップして追記）\n【O】test\n【A】test\n【P】test',
  'S',
  '残薬なし。'
);
assert(replacedPlaceholder.startsWith('【S】残薬なし。'), 'Should cleanly replace S placeholder');
assert(!replacedPlaceholder.includes('体調確認中'), 'Placeholder text should be removed');

// 11. Test prescription comparison & history lookup
const prevRxSample = {
  id: 'prev_1',
  rxDate: '2026-11-20',
  receptionTime: '10:00',
  patient: { id: '00001236', name: '鈴木 美咲' },
  clinic: { name: '中央循環器クリニック', doctor: '山本 誠' },
  drugs: [
    { id: 'pd1', code: '622219702', name: 'エリキュース錠2.5mg', doseText: '2錠', usageText: '1日2回朝夕食後', daysText: '28日分' },
    { id: 'pd2', code: '622051201', name: 'アムロジピンOD錠5mg「トーワ」', doseText: '1錠', usageText: '1日1回朝食後', daysText: '14日分' },
    { id: 'pd3', code: '611140812', name: 'ロキソプロフェンNa錠60mg「サワイ」', doseText: '3錠', usageText: '1日3回毎食後', daysText: '7日分' },
  ],
};
const currRxSample = {
  id: 'curr_1',
  rxDate: '2026-12-21',
  receptionTime: '10:15',
  patient: { id: '00001236', name: '鈴木 美咲' },
  clinic: { name: '中央循環器クリニック', doctor: '山本 誠' },
  drugs: [
    { id: 'cd1', code: '622219701', name: 'エリキュース錠5mg', doseText: '2錠', usageText: '1日2回朝夕食後', daysText: '28日分' },
    { id: 'cd2', code: '622051201', name: 'アムロジピンOD錠5mg「トーワ」', doseText: '1錠', usageText: '1日1回朝食後', daysText: '28日分' },
    { id: 'cd3', code: '612320102', name: 'レバミピド錠100mg「サワイ」', doseText: '3錠', usageText: '1日3回朝昼夕食後', daysText: '28日分' },
  ],
};
const diffRes = ClinicalRules.comparePrescriptions(currRxSample, prevRxSample);
assert.strictEqual(diffRes.isDoPrescription, false);
assert.strictEqual(diffRes.changedCount, 2);
assert.strictEqual(diffRes.addedCount, 1);
assert.strictEqual(diffRes.removedDrugs.length, 1);
assert(diffRes.drugStatuses.cd1.label.includes('規格: 2.5mg→5mg'), 'Should detect strength change');
assert(diffRes.drugStatuses.cd2.label.includes('日数: 14日分→28日分'), 'Should detect days change');
assert.strictEqual(diffRes.drugStatuses.cd3.status, 'added');

const doDiff = ClinicalRules.comparePrescriptions(prevRxSample, prevRxSample);
assert.strictEqual(doDiff.isDoPrescription, true);
assert(doDiff.summaryLabel.includes('完全Do処方'));

const foundPrev = ClinicalRules.findPreviousPrescription(currRxSample, [currRxSample, prevRxSample]);
assert(foundPrev && foundPrev.id === 'prev_1', 'Should find earlier Rx for same patient');

// 12. Test buildSoapDraft with vitals & diff, and anonymizePrescription for previousVisit
const richSoap = ClinicalRules.buildSoapDraft(
  currRxSample,
  { checkedDrugs: {}, selectedS: ['s_fine'], selectedOP: [], vitals: { bp: '126/74', leftover: 'なし' } },
  { diff: diffRes }
);
assert(richSoap.includes('確認値：血圧126/74・残薬なし'), 'SOAP O should include vitals');
assert(richSoap.includes('前回比較(2026-11-20)：新規1 / 変更2 / 今回なし1'), 'SOAP O should include diff summary');
assert(richSoap.includes('前回処方から変更あり'), 'SOAP A should highlight changes');

const maskedWithPrev = ClinicalRules.anonymizePrescription({ ...rx1, previousVisit: prevRxSample });
assert.strictEqual(maskedWithPrev.previousVisit.clinic.doctor, '担当Dr (匿名化)');
assert.strictEqual(maskedWithPrev.previousVisit.patient.name, '鈴○ 美○');

// 13. Test JahisExport yakureki text includes handwriting memo metadata when strokes exist
const txtWithHw = JahisExport.buildYakurekiText(rx1, {
  status: '送信済',
  soapText: '【S】テスト',
  handwritingStrokes: [{ c: '#0f172a', w: 3, p: [10, 10, 20, 20] }],
});
assert(txtWithHw.includes('手書きメモ: あり (1ストローク)'), 'Export text should record handwriting memo count');

console.log('✓ test-parser.js passed all assertions');
