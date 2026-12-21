'use strict';

const assert = require('assert');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { createNsipsServer } = require('../server');

async function run() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nsips-test-'));
  const dataDir = path.join(tmpDir, 'DATA');
  fs.mkdirSync(dataDir, { recursive: true });
  const stateFile = path.join(tmpDir, '.data', 'state.json');

  // Seed 1 initial file
  fs.writeFileSync(
    path.join(dataDir, '202612210900_01.txt'),
    [
      'NSIPS1,1,20261221,0900',
      '1,00001001,初期 太郎,ショキ タロウ,1,19750101',
      '2,01,20261221,0900,テスト医院,1310001,医師 A,内科',
      '3,1,内服,1日3回食後,7,日分',
      '4,1,1,612320102,レバミピド錠100mg,3,錠',
    ].join('\n'),
    'utf8'
  );

  const outboxDir = path.join(tmpDir, 'OUTBOX');
  const ssdDir = path.join(tmpDir, 'SSD_BACKUP');

  const copiedLog = [];

  const srv = createNsipsServer({
    port: 0,
    host: '127.0.0.1',
    nsipsDir: tmpDir,
    outboxDir,
    ssdDir,
    stateFile,
    pollMs: 200,
    clipboardWriter: (txt) => {
      copiedLog.push(txt);
      return true;
    },
  });

  const info = await srv.start();
  const baseUrl = `http://127.0.0.1:${info.port}`;

  try {
    // 1. Health & initial list
    const healthRes = await fetch(`${baseUrl}/api/health`);
    const health = await healthRes.json();
    assert.strictEqual(health.ok, true);
    assert.strictEqual(health.count, 1);
    assert.strictEqual(health.ssdDir, ssdDir);
    assert.strictEqual(health.clipboardSupported, true);
    assert.strictEqual(health.autoCopyOnExport, true);
    assert(
      typeof health.pastePaletteUrl === 'string' && health.pastePaletteUrl.endsWith('/pc-paste.html'),
      'health.pastePaletteUrl should point to /pc-paste.html'
    );

    // 2. Connect SSE and wait for snapshot + live rx_added + state_updated
    const events = [];
    const sseReq = http.get(`${baseUrl}/api/events`, (res) => {
      res.setEncoding('utf8');
      let buf = '';
      res.on('data', (chunk) => {
        buf += chunk;
        const parts = buf.split('\n\n');
        buf = parts.pop();
        for (const block of parts) {
          const evMatch = block.match(/^event:\s*(.+)$/m);
          const dataMatch = block.match(/^data:\s*(.+)$/m);
          if (evMatch && dataMatch) {
            events.push({ event: evMatch[1], data: JSON.parse(dataMatch[1]) });
          }
        }
      });
    });

    await waitFor(() => events.some((e) => e.event === 'snapshot'), 3000);
    const snap = events.find((e) => e.event === 'snapshot');
    assert.strictEqual(snap.data.prescriptions.length, 1);

    // 3. Drop a new NSIPS file into DATA/ and expect real-time rx_added over SSE
    fs.writeFileSync(
      path.join(dataDir, '202612211055_09.txt'),
      [
        'NSIPS1,1,20261221,1055',
        '1,00009999,新着 花子,シンチャク ハナコ,2,19820610',
        '2,09,20261221,1055,あおば内科,1310002,医師 B,内科',
        '3,1,内服,1日1回朝食後,14,日分',
        '4,1,1,622219701,エリキュース錠5mg,2,錠',
      ].join('\n'),
      'utf8'
    );

    await waitFor(
      () => events.some((e) => e.event === 'rx_added' && e.data.prescription.id === '202612211055_09'),
      4000
    );
    const added = events.find(
      (e) => e.event === 'rx_added' && e.data.prescription.id === '202612211055_09'
    );
    assert.strictEqual(added.data.prescription.patient.name, '新着 花子');
    assert(
      added.data.prescription.badges.some((b) => b.label === '抗凝固薬(出血注意)'),
      'Live rx_added should include clinical risk badges'
    );

    // 4. Persist state and verify state_updated SSE broadcast
    const postRes = await fetch(`${baseUrl}/api/prescriptions/202612211055_09/state`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: '送信済', selectedS: ['s_fine'], soapText: '【S】変わりなし' }),
    });
    const postJson = await postRes.json();
    assert.strictEqual(postJson.ok, true);
    assert.strictEqual(postJson.workflow.status, '送信済');

    await waitFor(
      () => events.some((e) => e.event === 'state_updated' && e.data.id === '202612211055_09'),
      3000
    );

    // 5. Partial state merge preserves status & soapText
    const mergeRes = await fetch(`${baseUrl}/api/prescriptions/202612211055_09/state`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pastedToPharmy: true, pastedAt: '2026-12-21T06:30:00.000Z' }),
    });
    const mergeJson = await mergeRes.json();
    assert.strictEqual(mergeJson.ok, true);
    assert.strictEqual(mergeJson.workflow.pastedToPharmy, true);
    assert.strictEqual(mergeJson.workflow.status, '送信済');
    assert.strictEqual(mergeJson.workflow.soapText, '【S】変わりなし');

    // 6. Export yakureki to shared OUTBOX + dual SSD archive + auto-copy to PC clipboard
    const expRes = await fetch(`${baseUrl}/api/export-yakureki`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: '202612211055_09',
        soapText: '【S】変わりなし\n【O】確認済',
      }),
    });
    const expJson = await expRes.json();
    assert.strictEqual(expJson.ok, true);
    assert.strictEqual(expJson.copiedToPc, true);
    assert.strictEqual(copiedLog[copiedLog.length - 1], '【S】変わりなし\r\n【O】確認済');
    assert(fs.existsSync(path.join(outboxDir, 'JAHISCZK', 'DATA', 'CZK_202612211055_09.csv')));
    assert(fs.existsSync(path.join(ssdDir, '2026-12', 'CZK_202612211055_09.csv')));
    assert(fs.existsSync(path.join(ssdDir, 'yakureki-archive.jsonl')));
    await waitFor(() => events.some((e) => e.event === 'clipboard_updated'), 3000);

    // 7. Direct /api/clipboard GET/POST & validation
    const emptyClipRes = await fetch(`${baseUrl}/api/clipboard`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: '   ' }),
    });
    assert.strictEqual(emptyClipRes.status, 400);

    const clipRes = await fetch(`${baseUrl}/api/clipboard`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: '202612211055_09',
        patientName: '新着 花子',
        section: 'S',
        label: '【S】',
        text: '1行目\n2行目',
      }),
    });
    const clipJson = await clipRes.json();
    assert.strictEqual(clipJson.ok, true);
    assert.strictEqual(clipJson.hostClipboard, true);
    assert.strictEqual(copiedLog[copiedLog.length - 1], '1行目\r\n2行目');

    const getClipJson = await (await fetch(`${baseUrl}/api/clipboard`)).json();
    assert.strictEqual(getClipJson.ok, true);
    assert.strictEqual(getClipJson.lastClipboard.section, 'S');
    assert.strictEqual(getClipJson.lastClipboard.patientName, '新着 花子');

    // 8. Disable autoCopyOnExport via /api/config and verify export skips clipboard
    const cfgRes = await fetch(`${baseUrl}/api/config`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ autoCopyOnExport: false }),
    });
    const cfgJson = await cfgRes.json();
    assert.strictEqual(cfgJson.autoCopyOnExport, false);

    const expNoCopyRes = await fetch(`${baseUrl}/api/export-yakureki`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: '202612211055_09',
        soapText: '【S】コピーされないはず',
      }),
    });
    const expNoCopyJson = await expNoCopyRes.json();
    assert.strictEqual(expNoCopyJson.copiedToPc, false);
    assert.strictEqual(copiedLog.length, 2);

    // 9. Static palette routes return 200
    for (const staticPath of ['/pc-paste.html', '/css/pc-paste.css', '/js/pc-paste.js']) {
      const sRes = await fetch(`${baseUrl}${staticPath}`);
      assert.strictEqual(sRes.status, 200, `${staticPath} should return 200`);
    }

    // 10. Verify totalFiles & maxFiles capping
    assert.strictEqual(health.totalFiles, 1);
    const listRes = await fetch(`${baseUrl}/api/prescriptions`);
    const listJson = await listRes.json();
    assert.strictEqual(listJson.totalFiles, 2);

    sseReq.destroy();

    // Test maxFiles cap with 3 files and maxFiles: 2
    const capDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nsips-cap-'));
    try {
      for (let i = 1; i <= 3; i++) {
        const fpath = path.join(capDir, `20261221090${i}_0${i}.txt`);
        fs.writeFileSync(
          fpath,
          [
            `NSIPS1,1,20261221,090${i}`,
            `1,0000200${i},患者 ${i},カンジャ,1,19800101`,
            `2,0${i},20261221,090${i},テスト医院,1310001,医師,内科`,
            '3,1,内服,1日1回朝食後,7,日分',
            '4,1,1,612320102,レバミピド錠100mg,1,錠',
          ].join('\n'),
          'utf8'
        );
        const ts = new Date(Date.now() - (4 - i) * 1000);
        fs.utimesSync(fpath, ts, ts);
      }
      const capSrv = createNsipsServer({
        port: 0,
        host: '127.0.0.1',
        nsipsDir: capDir,
        stateFile: path.join(capDir, 'state.json'),
        maxFiles: 2,
      });
      const capInfo = await capSrv.start();
      try {
        const cHealth = await (await fetch(`http://127.0.0.1:${capInfo.port}/api/health`)).json();
        assert.strictEqual(cHealth.totalFiles, 3);
        assert.strictEqual(cHealth.count, 2);
        const cList = await (await fetch(`http://127.0.0.1:${capInfo.port}/api/prescriptions`)).json();
        assert.strictEqual(cList.totalFiles, 3);
        assert.strictEqual(cList.prescriptions.length, 2);
      } finally {
        await capSrv.stop();
      }
    } finally {
      fs.rmSync(capDir, { recursive: true, force: true });
    }

    console.log('✓ test-server.js passed all live SSE, clipboard sync, outbox, SSD & maxFiles assertions');
  } finally {
    await srv.stop();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

function waitFor(predicate, timeoutMs) {
  const start = Date.now();
  return new Promise((resolve, reject) => {
    const tick = () => {
      if (predicate()) return resolve();
      if (Date.now() - start > timeoutMs) {
        return reject(new Error('Timed out waiting for condition'));
      }
      setTimeout(tick, 40);
    };
    tick();
  });
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
