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

console.log('✓ test-parser.js passed all assertions');
