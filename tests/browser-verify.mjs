#!/usr/bin/env node
/**
 * Real Chrome (CDP) end-to-end verification for AC-07, AC-08, AC-09, AC-10, and AC-11.
 * Zero third-party dependencies: uses Node 24 built-in http/fs/WebSocket + local Chrome binary.
 *
 * Usage:
 *   node tests/browser-verify.mjs --mode local --screenshots /tmp/snooker-shots
 *   node tests/browser-verify.mjs --mode public --url https://backtocimacoppi.github.io/snooker-score/ --screenshots /tmp/snooker-shots
 */
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const CHROME_BIN = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

function parseArgs(argv) {
  const args = { mode: 'local', url: '', screenshots: '/tmp/snooker-verify-shots' };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--mode' && argv[i + 1]) args.mode = argv[++i];
    else if (argv[i] === '--url' && argv[i + 1]) args.url = argv[++i];
    else if (argv[i] === '--screenshots' && argv[i + 1]) args.screenshots = argv[++i];
  }
  return args;
}

function startStaticServer(rootDir) {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const urlPath = (req.url || '/').split('?')[0];
      const relPath = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
      const fullPath = path.resolve(rootDir, relPath);
      if (!fullPath.startsWith(rootDir)) {
        res.writeHead(403);
        res.end('Forbidden');
        return;
      }
      fs.readFile(fullPath, (err, data) => {
        if (err) {
          res.writeHead(404);
          res.end('Not found');
          return;
        }
        const ext = path.extname(fullPath);
        res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
        res.end(data);
      });
    });
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, baseUrl: `http://127.0.0.1:${addr.port}/` });
    });
  });
}

