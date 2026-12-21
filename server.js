'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawnSync } = require('child_process');
const NsipsParser = require('./js/nsips-parser');
const ClinicalRules = require('./js/clinical-rules');
const JahisExport = require('./js/jahis-export');

const ROOT_DIR = __dirname;
const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
};

const DATA_EXT_RE = /\.(txt|csv|dat|nsips)$/i;

function parseArgs(argv) {
  const opts = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--port' && argv[i + 1]) {
      opts.port = Number(argv[++i]);
    } else if (argv[i] === '--nsips-dir' && argv[i + 1]) {
      opts.nsipsDir = argv[++i];
    } else if (argv[i] === '--outbox-dir' && argv[i + 1]) {
      opts.outboxDir = argv[++i];
    } else if (argv[i] === '--ssd-dir' && argv[i + 1]) {
      opts.ssdDir = argv[++i];
    } else if (argv[i] === '--host' && argv[i + 1]) {
      opts.host = argv[++i];
    }
  }
  return opts;
}

function getLocalLanIps() {
  const nets = os.networkInterfaces();
  const ips = [];
  for (const name of Object.keys(nets)) {
    for (const net of nets[name] || []) {
      if (net.family === 'IPv4' && !net.internal) {
        ips.push(net.address);
      }
    }
  }
  return ips;
}

function resolveDefaultNsipsDir() {
  if (process.env.NSIPS_DIR) return path.resolve(process.env.NSIPS_DIR);
  if (process.platform === 'win32') {
    if (fs.existsSync('C:\\SIPS1')) return 'C:\\SIPS1';
    if (fs.existsSync('C:\\NSIPS')) return 'C:\\NSIPS';
  }
  return path.join(ROOT_DIR, 'nsips-sample');
}

