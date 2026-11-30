// Regenerates the screenshots used by the in-app Help (img/help/*.png), in light and dark themes.
// It drives the real page in headless Chrome/Edge via the DevTools protocol, with the mock UNO Drum from
// test/mock-midi.js and MADE-UP example values, so the pictures never contain anything that came from a real unit.
// Usage: node tools/make-help-screenshots.js        (BROWSER=path to override the browser)
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { mockSource } = require('../test/mock-midi.js');
const P = require('../js/protocol.js');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'img', 'help');
const HTTP_PORT = 8767, CDP_PORT = 9335, SCALE = 1.5;
const BROWSERS = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/usr/bin/google-chrome', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'];
const browserPath = process.env.BROWSER || BROWSERS.find(p => fs.existsSync(p));
const sleep = ms => new Promise(r => setTimeout(r, ms));

// Writes width/height (PNG pixels / SCALE) on the <img> tags so the Help layout does not jump as images load.
function updateImageSizes() {
  const file = path.join(ROOT, 'index.html');
  let n = 0;
  const html = fs.readFileSync(file, 'utf8').replace(/<img class="(help-(?:light|dark))" data-src="(img\/help\/[\w-]+\.png)"(?: width="\d+" height="\d+")? alt=/g, (m, cls, src) => {
    const b = fs.readFileSync(path.join(ROOT, src));
    n++;
    return '<img class="' + cls + '" data-src="' + src + '" width="' + Math.round(b.readUInt32BE(16) / SCALE) + '" height="' + Math.round(b.readUInt32BE(20) / SCALE) + '" alt=';
  });
  fs.writeFileSync(file, html);
  console.log('updated width/height on', n, 'images in index.html');
}

// Example values (nothing here came from a unit): [CC, value]
const EXAMPLE = [
  // sounds: Kick 1, Kick 2 (a PCM sound, so the picture shows that the knobs follow the sound), Snare, Clap, Closed HH, Open HH,
  //         Rim, Tom 1, Tom 2, Cowbell, Ride, Cymbal
  [80, 1], [81, 3], [82, 1], [83, 1], [84, 1], [85, 1], [86, 1], [87, 2], [88, 3], [89, 4], [90, 5], [91, 2],
  // element levels (the sliders beside the pads): top row, then bottom row
  [48, 90], [51, 85], [45, 70], [54, 60], [57, 75], [60, 80], [20, 100], [27, 95], [31, 105], [39, 70], [42, 65], [36, 80],
  // knobs, top row: Tune and Decay of Tom 1, Tom 2, Rim, Cowbell, Ride, Cymbal
  [49, 64], [50, 90], [52, 40], [53, 70], [46, 80], [47, 30], [55, 100], [56, 50], [58, 64], [59, 100], [61, 90], [62, 60],
  // knobs, bottom row: Kick 1 (Tune, Snap, Decay, FM Tune, FM Amount, Sweep Time), Kick 2 (as a PCM sound: Tune, Decay),
  //                    Snare (Tune, Snap, Decay, LPF), Closed HH (Tune, Decay), Open HH (Tune, Decay), Clap (Decay).
  //                    The HH Tune and Clap Decay values are ones the unit uses with its analog sound (32, 64; 48 = step 3).
  [21, 64], [22, 30], [23, 80], [24, 50], [25, 20], [26, 90], [28, 70], [30, 60], [32, 50], [33, 110], [34, 45], [35, 100],
  [40, 32], [41, 35], [43, 64], [44, 85], [38, 48],
  [7, 70], [7, 85], [7, 100], [7, 90], [17, 40], [18, 60],                        // master (Output level, 0-100 on the unit, moved a few times for the table)
  [9, 58], [12, 2], [13, 15], [70, 3], [71, 6], [73, 1], [75, 127], [77, 50],       // swing (50-70), division ("16"), length, stutter type 4, stutter amount (1-12), roll type ("3 4"),
                                                                                   // double velocity (on: the pads are shown split), note length
];

// The mock unit answers the kit request with a kit made from the same example values (64 where the list has none), so the
// kit read after connecting shows nothing that came from a real unit either.
function exampleKit() {
  const v = new Map(EXAMPLE); // the last value for a CC wins
  return P.KIT_LAYOUT.map(f => {
    if (f.kind === 'fixed' || f.kind === 'unknown') return f.expect;
    const x = f.cc != null && v.has(f.cc) ? v.get(f.cc) : 64;
    return f.kind === 'sound' && P.ELEMENTS.find(e => e.id === f.element).analog ? x - 1 : x; // analog elements store sound - 1
  });
}
// Made-up names too. patternNames must be given: without it the mock would answer with the names from a real unit's capture.
const EXAMPLE_UNIT = { kit: exampleKit(), current: { kit: 12, pattern: 3 }, names: { 12: 'Example Kit' }, patternNames: { 1: 'Example Beat', 3: 'Example Fill', 8: 'Half Time' } };