async function launchChromeCDP() {
  const userDataDir = fs.mkdtempSync('/tmp/snooker-chrome-cdp-');
  const port = 19222 + Math.floor(Math.random() * 1000);
  const proc = spawn(CHROME_BIN, [
    '--headless=new',
    '--disable-gpu',
    '--no-first-run',
    '--no-default-browser-check',
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${userDataDir}`,
    'about:blank',
  ], { stdio: 'ignore' });

  let wsUrl = null;
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/list`);
      if (res.ok) {
        const targets = await res.json();
        const page = targets.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
        if (page) {
          wsUrl = page.webSocketDebuggerUrl;
          break;
        }
      }
    } catch {
      // Wait for Chrome CDP socket
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  if (!wsUrl) {
    proc.kill('SIGKILL');
    throw new Error('Timed out waiting for Chrome CDP endpoint');
  }

  const ws = new WebSocket(wsUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true });
    ws.addEventListener('error', reject, { once: true });
  });

  let nextId = 1;
  const pending = new Map();
  const consoleErrors = [];
  const pageExceptions = [];
  const logErrors = [];
  const networkErrors = [];

  ws.addEventListener('message', (event) => {
    const msg = JSON.parse(String(event.data));
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(msg.error.message));
      else resolve(msg.result);
    } else if (msg.method === 'Runtime.consoleAPICalled' && msg.params?.type === 'error') {
      consoleErrors.push(msg.params.args.map((a) => a.value ?? a.description ?? '').join(' '));
    } else if (msg.method === 'Runtime.exceptionThrown') {
      pageExceptions.push(msg.params?.exceptionDetails?.text || 'Runtime exception');
    } else if (msg.method === 'Log.entryAdded' && msg.params?.entry?.level === 'error') {
      logErrors.push(`${msg.params.entry.source || 'log'}: ${msg.params.entry.text || ''}`);
    } else if (msg.method === 'Network.responseReceived' && msg.params?.response?.status >= 400) {
      networkErrors.push(`HTTP ${msg.params.response.status} ${msg.params.response.url}`);
    } else if (msg.method === 'Network.loadingFailed' && !msg.params?.canceled) {
      networkErrors.push(`LOAD_FAILED ${msg.params.errorText || 'unknown'}`);
    }
  });

  function send(method, params = {}) {
    const id = nextId++;
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async function evaluate(expression) {
    const res = await send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (res.exceptionDetails) {
      throw new Error(`Eval exception: ${res.exceptionDetails.text}`);
    }
    return res.result?.value;
  }

  async function setViewport(width, height) {
    await send('Emulation.setDeviceMetricsOverride', {
      width,
      height,
      deviceScaleFactor: 2,
      mobile: true,
    });
  }

  async function navigate(url) {
    const loaded = new Promise((resolve) => {
      const handler = (event) => {
        const msg = JSON.parse(String(event.data));
        if (msg.method === 'Page.loadEventFired') {
          ws.removeEventListener('message', handler);
          resolve();
        }
      };
      ws.addEventListener('message', handler);
    });
    await send('Page.navigate', { url });
    await loaded;
    await new Promise((r) => setTimeout(r, 250));
  }

  async function screenshot(filePath) {
    const { data } = await send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(filePath, Buffer.from(data, 'base64'));
  }

  async function close() {
    try { ws.close(); } catch { /* ignore */ }
    if (proc.exitCode === null) {
      const exited = new Promise((resolve) => proc.once('exit', resolve));
      try { proc.kill('SIGTERM'); } catch { /* ignore */ }
      await Promise.race([exited, new Promise((r) => setTimeout(r, 2000))]);
      if (proc.exitCode === null) {
        try { proc.kill('SIGKILL'); } catch { /* ignore */ }
        await new Promise((r) => setTimeout(r, 200));
      }
    }
    try {
      fs.rmSync(userDataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    } catch {
      // Ignore residual OS temp lock cleanup errors
    }
  }

  await send('Page.enable');
  await send('Runtime.enable');
  await send('Log.enable');
  await send('Network.enable');

  function assertNoBrowserErrors(contextLabel) {
    assert.equal(consoleErrors.length, 0, `${contextLabel} consoleErrors: ${consoleErrors.join('; ')}`);
    assert.equal(pageExceptions.length, 0, `${contextLabel} pageExceptions: ${pageExceptions.join('; ')}`);
    assert.equal(logErrors.length, 0, `${contextLabel} logErrors: ${logErrors.join('; ')}`);
    assert.equal(networkErrors.length, 0, `${contextLabel} networkErrors: ${networkErrors.join('; ')}`);
  }

  return {
    send,
    evaluate,
    setViewport,
    navigate,
    screenshot,
    consoleErrors,
    pageExceptions,
    logErrors,
    networkErrors,
    assertNoBrowserErrors,
    close,
  };
}

function assertValidPng180(buf, label) {
  const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  assert.ok(buf.length >= 24, `${label} PNG too small (${buf.length} bytes)`);
  assert.equal(buf.subarray(0, 8).equals(PNG_SIG), true, `${label} invalid PNG signature`);
  assert.equal(buf.subarray(12, 16).toString('ascii'), 'IHDR', `${label} missing IHDR chunk`);
  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  assert.equal(width, 180, `${label} expected width 180, got ${width}`);
  assert.equal(height, 180, `${label} expected height 180, got ${height}`);
}

function verifyStaticPwaAssets() {
  const indexHtml = fs.readFileSync(path.join(REPO_ROOT, 'index.html'), 'utf8');
  assert.match(indexHtml, /name="apple-mobile-web-app-capable"\s+content="yes"/);
  assert.match(indexHtml, /rel="manifest"\s+href="\.\/manifest\.webmanifest"/);

  const touchIconMatch = indexHtml.match(/<link[^>]*rel="apple-touch-icon"[^>]*href="([^"]+)"[^>]*>/i)
    || indexHtml.match(/<link[^>]*href="([^"]+)"[^>]*rel="apple-touch-icon"[^>]*>/i);
  assert.ok(touchIconMatch && touchIconMatch[1], 'index.html must declare apple-touch-icon with href');
  const touchIconPath = path.resolve(REPO_ROOT, touchIconMatch[1]);
  assert.ok(fs.existsSync(touchIconPath), `Missing apple-touch-icon file: ${touchIconMatch[1]}`);
  assertValidPng180(fs.readFileSync(touchIconPath), 'local apple-touch-icon.png');

  const favIconMatch = indexHtml.match(/<link[^>]*rel="icon"[^>]*href="([^"]+)"[^>]*>/i)
    || indexHtml.match(/<link[^>]*href="([^"]+)"[^>]*rel="icon"[^>]*>/i);
  assert.ok(favIconMatch && favIconMatch[1], 'index.html must declare icon with href');
  const favIconPath = path.resolve(REPO_ROOT, favIconMatch[1]);
  assert.ok(fs.existsSync(favIconPath), `Missing icon file: ${favIconMatch[1]}`);

  const manifest = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'manifest.webmanifest'), 'utf8'));
  assert.equal(manifest.display, 'standalone');
  assert.equal(manifest.orientation, 'landscape');
  assert.ok(Array.isArray(manifest.icons) && manifest.icons.length >= 2);
  for (const icon of manifest.icons) {
    const iconPath = path.resolve(REPO_ROOT, icon.src);
    assert.ok(fs.existsSync(iconPath), `Missing manifest icon: ${icon.src}`);
  }

  const swSrc = fs.readFileSync(path.join(REPO_ROOT, 'sw.js'), 'utf8');
  const match = swSrc.match(/PRECACHE_URLS\s*=\s*\[([\s\S]*?)\]/);
  assert.ok(match, 'PRECACHE_URLS array must exist in sw.js');
  const entries = [...match[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
  assert.ok(entries.length >= 7, 'PRECACHE_URLS should cache all core static assets');
  for (const entry of entries) {
    if (entry === './') continue;
    const p = path.resolve(REPO_ROOT, entry);
    assert.ok(fs.existsSync(p), `Missing precached asset: ${entry}`);
  }
  console.log('[PASS] AC-10 static PWA assets & sw.js precache manifest verified:', entries.length, 'entries');
}

async function runLocalVerification(screenshotsDir) {
  fs.mkdirSync(screenshotsDir, { recursive: true });
  verifyStaticPwaAssets();

  const { server, baseUrl } = await startStaticServer(REPO_ROOT);
  const browser = await launchChromeCDP();

  try {
    await browser.setViewport(926, 428);
    await browser.navigate(baseUrl);

    // AC-08: 设置改为 6红 + P1 让分 10 + 改名 -> 击球 -> 犯规 +4 -> 撤销 -> 结算本局 -> 5 套皮肤循环
    await browser.evaluate(`(() => {
      document.getElementById('btn-settings').click();
      document.getElementById('input-p0-name').value = '阿鲁';
      document.getElementById('input-p1-name').value = '球友';
      document.getElementById('input-p0-handicap').value = '10';
      document.getElementById('input-p1-handicap').value = '0';
      document.querySelector('[data-init-reds="6"]').click();
      document.getElementById('settings-apply-reset').checked = true;
      document.getElementById('btn-settings-save').click();
    })()`);

    let snap = await browser.evaluate(`({
      p0Name: document.getElementById('p0-name').textContent,
      p1Name: document.getElementById('p1-name').textContent,
      p0Score: document.getElementById('p0-score').textContent,
      reds: document.getElementById('reds-count').textContent,
      rem: document.getElementById('points-remaining').textContent,
    })`);
    assert.deepEqual(snap, {
      p0Name: '阿鲁',
      p1Name: '球友',
      p0Score: '10',
      reds: '6',
      rem: '75',
    });

    // 击球：红(1) + 黑(7) => P0=18, break=8, reds=5
    await browser.evaluate(`(() => {
      document.getElementById('ball-red').click();
      document.getElementById('ball-black').click();
    })()`);
    snap = await browser.evaluate(`({
      p0Score: document.getElementById('p0-score').textContent,
      p0Break: document.getElementById('p0-break').textContent,
      reds: document.getElementById('reds-count').textContent,
    })`);
    assert.deepEqual(snap, { p0Score: '18', p0Break: '8', reds: '5' });

    // 截常规三段式主界面图（等临时 toast 自动隐藏后截图，避免截图遮挡底排按钮文字，AC-09 图1）
    await new Promise((r) => setTimeout(r, 1700));
    const shotMain = path.join(screenshotsDir, '01-landscape-main.png');
    await browser.screenshot(shotMain);

    // 打开犯规弹窗截一张（AC-09 图2），并提交 +4 犯规
    await browser.evaluate(`document.getElementById('btn-foul').click()`);
    const shotFoul = path.join(screenshotsDir, '02-landscape-foul-modal.png');
    await browser.screenshot(shotFoul);
    await browser.evaluate(`document.getElementById('btn-foul-confirm').click()`);
    snap = await browser.evaluate(`({
      p1Score: document.getElementById('p1-score').textContent,
      p0Break: document.getElementById('p0-break').textContent,
      active1: document.getElementById('wing-1').classList.contains('active'),
    })`);
    assert.deepEqual(snap, { p1Score: '4', p0Break: '0', active1: true });

    // 撤销犯规 -> P1 回到 0，P0 恢复击球
    await browser.evaluate(`document.getElementById('btn-undo').click()`);
    snap = await browser.evaluate(`({
      p1Score: document.getElementById('p1-score').textContent,
      active0: document.getElementById('wing-0').classList.contains('active'),
    })`);
    assert.deepEqual(snap, { p1Score: '0', active0: true });

    // 结算本局 -> 阿鲁胜局 +1 且恢复 6红让分10
    await browser.evaluate(`(() => {
      document.getElementById('btn-frame-menu').click();
      document.getElementById('btn-conclude-frame').click();
    })()`);
    snap = await browser.evaluate(`({
      p0Frames: document.getElementById('p0-frames').textContent,
      p0Score: document.getElementById('p0-score').textContent,
      reds: document.getElementById('reds-count').textContent,
    })`);
    assert.deepEqual(snap, { p0Frames: '1', p0Score: '10', reds: '6' });

    // 连续点击 5 次「皮肤」按钮循环切换 5 套皮肤
    const themesSeen = [await browser.evaluate(`document.body.dataset.theme`)];
    for (let i = 0; i < 5; i += 1) {
      await browser.evaluate(`document.getElementById('btn-theme').click()`);
      themesSeen.push(await browser.evaluate(`document.body.dataset.theme`));
    }
    assert.deepEqual(themesSeen, [
      'bright-green',
      'light-fresh',
      'masters-teal',
      'giro-pink',
      'royal-gold',
      'bright-green',
    ]);
    console.log('[PASS] AC-08 DOM interactions & 5-theme cycle verified:', themesSeen.join(' -> '));

    // AC-07 (browser): 切到 giro-pink 皮肤并击球，刷新后完整恢复；再注入损坏 JSON 刷新回退默认态
    await browser.evaluate(`(() => {
      document.getElementById('btn-theme').click();
      document.getElementById('btn-theme').click();
      document.getElementById('btn-theme').click(); // giro-pink
      document.getElementById('ball-red').click();  // p0=11, reds=5
    })()`);
    await browser.navigate(baseUrl);
    snap = await browser.evaluate(`({
      theme: document.body.dataset.theme,
      p0Name: document.getElementById('p0-name').textContent,
      p0Frames: document.getElementById('p0-frames').textContent,
      p0Score: document.getElementById('p0-score').textContent,
      reds: document.getElementById('reds-count').textContent,
      undoCount: Number(document.getElementById('undo-count').textContent),
    })`);
    assert.equal(snap.theme, 'giro-pink');
    assert.equal(snap.p0Name, '阿鲁');
    assert.equal(snap.p0Frames, '1');
    assert.equal(snap.p0Score, '11');
    assert.equal(snap.reds, '5');
    assert.ok(snap.undoCount >= 1);

    // 换肤后截图（环意粉黑武士，AC-09 图3）
    const shotPink = path.join(screenshotsDir, '03-landscape-giro-pink.png');
    await browser.screenshot(shotPink);

    // 注入损坏 JSON 后刷新 -> 安全回退 15红 + bright-green 默认态
    await browser.evaluate(`window.localStorage.setItem('snooker_score_state_v1', '{bad')`);
    await browser.navigate(baseUrl);
    snap = await browser.evaluate(`({
      theme: document.body.dataset.theme,
      p0Score: document.getElementById('p0-score').textContent,
      reds: document.getElementById('reds-count').textContent,
    })`);
    assert.deepEqual(snap, { theme: 'bright-green', p0Score: '0', reds: '15' });
    console.log('[PASS] AC-07 browser localStorage reload recovery & corrupt JSON fallback verified');

    // AC-09: 清彩超分 + 三位数 108 压测 + 几何尺寸无溢出/无重叠检查
    await browser.evaluate(`(() => {
      const state = {
        version: 1,
        theme: 'bright-green',
        config: { initialReds: 15, handicaps: [0, 0], names: ['阿鲁', '对手'] },
        players: [
          { name: '阿鲁', frames: 2, score: 108, currentBreak: 0, highBreak: 74 },
          { name: '对手', frames: 1, score: 83, currentBreak: 9, highBreak: 32 },
        ],
        activePlayer: 1,
        redsRemaining: 0,
        canPotFreeColorAfterLastRed: false,
        clearanceIndex: 3, // blue target, pointsRemaining = 18, diff = 25 -> 2 snookers
        history: [],
      };
      window.localStorage.setItem('snooker_score_state_v1', JSON.stringify(state));
    })()`);
    await browser.navigate(baseUrl);

    const geom = await browser.evaluate(`(() => {
      const w0 = document.getElementById('wing-0').getBoundingClientRect();
      const centerEl = document.querySelector('.center-console');
      const center = centerEl.getBoundingClientRect();
      const w1 = document.getElementById('wing-1').getBoundingClientRect();
      const s0 = document.getElementById('p0-score').getBoundingClientRect();

      const btnIds = [
        'ball-red', 'ball-yellow', 'ball-green', 'ball-brown',
        'ball-blue', 'ball-pink', 'ball-black', 'btn-free-ball',
        'btn-switch-turn', 'btn-foul', 'btn-undo', 'btn-frame-menu', 'btn-settings',
      ];
      const rects = btnIds.map((id) => {
        const r = document.getElementById(id).getBoundingClientRect();
        return { id, left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height };
      });
      const outOfBounds = rects.filter((r) => (
        r.width <= 0 || r.height <= 0
        || r.left < center.left - 1 || r.right > center.right + 1
        || r.top < center.top - 1 || r.bottom > center.bottom + 1
        || r.bottom > window.innerHeight + 1 || r.right > window.innerWidth + 1
      )).map((r) => r.id);

      const overlaps = [];
      for (let i = 0; i < rects.length; i += 1) {
        for (let j = i + 1; j < rects.length; j += 1) {
          const a = rects[i];
          const b = rects[j];
          const overlapX = Math.min(a.right, b.right) - Math.max(a.left, b.left);
          const overlapY = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
          if (overlapX > 1 && overlapY > 1) {
            overlaps.push(a.id + '<->' + b.id);
          }
        }
      }

      return {
        scrollHeight: document.documentElement.scrollHeight,
        innerHeight: window.innerHeight,
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
        centerScrollHeight: centerEl.scrollHeight,
        centerClientHeight: centerEl.clientHeight,
        centerScrollWidth: centerEl.scrollWidth,
        centerClientWidth: centerEl.clientWidth,
        outOfBounds,
        overlaps,
        threeSectionOrdered: w0.right <= center.left + 1 && center.right <= w1.left + 1,
        scoreFitsWing: s0.left >= w0.left - 2 && s0.right <= w0.right + 2 && s0.top >= w0.top && s0.bottom <= w0.bottom,
        hasThreeDigitsClass: document.getElementById('p0-score').classList.contains('three-digits'),
        alertActive: document.getElementById('status-block').classList.contains('alert'),
        blueTarget: document.getElementById('ball-blue').classList.contains('target'),
        statusText: document.getElementById('status-metrics').textContent,
      };
    })()`);

    assert.ok(geom.scrollHeight <= geom.innerHeight, `Vertical overflow: ${geom.scrollHeight} > ${geom.innerHeight}`);
    assert.ok(geom.scrollWidth <= geom.innerWidth, `Horizontal overflow: ${geom.scrollWidth} > ${geom.innerWidth}`);
    assert.ok(geom.centerScrollHeight <= geom.centerClientHeight + 1, `Center console vertical clipping: ${geom.centerScrollHeight} > ${geom.centerClientHeight}`);
    assert.ok(geom.centerScrollWidth <= geom.centerClientWidth + 1, `Center console horizontal clipping: ${geom.centerScrollWidth} > ${geom.centerClientWidth}`);
    assert.deepEqual(geom.outOfBounds, [], `Controls clipped/out of center console: ${geom.outOfBounds.join(', ')}`);
    assert.deepEqual(geom.overlaps, [], `Overlapping controls: ${geom.overlaps.join(', ')}`);
    assert.equal(geom.threeSectionOrdered, true, 'Three-column separation must not overlap');
    assert.equal(geom.scoreFitsWing, true, '108 score must fit inside left wing without clipping');
    assert.equal(geom.hasThreeDigitsClass, true);
    assert.equal(geom.alertActive, true);
    assert.equal(geom.blueTarget, true);
    assert.match(geom.statusText, /阿鲁已超分.*2.*杆斯诺克/);

    const shot108 = path.join(screenshotsDir, '04-landscape-108-clearance.png');
    await browser.screenshot(shot108);

    // 竖屏 428×926 检查转横屏提示与逃生按钮
    await browser.setViewport(428, 926);
    await new Promise((r) => setTimeout(r, 200));
    const portraitVisible = await browser.evaluate(`!document.getElementById('portrait-guard').hidden`);
    assert.equal(portraitVisible, true, 'Portrait guard should be visible in portrait orientation');
    const shotPortrait = path.join(screenshotsDir, '05-portrait-guard.png');
    await browser.screenshot(shotPortrait);

    await browser.evaluate(`document.getElementById('btn-dismiss-portrait').click()`);
    const portraitHiddenAfterDismiss = await browser.evaluate(`document.getElementById('portrait-guard').hidden`);
    assert.equal(portraitHiddenAfterDismiss, true, 'Portrait guard escape button should dismiss overlay');
    console.log('[PASS] AC-09 geometry, center-console non-clipping/non-overlap, 108 clearance, screenshots & portrait escape verified:', {
      geom,
      screenshots: [shotMain, shotFoul, shotPink, shot108, shotPortrait],
    });

    // AC-10 browser check: Wake Lock safe degradation when unsupported (real branch assertion + async settle)
    await browser.setViewport(926, 428);
    await browser.send('Page.addScriptToEvaluateOnNewDocument', {
      source: `Object.defineProperty(Navigator.prototype, 'wakeLock', { get() { return undefined; }, configurable: true });`,
    });
    await browser.navigate(baseUrl);
    const wakeCheck = await browser.evaluate(`(async () => {
      const unsupported = navigator.wakeLock === undefined;
      const chipTextBefore = document.getElementById('btn-wake').textContent;
      const wakeOnBefore = document.getElementById('btn-wake').classList.contains('wake-on');
      document.getElementById('btn-wake').click();
      await new Promise((r) => setTimeout(r, 80));
      return {
        unsupported,
        chipTextBefore,
        wakeOnBefore,
        toastHidden: document.getElementById('toast').hidden,
        toastText: document.getElementById('toast').textContent,
        wakeOnAfter: document.getElementById('btn-wake').classList.contains('wake-on'),
      };
    })()`);
    assert.equal(wakeCheck.unsupported, true, 'navigator.wakeLock must actually be undefined for unsupported-branch check');
    assert.equal(wakeCheck.chipTextBefore, '常亮-');
    assert.equal(wakeCheck.wakeOnBefore, false);
    assert.equal(wakeCheck.wakeOnAfter, false);
    assert.equal(wakeCheck.toastHidden, false);
    assert.match(wakeCheck.toastText, /不支持屏幕常亮/);
    browser.assertNoBrowserErrors('local');
    console.log('[PASS] AC-10 browser Wake Lock unsupported degradation & zero console/log/network errors verified:', wakeCheck);
  } finally {
    await browser.close();
    server.close();
  }
}

async function runPublicVerification(publicUrl, screenshotsDir) {
  assert.ok(publicUrl && publicUrl.startsWith('https://'), 'Public URL must be https://');
  fs.mkdirSync(screenshotsDir, { recursive: true });

  const resp = await fetch(publicUrl, { redirect: 'follow' });
  assert.equal(resp.status, 200, `Expected HTTP 200 from ${publicUrl}, got ${resp.status}`);
  const html = await resp.text();
  assert.match(html, /斯诺克 1v1 横屏记分牌/);

  const iconUrl = new URL('icons/apple-touch-icon.png', publicUrl).toString();
  const iconResp = await fetch(iconUrl, { redirect: 'follow' });
  assert.equal(iconResp.status, 200, `Expected HTTP 200 from ${iconUrl}, got ${iconResp.status}`);
  const iconBuf = Buffer.from(await iconResp.arrayBuffer());
  assertValidPng180(iconBuf, 'public apple-touch-icon.png');

  const browser = await launchChromeCDP();
  try {
    await browser.setViewport(926, 428);
    await browser.navigate(publicUrl);

    const check = await browser.evaluate(`(() => {
      const w0 = document.getElementById('wing-0').getBoundingClientRect();
      const centerEl = document.querySelector('.center-console');
      const center = centerEl.getBoundingClientRect();
      const w1 = document.getElementById('wing-1').getBoundingClientRect();
      return {
        title: document.title,
        theme: document.body.dataset.theme,
        wingCount: document.querySelectorAll('.score-wing').length,
        ballCount: document.querySelectorAll('[data-ball]').length,
        scrollHeight: document.documentElement.scrollHeight,
        innerHeight: window.innerHeight,
        centerScrollHeight: centerEl.scrollHeight,
        centerClientHeight: centerEl.clientHeight,
        threeSectionOrdered: w0.right <= center.left + 1 && center.right <= w1.left + 1,
      };
    })()`);
    assert.equal(check.wingCount, 2);
    assert.equal(check.ballCount, 7);
    assert.ok(check.scrollHeight <= check.innerHeight);
    assert.ok(check.centerScrollHeight <= check.centerClientHeight + 1);
    assert.equal(check.threeSectionOrdered, true);

    // 点一颗红球验证公网线上脚本真实可交互
    await browser.evaluate(`document.getElementById('ball-red').click()`);
    const scoreAfterClick = await browser.evaluate(`document.getElementById('p0-score').textContent`);
    assert.equal(scoreAfterClick, '1');

    browser.assertNoBrowserErrors('public');

    const shotPublic = path.join(screenshotsDir, '06-public-pages-live.png');
    await browser.screenshot(shotPublic);
    console.log('[PASS] AC-11 public GitHub Pages live verification passed:', {
      url: publicUrl,
      httpStatus: resp.status,
      check,
      scoreAfterClick,
      screenshot: shotPublic,
    });
  } finally {
    await browser.close();
  }
}

const args = parseArgs(process.argv.slice(2));
if (args.mode === 'local') {
  await runLocalVerification(args.screenshots);
} else if (args.mode === 'public') {
  await runPublicVerification(args.url, args.screenshots);
} else {
  throw new Error(`Unknown --mode: ${args.mode}`);
}
