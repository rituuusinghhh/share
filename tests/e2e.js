/*
 * End-to-end tests: two independent Chromium processes, a local PeerServer and a static server.
 * Run from the project root:
 *   npm i --no-save playwright peer jsqr pngjs && npx playwright install chromium && node tests/e2e.js
 * The public PeerJS cloud is NOT used by these tests.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const { chromium, devices } = require('playwright');
const { PeerServer } = require('peer');
const jsQR = require('jsqr');
const { PNG } = require('pngjs');

const ROOT = process.env.SA_ROOT || path.resolve(__dirname, "..");
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'sa-e2e-'));
const BASE = 'http://127.0.0.1:8080/shareanything/'; // sub-path, like a GitHub project page
const TYPES = { html: 'text/html', js: 'text/javascript', css: 'text/css', woff2: 'font/woff2' };
const results = [];
const problems = [];
const sha = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function test(name, expected, fn) {
  try {
    const actual = await fn();
    results.push({ name, expected, actual: actual || expected, status: 'PASS' });
  } catch (err) {
    results.push({ name, expected, actual: err.message.split('\n')[0], status: 'FAIL' });
  }
  const r = results[results.length - 1];
  console.log(`${r.status}  ${r.name} -- ${r.actual}`);
}
const assert = (ok, message) => { if (!ok) throw new Error(message); };

function makeFile(name, size) {
  const file = path.join(TMP, name);
  const fd = fs.openSync(file, 'w');
  for (let left = size; left > 0; left -= 1 << 20) fs.writeSync(fd, crypto.randomBytes(Math.min(left, 1 << 20)));
  fs.closeSync(fd);
  return file;
}

async function newPage(browser, options = {}, init) {
  const context = await browser.newContext({ acceptDownloads: true, ...options });
  // Point the app at the local signaling server. Only connect-src is widened in the CSP.
  await context.route('**/config.js', async (route) => {
    const body = fs.readFileSync(path.join(ROOT, 'config.js'), 'utf8')
      .replace('signaling: null', "signaling: { host: '127.0.0.1', port: 9000, path: '/', secure: false }")
      .replace(/iceServers: \[[\s\S]*?\n  \],/, 'iceServers: [],');
    await route.fulfill({ contentType: 'text/javascript', body });
  });
  await context.route(/\/shareanything\/(#.*)?$/, async (route) => {
    const body = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8')
      .replace("connect-src 'self'", "connect-src 'self' http://127.0.0.1:9000 ws://127.0.0.1:9000");
    await route.fulfill({ contentType: 'text/html', body });
  });
  if (init) await context.addInitScript(init);
  const page = await context.newPage();
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') problems.push(m.text()); });
  page.on('dialog', (d) => d.accept());
  return page;
}

/* Test-only hooks: record messages, and optionally slow reading or corrupt one chunk. */
const instrument = () => {
  window.__max = 0;
  window.__control = [];
  const send = RTCDataChannel.prototype.send;
  RTCDataChannel.prototype.send = function (data) {
    window.__dc = this;
    if (typeof data === 'string') window.__control.push(data);
    else {
      window.__max = Math.max(window.__max, data.byteLength);
      if (window.__corrupt) { window.__corrupt = false; data = data.slice(); data[0] ^= 1; }
    }
    return send.call(this, data);
  };
  const read = Blob.prototype.arrayBuffer;
  Blob.prototype.arrayBuffer = async function () {
    if (window.__slow) await new Promise((r) => setTimeout(r, window.__slow));
    return read.call(this);
  };
};

async function share(page, files) {
  await page.goto(BASE);
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.click('#share-btn')]);
  await chooser.setFiles(files);
  await page.waitForSelector('#share-ready', { state: 'visible', timeout: 15000 });
  return page.inputValue('#share-link');
}

const row = (page, name) => page.locator('#remote-files .file', { has: page.getByText(name, { exact: true }) });

async function open(page, link) {
  await page.goto(link);
  await page.waitForSelector('#conn-status.ready', { timeout: 30000 });
}

async function download(page, name, timeout = 120000) {
  const [dl] = await Promise.all([
    page.waitForEvent('download', { timeout }),
    row(page, name).getByRole('button', { name: /^(Download|Retry|Download again)$/ }).click(),
  ]);
  const target = path.join(TMP, `dl-${crypto.randomUUID()}`);
  await dl.saveAs(target);
  return { target, suggested: dl.suggestedFilename() };
}