async function main() {
  if (!browserPath) throw new Error('No Chrome/Edge found; set BROWSER=path');
  fs.mkdirSync(OUT, { recursive: true });
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'unodrum-editor-help-'));
  const server = spawn(process.execPath, [path.join(ROOT, 'serve.js'), String(HTTP_PORT)], { stdio: 'ignore' });
  const browser = spawn(browserPath, ['--headless=new', '--mute-audio', '--remote-debugging-port=' + CDP_PORT, '--user-data-dir=' + path.join(work, 'profile'), '--no-first-run', '--no-default-browser-check', '--hide-scrollbars',
    '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows', '--disable-features=CalculateNativeWinOcclusion', 'about:blank'], { stdio: 'ignore' });
  try {
    let targets;
    for (let i = 0; i < 50; i++) { try { targets = await (await fetch('http://127.0.0.1:' + CDP_PORT + '/json/list')).json(); if (targets.some(t => t.type === 'page')) break; } catch (e) { /* not up yet */ } await sleep(200); }
    const ws = new WebSocket(targets.find(t => t.type === 'page').webSocketDebuggerUrl);
    await new Promise(r => ws.addEventListener('open', r));
    let id = 0; const pending = new Map();
    ws.addEventListener('message', ev => { const m = JSON.parse(ev.data); if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.reject(new Error(m.error.message)) : p.resolve(m.result); } });
    const send = (method, params = {}) => new Promise((resolve, reject) => { const i = ++id; pending.set(i, { resolve, reject }); ws.send(JSON.stringify({ id: i, method, params })); });
    const evaluate = async expr => { const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true, userGesture: true }); if (r.exceptionDetails) throw new Error('eval: ' + (r.exceptionDetails.exception && r.exceptionDetails.exception.description || r.exceptionDetails.text)); return r.result.value; };

    await send('Page.enable'); await send('Runtime.enable');
    await send('Emulation.setDeviceMetricsOverride', { width: 1000, height: 1500, deviceScaleFactor: SCALE, mobile: false });
    await send('Page.addScriptToEvaluateOnNewDocument', { source: mockSource('normal', EXAMPLE_UNIT) });
    for (let i = 0; i < 50; i++) { try { await fetch('http://127.0.0.1:' + HTTP_PORT + '/'); break; } catch (e) { await sleep(100); } }
    await send('Page.navigate', { url: 'http://localhost:' + HTTP_PORT + '/' });
    await sleep(1200);

    const showTab = name => evaluate(`document.querySelector('.tab-btn[data-tab="${name}"]').click()`);
    const panel = sel => `document.querySelector(${JSON.stringify(sel)}).closest('.panel')`;
    const setTheme = async theme => { if (await evaluate(`document.documentElement.dataset.theme`) !== theme) { await evaluate(`document.getElementById('btnTheme').click()`); await sleep(300); } };
    // Capture the union of one or more elements (document coordinates), optionally at most maxH CSS pixels high.
    const shoot = async (exprs, maxH) => {
      const r = await evaluate(`(() => {
        const els = [${exprs.join(',')}];
        els[0].scrollIntoView({ block: 'start' });
        const rs = els.map(e => e.getBoundingClientRect());
        const x = Math.min(...rs.map(r => r.left)), y = Math.min(...rs.map(r => r.top)), x2 = Math.max(...rs.map(r => r.right)), y2 = Math.max(...rs.map(r => r.bottom));
        return { x: x + scrollX, y: y + scrollY, w: x2 - x, h: y2 - y };
      })()`);
      await sleep(150);
      const png = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip: { x: r.x, y: r.y, width: r.w, height: maxH ? Math.min(r.h, maxH) : r.h, scale: 1 } });
      return Buffer.from(png.data, 'base64');
    };
    const save = async (name, theme, exprs, maxH) => { fs.writeFileSync(path.join(OUT, name + '-' + theme + '.png'), await shoot(exprs, maxH)); console.log('wrote', name + '-' + theme + '.png'); };

    // 1. the top bar, before connecting (honestly "Not connected")
    for (const theme of ['light', 'dark']) { await setTheme(theme); await save('topbar', theme, [`document.querySelector('header.topbar')`]); }

    // 2. connect to the mock unit (it answers the kit request with the example kit) and feed it the made-up example values as well
    await evaluate(`document.getElementById('btnConnect').click()`);
    await sleep(700);
    for (const [cc, v] of EXAMPLE) { await evaluate(`window.__fromUnit([0xB9, ${cc}, ${v}])`); await sleep(15); }
    await sleep(500);
    // the kit and pattern names (made up, see EXAMPLE_UNIT) are read on Connect: wait until it has finished
    for (let i = 0; i < 200 && await evaluate(`document.getElementById('btnConnect').getAttribute('aria-busy') === 'true'`); i++) await sleep(100);

    for (const theme of ['light', 'dark']) {
      await setTheme(theme);
      await showTab('drum'); await sleep(100);
      await save('drum', theme, [`document.querySelector('.kitbar')`, `document.getElementById('sections')`]);
      await save('pads', theme, [panel('#pads')]);
      await showTab('patterns'); await sleep(100);
      await save('patterns', theme, [`document.getElementById('tab-patterns')`]);
      await showTab('midi'); await sleep(100);
      await save('midi-ports', theme, [panel('#selIn'), panel('#btnSnapSave')]);
      await save('midi-monitor', theme, [panel('#monitor')]);
      await save('midi-observed', theme, [panel('#obsBody')], 330);
    }
    updateImageSizes();
    ws.close();
  } finally {
    const exited = new Promise(r => { if (browser.exitCode !== null) r(); else browser.once('exit', r); });
    browser.kill(); server.kill();
    await Promise.race([exited, sleep(5000)]);
    await sleep(500);
    try { fs.rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }); } catch (e) { /* profile may still be locked; the OS temp cleaner will remove it */ }
  }
}
main().catch(e => { console.error(e); process.exit(1); });