function createNsipsServer(options = {}) {
  const port = options.port !== undefined ? options.port : Number(process.env.PORT || 3000);
  const host = options.host || process.env.HOST || '0.0.0.0';
  let nsipsDir = options.nsipsDir ? path.resolve(options.nsipsDir) : resolveDefaultNsipsDir();
  let outboxDir = path.resolve(
    options.outboxDir || process.env.OUTBOX_DIR || path.join(nsipsDir, 'OUTBOX')
  );
  let ssdDir = options.ssdDir || process.env.SSD_DIR ? path.resolve(options.ssdDir || process.env.SSD_DIR) : '';
  const stateFile = options.stateFile || path.join(ROOT_DIR, '.data', 'rx-state.json');
  const maxFiles = Math.max(
    1,
    Number(options.maxFiles !== undefined ? options.maxFiles : process.env.MAX_FILES || 200)
  );

  const prescriptions = new Map(); // id -> enriched rx object
  const fileSignatures = new Map(); // fullPath -> "mtimeMs:size"
  let totalFiles = 0;
  const workflowState = loadWorkflowState(stateFile);
  const sseClients = new Set();
  const watchers = [];
  let scanTimer = null;
  let heartbeatTimer = null;
  let simCounter = 100;
  let autoCopyOnExport =
    options.autoCopyOnExport !== undefined ? Boolean(options.autoCopyOnExport) : true;
  let lastClipboard = null;
  let boundPort = port;
  const clipboardWriter =
    typeof options.clipboardWriter === 'function' ? options.clipboardWriter : null;

  function normalizeCrlf(text) {
    return String(text || '').replace(/\r\n|\r|\n/g, '\r\n');
  }

  function isHostClipboardSupported() {
    return Boolean(clipboardWriter) || process.platform === 'win32' || process.platform === 'darwin';
  }

  function writeHostClipboard(text) {
    if (!text) return false;
    const crlf = normalizeCrlf(text);
    if (clipboardWriter) {
      try {
        return clipboardWriter(crlf) !== false;
      } catch (_) {
        return false;
      }
    }
    try {
      if (process.platform === 'win32') {
        const res = spawnSync(
          'powershell.exe',
          [
            '-NoProfile',
            '-STA',
            '-Command',
            '$t = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String($env:LILY_CLIP_B64)); Set-Clipboard -Value $t',
          ],
          {
            env: {
              ...process.env,
              LILY_CLIP_B64: Buffer.from(crlf, 'utf8').toString('base64'),
            },
            timeout: 2500,
            windowsHide: true,
          }
        );
        return res.status === 0;
      }
      if (process.platform === 'darwin') {
        const res = spawnSync('pbcopy', [], {
          input: String(text || ''),
          encoding: 'utf8',
          timeout: 2000,
        });
        return res.status === 0;
      }
    } catch (_) {}
    return false;
  }

  function buildClipboardMeta({ id, patientName, patientId, section, label, text }) {
    const cleanText = String(text || '');
    const single = cleanText.replace(/\s+/g, ' ').trim();
    const preview = single.length > 90 ? single.slice(0, 90) : single;
    return {
      id: String(id || ''),
      patientName: String(patientName || ''),
      patientId: String(patientId || ''),
      section: String(section || 'FULL'),
      label: String(label || 'PCコピー'),
      copiedAt: new Date().toISOString(),
      charCount: cleanText.length,
      preview,
    };
  }

  function loadWorkflowState(filePath) {
    try {
      if (fs.existsSync(filePath)) {
        return JSON.parse(fs.readFileSync(filePath, 'utf8'));
      }
    } catch (err) {
      console.warn('[NSIPS] Could not read state file:', err.message);
    }
    return {};
  }

  function saveWorkflowState() {
    try {
      fs.mkdirSync(path.dirname(stateFile), { recursive: true });
      fs.writeFileSync(stateFile, JSON.stringify(workflowState, null, 2), 'utf8');
    } catch (err) {
      console.warn('[NSIPS] Could not persist state file:', err.message);
    }
  }

  function getWatchDirs() {
    const dirs = [];
    const dataSub = path.join(nsipsDir, 'DATA');
    if (fs.existsSync(dataSub) && fs.statSync(dataSub).isDirectory()) {
      dirs.push(dataSub);
    }
    if (fs.existsSync(nsipsDir) && fs.statSync(nsipsDir).isDirectory()) {
      dirs.push(nsipsDir);
    }
    return dirs;
  }

  function enrichPrescription(rx) {
    const analysis = ClinicalRules.analyzePrescription(rx);
    const saved = workflowState[rx.id] || {
      checkedDrugs: {},
      selectedS: [],
      selectedOP: [],
      soapText: '',
      status: '未監査',
      updatedAt: rx.receivedAt,
    };
    return {
      ...rx,
      badges: analysis.badges,
      drugAlerts: analysis.drugAlerts,
      workflow: saved,
    };
  }

  function broadcastSse(event, payload) {
    const chunk = `event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`;
    for (const res of sseClients) {
      try {
        res.write(chunk);
      } catch (_) {
        sseClients.delete(res);
      }
    }
  }

  function getSortedList() {
    return Array.from(prescriptions.values()).sort((a, b) => {
      const ta = `${a.rxDate || ''} ${a.receptionTime || ''}`;
      const tb = `${b.rxDate || ''} ${b.receptionTime || ''}`;
      if (tb !== ta) return tb.localeCompare(ta);
      return String(b.receivedAt).localeCompare(String(a.receivedAt));
    });
  }

  function processFile(fullPath) {
    const fileName = path.basename(fullPath);
    if (
      fileName.startsWith('.') ||
      fileName.startsWith('~$') ||
      fileName.toLowerCase() === 'active-port.txt' ||
      !DATA_EXT_RE.test(fileName)
    ) {
      return;
    }

    let stat;
    try {
      stat = fs.statSync(fullPath);
      if (!stat.isFile() || stat.size === 0) return;
    } catch (_) {
      return;
    }

    const sig = `${Math.floor(stat.mtimeMs)}:${stat.size}`;
    if (fileSignatures.get(fullPath) === sig) {
      return;
    }

    let rawBytes;
    try {
      rawBytes = fs.readFileSync(fullPath);
    } catch (_) {
      return;
    }

    const text = NsipsParser.decodeBytes(rawBytes);
    const baseId = path.basename(fileName, path.extname(fileName));
    const parsed = NsipsParser.parsePrescriptionText(text, {
      id: baseId,
      fileName,
      receivedAt: new Date(stat.mtimeMs).toISOString(),
    });

    if (!parsed) return;

    fileSignatures.set(fullPath, sig);
    const existed = prescriptions.has(parsed.id);
    const enriched = enrichPrescription(parsed);
    prescriptions.set(parsed.id, enriched);

    broadcastSse(existed ? 'rx_updated' : 'rx_added', {
      prescription: enriched,
      total: prescriptions.size,
    });
  }

  function scanNow() {
    const dirs = getWatchDirs();
    const candidates = [];
    const seenIds = new Set();
    for (const dir of dirs) {
      let entries;
      try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
      } catch (_) {
        continue;
      }
      for (const entry of entries) {
        if (!entry.isFile()) continue;
        const name = entry.name;
        if (
          name.startsWith('.') ||
          name.startsWith('~$') ||
          name.toLowerCase() === 'active-port.txt' ||
          !DATA_EXT_RE.test(name)
        ) {
          continue;
        }
        const id = path.basename(name, path.extname(name));
        if (seenIds.has(id)) continue;
        const fullPath = path.join(dir, name);
        try {
          const stat = fs.statSync(fullPath);
          if (!stat.isFile() || stat.size === 0) continue;
          seenIds.add(id);
          candidates.push({ fullPath, mtimeMs: stat.mtimeMs });
        } catch (_) {}
      }
    }
    totalFiles = candidates.length;
    candidates.sort((a, b) => b.mtimeMs - a.mtimeMs);
    const slice = candidates.slice(0, maxFiles);
    for (const item of slice) {
      processFile(item.fullPath);
    }
  }

  function restartWatchers() {
    while (watchers.length > 0) {
      const w = watchers.pop();
      try {
        w.close();
      } catch (_) {}
    }

    const dirs = getWatchDirs();
    for (const dir of dirs) {
      try {
        const w = fs.watch(dir, { persistent: false }, (_eventType, filename) => {
          if (filename) {
            setTimeout(() => processFile(path.join(dir, filename)), 80);
          } else {
            setTimeout(scanNow, 80);
          }
        });
        watchers.push(w);
      } catch (err) {
        console.warn(`[NSIPS] Watch warning for ${dir}:`, err.message);
      }
    }
    scanNow();
  }

  function readJsonBody(req) {
    return new Promise((resolve, reject) => {
      let body = '';
      req.on('data', (chunk) => {
        body += chunk;
        if (body.length > 2 * 1024 * 1024) {
          reject(new Error('Payload too large'));
          req.destroy();
        }
      });
      req.on('end', () => {
        if (!body) return resolve({});
        try {
          resolve(JSON.parse(body));
        } catch (err) {
          reject(err);
        }
      });
      req.on('error', reject);
    });
  }

  function sendJson(res, status, data) {
    res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
      'Cache-Control': 'no-store',
    });
    res.end(JSON.stringify(data));
  }

  function handleStatic(reqPath, res) {
    const cleanPath = reqPath === '/' ? '/index.html' : reqPath.split('?')[0];
    const resolved = path.resolve(ROOT_DIR, '.' + cleanPath);
    if (!resolved.startsWith(ROOT_DIR)) {
      res.writeHead(403);
      return res.end('Forbidden');
    }
    fs.readFile(resolved, (err, content) => {
      if (err) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        return res.end('Not found');
      }
      const ext = path.extname(resolved).toLowerCase();
      res.writeHead(200, {
        'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
        'Cache-Control': 'no-cache',
      });
      res.end(content);
    });
  }

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    const pathname = url.pathname;

    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type',
      });
      return res.end();
    }

    if (pathname === '/api/health' && req.method === 'GET') {
      return sendJson(res, 200, {
        ok: true,
        mode: 'live',
        nsipsDir,
        outboxDir,
        ssdDir,
        watchDirs: getWatchDirs(),
        count: prescriptions.size,
        totalFiles,
        clients: sseClients.size,
        localIps: getLocalLanIps(),
        clipboardSupported: isHostClipboardSupported(),
        autoCopyOnExport,
        pastePaletteUrl: `http://localhost:${boundPort}/pc-paste.html`,
        lastClipboard,
      });
    }

    if (pathname === '/api/prescriptions' && req.method === 'GET') {
      scanNow();
      const limitParam = Number(url.searchParams.get('limit'));
      const effectiveLimit =
        Number.isFinite(limitParam) && limitParam > 0
          ? Math.min(500, Math.floor(limitParam))
          : maxFiles;
      const list = getSortedList().slice(0, effectiveLimit);
      return sendJson(res, 200, {
        ok: true,
        nsipsDir,
        outboxDir,
        ssdDir,
        totalFiles,
        autoCopyOnExport,
        lastClipboard,
        prescriptions: list,
      });
    }

    if (pathname === '/api/clipboard' && req.method === 'GET') {
      return sendJson(res, 200, {
        ok: true,
        clipboardSupported: isHostClipboardSupported(),
        autoCopyOnExport,
        lastClipboard,
      });
    }

    if (pathname === '/api/clipboard' && req.method === 'POST') {
      try {
        const body = await readJsonBody(req);
        const text = String(body.text || '');
        if (!text.trim()) {
          return sendJson(res, 400, { ok: false, error: 'コピーするテキストが空です' });
        }
        const hostClipboard = writeHostClipboard(text);
        lastClipboard = buildClipboardMeta({
          id: body.id,
          patientName: body.patientName,
          patientId: body.patientId,
          section: body.section || 'FULL',
          label: body.label || 'PCコピー',
          text,
        });
        broadcastSse('clipboard_updated', { lastClipboard });
        return sendJson(res, 200, { ok: true, hostClipboard, lastClipboard });
      } catch (err) {
        return sendJson(res, 400, { ok: false, error: err.message });
      }
    }

    if (pathname === '/api/events' && req.method === 'GET') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'Access-Control-Allow-Origin': '*',
      });
      res.write(`event: connected\ndata: ${JSON.stringify({ nsipsDir, outboxDir, ssdDir, ts: Date.now() })}\n\n`);
      res.write(
        `event: snapshot\ndata: ${JSON.stringify({ prescriptions: getSortedList() })}\n\n`
      );
      sseClients.add(res);
      req.on('close', () => {
        sseClients.delete(res);
      });
      return;
    }

    const stateMatch = pathname.match(/^\/api\/prescriptions\/([^/]+)\/state$/);
    if (stateMatch && req.method === 'POST') {
      try {
        const id = decodeURIComponent(stateMatch[1]);
        const body = await readJsonBody(req);
        const current = workflowState[id] || {
          checkedDrugs: {},
          selectedS: [],
          selectedOP: [],
          soapText: '',
          status: '未監査',
        };
        const nextState = {
          ...current,
          ...body,
          updatedAt: new Date().toISOString(),
        };
        workflowState[id] = nextState;
        saveWorkflowState();

        if (prescriptions.has(id)) {
          prescriptions.set(id, { ...prescriptions.get(id), workflow: nextState });
        }

        broadcastSse('state_updated', { id, workflow: nextState });
        return sendJson(res, 200, { ok: true, id, workflow: nextState });
      } catch (err) {
        return sendJson(res, 400, { ok: false, error: err.message });
      }
    }

    if (pathname === '/api/export-yakureki' && req.method === 'POST') {
      try {
        const body = await readJsonBody(req);
        const id = String(body.id || (body.prescription && body.prescription.id) || '');
        const rx = prescriptions.get(id) || body.prescription;
        if (!rx) {
          return sendJson(res, 404, { ok: false, error: '対象の処方データが見つかりません' });
        }
        const wf = body.workflow || rx.workflow || {};
        const safeId = (id || `rx_${Date.now()}`).replace(/[^\w.-]/g, '_');

        const czkDataDir = path.join(outboxDir, 'JAHISCZK', 'DATA');
        const czkIndexDir = path.join(outboxDir, 'JAHISCZK', 'INDEX');
        fs.mkdirSync(czkDataDir, { recursive: true });
        fs.mkdirSync(czkIndexDir, { recursive: true });

        const czkName = `CZK_${safeId}.csv`;
        const czkBytes = JahisExport.buildJahisCzkCsv(rx, wf, { shiftJis: true });
        fs.writeFileSync(path.join(czkDataDir, czkName), czkBytes);

        const idxBytes = JahisExport.encodeShiftJis(
          `${rx.queueNumber || '1'},1,${new Date().toISOString().slice(0, 10).replace(/-/g, '')},${czkName}\r\n`
        );
        fs.writeFileSync(path.join(czkIndexDir, `IDX_${czkName}`), idxBytes);

        const txtContent = JahisExport.buildYakurekiText(rx, wf);
        const txtPath = path.join(outboxDir, `SOAP_${safeId}.txt`);
        fs.writeFileSync(txtPath, txtContent, 'utf8');

        const writtenFiles = [path.join(czkDataDir, czkName), txtPath];

        if (ssdDir) {
          const ym = (rx.rxDate || new Date().toISOString().slice(0, 10)).slice(0, 7) || 'archive';
          const ssdMonthDir = path.join(ssdDir, ym);
          fs.mkdirSync(ssdMonthDir, { recursive: true });
          const ssdCsvPath = path.join(ssdMonthDir, czkName);
          const ssdTxtPath = path.join(ssdMonthDir, `SOAP_${safeId}.txt`);
          fs.writeFileSync(ssdCsvPath, czkBytes);
          fs.writeFileSync(ssdTxtPath, txtContent, 'utf8');
          fs.appendFileSync(
            path.join(ssdDir, 'yakureki-archive.jsonl'),
            JSON.stringify({
              savedAt: new Date().toISOString(),
              id: rx.id,
              rxDate: rx.rxDate,
              patient: rx.patient,
              clinic: rx.clinic,
              drugs: rx.drugs,
              workflow: wf,
            }) + '\n',
            'utf8'
          );
          writtenFiles.push(ssdCsvPath, ssdTxtPath);
        }

        const cleanSoap = String(body.soapText || wf.soapText || txtContent || '').trim();
        const shouldCopy =
          typeof body.copyToPcClipboard === 'boolean' ? body.copyToPcClipboard : autoCopyOnExport;
        let copiedToPc = false;
        if (shouldCopy && cleanSoap) {
          copiedToPc = writeHostClipboard(cleanSoap);
          lastClipboard = buildClipboardMeta({
            id: rx.id,
            patientName: rx.patient?.name || '',
            patientId: rx.patient?.id || '',
            section: 'FULL',
            label: 'iPad自動同期(全文)',
            text: cleanSoap,
          });
          broadcastSse('clipboard_updated', { lastClipboard });
        }

        return sendJson(res, 200, {
          ok: true,
          outboxDir,
          ssdDir,
          files: writtenFiles,
          copiedToPc,
          lastClipboard,
        });
      } catch (err) {
        return sendJson(res, 500, { ok: false, error: err.message });
      }
    }

    if (pathname === '/api/upload-nsips' && req.method === 'POST') {
      try {
        const body = await readJsonBody(req);
        const fileName = (body.fileName || `upload_${Date.now()}.txt`).replace(/[^\w.-]/g, '_');
        const dataDir = fs.existsSync(path.join(nsipsDir, 'DATA'))
          ? path.join(nsipsDir, 'DATA')
          : nsipsDir;
        fs.mkdirSync(dataDir, { recursive: true });
        const target = path.join(dataDir, fileName);

        if (body.base64) {
          fs.writeFileSync(target, Buffer.from(body.base64, 'base64'));
        } else {
          fs.writeFileSync(target, String(body.content || ''), 'utf8');
        }
        processFile(target);
        return sendJson(res, 200, { ok: true, saved: target });
      } catch (err) {
        return sendJson(res, 400, { ok: false, error: err.message });
      }
    }

    if (pathname === '/api/simulate' && req.method === 'POST') {
      try {
        simCounter += 1;
        const now = new Date();
        const ymd = now.toISOString().slice(0, 10).replace(/-/g, '');
        const hm = `${String(now.getHours()).padStart(2, '0')}${String(now.getMinutes()).padStart(2, '0')}`;
        const samples = [
          {
            pid: `00009${simCounter}`,
            name: '伊藤 美和',
            kana: 'イトウ ミワ',
            sex: '2',
            dob: '19780514',
            clinic: 'さくら循環器内科',
            doctor: '小林 誠',
            rps: [
              ['1', '内服', '1日1回朝食後', '14', '日分', 'エリキュース錠5mg', '2', '錠'],
              ['2', '内服', '1日1回朝食後', '14', '日分', 'ビソプロロールフマル酸塩錠2.5mg「トーワ」', '1', '錠'],
              ['3', '内服', '1日1回就寝前', '14', '日分', 'ロスバスタチン錠2.5mg「サワイ」', '1', '錠'],
            ],
          },
          {
            pid: `00009${simCounter}`,
            name: '渡辺 健太',
            kana: 'ワタナベ ケンタ',
            sex: '1',
            dob: '19651103',
            clinic: 'みどり糖尿病クリニック',
            doctor: '高橋 健',
            rps: [
              ['1', '内服', '1日1回朝食前', '28', '日分', 'ジャディアンス錠10mg', '1', '錠'],
              ['2', '外用', '1日1回朝食前 皮下注射', '2', '本', 'ノボラピッド注フレックスペン', '2', '本'],
              ['3', '内服', '1日2回朝夕食後', '28', '日分', 'メトグルコ錠500mg', '2', '錠'],
            ],
          },
        ];
        const pick = samples[simCounter % samples.length];
        const lines = [
          `NSIPS1,1,${ymd},${hm}`,
          `1,${pick.pid},${pick.name},${pick.kana},${pick.sex},${pick.dob}`,
          `2,${simCounter},${ymd},${hm},${pick.clinic},1310001,${pick.doctor},内科`,
        ];
        pick.rps.forEach((r, idx) => {
          lines.push(`3,${r[0]},${r[1]},${r[2]},${r[3]},${r[4]}`);
          lines.push(`4,${r[0]},${idx + 1},YJ000${idx + 1},${r[5]},${r[6]},${r[7]}`);
        });

        const dataDir = fs.existsSync(path.join(nsipsDir, 'DATA'))
          ? path.join(nsipsDir, 'DATA')
          : nsipsDir;
        const indexDir = path.join(nsipsDir, 'INDEX');
        fs.mkdirSync(dataDir, { recursive: true });
        fs.mkdirSync(indexDir, { recursive: true });

        const fname = `${ymd}${hm}_${simCounter}.txt`;
        fs.writeFileSync(path.join(dataDir, fname), lines.join('\r\n') + '\r\n', 'utf8');
        fs.writeFileSync(
          path.join(indexDir, `IDX_${fname}`),
          `${simCounter},1,${ymd}${hm},${fname}\r\n`,
          'utf8'
        );
        processFile(path.join(dataDir, fname));

        return sendJson(res, 200, { ok: true, fileName: fname });
      } catch (err) {
        return sendJson(res, 500, { ok: false, error: err.message });
      }
    }

    if (pathname === '/api/config' && req.method === 'POST') {
      try {
        const body = await readJsonBody(req);
        if (body.nsipsDir && typeof body.nsipsDir === 'string') {
          const resolved = path.resolve(body.nsipsDir);
          if (!fs.existsSync(resolved)) {
            return sendJson(res, 400, {
              ok: false,
              error: `指定フォルダが見つかりません: ${resolved}`,
            });
          }
          nsipsDir = resolved;
          prescriptions.clear();
          fileSignatures.clear();
          restartWatchers();
          broadcastSse('snapshot', { prescriptions: getSortedList() });
        }
        if (body.outboxDir && typeof body.outboxDir === 'string') {
          outboxDir = path.resolve(body.outboxDir);
          fs.mkdirSync(outboxDir, { recursive: true });
        }
        if (typeof body.ssdDir === 'string') {
          if (body.ssdDir.trim() === '') {
            ssdDir = '';
          } else {
            ssdDir = path.resolve(body.ssdDir);
            fs.mkdirSync(ssdDir, { recursive: true });
          }
        }
        if (typeof body.autoCopyOnExport === 'boolean') {
          autoCopyOnExport = body.autoCopyOnExport;
        }
        return sendJson(res, 200, {
          ok: true,
          nsipsDir,
          outboxDir,
          ssdDir,
          watchDirs: getWatchDirs(),
          count: prescriptions.size,
          totalFiles,
          autoCopyOnExport,
        });
      } catch (err) {
        return sendJson(res, 400, { ok: false, error: err.message });
      }
    }

    return handleStatic(pathname, res);
  });

  function start() {
    return new Promise((resolve) => {
      restartWatchers();
      scanTimer = setInterval(scanNow, options.pollMs || 1500);
      heartbeatTimer = setInterval(() => {
        broadcastSse('heartbeat', { ts: Date.now() });
      }, 20000);

      server.listen(port, host, () => {
        const addr = server.address();
        const actualPort = typeof addr === 'object' && addr ? addr.port : port;
        boundPort = actualPort;
        try {
          const portDir = path.dirname(stateFile);
          fs.mkdirSync(portDir, { recursive: true });
          fs.writeFileSync(path.join(portDir, 'active-port.txt'), String(actualPort), 'ascii');
        } catch (_) {}
        resolve({
          port: actualPort,
          host,
          nsipsDir,
          localIps: getLocalLanIps(),
        });
      });
    });
  }

  function stop() {
    if (scanTimer) clearInterval(scanTimer);
    if (heartbeatTimer) clearInterval(heartbeatTimer);
    while (watchers.length > 0) {
      const w = watchers.pop();
      try {
        w.close();
      } catch (_) {}
    }
    for (const res of sseClients) {
      try {
        res.end();
      } catch (_) {}
    }
    sseClients.clear();
    return new Promise((resolve) => server.close(resolve));
  }

  return { server, start, stop, scanNow };
}

if (require.main === module) {
  const args = parseArgs(process.argv.slice(2));
  const app = createNsipsServer(args);
  app.start().then((info) => {
    console.log('====================================================');
    console.log('  Lily iPad コネクト - NSIPS リアルタイム連携サーバー');
    console.log('====================================================');
    console.log(`  監視フォルダ   : ${info.nsipsDir}`);
    console.log(`  ローカルURL    : http://localhost:${info.port}`);
    console.log(`  PC転記パレット : http://localhost:${info.port}/pc-paste.html`);
    for (const ip of info.localIps) {
      console.log(`  iPad LAN URL   : http://${ip}:${info.port}`);
    }
    console.log('  Ctrl+C で終了します');
    console.log('====================================================');
  });

  process.on('SIGINT', () => {
    app.stop().then(() => process.exit(0));
  });
}

module.exports = { createNsipsServer };