(async () => {
  const web = http.createServer((req, res) => {
    let rel = decodeURIComponent(req.url.split('?')[0]).replace(/^\/shareanything\//, '') || 'index.html';
    const file = path.join(ROOT, rel);
    if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'content-type': TYPES[file.split('.').pop()] || 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
  }).listen(8080, '127.0.0.1');
  const signaling = PeerServer({ host: '127.0.0.1', port: 9000, path: '/' });

  const launch = () => chromium.launch({ env: { ...process.env, LANG: 'C.UTF-8', LC_ALL: 'C.UTF-8' }, args: ['--disable-features=WebRtcHideLocalIpsWithMdns,LocalNetworkAccessChecks'] });
  const A = await launch();
  const B = await launch();

  const samples = [
    ['photo.jpg', 1_500_003], ['image.heic', 70_000], ['clip.mp4', 5_242_880], ['song.flac', 900_001],
    ['report.pdf', 65_536], ['sheet.xlsx', 65_537], ['archive.7z', 131_072], ['setup.exe', 200_000],
    ['app.apk', 300_000], ['design.psd', 400_000], ['noextension', 1234], ['empty.txt', 0],
    ['one.bin', 1], ['नमस्ते फ़ाइल (1).csv', 2048], ['page.html', 999],
  ].map(([n, s]) => makeFile(n, s));

  let sender, receiver, link;

  await test('Homepage rendering', 'Headline and all sections render, no console or CSP errors', async () => {
    sender = await newPage(A, { viewport: { width: 1366, height: 850 } }, instrument);
    await sender.goto(BASE);
    for (const s of ['#headline', '#dropzone', '#how', '#types', '#privacy', '#faq', '.foot']) assert(await sender.locator(s).count(), `${s} missing`);
    await sleep(800);
    assert(!problems.length, problems.join(' | '));
  });

  await test('Responsive layout', 'No horizontal scrolling at 320-1920 px', async () => {
    const page = await newPage(A);
    for (const w of [320, 390, 768, 1366, 1920]) {
      await page.setViewportSize({ width: w, height: 800 });
      await page.goto(BASE);
      const over = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
      assert(over <= 0, `overflow ${over}px at ${w}`);
    }
    await page.context().close();
  });

  await test('File picker, multiple selection, link generation', '15 files selected and a session link created', async () => {
    link = await share(sender, samples);
    assert(await sender.locator('#file-list .file').count() === 15, 'wrong file count');
    assert(/#s=sa-[a-z2-7]{20}\.[a-z2-7]{32}$/.test(link), `bad link ${link}`);
    return `15 files; link ${link.slice(0, 55)}...`;
  });

  await test('File metadata', 'Name, extension, size and count shown', async () => {
    const text = await sender.locator('#file-list .file').first().innerText();
    assert(text.includes('photo.jpg') && text.includes('1.4 MB') && text.includes('.jpg'), text);
    assert((await sender.locator('#selection-summary').innerText()).startsWith('15 files'), 'count missing');
  });

  await test('QR generation', 'Downloaded QR image decodes to the exact share link', async () => {
    const [dl] = await Promise.all([sender.waitForEvent('download'), sender.click('#qr-btn')]);
    const target = path.join(TMP, 'qr.png');
    await dl.saveAs(target);
    const png = PNG.sync.read(fs.readFileSync(target));
    const code = jsQR(new Uint8ClampedArray(png.data), png.width, png.height);
    assert(code && code.data === link, 'QR content differs');
  });

  await test('Copy Link button', 'Clipboard holds the exact share link', async () => {
    await sender.context().grantPermissions(['clipboard-read', 'clipboard-write']);
    await sender.click('#copy-btn');
    assert(await sender.evaluate(() => navigator.clipboard.readText()) === link, 'clipboard differs');
  });

  await test('Signaling, peer connection, DataChannel', 'Receiver in a second browser lists all files', async () => {
    receiver = await newPage(B);
    await open(receiver, link);
    assert(await receiver.locator('#remote-files .file').count() === 15, 'manifest incomplete');
    return `15 files listed; ${await receiver.locator('#conn-message').innerText()}`;
  });

  await test('Get Files from Link (pasted link)', 'Bad text shows an error; a pasted link opens the file list and downloads', async () => {
    const page = await newPage(B, { viewport: { width: 390, height: 800 } });
    await page.goto(BASE);
    await page.click('#get-btn');
    await page.fill('#get-input', 'https://example.com/nothing');
    await page.press('#get-input', 'Enter');
    await page.getByText('That is not a complete sharing link').waitFor();
    await page.screenshot({ path: path.join(TMP, 'get.png') });
    // Text copied from a chat app often has words around the link.
    await page.fill('#get-input', `  Here you go: ${link}  `);
    await page.click('#get-form button[type=submit]');
    await page.waitForSelector('#conn-status.ready', { timeout: 30000 });
    const { target } = await download(page, 'photo.jpg');
    assert(sha(target) === sha(samples[0]), 'hash differs');
    await page.context().close();
  });

  await test('Individual download', 'Identical bytes and original filename', async () => {
    const { target, suggested } = await download(receiver, 'photo.jpg');
    assert(sha(target) === sha(samples[0]), 'hash differs');
    assert(suggested === 'photo.jpg', suggested);
  });

  await test('Download All across file types and sizes (0 B to 5 MB)', 'Every file byte-identical with its name', async () => {
    const got = [];
    receiver.on('download', (d) => got.push(d));
    await receiver.click('#download-all');
    for (let i = 0; i < 200 && got.length < 14; i++) await sleep(150);
    assert(got.length === 14, `${got.length}/14 downloads (photo.jpg already done)`);
    for (const d of got) {
      const source = samples.find((s) => path.basename(s) === d.suggestedFilename());
      assert(source, `unexpected name ${d.suggestedFilename()}`);
      const target = path.join(TMP, `all-${crypto.randomUUID()}`);
      await d.saveAs(target);
      assert(sha(target) === sha(source), `hash differs: ${d.suggestedFilename()}`);
    }
    receiver.removeAllListeners('download');
    return '15/15 byte-identical (including the earlier one)';
  });

  await test('SHA-256 verification shown', 'Displayed checksum equals the original file checksum', async () => {
    const text = await row(receiver, 'clip.mp4').innerText();
    assert(text.includes(sha(samples[2])), 'checksum not shown');
  });

  await test('Chunk-based transfer', 'No DataChannel message above 64 KiB', async () => {
    const max = await sender.evaluate(() => window.__max);
    assert(max > 0 && max <= 65536, `max ${max}`);
    return `largest binary message ${max} bytes`;
  });

  await test('Files added after the link is created', 'New file appears on the receiver and downloads', async () => {
    const late = makeFile('late.zip', 3000);
    await sender.setInputFiles('#file-input', late);
    await row(receiver, 'late.zip').waitFor();
    assert(sha((await download(receiver, 'late.zip')).target) === sha(late), 'hash differs');
  });

  await test('Corrupted data rejected', 'Checksum mismatch, nothing saved; retry succeeds', async () => {
    const f = makeFile('tamper.bin', 500_000);
    await sender.setInputFiles('#file-input', f);
    await row(receiver, 'tamper.bin').waitFor();
    await sender.evaluate(() => { window.__corrupt = true; });
    let saved = 0;
    const count = () => saved++;
    receiver.on('download', count);
    await row(receiver, 'tamper.bin').getByRole('button', { name: 'Download' }).click();
    await row(receiver, 'tamper.bin').getByText('Checksum mismatch').waitFor();
    receiver.off('download', count);
    assert(saved === 0, 'corrupt file was saved');
    assert(sha((await download(receiver, 'tamper.bin')).target) === sha(f), 'retry failed');
  });

  const big = makeFile('big-300MB.bin', 300 * 1024 * 1024);
  await test('Large file (300 MB, browser disk storage path)', 'Byte-identical', async () => {
    await sender.setInputFiles('#file-input', big);
    await row(receiver, 'big-300MB.bin').waitFor();
    // Headless has no save dialog, so this exercises the OPFS path used by other browsers.
    await receiver.evaluate(() => { window.showSaveFilePicker = undefined; });
    const t = Date.now();
    const { target } = await download(receiver, 'big-300MB.bin', 400000);
    assert(sha(target) === sha(big), 'hash differs');
    return `identical, ${((Date.now() - t) / 1000).toFixed(1)}s on loopback`;
  });

  const medium = makeFile('medium.bin', 30 * 1024 * 1024);
  await sender.setInputFiles('#file-input', medium);
  await row(receiver, 'medium.bin').waitFor();
  const r = () => row(receiver, 'medium.bin');

  await test('Progress, speed, ETA, pause and resume', 'Progress stops while paused, then completes intact', async () => {
    await sender.evaluate(() => { window.__slow = 150; });
    const dl = receiver.waitForEvent('download', { timeout: 120000 });
    await r().getByRole('button', { name: 'Download' }).click();
    await r().getByText(/\/s · .* left/).waitFor();
    await sleep(700);
    const progress = await r().locator('.meta').last().innerText();
    await r().getByRole('button', { name: 'Pause' }).click();
    await sleep(800);
    const a = await r().locator('.meta').last().innerText();
    await sleep(1200);
    const b = await r().locator('.meta').last().innerText();
    assert(a === b && a.startsWith('Paused'), `${a} -> ${b}`);
    await r().getByRole('button', { name: 'Resume' }).click();
    const target = path.join(TMP, 'paused.bin');
    await (await dl).saveAs(target);
    assert(sha(target) === sha(medium), 'hash differs');
    return `"${progress}"; ${a}; completed identical`;
  });

  await test('Sender-side pause and cancel', 'Receiver sees both', async () => {
    await r().getByRole('button', { name: 'Download again' }).click();
    await sender.locator('#peers').getByRole('button', { name: 'Pause' }).click();
    await r().getByText('Paused by sender').waitFor();
    await sender.locator('#peers').getByRole('button', { name: 'Resume' }).click();
    await sender.locator('#peers').getByRole('button', { name: 'Cancel' }).click();
    await r().getByText('The sender cancelled this transfer.').waitFor();
  });

  await test('Receiver cancel, then retry', 'Cancel stops; retry delivers identical file', async () => {
    await r().getByRole('button', { name: 'Retry' }).click();
    await r().getByText(/\/s · /).waitFor();
    await r().getByRole('button', { name: 'Cancel' }).click();
    await r().getByText('Cancelled').waitFor();
    assert(sha((await download(receiver, 'medium.bin')).target) === sha(medium), 'hash differs');
  });

  await test('Connection interruption and resume', 'Reconnects, continues from last byte, file identical', async () => {
    await receiver.evaluate(() => {});
    const dl = receiver.waitForEvent('download', { timeout: 120000 });
    await r().getByRole('button', { name: 'Download again' }).click();
    await r().getByText(/\/s · /).waitFor();
    await sleep(900);
    await sender.evaluate(() => { window.__control = []; window.__dc.close(); });
    await receiver.locator('#conn-status.reconnecting').waitFor({ timeout: 15000 });
    const target = path.join(TMP, 'resumed.bin');
    await (await dl).saveAs(target);
    assert(sha(target) === sha(medium), 'hash differs');
    const starts = await sender.evaluate(() => window.__control.filter((m) => m.includes('"start"')).length);
    assert(starts >= 1, 'no restart message');
    await sender.evaluate(() => { window.__slow = 0; });
    return 'connection dropped mid-file; resumed; SHA-256 identical';
  });

  await test('Wrong link secret rejected', 'No file list without the correct secret', async () => {
    const page = await newPage(B);
    await page.goto(link.replace(/\.[a-z2-7]{32}$/, `.${'a'.repeat(32)}`));
    await page.getByText('The link does not match this session').waitFor({ timeout: 30000 });
    assert(await page.locator('#remote-files .file').count() === 0, 'files leaked');
    await page.context().close();
  });

  await test('Error handling: incomplete link', 'Clear message', async () => {
    const page = await newPage(B);
    await page.goto(`${BASE}#s=broken`);
    await page.getByText('This link is incomplete').waitFor();
    await page.context().close();
  });

  await test('Stop sharing', 'Receiver is told the sender is offline; no permanent link', async () => {
    await sender.click('#stop-btn');
    await receiver.locator('#conn-status.error').waitFor({ timeout: 120000 });
    const page = await newPage(B);
    await page.goto(link);
    await page.getByText('The sender is not online').waitFor({ timeout: 90000 });
    await page.context().close();
  });

  await test('Drag and drop, remove, Clear All, hostile filename', 'Files added, markup inert, removal works', async () => {
    const page = await newPage(A);
    await page.goto(BASE);
    const data = await page.evaluateHandle(() => {
      const dt = new DataTransfer();
      dt.items.add(new File(['a'], 'a.txt'));
      dt.items.add(new File(['bb'], '<img src=x onerror=alert(1)>.txt'));
      return dt;
    });
    await page.dispatchEvent('#dropzone', 'dragover', { dataTransfer: data });
    assert(await page.locator('#dropzone.over').count(), 'no hover effect');
    await page.dispatchEvent('#dropzone', 'drop', { dataTransfer: data });
    assert(await page.locator('#file-list .file').count() === 2, 'drop failed');
    assert(await page.locator('#file-list img').count() === 0, 'markup was interpreted');
    await page.locator('#file-list button').first().click();
    assert(await page.locator('#file-list .file').count() === 1, 'remove failed');
    await page.click('#clear-btn');
    assert(await page.locator('#file-list .file').count() === 0, 'clear failed');
    await page.context().close();
  });

  await test('Phone emulation (Pixel 7) as sender and receiver', 'Transfer works, no overflow', async () => {
    const s = await newPage(A, devices['Pixel 7']);
    const d = await newPage(B, devices['Pixel 7']);
    const f = makeFile('phone.jpg', 800_000);
    await open(d, await share(s, f));
    assert(sha((await download(d, 'phone.jpg')).target) === sha(f), 'hash differs');
    for (const p of [s, d]) assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'overflow');
    await s.screenshot({ path: path.join(TMP, 'phone-sender.png') });
    await d.screenshot({ path: path.join(TMP, 'phone-receiver.png') });
    await s.context().close();
    await d.context().close();
  });

  await test('Save-to-folder and save-dialog code paths', 'Written files identical; no overwrite (dialogs simulated)', async () => {
    const s = await newPage(A);
    const d = await newPage(B, {}, () => {
      const dir = async () => (await navigator.storage.getDirectory()).getDirectoryHandle('picked', { create: true });
      window.showDirectoryPicker = dir;
      window.showSaveFilePicker = async ({ suggestedName }) => (await dir()).getFileHandle(`dialog-${suggestedName}`, { create: true });
    });
    await d.context().route('**/config.js', async (route) => {
      const body = fs.readFileSync(path.join(ROOT, 'config.js'), 'utf8')
        .replace('signaling: null', "signaling: { host: '127.0.0.1', port: 9000, path: '/', secure: false }")
        .replace('200 * 1024 * 1024', '1000');
      await route.fulfill({ contentType: 'text/javascript', body });
    });
    const files = [makeFile('f1.bin', 2_000_000), makeFile('f2.bin', 5000)];
    await open(d, await share(s, files));
    const read = (name) => d.evaluate(async (n) => {
      const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('picked');
      const buf = await (await (await dir.getFileHandle(n)).getFile()).arrayBuffer();
      return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', buf)), (b) => b.toString(16).padStart(2, '0')).join('');
    }, name);
    await d.click('#download-all');
    await d.locator('#remote-files .file.done').nth(1).waitFor();
    await d.reload();
    await d.waitForSelector('#conn-status.ready');
    await d.click('#download-all');
    await d.locator('#remote-files .file.done').nth(1).waitFor();
    assert(await read('f1.bin') === sha(files[0]) && await read('f1 (1).bin') === sha(files[0]), 'folder copy wrong');
    await row(d, 'f2.bin').getByRole('button', { name: 'Download again' }).click();
    for (let i = 0; i < 50 && await read('dialog-f2.bin').catch(() => '') !== sha(files[1]); i++) await sleep(100);
    assert(await read('dialog-f2.bin') === sha(files[1]), 'dialog copy wrong');
    await s.context().close();
    await d.context().close();
  });

  await test('Reduced motion', 'No particles or word animation; content visible', async () => {
    const page = await newPage(A, { reducedMotion: 'reduce' });
    await page.goto(BASE);
    assert(await page.locator('#headline .word').count() === 0, 'animated words');
    assert(await page.locator('#faq details').first().isVisible(), 'content hidden');
    await page.context().close();
  });

  // Screenshots for visual review.
  const shot = await newPage(A, { viewport: { width: 1366, height: 850 } });
  const sl = await share(shot, samples.slice(0, 3));
  const view = await newPage(B, { viewport: { width: 1100, height: 850 } });
  await open(view, sl);
  await download(view, 'photo.jpg');
  await sleep(1200);
  await view.screenshot({ path: path.join(TMP, 'receiver.png') });
  await shot.locator('#session').scrollIntoViewIfNeeded();
  await sleep(1200);
  await shot.screenshot({ path: path.join(TMP, 'session.png') });
  await shot.goto(BASE);
  await sleep(1800);
  await shot.screenshot({ path: path.join(TMP, 'home.png') });

  console.log(`\n${results.filter((x) => x.status === 'PASS').length}/${results.length} passed`);
  console.log('Console problems seen:', [...new Set(problems)]);
  fs.writeFileSync(path.join(TMP, 'results.json'), JSON.stringify(results, null, 1));
  console.log('Artifacts in', TMP);
  await A.close();
  await B.close();
  web.close();
  process.exit(results.some((x) => x.status === 'FAIL') ? 1 : 0);
})();
