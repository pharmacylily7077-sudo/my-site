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
      soapHint: '低血糖症状（冷汗・振戦・ふらつき）の有無、ブドウ糖携行、注射部位ローテーション及び針廃棄を確認。',
      nextPlan: '次回：低血糖エピソードの有無・HbA1c推移・注射手技の継続確認',
    },
    {
      id: 'anticoagulant',
      label: '抗凝固薬(出血注意)',
      tone: 'danger',
      shortTag: '抗凝固薬',
      patterns: [
        /エリキュース|アピキサバン|イグザレルト|リバーロキサバン|リクシアナ|エドキサバン|プラザキサ|ダビガトラン|ワーファリン|ワルファリン/i,
      ],
      soapHint: '出血兆候（歯肉出血・鼻出血・皮下出血・黒色便）の有無、飲み忘れ時の対応及び歯科・検査予定を確認。',
      nextPlan: '次回：出血兆候・内出血の有無及び併用市販薬（鎮痛薬等）の確認',
    },
    {
      id: 'antiplatelet',
      label: '抗血栓薬(出血注意)',
      tone: 'warning',
      shortTag: '抗血栓薬',
      patterns: [
        /バイアスピリン|クロピドグレル|プラビックス|エフィエント|プラスグレル|ブリリンタ|プレタール|シロスタゾール|パナルジン|オパルモン|リマプロスト/i,
      ],
      soapHint: '出血傾向や内出血、消化器症状、歯科・内視鏡処置予定の有無を確認。',
      nextPlan: '次回：皮下出血・胃部不快感の有無を確認',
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
      nextPlan: '次回：発熱・感染症状の有無、休薬日遵守及び定期血液検査の結果確認',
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
      nextPlan: '次回：脱水症状・尿路感染症兆候の有無を確認',
    },
    {
      id: 'inhaler_device',
      label: '吸入薬(手技/うがい確認)',
      tone: 'caution',
      shortTag: '吸入デバイス',
      patterns: [
        /シムビコート|ブデホル|テリルジー|レルベア|スピリーバ|アドエア|フルティフォーム|パルミコート|アニュイティ|エナジア|ビレーズトリ/i,
      ],
      soapHint: '吸入手技（吸入速度・息止め）及び吸入後のうがい励行による嗄声・口腔カンジダ予防を確認。',
      nextPlan: '次回：残数カウンターと吸入手技・嗄声有無の再確認',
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
      nextPlan: '次回：胃腸障害・浮腫の有無と頓用使用頻度の確認',
    },
  ];

  const KASAN_DEFINITIONS = [
    {
      id: 'kasan_highrisk',
      label: '特定薬剤管理指導加算1（ハイリスク薬）',
      triggerRiskIds: ['self_injection_hypoglycemia', 'anticoagulant', 'antiplatelet', 'high_risk_immuno'],
      evidenceText: '【算定根拠：特定薬剤管理指導加算1】ハイリスク薬に該当する副作用・重篤症状の早期発見項目と服用上の注意点を文書/口頭で指導し、理解度を確認。',
    },
    {
      id: 'kasan_inhaler',
      label: '吸入薬指導加算',
      triggerRiskIds: ['inhaler_device'],
      evidenceText: '【算定根拠：吸入薬指導加算】吸入デバイスの操作手順・吸入手技を確認し、吸入後うがいを含め文書等を用いて実技指導を実施。',
    },
    {
      id: 'kasan_pediatric',
      label: '乳幼児服薬指導加算',
      triggerRiskIds: ['pediatric'],
      evidenceText: '【算定根拠：乳幼児服薬指導加算】患児の体重・年齢に応じた適正用量及び服用方法（飲ませ方・保管方法）を保護者へ指導し手帳へ記載。',
    },
    {
      id: 'kasan_zanyaku',
      label: '残薬調整・重複防止確認',
      triggerRiskIds: [],
      evidenceText: '【確認記録：残薬・重複防止】手元残薬の有無および他科受診・OTC併用薬との重複・相互作用がないことを確認。',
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

  const QUICK_VOICE_PHRASES = [
    { id: 'qp_no_left', label: '残薬なし', section: 'S', text: '残薬なし。' },
    { id: 'qp_bp_stable', label: '血圧安定', section: 'S', text: '血圧は安定している。' },
    { id: 'qp_no_hypo', label: '低血糖症状なし', section: 'S', text: '低血糖症状の訴えなし。' },
    { id: 'qp_no_bleed', label: '出血症状なし', section: 'S', text: '異常出血の症状なし。' },
    { id: 'qp_no_ade', label: '副作用の訴えなし', section: 'S', text: '副作用の訴えなし。' },
    { id: 'qp_inhaler', label: '吸入手技・うがい確認済', section: 'O', text: '吸入手技・うがい実施を確認済。' },
    { id: 'qp_notebook', label: 'お薬手帳へ記載済', section: 'P', text: 'お薬手帳へ記載・貼付済。' },
    { id: 'qp_doubt', label: '医師へ疑義照会済', section: 'A', text: '処方内容について処方医へ疑義照会済。' },
    { id: 'qp_next', label: '次回経過確認予定', section: 'P', text: '次回：症状経過とアドヒアランスを確認予定。' },
  ];

  const S_PLACEHOLDER = '体調確認中（様子・訴えチップをタップして追記）';
  const P_PLACEHOLDER = '各薬剤の用法・用量および注意点を説明（指導チップをタップして追記）。';

  function normalizeVoiceTranscript(rawText) {
    let s = String(rawText || '').trim();
    if (!s) return '';
    s = s
      .replace(/句点/g, '。')
      .replace(/読点/g, '、')
      .replace(/改行/g, '\n');
    // Remove spurious spaces inserted between Japanese characters by Web Speech API
    s = s.replace(
      /([\u3000-\u303F\u3040-\u309F\u30A0-\u30FF\u4E00-\u9FFF\uFF00-\uFFEF])\s+([\u3000-\u303F\u3040-\u309F\u30A0-\u30FF\u4E00-\u9FFF\uFF00-\uFFEF])/g,
      '$1$2'
    );
    // Repeat once for adjacent single-char kana gaps
    s = s.replace(
      /([\u3000-\u303F\u3040-\u309F\u30A0-\u30FF\u4E00-\u9FFF\uFF00-\uFFEF])\s+([\u3000-\u303F\u3040-\u309F\u30A0-\u30FF\u4E00-\u9FFF\uFF00-\uFFEF])/g,
      '$1$2'
    );
    return s.trim();
  }

  function parseSoapSections(soapText) {
    const out = { S: '', O: '', A: '', P: '' };
    const text = String(soapText || '').replace(/\r\n/g, '\n');
    const regex = /【([SOAP])】/g;
    const matches = [];
    let m;
    while ((m = regex.exec(text)) !== null) {
      matches.push({ key: m[1], start: m.index, contentStart: regex.lastIndex });
    }
    if (matches.length === 0) {
      out.S = text.trim();
      return out;
    }
    for (let i = 0; i < matches.length; i++) {
      const curr = matches[i];
      const next = matches[i + 1];
      const raw = text.slice(curr.contentStart, next ? next.start : text.length).trim();
      out[curr.key] = out[curr.key] ? `${out[curr.key]}\n${raw}` : raw;
    }
    return out;
  }

  function formatSoapSections(sections) {
    const s = sections || {};
    return [
      `【S】${String(s.S || '').trim()}`,
      `【O】${String(s.O || '').trim()}`,
      `【A】${String(s.A || '').trim()}`,
      `【P】${String(s.P || '').trim()}`,
    ].join('\n');
  }

  function insertTextIntoSoapSection(soapText, sectionKey, addition) {
    const key = ['S', 'O', 'A', 'P'].includes(sectionKey) ? sectionKey : 'S';
    const cleanAdd = String(addition || '').trim();
    if (!cleanAdd) return String(soapText || '');
    const sections = parseSoapSections(soapText);
    const current = (sections[key] || '').trim();
    if (
      !current ||
      (key === 'S' && current === S_PLACEHOLDER) ||
      (key === 'P' && current === P_PLACEHOLDER)
    ) {
      sections[key] = cleanAdd;
    } else {
      sections[key] = `${current} ${cleanAdd}`;
    }
    return formatSoapSections(sections);
  }

  function toHalfWidthAscii(str) {
    return String(str || '')
      .replace(/[０-９Ａ-Ｚａ-ｚ]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
      .replace(/．/g, '.')
      .replace(/％/g, '%')
      .replace(/μ/g, 'u');
  }

  function normalizeDrugName(name) {
    return toHalfWidthAscii(name)
      .replace(/「[^」]*」/g, '')
      .replace(/\([^)]*\)|（[^）]*）/g, '')
      .replace(/[\s　]+/g, '')
      .toLowerCase()
      .trim();
  }

  function baseIngredientKey(name) {
    return normalizeDrugName(name)
      .replace(/\d+(?:\.\d+)?(?:mg|g|ml|l|ug|μg|%|単位|噴霧用|国際単位)/gi, '')
      .replace(/(?:od錠|徐放錠|腸溶錠|糖衣錠|素錠|錠|カプセル|散|細粒|顆粒|ドライシロップ|シロップ|液|軟膏|クリーム|ゲル|テープ|パップ|点眼液|点鼻液|点耳液|配合|注|皮下注|ミリオペン|アテオス|フレックスペン|bs)+$/gi, '')
      .replace(/\d+$/g, '')
      .trim();
  }

  function extractStrengthLabel(name) {
    const hw = toHalfWidthAscii(name);
    const m = hw.match(/\d+(?:\.\d+)?\s*(?:mg|g|mL|ml|μg|ug|%|単位)/i);
    return m ? m[0].replace(/\s+/g, '') : '';
  }

  function comparePrescriptions(currentRx, previousRx) {
    if (!currentRx || !previousRx) return null;
    const prevDrugs = (previousRx.drugs || []).slice();
    const matchedPrevIndices = new Set();
    const drugStatuses = {};
    let doCount = 0;
    let addedCount = 0;
    let changedCount = 0;

    for (const curr of currentRx.drugs || []) {
      let matchIdx = -1;
      let matchKind = 'exact';

      const currNorm = normalizeDrugName(curr.name);
      const currCode = String(curr.code || '').trim();

      // Pass 1: exact drug code or normalized drug name
      for (let i = 0; i < prevDrugs.length; i++) {
        if (matchedPrevIndices.has(i)) continue;
        const prev = prevDrugs[i];
        const prevCode = String(prev.code || '').trim();
        const prevNorm = normalizeDrugName(prev.name);
        if ((currCode && prevCode && currCode === prevCode) || (currNorm && currNorm === prevNorm)) {
          matchIdx = i;
          matchKind = 'exact';
          break;
        }
      }

      // Pass 2: base ingredient key (strength/spec change)
      if (matchIdx < 0) {
        const currBase = baseIngredientKey(curr.name);
        if (currBase && currBase.length >= 2) {
          for (let i = 0; i < prevDrugs.length; i++) {
            if (matchedPrevIndices.has(i)) continue;
            const prevBase = baseIngredientKey(prevDrugs[i].name);
            if (prevBase && prevBase === currBase) {
              matchIdx = i;
              matchKind = 'ingredient';
              break;
            }
          }
        }
      }

      if (matchIdx < 0) {
        drugStatuses[curr.id] = { status: 'added', label: '新規', details: [] };
        addedCount++;
        continue;
      }

      matchedPrevIndices.add(matchIdx);
      const prev = prevDrugs[matchIdx];
      const details = [];

      if (matchKind === 'ingredient') {
        const prevStr = extractStrengthLabel(prev.name);
        const currStr = extractStrengthLabel(curr.name);
        if (prevStr && currStr && prevStr !== currStr) {
          details.push(`規格: ${prevStr}→${currStr}`);
        } else if (normalizeDrugName(prev.name) !== currNorm) {
          details.push(`規格変更`);
        }
      }

      const prevDose = String(prev.doseText || '').replace(/\s+/g, '');
      const currDose = String(curr.doseText || '').replace(/\s+/g, '');
      if (prevDose && currDose && prevDose !== currDose) {
        details.push(`用量: ${prev.doseText}→${curr.doseText}`);
      }

      const prevDays = String(prev.daysText || '').replace(/\s+/g, '');
      const currDays = String(curr.daysText || '').replace(/\s+/g, '');
      if (prevDays && currDays && prevDays !== currDays) {
        details.push(`日数: ${prev.daysText}→${curr.daysText}`);
      }

      const prevUsage = String(prev.usageText || '').replace(/[\s　]+/g, '');
      const currUsage = String(curr.usageText || '').replace(/[\s　]+/g, '');
      if (prevUsage && currUsage && prevUsage !== currUsage) {
        details.push('用法変更');
      }

      if (details.length > 0) {
        drugStatuses[curr.id] = {
          status: 'changed',
          label: `変更(${details.join('・')})`,
          details,
          previousDrug: prev,
        };
        changedCount++;
      } else {
        drugStatuses[curr.id] = {
          status: 'do',
          label: 'Do',
          details: [],
          previousDrug: prev,
        };
        doCount++;
      }
    }

    const removedDrugs = prevDrugs.filter((_, idx) => !matchedPrevIndices.has(idx));
    const isDoPrescription = addedCount === 0 && changedCount === 0 && removedDrugs.length === 0;
    let summaryLabel = '完全Do処方（変更なし）';
    if (!isDoPrescription) {
      const parts = [];
      if (addedCount > 0) parts.push(`新規${addedCount}`);
      if (changedCount > 0) parts.push(`変更${changedCount}`);
      if (removedDrugs.length > 0) parts.push(`中止${removedDrugs.length}`);
      summaryLabel = `変更あり（${parts.join('・')}）`;
    }

    return {
      previousRx,
      drugStatuses,
      removedDrugs,
      isDoPrescription,
      doCount,
      addedCount,
      changedCount,
      summaryLabel,
    };
  }

  function findPreviousPrescription(currentRx, allPrescriptions) {
    if (!currentRx) return null;
    const currKey = `${currentRx.rxDate || ''} ${currentRx.receptionTime || ''} ${currentRx.receivedAt || ''}`;
    const currPid = String(currentRx.patient?.id || '').trim();
    const isMaskedPid = currPid.includes('*');
    const currName = String(currentRx.patient?.name || '').replace(/[\s　]+/g, '').trim();
    const isMaskedName = currName.includes('○');

    const candidates = (allPrescriptions || []).filter((rx) => {
      if (!rx || rx.id === currentRx.id) return false;
      if (rx.eventType === '取消') return false;
      const rxKey = `${rx.rxDate || ''} ${rx.receptionTime || ''} ${rx.receivedAt || ''}`;
      if (rxKey >= currKey) return false;

      const pid = String(rx.patient?.id || '').trim();
      const name = String(rx.patient?.name || '').replace(/[\s　]+/g, '').trim();
      if (currPid && pid && !isMaskedPid && !pid.includes('*') && currPid === pid) {
        return true;
      }
      if (currName && name && !isMaskedName && !name.includes('○') && currName === name) {
        return true;
      }
      return false;
    });

    if (candidates.length > 0) {
      candidates.sort((a, b) => {
        const ka = `${a.rxDate || ''} ${a.receptionTime || ''} ${a.receivedAt || ''}`;
        const kb = `${b.rxDate || ''} ${b.receptionTime || ''} ${b.receivedAt || ''}`;
        return kb.localeCompare(ka);
      });
      return candidates[0];
    }

    return currentRx.previousVisit || null;
  }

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
            nextPlan: rule.nextPlan || '',
          });
          if (!seen.has(rule.id)) {
            seen.add(rule.id);
            badges.push({
              id: rule.id,
              label: rule.label,
              tone: rule.tone,
              soapHint: rule.soapHint,
              nextPlan: rule.nextPlan || '',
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
        nextPlan: '次回：飲みやすさ・症状経過と体重変化の確認',
      });
    }

    return { badges, drugAlerts };
  }

  function detectKasanCandidates(rx) {
    const analysis = analyzePrescription(rx);
    const riskIds = new Set(analysis.badges.map((b) => b.id));
    return KASAN_DEFINITIONS.filter(
      (k) => k.triggerRiskIds.length === 0 || k.triggerRiskIds.some((id) => riskIds.has(id))
    );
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
    const out = {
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
    if (rx.previousVisit) {
      out.previousVisit = {
        ...rx.previousVisit,
        patient: rx.previousVisit.patient
          ? {
              ...rx.previousVisit.patient,
              id: maskPatientId(rx.previousVisit.patient.id),
              name: maskPersonName(rx.previousVisit.patient.name),
              kana: maskPersonName(rx.previousVisit.patient.kana),
              birthDate: rx.previousVisit.patient.birthDate ? '****-**-**' : '',
            }
          : undefined,
        clinic: rx.previousVisit.clinic
          ? {
              ...rx.previousVisit.clinic,
              doctor: rx.previousVisit.clinic.doctor ? '担当Dr (匿名化)' : '',
            }
          : rx.previousVisit.clinic,
      };
    }
    return out;
  }

  function applyStablePreset(rx, currentWorkflow, options) {
    const analysis = analyzePrescription(rx);
    const riskIds = new Set(analysis.badges.map((b) => b.id));
    const kasanCandidates = detectKasanCandidates(rx);

    const checkedDrugs = {};
    (rx.drugs || []).forEach((d) => {
      checkedDrugs[d.id] = true;
    });

    const selectedS = ['s_fine', 's_no_left', 's_no_ade'];
    if (
      riskIds.has('self_injection_hypoglycemia') ||
      riskIds.has('anticoagulant') ||
      riskIds.has('antiplatelet')
    ) {
      selectedS.push('s_hypo_none');
    }

    const selectedOP = ['op_notebook', 'op_no_ddi', 'op_usage'];
    if (riskIds.has('self_injection_hypoglycemia') || riskIds.has('sglt2_sickday')) {
      selectedOP.push('op_hypo');
    }
    if (riskIds.has('anticoagulant') || riskIds.has('antiplatelet')) {
      selectedOP.push('op_bleed');
    }

    // Auto-select applicable clinical add-ons (kasan)
    const checkedKasan = kasanCandidates.map((k) => k.id);

    const nextWf = {
      ...(currentWorkflow || {}),
      checkedDrugs,
      selectedS,
      selectedOP,
      checkedKasan,
      status: currentWorkflow?.status === '送信済' ? '送信済' : '鑑査済',
    };
    nextWf.soapText = buildSoapDraft(rx, nextWf, options);
    return nextWf;
  }

  function buildSoapDraft(rx, state, options) {
    const opts = options || {};
    const st = state || {};
    const selectedS = (st.selectedS || [])
      .map((id) => S_CHIPS.find((c) => c.id === id))
      .filter(Boolean);
    const selectedOP = (st.selectedOP || [])
      .map((id) => OP_CHIPS.find((c) => c.id === id))
      .filter(Boolean);
    const checkedKasan = (st.checkedKasan || [])
      .map((id) => KASAN_DEFINITIONS.find((k) => k.id === id))
      .filter(Boolean);

    const analysis = analyzePrescription(rx);
    const checkedCount = Object.values(st.checkedDrugs || {}).filter(Boolean).length;
    const totalCount = (rx.drugs || []).length;

    let sLines;
    if (selectedS.length) {
      sLines = selectedS.map((c) => c.text);
    } else {
      // S未選択時は、蓋然性の高い標準文を自動下書き（本人の訴えと違えば修正する前提）
      const riskIdSet = new Set((analysis.badges || []).map((b) => b.id));
      const autoIds = ['s_fine', 's_no_left', 's_no_ade'];
      if (
        riskIdSet.has('self_injection_hypoglycemia') ||
        riskIdSet.has('anticoagulant') ||
        riskIdSet.has('antiplatelet')
      ) {
        autoIds.push('s_hypo_none');
      }
      sLines = autoIds
        .map((id) => S_CHIPS.find((c) => c.id === id))
        .filter(Boolean)
        .map((c) => c.text);
    }

    const doctorLabel =
      !opts.privacyMode && rx.clinic?.doctor ? `（${rx.clinic.doctor}）` : '';

    const oLines = [
      `処方元：${rx.clinic?.name || '医療機関'}${doctorLabel}`,
      `処方内容：${(rx.drugs || []).map((d) => `${d.name} ${d.doseText}`).join('、')}`,
      `処方監査：${checkedCount}/${totalCount}品目確認${checkedCount === totalCount && totalCount > 0 ? '済' : '中'}`,
    ];

    const vitals = st.vitals || {};
    const vitalParts = [];
    if (String(vitals.bp || '').trim()) vitalParts.push(`血圧${String(vitals.bp).trim()}`);
    if (String(vitals.hba1c || '').trim()) vitalParts.push(`HbA1c ${String(vitals.hba1c).trim()}`);
    if (String(vitals.weight || '').trim()) vitalParts.push(`体重${String(vitals.weight).trim()}`);
    if (String(vitals.leftover || '').trim()) vitalParts.push(`残薬${String(vitals.leftover).trim()}`);
    if (vitalParts.length > 0) {
      oLines.push(`確認値：${vitalParts.join('・')}`);
    }

    if (opts.diff && opts.diff.previousRx) {
      const prevDate = opts.diff.previousRx.rxDate || '前回';
      if (opts.diff.isDoPrescription) {
        oLines.push(`前回比較：前回(${prevDate})と同内容（Do処方）`);
      } else {
        const diffParts = [];
        if (opts.diff.addedCount > 0) diffParts.push(`新規${opts.diff.addedCount}`);
        if (opts.diff.changedCount > 0) diffParts.push(`変更${opts.diff.changedCount}`);
        if (opts.diff.removedDrugs.length > 0) diffParts.push(`今回なし${opts.diff.removedDrugs.length}`);
        oLines.push(`前回比較(${prevDate})：${diffParts.join(' / ')}`);
      }
    }

    oLines.push(...selectedOP.map((c) => c.oText));

    const aLines = [];
    if (opts.diff && !opts.diff.isDoPrescription) {
      aLines.push('前回処方から変更あり（新規・変更薬剤の効果・副作用・用法を重点確認）。');
    }
    if (analysis.badges.length > 0) {
      aLines.push(`ハイリスク・注意薬検出：${analysis.badges.map((b) => b.label).join('／')}`);
      analysis.badges.forEach((b) => aLines.push(`・${b.soapHint}`));
    } else {
      aLines.push('処方内容に相互作用・重複・用量逸脱なく、服薬アドヒアランス良好と判断。');
    }
    checkedKasan.forEach((k) => {
      aLines.push(k.evidenceText);
    });

    const pLines = selectedOP.length ? selectedOP.map((c) => c.pText) : [P_PLACEHOLDER];

    const nextPlans = analysis.badges.map((b) => b.nextPlan).filter(Boolean);
    if (nextPlans.length > 0) {
      pLines.push(...nextPlans);
    } else {
      pLines.push('次回：症状経過・副作用有無・残薬状況の継続確認。');
    }

    return [
      `【S】${sLines.join(' ')}`,
      `【O】${oLines.join(' / ')}`,
      `【A】${aLines.join(' ')}`,
      `【P】${pLines.join(' ')}`,
    ].join('\n');
  }

  return {
    RISK_RULES,
    KASAN_DEFINITIONS,
    S_CHIPS,
    OP_CHIPS,
    QUICK_VOICE_PHRASES,
    normalizeVoiceTranscript,
    parseSoapSections,
    formatSoapSections,
    insertTextIntoSoapSection,
    normalizeDrugName,
    comparePrescriptions,
    findPreviousPrescription,
    analyzePrescription,
    detectKasanCandidates,
    applyStablePreset,
    buildSoapDraft,
    maskPersonName,
    maskPatientId,
    maskRawLines,
    anonymizePrescription,
  };
});
