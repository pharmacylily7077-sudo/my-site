(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.ClinicalRules = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const RISK_RULES = [
    {
      id: 'self_injection_hypoglycemia',
      label: '自己注射/低血糖注意',
      tone: 'danger',
      shortTag: '自己注射/低血糖',
      patterns: [
        /インスリン|ノボラピッド|ヒューマログ|ランタス|トレシーバ|グラルギン|リブレ|ミチグリニド|グリメピリド|アマリール|グリクラジド|リベルサス|オゼンピック|マンジャロ|トルリシティ|ビクトーザ/i,
      ],
      soapHint: '低血糖症状（冷汗・振戦・ふらつき）の有無および補食対応、注射手技・針の廃棄確認。',
    },
    {
      id: 'anticoagulant',
      label: '抗凝固薬(出血注意)',
      tone: 'danger',
      shortTag: '抗凝固薬',
      patterns: [
        /エリキュース|アピキサバン|イグザレルト|リバーロキサバン|リクシアナ|エドキサバン|プラザキサ|ダビガトラン|ワーファリン|ワルファリン/i,
      ],
      soapHint: '出血兆候（歯肉出血・鼻出血・皮下出血・黒色便等）の有無と飲み忘れ時の対応を確認。',
    },
    {
      id: 'antiplatelet',
      label: '抗血栓薬(出血注意)',
      tone: 'warning',
      shortTag: '抗血栓薬',
      patterns: [
        /バイアスピリン|クロピドグレル|プラビックス|エフィエント|プラスグレル|ブリリンタ|プレタール|シロスタゾール|パナルジン|オパルモン|リマプロスト/i,
      ],
      soapHint: '出血傾向や内出血、歯科・内視鏡処置予定の有無を確認。',
    },
    {
      id: 'high_risk_immuno',
      label: 'ハイリスク(免疫抑制/Bio)',
      tone: 'warning',
      shortTag: 'ハイリスク',
      patterns: [
        /メトトレキサート|リウマトレックス|タクロリムス|プログラフ|ネオーラル|シクロスポリン|ヒュミラ|エンブレル|アクテムラ|レミケード|オルミエント|リンヴォック|ゼルヤンツ|プレドニゾロン|プレドニン/i,
      ],
      soapHint: '感染症兆候（発熱・咳嗽・倦怠感）、服用曜日・休薬日（MTX等）、定期検査値を確認。',
    },
    {
      id: 'sglt2_sickday',
      label: 'シックデイ/脱水注意',
      tone: 'caution',
      shortTag: 'シックデイ注意',
      patterns: [
        /ジャディアンス|フォシーガ|スーグラ|カナグル|デベルザ|ルセフィ|エンパグリフロジン|ダパグリフロジン/i,
      ],
      soapHint: '十分な水分摂取とシックデイ時（発熱・下痢・食欲不振）の休薬判断を説明。',
    },
    {
      id: 'nsaid_gi',
      label: 'NSAIDs(胃腸・腎注意)',
      tone: 'caution',
      shortTag: 'NSAIDs注意',
      patterns: [
        /ロキソプロフェン|ロキソニン|セレコキシブ|セレコックス|ジクロフェナク|ボルタレン|メロキシカム/i,
      ],
      soapHint: '胃部不快感の有無・空腹時服用回避・併用鎮痛薬重複なしを確認。',
    },
  ];

  const S_CHIPS = [
    { id: 's_fine', label: '体調変わりなし', text: '「体調に変わりなく過ごせている」とのこと。' },
    { id: 's_bp', label: '血圧安定', text: '自宅血圧は安定して推移しているとのこと。' },
    { id: 's_no_left', label: '残薬なし', text: '前回処方分の飲み忘れ・残薬はなし。' },
    { id: 's_no_ade', label: '副作用なし', text: '自覚的な副作用症状の訴えなし。' },
    { id: 's_better', label: '症状軽快傾向', text: '「症状は落ち着いてきている」と軽快傾向。' },
    { id: 's_appetite', label: '食欲・睡眠良好', text: '食欲・睡眠ともに良好。' },
    { id: 's_left_adjust', label: '残薬あり（調整相談）', text: '一部飲み忘れによる残薬あり（次回日数調整相談）。' },
    { id: 's_hypo_none', label: '低血糖・出血症状なし', text: '低血糖症状や異常な出血傾向の自覚なし。' },
  ];

  const OP_CHIPS = [
    {
      id: 'op_notebook',
      label: 'お薬手帳確認済',
      oText: 'お薬手帳にて併用薬・受診歴を確認。',
      pText: '手帳へ今回調剤内容を記載・貼付し交付。',
    },
    {
      id: 'op_ge',
      label: 'ジェネリック了承',
      oText: '後発医薬品への変更・継続について意向確認済。',
      pText: 'GE医薬品の特徴・変更有無を説明し了承取得。',
    },
    {
      id: 'op_no_ddi',
      label: '併用禁忌なし',
      oText: 'OTC・サプリメント含め併用禁忌・重複投薬なしを確認。',
      pText: '他科受診や市販薬購入時の相談継続を案内。',
    },
    {
      id: 'op_hypo',
      label: '低血糖対策確認',
      oText: '低血糖対処法（ブドウ糖携行）の理解度を確認。',
      pText: '冷汗・動悸時のブドウ糖摂取とシックデイ時の対応を再指導。',
    },
    {
      id: 'op_bleed',
      label: '出血兆候・手技確認',
      oText: '出血兆候（皮下出血・歯肉出血・黒色便）なしを確認。',
      pText: '抜歯・検査予定時の事前申告および異常出血時の連絡を指導。',
    },
    {
      id: 'op_usage',
      label: '服用方法・注意点説明',
      oText: '処方用法・用量および服薬アドヒアランスを確認。',
      pText: '服用タイミングと飲み忘れ時の対処法を具体的に説明。',
    },
    {
      id: 'op_follow',
      label: 'フォローアップ予定',
      oText: '次回受診までの経過観察ポイントを整理。',
      pText: '症状変化や副作用疑い時は薬局へ連絡するよう案内（必要時テレフォンフォロー実施）。',
    },
  ];

  function analyzePrescription(rx) {
    const badges = [];
    const seen = new Set();
    const drugAlerts = {};

    for (const drug of rx.drugs || []) {
      const matched = [];
      for (const rule of RISK_RULES) {
        if (rule.patterns.some((re) => re.test(drug.name))) {
          matched.push({
            id: rule.id,
            label: rule.shortTag,
            tone: rule.tone,
            fullLabel: rule.label,
            soapHint: rule.soapHint,
          });
          if (!seen.has(rule.id)) {
            seen.add(rule.id);
            badges.push({
              id: rule.id,
              label: rule.label,
              tone: rule.tone,
              soapHint: rule.soapHint,
            });
          }
        }
      }
      drugAlerts[drug.id] = matched;
    }

    if ((rx.patient?.ageCategory || '').startsWith('小児')) {
      badges.push({
        id: 'pediatric',
        label: '小児(体重・力価確認)',
        tone: 'caution',
        soapHint: '体重あたりの適正用量・散剤秤量および飲ませ方の確認。',
      });
    }

    return { badges, drugAlerts };
  }

  function maskPersonName(name) {
    const raw = String(name || '').trim();
    if (!raw) return '匿名患者';
    const clean = raw.replace(/\s*\([^)]*\)\s*/g, '').trim();
    const parts = clean.split(/[\s　]+/).filter(Boolean);
    if (parts.length === 0) return '匿名';
    return parts
      .map((part) => {
        if (part.length <= 1) return '○';
        return part[0] + '○'.repeat(Math.min(part.length - 1, 3));
      })
      .join(' ');
  }

  function maskPatientId(id) {
    const s = String(id || '').trim();
    if (!s) return '****';
    if (s.length <= 4) return '*'.repeat(s.length);
    return '*'.repeat(s.length - 4) + s.slice(-4);
  }

  function maskRawLines(rawLines) {
    return (rawLines || []).map((line) => {
      const cols = line.split(',');
      const tag = (cols[0] || '').trim().toUpperCase();
      if (tag === '1' || tag === 'PT') {
        if (cols[1]) cols[1] = maskPatientId(cols[1]);
        if (cols[2]) cols[2] = maskPersonName(cols[2]);
        if (cols[3]) cols[3] = maskPersonName(cols[3]);
        if (cols[5]) cols[5] = '********';
        return cols.join(',');
      }
      if (tag === '2' || tag === 'HD') {
        if (cols[6]) cols[6] = '*** Dr';
        return cols.join(',');
      }
      if (tag === '11') {
        if (cols[1]) cols[1] = maskPatientId(cols[1]);
        if (cols[2]) cols[2] = maskPersonName(cols[2]);
        if (cols[3]) cols[3] = maskPersonName(cols[3]);
        return cols.join(',');
      }
      if (tag === '13') {
        if (cols[1]) cols[1] = '********';
        return cols.join(',');
      }
      if (tag === '5') {
        if (cols[3]) cols[3] = '*** Dr';
        return cols.join(',');
      }
      return line;
    });
  }

  function anonymizePrescription(rx) {
    if (!rx) return rx;
    const rawAgeCat = String(rx.patient?.ageCategory || '成人');
    const broadAge = rawAgeCat.replace(/\s*\(\d+歳\)/, '') || '成人';
    return {
      ...rx,
      patient: {
        ...(rx.patient || {}),
        id: maskPatientId(rx.patient?.id),
        name: maskPersonName(rx.patient?.name),
        kana: maskPersonName(rx.patient?.kana),
        birthDate: rx.patient?.birthDate ? '****-**-**' : '',
        ageCategory: `${broadAge} (匿名化)`,
      },
      clinic: {
        ...(rx.clinic || {}),
        doctor: rx.clinic?.doctor ? '担当Dr (匿名化)' : '',
      },
      rawLines: maskRawLines(rx.rawLines),
    };
  }

  function buildSoapDraft(rx, state, options) {
    const opts = options || {};
    const selectedS = (state.selectedS || [])
      .map((id) => S_CHIPS.find((c) => c.id === id))
      .filter(Boolean);
    const selectedOP = (state.selectedOP || [])
      .map((id) => OP_CHIPS.find((c) => c.id === id))
      .filter(Boolean);

    const analysis = analyzePrescription(rx);
    const checkedCount = Object.values(state.checkedDrugs || {}).filter(Boolean).length;
    const totalCount = (rx.drugs || []).length;

    const sLines = selectedS.length
      ? selectedS.map((c) => c.text)
      : ['体調確認中（様子・訴えチップをタップして追記）'];

    const doctorLabel =
      !opts.privacyMode && rx.clinic?.doctor ? `（${rx.clinic.doctor}）` : '';

    const oLines = [
      `処方元：${rx.clinic?.name || '医療機関'}${doctorLabel}`,
      `処方内容：${(rx.drugs || []).map((d) => `${d.name} ${d.doseText}`).join('、')}`,
      `処方監査：${checkedCount}/${totalCount}品目確認${checkedCount === totalCount && totalCount > 0 ? '済' : '中'}`,
      ...selectedOP.map((c) => c.oText),
    ];

    const aLines = [];
    if (analysis.badges.length > 0) {
      aLines.push(`ハイリスク・注意薬検出：${analysis.badges.map((b) => b.label).join('／')}`);
      analysis.badges.forEach((b) => aLines.push(`・${b.soapHint}`));
    } else {
      aLines.push('処方内容に大きな問題なく、服薬アドヒアランス良好と判断。');
    }

    const pLines = selectedOP.length
      ? selectedOP.map((c) => c.pText)
      : ['各薬剤の用法・用量および注意点を説明（指導チップをタップして追記）。'];

    return [
      `【S】${sLines.join(' ')}`,
      `【O】${oLines.join(' / ')}`,
      `【A】${aLines.join(' ')}`,
      `【P】${pLines.join(' ')}`,
    ].join('\n');
  }

  return {
    RISK_RULES,
    S_CHIPS,
    OP_CHIPS,
    analyzePrescription,
    buildSoapDraft,
    maskPersonName,
    maskPatientId,
    maskRawLines,
    anonymizePrescription,
  };
});
