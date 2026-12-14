// End-to-end test of the editor in headless Chrome/Edge via the DevTools protocol (no dependencies).
// Web MIDI is replaced by a mock "UNO Drum" that records every byte the page sends and can send bytes back.
// Usage: node test/browser.e2e.js        (screenshots of the result are written to the OS temp folder)
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const P = require('../js/protocol.js');
const chart = require('./chart-cc.json'); // CC rows extracted from the manual's MIDI Implementation Chart
const { mockSource, CAPTURED_KIT } = require('./mock-midi.js');

const ROOT = path.join(__dirname, '..');
const BROWSERS = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/usr/bin/google-chrome', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'];
const browserPath = process.env.BROWSER || BROWSERS.find(p => fs.existsSync(p));
const sleep = ms => new Promise(r => setTimeout(r, ms));
let failures = 0;
const check = (ok, msg) => { console.log((ok ? '  ok   ' : '  FAIL ') + msg); if (!ok) failures++; };
const HTTP_PORT = 8766, DEBUG_PORT = 9334;

async function main() {
  if (!browserPath) throw new Error('No Chrome/Edge found; set BROWSER=path');
  const server = spawn(process.execPath, [path.join(ROOT, 'serve.js'), String(HTTP_PORT)], { stdio: 'ignore' });
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'unodrum-editor-e2e-'));
  // The anti-throttling flags matter: a headless window that the OS reports as hidden or covered would otherwise run the page's
  // timers once a second, and every timing check below (throttling of knob messages, the MIDI clock) would fail for no real reason.
  const browser = spawn(browserPath, ['--headless=new', '--mute-audio', '--remote-debugging-port=' + DEBUG_PORT, '--user-data-dir=' + profile, '--no-first-run', '--no-default-browser-check', '--window-size=1400,1500',
    '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows', '--disable-features=CalculateNativeWinOcclusion', 'about:blank'], { stdio: 'ignore' });
  const tmpFiles = [];
  try {
    let targets;
    for (let i = 0; i < 50; i++) { try { targets = await (await fetch('http://127.0.0.1:' + DEBUG_PORT + '/json/list')).json(); if (targets.some(t => t.type === 'page')) break; } catch (e) { /* not up yet */ } await sleep(200); }
    const ws = new WebSocket(targets.find(t => t.type === 'page').webSocketDebuggerUrl);
    await new Promise(r => ws.addEventListener('open', r));
    let id = 0; const pending = new Map(), handlers = [];
    ws.addEventListener('message', ev => {
      const m = JSON.parse(ev.data);
      if (m.id && pending.has(m.id)) { const { resolve, reject } = pending.get(m.id); pending.delete(m.id); m.error ? reject(new Error(m.error.message)) : resolve(m.result); }
      else handlers.forEach(h => h(m));
    });
    const send = (method, params = {}) => new Promise((resolve, reject) => { const i = ++id; pending.set(i, { resolve, reject }); ws.send(JSON.stringify({ id: i, method, params })); });
    const evaluate = async expr => { const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true, userGesture: true }); if (r.exceptionDetails) throw new Error('eval: ' + (r.exceptionDetails.exception && r.exceptionDetails.exception.description || r.exceptionDetails.text)); return r.result.value; };
    const errors = [];
    handlers.push(m => {
      if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception ? m.params.exceptionDetails.exception.description : m.params.exceptionDetails.text);
      if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errors.push(m.params.args.map(a => a.value || a.description).join(' '));
    });
    await send('Runtime.enable'); await send('Page.enable'); await send('DOM.enable');

    // ---------- helpers
    const url = 'http://localhost:' + HTTP_PORT + '/';
    // Most sections start from "nothing known", so they use a mock unit that does not answer the unofficial kit requests (SILENT);
    // section 16 uses one that answers with the replies captured from a real unit.
    const SILENT = { unofficial: false };
    let mockId = null;
    const useMock = async (mode, opts) => {
      if (mockId) await send('Page.removeScriptToEvaluateOnNewDocument', { identifier: mockId });
      mockId = (await send('Page.addScriptToEvaluateOnNewDocument', { source: mockSource(mode, opts) })).identifier;
    };
    await useMock('normal', SILENT);
    let mark = 0;
    const load = async () => { await send('Page.navigate', { url }); await sleep(900); mark = 0; };
    const q = sel => `document.querySelector(${JSON.stringify(sel)})`;
    const text = sel => evaluate(`${q(sel)}.textContent`);
    const click = sel => evaluate(`${q(sel)}.click()`);
    const sentAll = () => evaluate('window.__sent');
    const fresh = async () => { const all = await sentAll(); const n = all.slice(mark); mark = all.length; return n; };
    const hexes = list => list.map(m => P.hex(m.data));
    const IKF = require('./ik-files');
    const chooseFile = (id, bytes, name) => evaluate(`(() => { const dt = new DataTransfer(); dt.items.add(new File([Uint8Array.from(${JSON.stringify(bytes)})], ${JSON.stringify(name)})); const i = document.getElementById('${id}'); i.files = dt.files; i.dispatchEvent(new Event('change')); })()`);
    const lastDownload = () => evaluate("(async () => { const d = window.__dl[window.__dl.length - 1]; if (!d) return null; return { name: d.name, bytes: Array.from(new Uint8Array(await (await fetch(d.href)).arrayBuffer())) }; })()");
    const stubFileClicks = () => evaluate("window.__fileClicks = []; if (!window.__fileStub) { window.__fileStub = true; const c = HTMLInputElement.prototype.click; HTMLInputElement.prototype.click = function () { if (this.type === 'file') { window.__fileClicks.push(this.id + '|' + this.accept); return; } return c.call(this); }; }");
    const fromUnit = async bytes => { await evaluate(`window.__fromUnit(${JSON.stringify(bytes)})`); await sleep(40); };
    // a control in a container, found by its label (knob/menu: .name text; switch: button text)
    const ctl = (container, label) => `[...document.querySelectorAll(${JSON.stringify(container + ' .ctl')})].find(c => (c.dataset.label || (c.querySelector('.name') || {}).textContent || '').replace('?', '').trim() === ${JSON.stringify(label)} || ((c.querySelector('.switch') || { textContent: '' }).textContent).replace('?', '') === ${JSON.stringify(label)})`;
    const labels = container => evaluate(`[...document.querySelectorAll(${JSON.stringify(container + ' .ctl')})].map(c => (c.dataset.label || (c.querySelector('.name') || {}).textContent || '').replace('?', '').trim() || c.querySelector('.switch').textContent.replace('?', ''))`);
    const centerOf = expr => evaluate(`(() => { const e = ${expr}; e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    const mouse = (type, x, y, buttons) => send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons, clickCount: 1 });
    const press = async expr => { const p = await centerOf(expr); await mouse('mousePressed', p.x, p.y, 1); return p; };
    const release = p => mouse('mouseReleased', p.x, p.y, 0);
    // pads: a point a given fraction of the way down a pad (0 = its top edge, 1 = its bottom edge), and a click there (returns what was sent)
    const pointOnPad = (id, frac) => evaluate(`(() => { const e = document.getElementById('pad-${id}'); e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height * ${frac} }; })()`);
    const tapAt = async pt => { await mouse('mousePressed', pt.x, pt.y, 1); await sleep(30); await release(pt); await sleep(30); return fresh(); };
    const tapPad = async (id, frac) => tapAt(await pointOnPad(id, frac));
    // the dividing line of a split pad: where its lower half starts (page coordinates, in the pad's horizontal centre)
    const lineOnPad = id => evaluate(`(() => { const e = document.getElementById('pad-${id}'); e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: e.querySelector('.zone.lo').getBoundingClientRect().top }; })()`);
    // the Space key on a pad that has the keyboard focus, with or without Shift (modifiers: 8 = Shift); returns what was sent
    const padSpace = async (id, shift) => {
      await evaluate(`document.getElementById('pad-${id}').focus()`);
      const ev = { key: ' ', code: 'Space', windowsVirtualKeyCode: 32, modifiers: shift ? 8 : 0 };
      await send('Input.dispatchKeyEvent', { type: 'keyDown', ...ev }); await sleep(20);
      await send('Input.dispatchKeyEvent', { type: 'keyUp', ...ev }); await sleep(30);
      return fresh();
    };
    const drag = async (expr, dy) => { const p = await centerOf(expr); await mouse('mousePressed', p.x, p.y, 1); for (let i = 1; i <= 8; i++) await mouse('mouseMoved', p.x, p.y + dy * i / 8, 1); await mouse('mouseReleased', p.x, p.y + dy, 0); };
    const key = async (k, code, vk) => { await send('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code, windowsVirtualKeyCode: vk }); await send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, windowsVirtualKeyCode: vk }); };
    const KEYS = { up: ['ArrowUp', 'ArrowUp', 38], down: ['ArrowDown', 'ArrowDown', 40], home: ['Home', 'Home', 36], end: ['End', 'End', 35], esc: ['Escape', 'Escape', 27] };
    const press1 = name => key(...KEYS[name]);
    const showTab = name => click(`.tab-btn[data-tab="${name}"]`);
    // the Drum panel: one section per element (ids from protocol.js: tom1 ... clap), each with a sound menu and its knobs
    const sec = id => '#sec-' + id;
    const chooseSound = async (id, n) => { await evaluate(`{ const s = ${q(sec(id) + ' .sec-sound')}; s.value = '${n}'; s.dispatchEvent(new Event('change')); }`); await sleep(30); };
    const shownSound = id => evaluate(`${q(sec(id) + ' .sec-sound')}.selectedOptions[0].textContent`);
    const soundOptions = id => evaluate(`[...${q(sec(id) + ' .sec-sound')}.options].filter(o => !o.hidden).map(o => o.textContent)`);
    const knobVal = expr => evaluate(`${expr}.querySelector('.val').textContent`);
    // the Kit list (KITS panel) and the Pattern list (PATTERNS panel): choose a kit as the user would; read every entry's text
    const chooseKit = n => evaluate(`{ const k = ${q('#kitNum')}; k.value = '${n}'; k.dispatchEvent(new Event('change')); }`);
    const labelsOf = sel => evaluate(`[...${q(sel)}.options].map(o => o.textContent)`);
    const kitLabels = () => labelsOf('#kitNum'), patternLabels = () => labelsOf('#patternNum');
    // the Connect button: busy while it connects and reads the names. connect() presses it, notes what it showed 300 ms later and waits
    // until it has finished (at most 20 s); watchConnect() records every change of its text and classes in window.__connectLog
    const connectBusy = () => evaluate(`${q('#btnConnect')}.getAttribute('aria-busy') === 'true'`);
    const waitConnected = async () => { for (let i = 0; i < 200 && await connectBusy(); i++) await sleep(100); };
    const connect = async () => { await click('#btnConnect'); await sleep(300); const during = { text: await text('#btnConnect'), fill: +await evaluate(`${q('#btnConnect')}.style.getPropertyValue('--fill')`) }; await waitConnected(); return during; };
    const connectLook = () => evaluate(`(() => {
      const b = document.getElementById('btnConnect'), cs = getComputedStyle(b);
      const probe = v => { const e = document.createElement('i'); e.style.color = 'var(' + v + ')'; document.body.appendChild(e); const c = getComputedStyle(e).color; e.remove(); return c; };
      const ink = probe('--accent-ink'), ok = probe('--ok-ink'), dark = probe('--on-accent'), plain = probe('--panel2');
      const look = cs.backgroundImage !== 'none' && cs.color === dark ? 'solid orange'
        : cs.backgroundColor === plain && cs.color === ink && cs.borderTopColor === ink ? 'orange outline'
        : cs.backgroundColor === plain && cs.color === ok && cs.borderTopColor === ok ? 'green outline' : 'other: ' + [cs.color, cs.borderTopColor, cs.backgroundColor, cs.backgroundImage].join(' / ');
      return { text: b.textContent, look, title: b.title };
    })()`);
    // the top bar: where its parts are (CSS px), and how the active tab is drawn
    const headerGeo = () => evaluate(`(() => {
      const R = e => { const r = e.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, w: r.width, h: r.height }; };
      const $ = s => document.querySelector(s), bar = $('header.topbar'), act = $('.tab-btn.active'), other = $('.tab-btn:not(.active)');
      const textTop = b => { const r = document.createRange(); r.selectNodeContents(b); return r.getBoundingClientRect().top; };
      const probe = v => { const e = document.createElement('i'); e.style.color = 'var(' + v + ')'; document.body.appendChild(e); const c = getComputedStyle(e).color; e.remove(); return c; };
      const a = getComputedStyle(act), o = getComputedStyle(other);
      return { bar: R(bar), logo: R($('.logo')), caps: R($('.logo > span')), connect: R($('#btnConnect')), play: R($('#btnPlay')), notesOff: R($('#btnNotesOff')), help: R($('#btnHelp')), theme: R($('#btnTheme')), tabs: [...document.querySelectorAll('.tab-btn')].map(R),
        sub: !!$('header.topbar .sub'), title: $('header.topbar h1').textContent, labelsLevel: Math.abs(textTop(act) - textTop(other)) < 0.01,
        active: { top: a.borderTopWidth + ' ' + (a.borderTopColor === probe('--accent') ? 'accent' : a.borderTopColor), bottom: a.borderBottomColor, bg: a.backgroundColor === probe('--bg') ? 'bg' : a.backgroundColor },
        other: { top: o.borderTopWidth, bottom: o.borderBottomWidth + ' ' + (o.borderBottomColor === probe('--line') ? 'line' : o.borderBottomColor) } };
    })()`);
    const near1 = (a, b) => Math.abs(a - b) < 0.6;
    const pulsed = () => evaluate(`document.getElementById('btnConnect').getAnimations().length > 0`);
    const watchConnect = () => evaluate(`{ const b = document.getElementById('btnConnect'); window.__connectLog = []; new MutationObserver(() => { const e = b.textContent + '|' + b.className; if (window.__connectLog[window.__connectLog.length - 1] !== e) window.__connectLog.push(e); }).observe(b, { childList: true, characterData: true, subtree: true, attributes: true, attributeFilter: ['class'] }); }`);
    const choosePattern = n => evaluate(`{ const k = ${q('#patternNum')}; k.value = '${n}'; k.dispatchEvent(new Event('change')); }`);
    const shot = async name => { const r = await send('Page.captureScreenshot', { format: 'png' }); const f = path.join(os.tmpdir(), 'unodrum-editor-' + name + '.png'); fs.writeFileSync(f, Buffer.from(r.data, 'base64')); return f; };
    const tmpJson = (name, obj) => { const f = path.join(profile, name); fs.writeFileSync(f, typeof obj === 'string' ? obj : JSON.stringify(obj)); tmpFiles.push(f); return f; };
    const setFile = async (sel, file) => { const doc = await send('DOM.getDocument'); const n = (await send('DOM.querySelector', { nodeId: doc.root.nodeId, selector: sel })).nodeId; await send('DOM.setFileInputFiles', { nodeId: n, files: [file] }); await evaluate(`${q(sel)}.dispatchEvent(new Event('change'))`); await sleep(150); };

    // ---------- 1. page structure
    await load();
    check(errors.length === 0, 'page loads without errors ' + (errors.length ? JSON.stringify(errors) : ''));
    const NAMES = ['Tom 1', 'Tom 2', 'Rim', 'Cowbell', 'Ride', 'Cymbal', 'Kick 1', 'Kick 2', 'Snare', 'Closed HH', 'Open HH', 'Clap'];
    check(JSON.stringify(await evaluate(`[...document.querySelectorAll('#sections .section .sec-name')].map(h => h.textContent)`)) === JSON.stringify(NAMES), '12 sections, named and ordered like the pads on the unit');
    const geo = await evaluate(`[...document.querySelectorAll('#sections .section')].map(s => { const r = s.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; })`);
    const geoRow = n => geo.slice(n * 6, n * 6 + 6);
    const near = (a, b) => Math.abs(a - b) < 1.5;
    check(geo.length === 12 && [0, 1].every(n => geoRow(n).every(g => near(g.y, geoRow(n)[0].y) && near(g.h, geoRow(n)[0].h)))
      && geoRow(1)[0].y >= geoRow(0)[0].y + geoRow(0)[0].h && geo.every(g => near(g.w, geo[0].w))
      && geoRow(0).every((g, i) => near(g.x, geoRow(1)[i].x) && (i === 0 || g.x > geoRow(0)[i - 1].x + g.w - 1.5)),
    'the sections are 2 rows of 6 equal columns (top: Tom 1 to Cymbal, bottom: Kick 1 to Clap); none spans two rows or is half width');
    // the pads, each with its level slider beside it: one row of 12, Kick 1 to Clap and then Tom 1 to Cymbal, every element keeping the colour it always had
    const ROW_IDS = ['kick1', 'kick2', 'snare', 'chh', 'ohh', 'clap', 'tom1', 'tom2', 'rim', 'cowbell', 'ride', 'cymbal'];
    const ROW_NAMES = ['Kick 1', 'Kick 2', 'Snare', 'Closed HH', 'Open HH', 'Clap', 'Tom 1', 'Tom 2', 'Rim', 'Cowbell', 'Ride', 'Cymbal'];
    check(JSON.stringify(await evaluate(`[...document.querySelectorAll('#pads .pad-cell')].map(c => c.querySelector('.pad').id + '/' + c.querySelector('.strip').id)`)) === JSON.stringify(ROW_IDS.map(id => 'pad-' + id + '/strip-' + id))
      && JSON.stringify(await evaluate(`[...document.querySelectorAll('#pads .strip input')].map(n => n.getAttribute('aria-label'))`)) === JSON.stringify(ROW_NAMES.map(n => n + ' level'))
      && JSON.stringify(await evaluate(`[...document.querySelectorAll('#pads .pad .pad-name')].map(n => n.textContent)`)) === JSON.stringify(ROW_NAMES),
    '12 pads, each with its level slider in the same cell, in the order Kick 1, Kick 2, Snare, Closed HH, Open HH, Clap, then Tom 1, Tom 2, Rim, Cowbell, Ride, Cymbal');
    check(await evaluate(`!document.getElementById('mixer') && !document.getElementById('btnPanic') && ![...document.querySelectorAll('#tab-drum h3')].some(h => /^(Pads|Mixer)/i.test(h.textContent))`), 'no separate Mixer panel, no Pads title, and no All notes off button there (the header has ✕)');
    const rowGeo = sel => evaluate(`[...document.querySelectorAll(${JSON.stringify(sel)})].map(s => { const r = s.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; })`);
    const inOneRow = g => g.length === 12 && g.every(r => near(r.y, g[0].y) && near(r.w, g[0].w)) && g.every((r, i) => i === 0 || r.x > g[i - 1].x + g[i - 1].w - 1.5);
    const padGeo = await rowGeo('#pads .pad'), stripGeo = await rowGeo('#pads .strip');
    check(inOneRow(padGeo) && inOneRow(stripGeo), 'at 1300 px the 12 pads are in a single row, with their 12 sliders');
    check(padGeo.length === 12 && stripGeo.length === 12 && padGeo.every((g, i) => stripGeo[i].x >= g.x + g.w - 0.5 && stripGeo[i].x - (g.x + g.w) <= 8 && near(stripGeo[i].y, g.y) && stripGeo[i].h <= g.h + 1),
      'each slider stands right beside its pad, no taller than it: ' + JSON.stringify(stripGeo.slice(0, 2)) + ' / ' + JSON.stringify(padGeo.slice(0, 2)));
    check(padGeo.length === 12 && padGeo.every(g => near(g.h, 144)), 'the pads are 144 px high, twice the old 72 px (' + padGeo.map(g => g.h).join(', ') + ')');
    const RAINBOW = { tom1: '#ff6a2b', tom2: '#ff8f3f', rim: '#ffb454', cowbell: '#e8d44d', ride: '#9fd356', cymbal: '#4cc38a', kick1: '#3fb6d3', kick2: '#4f8ef7', snare: '#7c6cf2', chh: '#b061e8', ohh: '#e05bb5', clap: '#f0607a' }; // as assigned before the pads moved: by the element's place in the unit's own order
    const wrongColours = [];
    for (const id of ROW_IDS) for (const prefix of ['pad-', 'strip-', 'sec-']) { const got = await evaluate(`document.getElementById(${JSON.stringify(prefix + id)}).style.getPropertyValue('--c').trim().toLowerCase()`); if (got !== RAINBOW[id]) wrongColours.push(prefix + id + ' is ' + got); }
    check(wrongColours.length === 0, 'every element keeps its colour, the same on its pad, its mixer strip and its Drum section' + (wrongColours.length ? ': ' + wrongColours.join('; ') : ''));
    check(await evaluate(`!document.getElementById('padVel') && !document.getElementById('padVelOut') && document.getElementById('pads').closest('.panel').querySelectorAll('input:not(.strip input), [role=slider]').length === 0`), 'there is no pad velocity slider: besides the level sliders the pads panel holds no slider or other input');
    check(await evaluate(`!${q('#tab-drum')}.hidden && !document.getElementById('tab-perform') && !document.querySelector('.tab-btn[data-tab="perform"]') && ${q('#tab-midi')}.hidden`), 'only the Drum panel is shown at first');
    const look0 = await connectLook();
    check(look0.text === 'Connect' && look0.look === 'orange outline' && /^Not connected\. Press to find the UNO Drum/.test(look0.title) && await evaluate(`!document.getElementById('status') && !document.getElementById('statusText') && !document.querySelector('header.topbar .dot')`),
      'there is no status line: the Connect button shows the connection, and starts as "Connect" with an orange outline (tooltip: not connected): ' + JSON.stringify(look0));
    check(await evaluate(`document.querySelectorAll('.ctl:not(.unknown), .section:not(.unknown), .strip:not(.unknown)').length`) === 0, 'no control claims a value before anything is known (all show "—")');
    check(await evaluate(`[...document.querySelectorAll('.sec-sound')].every(s => s.selectedOptions[0].textContent === '—')`) && JSON.stringify(await soundOptions('kick1')) === '["An","2","3","4","5"]' && JSON.stringify(await soundOptions('rim')) === '["1","2","3","4","5"]',
      'every sound menu starts at "—" and offers 5 sounds: An,2,3,4,5 on the analog elements, 1 to 5 on the others');
    const secLabels = await evaluate(`[...document.querySelectorAll('#sections .ctl')].map(c => (c.dataset.label || (c.querySelector('.name') || {}).textContent || '').replace('?', '').trim())`);
    check(secLabels.length === 30 && !secLabels.includes('Level'), 'the sections hold 30 controls and none of them is Level (levels live in the mixer)');
    check(await evaluate(`${ctl(sec('tom1'), 'Tune')}.title`) === 'Tom 1 Tune (CC 49)' && (await evaluate(`${ctl(sec('chh'), 'Tune')}.title`)).startsWith('Closed HH Tune (CC 40): chart: "4 selections"; with the analog sound the unit shows 1 to 4 and sends 0, 32, 64 and 96'), 'a control\'s tooltip names the element and the CC number');
    check(JSON.stringify(await labels(sec('kick1'))) === JSON.stringify(['Tune', 'Snap', 'Decay', 'FM Tune', 'FM Amount', 'Sweep Time']) && JSON.stringify(await labels(sec('rim'))) === '["Tune","Decay"]' && JSON.stringify(await labels(sec('clap'))) === '["Decay"]',
      'before any sound is known the analog elements already offer their analog controls (greyed, "—"; the analog Clap has only Decay), the others Tune and Decay');

    // ---------- 2. offline: the editor says so instead of failing silently
    await evaluate(`${q('#sec-tom1 .knob')}.focus()`);
    await press1('up');
    check(await evaluate(`${q('#sec-tom1 .knob')}.getAttribute('aria-valuenow')`) === '65', 'keyboard: arrow-up on an unknown knob starts from the middle (64) and gives 65');
    check(await pulsed() && await text('#btnConnect') === 'Connect' && (await sentAll()).length === 0, 'an edit while not connected sends nothing, and the Connect button pulses to say so');

    const kitList0 = await kitLabels();
    check(kitList0.length === 100 && kitList0.every((t, i) => t === String(i + 1)) && await evaluate(`${q('#kitNum')}.value`) === '1' && await evaluate(`${q('#kitNum')}.tagName`) === 'SELECT',
      'there is a Kit list of 1 to 100 (no names yet, kit 1 chosen)');
    // ◀ and ▶ either side of the Kit and Pattern lists (the user's design, 2026-11-24), the same symbols as the rows' shift buttons
    const nudges = await evaluate(`['kitPrev', 'kitNext', 'patternPrev', 'patternNext'].map(id => { const b = document.getElementById(id); return b ? [b.textContent, b.disabled, b.previousElementSibling && b.previousElementSibling.id, b.nextElementSibling && b.nextElementSibling.id].join('|') : id + ' missing'; })`);
    check(JSON.stringify(nudges) === JSON.stringify(['◀︎|false||kitNum', '▶︎|false|kitNum|', '◀︎|false||patternNum', '▶︎|false|patternNum|']),
      '◀ and ▶ sit either side of the Kit and Pattern lists, never off (they wrap round): ' + JSON.stringify(nudges));
    const tabs = await evaluate(`[...document.querySelectorAll('.tabs .tab-btn')].map(b => b.dataset.tab + '=' + b.textContent)`);
    check(JSON.stringify(tabs) === JSON.stringify(['drum=KITS', 'patterns=PATTERNS', 'song=SONG', 'midi=MIDI']), 'four tabs, in capitals: KITS, PATTERNS, SONG, MIDI (the Performance tab is gone): ' + tabs.join(', '));
    const rowOf = tab => evaluate(`[...${q('#tab-' + tab + ' .kitbar')}.children].map(c => c.id || (c.querySelector('select') || {}).id)`);
    const drumRow = await rowOf('drum');
    check(JSON.stringify(drumRow) === JSON.stringify(['kitNum', 'btnStoreKit', 'btnIkSaveKit', 'btnIkLoadKit', 'ikKitFile', 'btnArchiveKits', 'btnRestoreKits', 'restoreKitsFile', 'kitInfo', 'kitTools']) && await evaluate(`!document.querySelector('header.topbar #kitNum') && !!document.querySelector('header.topbar #btnConnect') && !document.getElementById('btnReadKit') && !!document.getElementById('btnReadKit2') && !document.getElementById('btnGetKitNames') && !document.getElementById('btnGetPatternNames')`),
      'the Kit list is on the KITS panel, beside STORE and the line about the kit, with RANDOMISE and RESET at the right (Read the kit again is on the MIDI panel; the names are read on Connect, which stays in the top bar): ' + drumRow.join(', '));
    const patternList0 = await patternLabels(), patRow = await rowOf('patterns');
    check(patternList0.length === 100 && patternList0.every((t, i) => t === String(i + 1)) && await evaluate(`${q('#patternNum')}.value`) === '1' && JSON.stringify(patRow) === JSON.stringify(['patternNum', 'seqCtls', 'btnStore', 'btnIkSavePattern', 'btnIkLoadPattern', 'ikPatternFile', 'btnArchivePatterns', 'btnRestorePatterns', 'restorePatternsFile', 'patternInfo'])
      && await text('#patternInfo') === 'Not read yet: press Connect.' && !(await evaluate("document.getElementById('btnStore').disabled")), 'the PATTERNS panel has a Pattern list of 1 to 100 (no names yet) beside its line, and the STORE button (always enabled): ' + patRow.join(', '));
    check(await text('#btnConnect') === 'Connect' && !await connectBusy() && !await evaluate(`${q('#btnConnect')}.classList.contains('busy')`), 'before it is pressed, the Connect button says Connect and is not busy');
    check(await evaluate(`document.querySelectorAll('.banner').length === 1 && document.querySelector('#tab-midi > .banner:first-child') !== null && /kit and pattern names/.test(document.querySelector('.banner').textContent)`),
      'the preview note is on the MIDI panel only (at its top), and says what has been tried on a real unit, the pattern names included');
    const hg = await headerGeo();
    // the logo is inside the h1: one UNO, read as the title's first word (the accessible name, as a screen reader gets it)
    const h1 = (await send('DOM.querySelector', { nodeId: (await send('DOM.getDocument')).root.nodeId, selector: 'header.topbar h1' })).nodeId;
    const h1Name = ((await send('Accessibility.getPartialAXTree', { nodeId: h1, fetchRelatives: false })).nodes.find(n => n.role && n.role.value === 'heading') || {}).name;
    const version = /class="version">(\d+\.\d+)</.exec(fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8'))[1];
    const titleBits = await evaluate(`(() => { const h = document.querySelector('header.topbar h1'); return { logoIn: !!h.querySelector('.logo'), unos: (document.querySelector('header.topbar').textContent.match(/UNO/g) || []).length, page: document.title }; })()`);
    check(!hg.sub && hg.title.replace(/\s+/g, ' ') === 'UNO Drum Editor ' + version && h1Name && h1Name.value === 'UNO Drum Editor ' + version && titleBits.logoIn && titleBits.unos === 1 && titleBits.page === 'UNO Drum Editor ' + version + ' (unofficial)',
      'the top bar has the title only, without the line of text under it: the logo is its first word (UNO once), then the version; a screen reader hears it as one title: ' + JSON.stringify({ title: hg.title, name: h1Name && h1Name.value, titleBits }));
    check([hg.play, hg.notesOff].every(r => near1(r.h, hg.connect.h) && near1(r.top, hg.connect.top)) && near1(hg.play.w, 2 * hg.play.h) && near1(hg.notesOff.w, hg.notesOff.h)
      && hg.play.right < hg.connect.left && hg.connect.right < hg.notesOff.left && hg.notesOff.right < hg.help.left,
      'the top bar has Play / Stop left of Connect (twice as wide as high) and a square All Notes Off between Connect and Help, all as high as Connect: ' + JSON.stringify({ play: [hg.play.w, hg.play.h], notesOff: [hg.notesOff.w, hg.notesOff.h] }));
    const headBtns = () => evaluate(`(() => { const p = ${q('#btnPlay')}, n = ${q('#btnNotesOff')}; return { play: p.disabled, playText: p.textContent, notesOff: n.disabled, notesText: n.textContent, playTitle: p.title, notesTitle: n.title }; })()`);
    const hb0 = await headBtns();
    check(hb0.play && hb0.notesOff && hb0.playText === '▶\uFE0E' && hb0.notesText === '✕' && /connect to the unit first/.test(hb0.playTitle) && /^All Notes Off: sends CC 123/.test(hb0.notesTitle),
      'before connecting, Play (▶) and All Notes Off (✕) are disabled, and their tooltips say what they do: ' + JSON.stringify(hb0));
    check([hg.logo, hg.connect, hg.help, hg.theme].every(r => near1(r.h, hg.connect.h)) && near1(hg.help.w, hg.help.h) && near1(hg.theme.w, hg.theme.h),
      'the logo, Connect, Help and the theme button are the same height, and Help and the theme button are square: ' + JSON.stringify([hg.logo.h, hg.connect.h, hg.help.w + 'x' + hg.help.h, hg.theme.w + 'x' + hg.theme.h]));
    check(near1(hg.caps.top - hg.logo.top, hg.logo.bottom - hg.caps.bottom), 'the logo\'s capitals are centred top to bottom (' + (hg.caps.top - hg.logo.top).toFixed(2) + ' px above, ' + (hg.logo.bottom - hg.caps.bottom).toFixed(2) + ' px below)');
    check(hg.tabs.every(t => near1(t.top, hg.connect.top) && near1(t.bottom, hg.bar.bottom)) && [hg.logo, hg.help, hg.theme].every(r => near1(r.top, hg.connect.top)),
      'one row at 1400 px: the tops of the tabs are level with the tops of the logo and the buttons, and the tabs reach the bar\'s bottom rule: ' + JSON.stringify({ tabs: hg.tabs.map(t => [t.top, t.bottom]), connect: hg.connect.top, bar: hg.bar.bottom }));
    check(hg.active.top === '2px accent' && hg.active.bottom === 'rgba(0, 0, 0, 0)' && hg.active.bg === 'bg' && hg.other.top === '1px' && hg.other.bottom === '1px line' && hg.labelsLevel,
      'the active tab has a 2 px orange top border, no bottom border and the page colour (--bg), so it joins the page; the others draw the rule with a 1 px bottom border; all labels are level: ' + JSON.stringify({ active: hg.active, other: hg.other }));
    await showTab('patterns');
    check(await evaluate(`!${q('#tab-patterns')}.hidden && ${q('#tab-drum')}.hidden && !document.getElementById('tab-perform') && !document.querySelector('.tab-btn[data-tab="perform"]') && ${q('.tab-btn[data-tab="patterns"]')}.classList.contains('active')`), 'the PATTERNS tab shows its panel and hides the others');
    await showTab('drum');
    // ---------- 3. connect
    await watchConnect();
    await click('#btnConnect');
    await sleep(600);
    const busy3 = { text: await text('#btnConnect'), busy: await connectBusy(), log: await evaluate('window.__connectLog') };
    check(busy3.text === 'Loading 0%' && busy3.busy && JSON.stringify(busy3.log) === JSON.stringify(['Connecting…|connect busy waiting', 'Loading 0%|connect busy']),
      'pressed, the Connect button becomes a progress bar: "Connecting…" (animated) until the unit answers the version query, then "Loading 0%" while the current kit is read, which this mock unit does not answer: ' + JSON.stringify(busy3));
    const req = await evaluate('window.__midiRequests');
    check(req.length === 1 && req[0].sysex === true, 'asks the browser for MIDI access with sysex:true');
    const look3 = await connectLook();
    check(look3.look === 'solid orange', 'while it loads the button is solid orange with dark text: ' + JSON.stringify(look3));
    check(/^Firmware version: 01\.03 ##\.## ##\.## {3}\(raw reply: F0 00 21 1A 02 02 00 12 01 30 31 2E 30 33/.test(await text('#fwLine')), 'the MIDI panel shows the firmware reply unchanged, and in hex: ' + await text('#fwLine'));
    let all = await sentAll();
    check(JSON.stringify(all.filter(m => m.data[0] === 0xF0).map(m => P.hex(m.data))) === '["F0 00 21 1A 02 02 12 F7","F0 00 21 1A 02 02 14 F7"]', 'exactly one version query was sent, although the browser fired three port events, then one request for the current kit (which this mock unit does not answer)');
    check(await evaluate(`${q('#selIn')}.options.length === 1 && ${q('#selOut')}.options.length === 1 && ${q('#selOut')}.selectedOptions[0].text === 'UNO Drum'`), 'the UNO Drum ports are listed and selected');
    mark = (await sentAll()).length;

    // ---------- 4. controls -> bytes
    const tom1Tune = ctl(sec('tom1'), 'Tune');
    await evaluate(`${q('#sec-tom1 .knob')}.focus()`);
    await press1('up'); await sleep(60);
    check(JSON.stringify(hexes(await fresh())) === '["B9 31 42"]', 'Tom 1 Tune, arrow-up: CC 49 = 66 on channel 10');
    await drag(`${tom1Tune}.querySelector('.knob')`, -40); await sleep(150);
    let sends = (await fresh()).filter(m => m.data[1] === 49);
    const shown = +await knobVal(tom1Tune);
    check(shown > 66 && sends.length >= 1 && sends[sends.length - 1].data[2] === shown && sends.every(m => m.data[0] === 0xB9 && m.data[2] <= 127), 'dragging the knob up: ' + sends.length + ' CC 49 messages, the last equals the displayed value (' + shown + ')');
    await sleep(60); await fresh();
    await evaluate(`{ const k = ${q('#sec-tom1 .knob')}; for (let i = 0; i < 10; i++) k.dispatchEvent(new WheelEvent('wheel', { deltaY: -100, cancelable: true })); }`); await sleep(120);
    const burst = (await fresh()).filter(m => m.data[1] === 49);
    check(burst.length === 2 && burst[1].data[2] === burst[0].data[2] + 9 && +await knobVal(tom1Tune) === burst[1].data[2], 'ten changes inside 20 ms: the first goes out at once, then one message with the final value (' + burst.map(m => m.data[2]).join(' then ') + ')');
    const before = +await knobVal(tom1Tune);
    await evaluate(`${q('#sec-tom1 .knob')}.dispatchEvent(new WheelEvent('wheel', { deltaY: -100, cancelable: true }))`); await sleep(60);
    check(+await knobVal(tom1Tune) === before + 1 && JSON.stringify(hexes(await fresh())) === JSON.stringify(['B9 31 ' + (before + 1).toString(16).toUpperCase().padStart(2, '0')]), 'mouse wheel scrolling up adds 1');
    await evaluate(`document.activeElement.blur()`);
    const wheelIgnored = await evaluate(`(() => { const k = ${q('#sec-tom1 .knob')}; const ev = new WheelEvent('wheel', { deltaY: -100, cancelable: true }); k.dispatchEvent(ev); return ev.defaultPrevented; })()`);
    await sleep(60);
    check(wheelIgnored === false && (await fresh()).length === 0, 'scrolling the page over a knob that was not clicked changes nothing (and the page can still scroll)');
    await evaluate(`{ const s = ${q('#strip-tom2 input')}; s.value = '100'; s.dispatchEvent(new Event('input')); }`); await sleep(60);
    check(JSON.stringify(hexes(await fresh())) === '["B9 33 64"]', 'mixer slider of Tom 2: CC 51 = 100');
    await evaluate(`{ const s = ${q('#strip-tom1 input')}; s.value = '77'; s.dispatchEvent(new Event('input')); }`); await sleep(60);
    check(JSON.stringify(hexes(await fresh())) === '["B9 30 4D"]', 'mixer slider of Tom 1: CC 48 = 77 (Level is only in the mixer)');
    await evaluate(`{ const s = ${q('#strip-kick1 input')}; s.value = '90'; s.dispatchEvent(new Event('input')); }`); await sleep(60);
    check(JSON.stringify(hexes(await fresh())) === '["B9 14 5A"]', 'mixer slider of Kick 1, the first strip: CC 20 = 90');

    // sounds and the controls that go with them
    check(await shownSound('kick1') === '—' && await evaluate(`document.querySelectorAll('#sec-kick1 .ctl:not(.unknown)').length`) === 0, 'Kick 1 before its sound is known: the menu shows "—" and none of its controls claims a value');
    await evaluate(`${q('#sec-kick1 .knob')}.dataset.keep = 'yes'`);
    await chooseSound('kick1', 1);
    check(JSON.stringify(hexes(await fresh())) === '["B9 50 01"]', 'Kick 1 menu, An: CC 80 = 1');
    check(await shownSound('kick1') === 'An' && JSON.stringify(await labels(sec('kick1'))) === JSON.stringify(['Tune', 'Snap', 'Decay', 'FM Tune', 'FM Amount', 'Sweep Time']), 'analog Kick 1 shows its 6 controls');
    check(await evaluate(`${q('#sec-kick1 .knob')}.dataset.keep`) === 'yes', 'choosing An, when the analog controls were already shown, leaves the knobs in place (a drag in progress is not interrupted)');
    check(await evaluate(`document.querySelectorAll('#sec-kick1 .badge').length`) === 0, 'documented analog controls carry no "?"');
    await chooseSound('kick1', 3);
    check(JSON.stringify(hexes(await fresh())) === '["B9 50 03"]', 'Kick 1 sound 3: CC 80 = 3');
    check(await shownSound('kick1') === '3' && JSON.stringify(await labels(sec('kick1'))) === '["Tune","Decay"]' && await evaluate(`document.querySelectorAll('#sec-kick1 .badge').length`) === 0, 'a PCM sound shows Tune and Decay, without a "?" (the unit sends them on the same CCs)');
    await chooseSound('chh', 1); await fresh();
    const chTune = ctl(sec('chh'), 'Tune');
    await evaluate(`{ const s = ${chTune}.querySelector('select'); s.selectedIndex = 2; s.dispatchEvent(new Event('change')); }`); await sleep(30);
    check(JSON.stringify(hexes(await fresh())) === '["B9 28 40"]', 'Closed HH Tune menu, 3rd of 4: CC 40 = 64 (the unit sends 0, 32, 64, 96)');
    check(await evaluate(`${chTune}.querySelector('.badge') === null`) && /CC value 64/.test(await evaluate(`${chTune}.querySelector('.val').textContent`)), 'the menu has no "?" (the unit showed its values) and shows the CC value that was sent');
    check(await evaluate(`[...${chTune}.querySelectorAll('option')].map(o => o.textContent).join(',')`) === '1,2,3,4', 'the analog hi-hat Tune offers 1 to 4, as the unit shows them');
    // as on the unit, the Tune carries over from the analog sound to a PCM sound: step 4 (96), then sound 2, and the Tune knob is at 96
    await evaluate(`{ const s = ${chTune}.querySelector('select'); s.selectedIndex = 3; s.dispatchEvent(new Event('change')); }`); await sleep(30);
    check(JSON.stringify(hexes(await fresh())) === '["B9 28 60"]', 'Closed HH Tune 4: CC 40 = 96');
    await chooseSound('chh', 2); await fresh();
    check(await knobVal(ctl(sec('chh'), 'Tune')) === '96', 'switched to PCM sound 2, the Closed HH Tune knob starts at 96, where the analog sound left it (as on the unit)');
    await chooseSound('chh', 1); await fresh();
    await chooseSound('clap', 1); await fresh();
    const clapDecay = ctl(sec('clap'), 'Decay');
    check(await evaluate(`[...${clapDecay}.querySelectorAll('option')].map(o => o.textContent).join(',')`) === '0,1,2,3,4,5,6,7', 'the analog Clap Decay offers 0 to 7, as the unit shows them');
    await evaluate(`{ const s = ${clapDecay}.querySelector('select'); s.selectedIndex = 5; s.dispatchEvent(new Event('change')); }`); await sleep(30);
    check(JSON.stringify(hexes(await fresh())) === '["B9 26 50"]', 'Clap Decay 5: CC 38 = 80 (the unit sends 0, 16, 32 ... 112)');
    await sleep(200); await fromUnit([0xB9, 38, 48]); await sleep(30); // past the editor's echo guard for CC 38
    check(await evaluate(`${clapDecay}.querySelector('select').selectedOptions[0].textContent`) === '3' && JSON.stringify(hexes(await fresh())) === '[]', 'CC 38 = 48 from the unit shows Decay 3, and nothing is sent back');
    await chooseSound('clap', 3); await fresh();
    check(JSON.stringify(await labels(sec('clap'))) === '["Tune","Decay"]', 'a PCM Clap sound has Tune and Decay');
    await evaluate(`${ctl(sec('clap'), 'Tune')}.querySelector('.knob').focus()`); await press1('end'); await sleep(30);
    check(JSON.stringify(hexes(await fresh())) === '["B9 25 7F"]', 'the PCM Clap Tune sends CC 37, as the unit does');
    const clapStrip = `${q('#strip-clap input')}`;
    await evaluate(`{ const sl = ${clapStrip}; sl.value = '90'; sl.dispatchEvent(new Event('input')); }`); await sleep(40);
    check(JSON.stringify(hexes(await fresh())) === '["B9 24 5A"]', 'the Clap mixer strip sends Clap Level on CC 36, as the unit does (the chart says 37)');
    await sleep(200); await fromUnit([0xB9, 36, 75]); await sleep(30); // past the echo guard for CC 36
    check(await evaluate(`${q('#strip-clap .val')}.textContent`) === '75', 'CC 36 from the unit moves the Clap strip');

    // pads. The unit has not told the editor about Pad double velocity yet, so the pads are whole: a click anywhere sends velocity 127.
    check(/not known yet/i.test(await text('#padMode')) && await evaluate(`document.querySelectorAll('.pad.split').length`) === 0
      && await evaluate(`[...document.querySelectorAll('.pad .zone.lo')].every(z => getComputedStyle(z).display === 'none')`),
    'Pad double velocity not known yet: the pads are not split (no dividing line, no lower half) and the status line says so: ' + await text('#padMode'));
    let p = await press(`document.getElementById('pad-kick1')`); await sleep(30);
    const padSent = hexes(await fresh()), padLit = await evaluate(`${q('#pad-kick1 .zone.hi')}.classList.contains('on')`);
    check(JSON.stringify(padSent.filter(h => !h.startsWith('F0'))) === '["99 24 7F"]' && padLit, 'pressing the Kick 1 pad: Note On 36 velocity 127, and the pad lights up: ' + JSON.stringify({ padSent, padLit }));
    await release(p); await sleep(30);
    check(JSON.stringify(hexes((await fresh()).filter(m => m.data[0] !== 0xF0))) === '["89 24 00"]' && !await evaluate(`${q('#pad-kick1 .zone.hi')}.classList.contains('on')`), 'releasing it: Note Off, and the light goes out');
    const wholePad = [];
    for (const frac of [0.04, 0.5, 0.96]) wholePad.push(JSON.stringify(hexes(await tapPad('snare', frac))));
    check(wholePad.every(t => t === '["99 26 7F","89 26 00"]'), 'a click near the top, in the middle and near the bottom of the Snare pad: always Note On 38 velocity 127, then Note Off (' + wholePad.join(' ') + ')');
    p = await press(`document.getElementById('pad-kick1')`); await sleep(30);
    await evaluate(`window.dispatchEvent(new Event('blur'))`); await sleep(30);
    await release(p); await sleep(30);
    check(JSON.stringify(hexes(await fresh())) === '["99 24 7F","89 24 00"]', 'if the window loses focus while a pad is held, its note is released (and mouse-up adds nothing)');

    // performance
    await showTab('patterns');
    p = await press(`${ctl('#grp-performance', 'Stutter')}.querySelector('button')`); await sleep(30);
    const pressedOn = await evaluate(`${ctl('#grp-performance', 'Stutter')}.querySelector('button').getAttribute('aria-pressed')`);
    await release(p); await sleep(30);
    const stutterSent = JSON.stringify(hexes(await fresh()));
    check(stutterSent === '["B9 48 7F","B9 48 00"]' && pressedOn === 'true', 'Stutter is momentary: CC 72 = 127 on press, 0 on release (sent ' + stutterSent + ', aria-pressed while held: ' + pressedOn + ')');
    p = await press(`${ctl('#grp-performance', 'Stutter')}.querySelector('button')`); await sleep(30);
    await evaluate(`window.dispatchEvent(new Event('blur'))`); await sleep(30);
    await release(p); await sleep(30);
    check(JSON.stringify(hexes(await fresh())) === '["B9 48 7F","B9 48 00"]', 'if the window loses focus while Stutter is held, it is switched off (once)');
    p = await press(`${ctl('#grp-performance', 'Roll')}.querySelector('button')`); await release(p); await sleep(30);
    check(JSON.stringify(hexes(await fresh())) === '["B9 4A 7F","B9 4A 00"]', 'a very quick Roll tap still sends both messages (CC 74)');
    check(await evaluate(`${ctl('#grp-performance', 'Roll')}.querySelector('.badge') === null && ${ctl('#grp-performance', 'Stutter')}.querySelector('.badge') === null && document.querySelector('#padVelocity .badge') === null && !${ctl('#grp-pads', 'Pad double velocity')}`),
      'Stutter, Roll and Pad double velocity have no "?" (the unit acted on 127 and 0 for all three), and Pad double velocity is no longer on the Performance panel');
    const typeNames = await evaluate(`[...${ctl('#grp-performance', 'Stutter type')}.querySelectorAll('option')].map(o => o.textContent)`);
    check(typeNames.length === 10 && typeNames[0] === '1: Loop 8' && typeNames[6] === '7: Tune UP' && typeNames[9] === '10: Madness 2', 'the stutter type menu shows the unit\'s numbers with the names of the types ("10: Madness 2"): ' + typeNames.join(', '));
    const rollNames = await evaluate(`[...${ctl('#grp-performance', 'Roll type')}.querySelectorAll('option')].map(o => o.textContent).join(' ')`);
    check(rollNames === '8 3/4 16 32 F1 F2 F3 F4', 'the roll type menu has short names: ' + rollNames);
    const topRow = await evaluate(`[...document.querySelectorAll('#tab-patterns .pat-top > *')].map(e => e.id)`);
    const topVals = await evaluate(`[...document.querySelectorAll('.pat-top .ctl > .val')].filter(v => v.offsetParent !== null).length`);
    check(JSON.stringify(topRow) === '["seqDivisionBox","grp-master","grp-performance"]' && JSON.stringify(await labels('#grp-master')) === '["Output level","Compressor","Drive"]' && (await labels('#grp-performance')).length === 5 && topVals === 0,
      'the Patterns tab\'s top row has Division, the 3 Master knobs and the 5 performance effects, with no CC values under them: ' + JSON.stringify({ topRow, master: await labels('#grp-master'), perf: await labels('#grp-performance'), topVals }));
    await evaluate(`document.getElementById('padVelocitySwitch').click()`); await sleep(20);
    await evaluate(`document.getElementById('padVelocitySwitch').click()`); await sleep(20);
    check(JSON.stringify(hexes(await fresh())) === '["B9 4B 7F","B9 4B 00"]', 'Pad double velocity toggles: CC 75 = 127, then 0');
    // Division, Length and Swing are on the Patterns tab, between the Pattern list and STORE (the user's design, 2026-11-17)
    check(!(await evaluate("document.getElementById('grp-sequencer')")) && JSON.stringify(await evaluate(`[...document.querySelectorAll('#tab-patterns .kitbar > *')].map(e => e.id || e.className)`)) === '["slot-pick","seqCtls","btnStore","btnIkSavePattern","btnIkLoadPattern","ikPatternFile","btnArchivePatterns","btnRestorePatterns","restorePatternsFile","patternInfo"]',
      'the Sequencer controls are no longer on the Performance tab; on the Patterns tab they sit between the Pattern list and STORE');
    const divBtns = () => evaluate(`[...document.querySelectorAll('#seqDivision button')].map(b => b.textContent + (b.getAttribute('aria-pressed') === 'true' ? '*' : '')).join(' ')`);
    await evaluate(`document.querySelector('#seqDivision button[data-index="1"]').click()`); await sleep(20);
    check(JSON.stringify(hexes(await fresh())) === '["B9 0C 01"]' && await divBtns() === '3/4 4/4 6/8* 4/8', 'Division is 4 buttons, 3/4 4/4 6/8 4/8; 6/8 sends CC 12 = 1 (the unit' + "'" + 's 6 8) and is the only one lit');
    const divSent = [];
    for (const i of [0, 2, 3]) { await evaluate(`document.querySelector('#seqDivision button[data-index="${i}"]').click()`); await sleep(20); divSent.push(hexes(await fresh())[0] + '|' + await divBtns()); }
    check(JSON.stringify(divSent) === JSON.stringify(['B9 0C 00|3/4* 4/4 6/8 4/8', 'B9 0C 02|3/4 4/4* 6/8 4/8', 'B9 0C 03|3/4 4/4 6/8 4/8*']), '3/4, 4/4 and 4/8 send CC 12 = 0, 2 and 3, one lit at a time: ' + JSON.stringify(divSent));
    await sleep(200); await fromUnit([0xB9, 12, 1]); await sleep(30);
    check(await divBtns() === '3/4 4/4 6/8* 4/8' && (await fresh()).length === 0, 'the unit sending CC 12 = 1 lights 6/8');
    const swingIn = "document.querySelector('#seqSwing input')";
    check(await evaluate(`${swingIn}.min + '-' + ${swingIn}.max`) === '50-70' && await text('#seqSwing .swing-val') === '—', 'Swing is a slider of 50-70, with no value on its handle until one is known');
    for (const v of [50, 70]) { await evaluate(`{ const s = ${swingIn}; s.value = ${v}; s.dispatchEvent(new Event('input')); }`); await sleep(40); }
    check(JSON.stringify(hexes(await fresh())) === '["B9 09 32","B9 09 46"]' && await text('#seqSwing .swing-val') === '70', 'the Swing slider sends 50 and 70, and shows the value on its handle');
    await evaluate(`{ const s = ${ctl('#grp-performance', 'Roll type')}.querySelector('select'); s.selectedIndex = 4; s.dispatchEvent(new Event('change')); }`); await sleep(20);
    check(JSON.stringify(hexes(await fresh())) === '["B9 49 04"]', 'Roll type F1: CC 73 = 4');
    const unofficial0 = await evaluate('window.__unofficial'); await evaluate('window.__unofficial = true'); // the mock answers 22 00 11
    await evaluate(`{ const s = ${ctl('#grp-performance', 'Stutter type')}.querySelector('select'); s.selectedIndex = 9; s.dispatchEvent(new Event('change')); }`); await sleep(120);
    check(JSON.stringify(hexes(await fresh())) === JSON.stringify(['B9 46 09', 'F0 00 21 1A 02 02 22 00 11 F7', 'F0 00 21 1A 02 02 22 00 12 F7']), 'Stutter type 10: CC 70 = 9, then the Stutter amount is read back (22 00 11), as the unit does not send it, and setup parameter 12 for the monitor');
    const amountKnob = `${ctl('#grp-performance', 'Stutter amount')}.querySelector('.knob')`;
    const amountRange = () => evaluate(`${amountKnob}.getAttribute('aria-valuemin') + '-' + ${amountKnob}.getAttribute('aria-valuemax')`);
    check(await amountRange() === '50-100' && await knobVal(ctl('#grp-performance', 'Stutter amount')) === '50', 'with stutter type 10, Stutter amount runs 50-100, as on the unit, and shows the amount the unit has for types 9 and 10 (50)');
    await evaluate(`${amountKnob}.focus()`); await press1('end'); await sleep(30); await press1('home'); await sleep(30);
    check(JSON.stringify(hexes(await fresh())) === '["B9 47 64","B9 47 32"]', 'End/Home on Stutter amount send 100 and 50');
    await evaluate(`{ const s = ${ctl('#grp-performance', 'Stutter type')}.querySelector('select'); s.selectedIndex = 0; s.dispatchEvent(new Event('change')); }`); await sleep(120);
    const amountCtl = ctl('#grp-performance', 'Stutter amount');
    check(JSON.stringify(hexes(await fresh())) === JSON.stringify(['B9 46 00', 'F0 00 21 1A 02 02 22 00 11 F7', 'F0 00 21 1A 02 02 22 00 12 F7']) && await amountRange() === '1-12' && !(await evaluate(`${amountCtl}.classList.contains('stale')`)) && await knobVal(amountCtl) === '7',
      'stutter type 1: CC 70 = 0, the amount runs 1-12, and the amount read back is the one the unit kept for types 1 to 8 (7), not the 50 set for type 10');
    await evaluate(`${amountKnob}.focus()`); await press1('end'); await sleep(30);
    check(JSON.stringify(hexes(await fresh())) === '["B9 47 0C"]' && !(await evaluate(`${amountCtl}.classList.contains('stale')`)), 'End then sends 12');
    await evaluate('window.__unofficial = true'); await sleep(200); await fromUnit([0xB9, 70, 9]); await sleep(120);
    check(JSON.stringify(hexes(await fresh())) === JSON.stringify(['F0 00 21 1A 02 02 22 00 11 F7', 'F0 00 21 1A 02 02 22 00 12 F7']) && await knobVal(ctl('#grp-performance', 'Stutter amount')) === '50', 'the unit changing the stutter type (CC 70 = 9) makes the editor read both amounts (22 00 11 and 22 00 12), and the knob shows the one for types 9 and 10 (setup parameter 12: 50)');
    await evaluate(`window.__unofficial = ${unofficial0}`);
    check(await amountRange() === '50-100' && /random velocity, decay and tune/.test(await evaluate(`${amountCtl}.title`)), 'the unit choosing stutter type 10 (CC 70 = 9) moves the range to 50-100, and the tooltip says what the amount does with it');
    check(!(await evaluate(`document.getElementById('grp-pads') || document.getElementById('tab-perform')`)), 'there is no Performance tab and no Pads group any more (the Metronome and Pad note length are with the unit settings)');
    const lenSel = "document.querySelector('#seqLength select')";
    const lenOpts = await evaluate(`[...${lenSel}.options].map(o => o.textContent + '=' + o.value)`);
    check(lenOpts.length === 64 && lenOpts[0] === '1=0' && lenOpts[63] === '64=63', 'Length is a list of 1 to 64 steps, sent as CC 13 = 0 to 63');
    for (const v of ['63', '0']) { await evaluate(`{ const s = ${lenSel}; s.value = '${v}'; s.dispatchEvent(new Event('change')); }`); await sleep(20); }
    check(JSON.stringify(hexes(await fresh())) === '["B9 0D 3F","B9 0D 00"]', 'choosing 64 and 1 sends CC 13 = 63 and 0');
    await sleep(200); await fromUnit([0xB9, 13, 15]); await sleep(30);
    check(await evaluate(`${lenSel}.selectedOptions[0].textContent`) === '16', 'the unit sending CC 13 = 15 shows 16 steps');
    await evaluate(`${ctl('#grp-master', 'Drive')}.querySelector('.knob').focus()`); await press1('up'); await sleep(30);
    check(JSON.stringify(hexes(await fresh())) === '["B9 12 41"]', 'Drive: CC 18');
    await evaluate(`${ctl('#grp-master', 'Output level')}.querySelector('.knob').focus()`); await press1('down'); await sleep(30);
    check(JSON.stringify(hexes(await fresh())) === '["B9 07 31"]', 'Output level: CC 7 (it runs 0-100 on the unit; arrow-down from the middle: 49)');
    await showTab('drum');

    // Pad double velocity: the switch above the pads (CC 75) decides how the pads play. Off: velocity 127 anywhere. On: the upper half sends 127 and the
    // lower half 80, the two values a real unit sent for its Snare pad (99 26 7F and 99 26 50). The switch was turned on and off just above, so the editor knows it is off.
    const UP = '["99 26 7F","89 26 00"]', LOW = '["99 26 50","89 26 00"]';
    const padDouble = () => `document.getElementById('padVelocitySwitch')`;
    check(/^Off:/.test(await text('#padMode')) && !/last known/.test(await text('#padMode')) && await evaluate(`document.querySelectorAll('.pad.split').length`) === 0, 'Pad double velocity off: the status line says so and the pads are whole: ' + await text('#padMode'));
    const offTaps = [];
    for (const frac of [0.04, 0.5, 0.96]) offTaps.push(JSON.stringify(hexes(await tapPad('snare', frac))));
    check(offTaps.every(t => t === UP), 'off: a click at the top, in the middle and at the bottom of the Snare pad always sends Note On 38 velocity 127, then Note Off (' + offTaps.join(' ') + ')');
    check(JSON.stringify(hexes(await padSpace('snare', true))) === UP, 'off: Shift+Space on a pad still sends velocity 127 (there is no lower half)');
    await showTab('patterns');
    await evaluate(`${padDouble()}.click()`); await sleep(30);
    check(JSON.stringify(hexes(await fresh())) === '["B9 4B 7F"]', 'switching Pad double velocity on sends CC 75 = 127');
    await showTab('drum');
    const halves = await evaluate(`[...document.querySelectorAll('.pad')].map(b => { const r = b.getBoundingClientRect(), hi = b.querySelector('.zone.hi'), lo = b.querySelector('.zone.lo'), h = hi.getBoundingClientRect(), l = lo.getBoundingClientRect(); return { split: b.classList.contains('split'), hiH: h.height, loH: l.height, gap: l.top - (h.top + h.height), line: getComputedStyle(lo).borderTopWidth, h: r.height, vel: [...b.querySelectorAll('.vel')].map(v => v.textContent) }; })`);
    check(halves.length === 12 && halves.every(s => s.split && s.line === '1px' && Math.abs(s.gap) < 1.5 && Math.abs(s.hiH - s.loH) <= 1.5 && s.hiH > 50), 'on: every pad is split by a thin (1 px) line into an upper and a lower half of equal height');
    check(halves.length === 12 && halves.every(s => near(s.h, 144) && JSON.stringify(s.vel) === '["vel 127","vel 80"]'), 'on: the pads are still 144 px high, and the halves are labelled "vel 127" (upper) and "vel 80" (lower)');
    check(/^On:/.test(await text('#padMode')) && /upper half/.test(await text('#padMode')) && /127/.test(await text('#padMode')) && /80/.test(await text('#padMode')), 'on: the status line explains the two halves: ' + await text('#padMode'));
    const onTaps = {};
    for (const [where, frac] of [['top', 0.04], ['above the line', 0.4], ['below the line', 0.6], ['bottom', 0.96]]) onTaps[where] = JSON.stringify(hexes(await tapPad('snare', frac)));
    check(onTaps.top === UP && onTaps['above the line'] === UP, 'on: a click on the upper half of the Snare pad sends Note On 38 velocity 127, then Note Off (' + onTaps.top + ' ' + onTaps['above the line'] + ')');
    check(onTaps['below the line'] === LOW && onTaps.bottom === LOW, 'on: a click on the lower half sends Note On 38 velocity 80, then Note Off (' + onTaps['below the line'] + ' ' + onTaps.bottom + ')');
    const line = await lineOnPad('snare');
    const justAbove = JSON.stringify(hexes(await tapAt({ x: line.x, y: line.y - 1 }))), justBelow = JSON.stringify(hexes(await tapAt({ x: line.x, y: line.y + 1 })));
    check(justAbove === UP && justBelow === LOW, 'on: the dividing line is the boundary: 1 px above it sends velocity 127, 1 px below it velocity 80 (' + justAbove + ' ' + justBelow + ')');
    const zonesOn = id => evaluate(`[...document.querySelectorAll('#pad-${id} .zone')].map(z => z.classList.contains('on'))`);
    const lowPt = await pointOnPad('kick1', 0.85);
    await mouse('mousePressed', lowPt.x, lowPt.y, 1); await sleep(30);
    const litLower = await zonesOn('kick1');
    await mouse('mouseReleased', lowPt.x, lowPt.y, 0); await sleep(30);
    const sentLower = JSON.stringify(hexes(await fresh()));
    check(JSON.stringify(litLower) === '[false,true]' && sentLower === '["99 24 50","89 24 00"]' && JSON.stringify(await zonesOn('kick1')) === '[false,false]', 'on: pressing the lower half of the Kick 1 pad lights only that half and sends note 36 at velocity 80; letting go switches the light off');
    const upPt = await pointOnPad('kick1', 0.15);
    await mouse('mousePressed', upPt.x, upPt.y, 1); await sleep(30);
    const litUpper = await zonesOn('kick1');
    await mouse('mouseReleased', upPt.x, upPt.y, 0); await sleep(30);
    const sentUpper = JSON.stringify(hexes(await fresh()));
    check(JSON.stringify(litUpper) === '[true,false]' && sentUpper === '["99 24 7F","89 24 00"]' && JSON.stringify(await zonesOn('kick1')) === '[false,false]', 'on: pressing the upper half lights only the upper half and sends note 36 at velocity 127');
    check(JSON.stringify(hexes(await padSpace('snare', false))) === UP, 'on: Space on a focused pad plays its upper half (velocity 127)');
    check(JSON.stringify(hexes(await padSpace('snare', true))) === LOW, 'on: Shift+Space plays its lower half (velocity 80)');
    await showTab('patterns');
    await evaluate(`${padDouble()}.click()`); await sleep(30);
    check(JSON.stringify(hexes(await fresh())) === '["B9 4B 00"]', 'switching Pad double velocity off again sends CC 75 = 0');
    await showTab('drum');
    const bottomOff = JSON.stringify(hexes(await tapPad('snare', 0.96)));
    check(await evaluate(`document.querySelectorAll('.pad.split').length`) === 0 && /^Off:/.test(await text('#padMode')) && bottomOff === UP, 'off again: the pads are whole, and even the bottom of a pad sends velocity 127 (' + bottomOff + ')');
    // the unit changes the setting itself, and reports pad hits: the pads follow
    await sleep(200); // past the editor's echo guard for CC 75
    await fromUnit([0xB9, 75, 127]);
    check(await evaluate(`document.querySelectorAll('.pad.split').length`) === 12 && await evaluate(`${padDouble()}.getAttribute('aria-checked')`) === 'true' && await evaluate(`${padDouble()}.dataset.state`) === 'on' && (await fresh()).length === 0, 'CC 75 = 127 from the unit splits the pads and turns the switch above them on; nothing is sent back');
    // a reported hit fills the pad from the bottom to its velocity: the share of the pad's height that is lit, or 0 when not lit
    const zonesHit = (id, hit) => evaluate(`(() => { window.__fromUnit(${JSON.stringify(hit)}); const p = document.querySelector('#pad-${id}'), f = p.querySelector('.flash'), r = f.getBoundingClientRect(), pr = p.getBoundingClientRect();
      return f.classList.contains('hit') && getComputedStyle(f).opacity === '1' && Math.abs(r.bottom - (pr.bottom - 2)) <= 1 ? Math.round(r.height / (pr.height - 4) * 100) : 0; })()`);
    const hitLow = await zonesHit('snare', [0x99, 38, 80]);
    await sleep(250);
    const hitHigh = await zonesHit('snare', [0x99, 38, 127]);
    await sleep(250);
    check(hitLow === Math.round(80 / 127 * 100) && hitHigh === 100, 'on: a hit reported by the unit fills the pad from the bottom to its velocity (80: ' + hitLow + '%, 127: ' + hitHigh + '%)');
    await fromUnit([0xB9, 75, 0]);
    const hitWhole = await zonesHit('snare', [0x99, 38, 80]);
    await sleep(250);
    check(await evaluate(`document.querySelectorAll('.pad.split').length`) === 0 && hitWhole === Math.round(80 / 127 * 100), 'off: CC 75 = 0 from the unit makes the pads whole again, and a reported hit still fills the pad to its velocity (80: ' + hitWhole + '%)');
    await fresh();

    // choosing from the Kit list selects that kit with 33 kk, as IK's editor does (this mock unit does not answer it)
    await chooseKit(5); await sleep(30);
    check(JSON.stringify(hexes(await fresh())) === '["F0 00 21 1A 02 02 33 05 F7"]', 'kit 5 -> 33 05');
    await chooseKit(6); await sleep(30);
    check(JSON.stringify(hexes(await fresh())) === '["F0 00 21 1A 02 02 33 06 F7"]' && await evaluate(`${q('#kitNum')}.value`) === '6', 'kit 6 -> 33 06');
    await chooseKit(100); await sleep(30);
    check(JSON.stringify(hexes(await fresh())) === '["F0 00 21 1A 02 02 33 64 F7"]' && await evaluate(`${q('#kitNum')}.value`) === '100', 'kit 100, the last -> 33 64');
    await chooseKit(1); await sleep(30);
    check(JSON.stringify(hexes(await fresh())) === '["F0 00 21 1A 02 02 33 01 F7"]' && await evaluate(`${q('#kitNum')}.value`) === '1', 'kit 1, the first -> 33 01 (numbered as on the unit, not from 0 like a Program Change)');
    const current = await evaluate(`[...document.querySelectorAll('.ctl:not(.unknown):not(.stale), .strip:not(.unknown):not(.stale), .section:not(.unknown):not(.stale)')].map(c => c.dataset.label || (c.querySelector('.name') || c).textContent.trim())`);
    check(current.every(t => ['Division', 'Stutter type', 'Stutter amount', 'Roll type'].includes(t)) && await evaluate(`document.querySelectorAll('.ctl.stale').length`) > 0, 'after a kit recall nothing claims to be current but the global settings (Division and the effects\' types and amount), which are not in a kit: known values turn "stale": ' + JSON.stringify(current));
    check(await evaluate(`${q('#sec-kick1')}.classList.contains('stale')`) && /Last known: 3/.test(await evaluate(`${q('#sec-kick1 .sec-sound')}.title`)) && await shownSound('kick1') === '3', 'the sound menus are marked as last known too, and still show what was last set');
    check(/^Off:/.test(await text('#padMode')) && /last known/.test(await text('#padMode')) && await evaluate(`document.querySelectorAll('.pad.split').length`) === 0, 'after a kit recall the pad status calls its Pad double velocity reading the last known one: ' + await text('#padMode'));

    // ---------- 5. bytes -> UI (the unit speaks)
    await sleep(200);
    check(/^Could not read the kit: No reply from the UNO Drum\./.test(await text('#kitInfo')), 'a unit that does not answer the kit request: the Drum panel says so, and the kit changes above did not ask again: ' + await text('#kitInfo'));
    await sleep(1400);
    check(await text('#kitInfo') === 'Could not select kit 1: No reply from the UNO Drum.' && await evaluate(`${q('#kitNum')}.value`) === '1' && (await fresh()).length === 0,
      'a unit that does not answer 33: the Drum panel says so for the last kit chosen (the earlier ones were overtaken), and nothing is sent again: ' + await text('#kitInfo'));
    const silent = { names: (await sentAll()).filter(m => m.data[0] === 0xF0 && m.data[6] === 0x29).length, info: await text('#patternInfo'), same: JSON.stringify(await kitLabels()) === JSON.stringify(kitList0) && JSON.stringify(await patternLabels()) === JSON.stringify(patternList0), button: await text('#btnConnect'), busy: await connectBusy(), log: (await evaluate('window.__connectLog')).slice(-1)[0], look: await connectLook() };
    check(silent.names === 0 && silent.info === 'Names not read: the unit did not answer the request for the current kit (see the Kits panel), so the editor did not ask it for names. Press Connect to try again.' && silent.same && silent.button === 'Connected' && !silent.busy && silent.log === 'Connected|connect connected' && silent.look.look === 'green outline' && /^Connected: UNO Drum, firmware 01\.03 ##\.## ##\.## \(the raw reply is on the MIDI panel\)\. Press to read/.test(silent.look.title),
      'a unit that does not answer the request for the current kit is not asked for names: no name request went out, the PATTERNS panel says why, both lists are plain numbers; the unit did answer the version query, so the button says "Connected" with a green outline (the firmware is in its tooltip): ' + JSON.stringify(silent));
    await choosePattern(12); await sleep(1700);
    check(JSON.stringify(hexes(await fresh())) === '["F0 00 21 1A 02 02 35 00 0C F7"]' && await text('#patternInfo') === 'Could not select pattern 12: No reply from the UNO Drum.' && await evaluate(`${q('#patternNum')}.value`) === '12',
      'choosing a pattern on a unit that does not answer: 35 00 0C goes out once, and the PATTERNS panel says there was no reply: ' + await text('#patternInfo'));
    await fromUnit([0xB9, 49, 100]);
    check(await knobVal(tom1Tune) === '100' && !await evaluate(`${tom1Tune}.classList.contains('stale')`), 'CC 49 = 100 from the unit moves the Tom 1 Tune knob and clears "stale"');
    await fromUnit([0xB9, 48, 100]);
    check(await evaluate(`${q('#strip-tom1 .val')}.textContent`) === '100' && !await evaluate(`${q('#strip-tom1')}.classList.contains('stale')`), 'CC 48 = 100 from the unit moves the Tom 1 mixer strip (its Level) and clears "stale"');
    check((await fresh()).length === 0, 'the editor does not echo what the unit sent');
    await evaluate(`${q('#sec-tom1 .knob')}.dataset.keep = 'yes'`);
    await fromUnit([0xB9, 87, 2]);
    check(await shownSound('tom1') === '2' && !await evaluate(`${q('#sec-tom1')}.classList.contains('unknown') || ${q('#sec-tom1')}.classList.contains('stale')`), 'CC 87 = 2 selects sound 2 of Tom 1 in its menu');
    await fromUnit([0xB9, 87, 2]);
    check(await evaluate(`${q('#sec-tom1 .knob')}.dataset.keep`) === 'yes' && await knobVal(tom1Tune) === '100', 'the unit repeating a sound leaves the section\'s knobs alone');
    await fromUnit([0xB9, 86, 9]);
    check(await shownSound('rim') === '9' && JSON.stringify(await soundOptions('rim')) === '["1","2","3","4","5","9"]', 'a sound number beyond the assumed 5 (9, from a bigger sound bank) is shown as it is, not hidden');
    await fromUnit([0xB9, 86, 4]);
    check(await shownSound('rim') === '4' && JSON.stringify(await soundOptions('rim')) === '["1","2","3","4","5"]', '... and the extra entry goes away when the unit reports a normal sound again');
    await fromUnit([0xB0, 49, 5]);
    check(await knobVal(tom1Tune) === '100', 'a CC on another channel (1) is ignored');
    await fromUnit([0xB9, 5, 7]);
    await fromUnit([0xB9, 48, 20]);
    await fromUnit([0xB9, 123, 0]);
    await sleep(450);
    const mon = await text('#monitor');
    check(/←\s+B9 30 64\s+CC 48 = 100\s+\(Tom 1 Level\)/.test(mon) && /CC 5 = 7\s+\(not in the chart\)/.test(mon) && /→\s+B9 50 01\s+CC 80 = 1\s+\(Kick 1 sound\)/.test(mon), 'monitor lists what was received and sent, with names, unknown CCs flagged');
    const row48 = await evaluate(`[...[...${q('#obsBody')}.rows].find(r => r.dataset.cc === '48').children].map(td => td.textContent)`);
    check(JSON.stringify(row48) === JSON.stringify(['48', 'Tom 1 Level', '2', '20', '100', '20 100']), 'what-the-unit-has-sent table: CC 48 seen twice, lowest 20, highest 100, values 20 100 (row: ' + JSON.stringify(row48) + ')');
    const seenRows = await evaluate(`[...${q('#obsBody')}.rows].filter(r => r.classList.contains('seen')).map(r => r.dataset.cc)`);
    check(JSON.stringify(seenRows) === '["12","13","36","38","48","49","70","75","86","87"]' && await evaluate(`![...${q('#obsBody')}.rows].some(r => r.dataset.cc === '5' || r.dataset.cc === '123')`), 'only CCs the editor knows are tallied (12 from the Division check, 13 from the Pattern length check, 36 and 38 from the Clap checks, 70 from the stutter check, 48, 49, 75, 86 and 87 seen; CC 5 and CC 123 have no row): ' + JSON.stringify(seenRows));
    const row75 = await evaluate(`[...[...${q('#obsBody')}.rows].find(r => r.dataset.cc === '75').children].map(td => td.textContent)`);
    check(row75[0] === '75' && row75[1].startsWith(P.paramFor(75).label) && JSON.stringify(row75.slice(2)) === JSON.stringify(['2', '0', '127', '0 127']), 'the tally has the two Pad double velocity reports (0 and 127) the unit sent above (row: ' + JSON.stringify(row75) + ')');
    check(JSON.parse(await evaluate(`localStorage.getItem('uno-editor-observed')`))['48'].n === 2, 'the tally is kept in this browser');
    await fromUnit([0xF8]);
    check(!/Clock/.test(await text('#monitor')), 'clock ticks are not listed by default');
    check(await evaluate(`(() => { window.__fromUnit([0x99, 36, 100]); return ${q('#pad-kick1 .flash')}.classList.contains('hit'); })()`), 'a pad hit reported by the unit lights up the pad (Kick 1, note 36)');
    // it stays lit for 50 ms, as the unit's LEDs seem to, whatever the tempo: with no clock, and with the unit's clock at 125 BPM
    const litFor = () => evaluate(`(async () => { window.__fromUnit([0x99, 36, 100]); const f = document.querySelector('#pad-kick1 .flash'), t0 = performance.now();
      while (f.classList.contains('hit') && performance.now() - t0 < 1000) await new Promise(r => setTimeout(r, 5)); return Math.round(performance.now() - t0); })()`);
    await sleep(200); const noClock = await litFor();
    await evaluate(`window.__clk = setInterval(() => window.__fromUnit([0xF8]), 20)`); await sleep(700);
    const withClock = await litFor(); await evaluate('clearInterval(window.__clk)');
    check(noClock >= 45 && noClock <= 100 && withClock >= 45 && withClock <= 100, 'a reported hit stays lit for about 50 ms, with or without a clock running (the unit clock at 125 BPM): ' + JSON.stringify({ noClock, withClock }));
    await fromUnit([0xC9, 6]);
    check(await evaluate(`${q('#kitNum')}.value`) === '7' && await evaluate(`${tom1Tune}.classList.contains('stale')`), 'Program Change from the unit: kit number follows and values turn stale');
    await fromUnit([0xB9, 49, 90]); await fresh();
    const noticeInfo = await evaluate(`(() => { window.__fromUnit([0xF0, 0x00, 0x21, 0x1A, 0x02, 0x02, 0x32, 0x09, 0x09, 0xF7]); return document.getElementById('kitInfo').textContent; })()`);
    await sleep(100);
    const noticeState = { value: await evaluate(`${q('#kitNum')}.value`), stale: await evaluate(`${tom1Tune}.classList.contains('stale')`), info: noticeInfo, sent: hexes(await fresh()) };
    check(noticeState.value === '9' && noticeState.stale && /^The unit is on kit 9 \(it said so at \d\d:\d\d:\d\d\)\.$/.test(noticeState.info) && JSON.stringify(noticeState.sent) === '["F0 00 21 1A 02 02 14 F7"]',
      'a kit notice from the unit (32 09 09): the Kit list moves to 9, the values turn stale, the Drum panel says so, and, since a unit that sends it knows the kit requests, the editor tries reading again although it failed before: ' + JSON.stringify(noticeState));
    await sleep(1600);
    check(/^Could not read the kit: No reply from the UNO Drum\./.test(await text('#kitInfo')) && (await fresh()).length === 0, 'this unit still does not answer: the Drum panel says so, and the editor does not keep asking: ' + await text('#kitInfo'));
    await fromUnit([0xF0, 0x00, 0x21, 0x1A, 0x02, 0x02, 0x32, 0x0A, 0x0B, 0xF7]); await sleep(50);
    check(await evaluate(`${q('#kitNum')}.value`) === '9' && (await fresh()).length === 0, 'a kit notice with two different numbers (32 0A 0B, not seen on a unit) leaves the Kit list alone');

    // ---------- 6. unit settings by SysEx
    await showTab('midi');
    await fresh();
    check(await evaluate(`(() => { const b = ${q('#monitor')}; return b.scrollHeight > b.clientHeight && b.scrollTop + b.clientHeight >= b.scrollHeight - 8; })()`), 'the monitor shows the newest messages when its panel is opened after a lot of traffic');
    // each setting is a switch: one press sends Enter Setup Mode, the opposite of what the unit reported (ON when not known), then
    // reads it back (22 00 pp). This mock unit does not answer IK's requests here, so Connect could not read them.
    const sw = label => `[...document.querySelectorAll('#settings .setting')].find(r => r.querySelector('.lab').textContent === ${JSON.stringify(label)})`;
    const swState = label => evaluate(`(() => { const r = ${sw(label)}, b = r.querySelector('.toggle, select, input'); return { state: b.dataset.state, checked: b.getAttribute('aria-checked'), role: b.getAttribute('role'), text: r.querySelector('.state').textContent, busy: b.classList.contains('busy'), value: b.value }; })()`);
    const chooseSetting = async (label, v) => { await evaluate(`{ const m = ${sw(label)}.querySelector('select'); m.value = '${v}'; m.dispatchEvent(new Event('change')); }`); for (let i = 0; i < 150; i++) { await sleep(20); if (!(await swState(label)).busy) break; } };
    const confirms0 = (await evaluate('window.__confirms')).length;
    const setTempo = async v => { await evaluate(`{ const i = ${sw('Tempo')}.querySelector('input'); i.value = '${v}'; i.dispatchEvent(new Event('change')); }`); for (let i = 0; i < 150; i++) { await sleep(20); if (!(await swState('Tempo')).busy) break; } };
    const flip = async label => { await evaluate(`${sw(label)}.querySelector('.toggle').click()`); for (let i = 0; i < 150; i++) { await sleep(20); if (!(await swState(label)).busy) break; } };
    const SX = 'F0 00 21 1A 02 02 ';
    const unread = await Promise.all(P.SETTINGS.filter(st => !st.options && !st.range && !st.panel).map(st => swState(st.label))), syncUnread = await swState('Sync mode');
    check(syncUnread.state === 'unknown' && syncUnread.value === '' && unread.every(u => u.state === 'unknown' && u.checked === 'false' && u.role === 'switch' && u.text === '–') && (await swState('Tempo')).value === '' && (await swState('Tempo')).text === '–' && /^Not read: the unit did not answer the request for the current kit/.test(await text('#settingsInfo')),
      'four switches (role switch) and the Sync mode menu, shown as not known when the unit did not answer at Connect, and the line under them says why: ' + await text('#settingsInfo'));
    await flip('Program Change receive');
    const prc1 = { sent: hexes(await fresh()), sw: await swState('Program Change receive'), info: await text('#settingsInfo') };
    check(JSON.stringify(prc1.sent) === JSON.stringify([SX + '11 01 7F F7', SX + '21 00 06 01 F7', SX + '22 00 06 F7']) && prc1.sw.state === 'on' && prc1.sw.checked === 'true' && prc1.sw.text === 'ON (sent)'
      && /^Program Change receive ON sent and acknowledged; the unit did not report it back \(No reply from the UNO Drum\)/.test(prc1.info),
      'not known, a press sends ON at once: Enter Setup Mode, 21 00 06 01 (both acknowledged), and the read-back 22 00 06, which is not answered here, so the switch shows what was sent: ' + JSON.stringify(prc1));
    await evaluate(`window.__unofficial = true`); // from here the unit reports the settings
    await flip('Program Change receive');
    const prc0 = { sent: hexes(await fresh()), sw: await swState('Program Change receive'), info: await text('#settingsInfo'), unit: await evaluate('window.__settings[6]') };
    check(JSON.stringify(prc0.sent) === JSON.stringify([SX + '11 01 7F F7', SX + '21 00 06 00 F7', SX + '22 00 06 F7']) && prc0.sw.state === 'off' && prc0.sw.checked === 'false' && prc0.sw.text === 'OFF' && prc0.unit === 0
      && /^Program Change receive is OFF: the unit acknowledged it and reported it back at \d\d:\d\d:\d\d\.$/.test(prc0.info),
      'pressed again, it sends only the change (21 00 06 00), and the switch shows what the unit reports back: ' + JSON.stringify(prc0));
    await sleep(150); // the monitor redraws every 80 ms
    check(/22 00 06 F7\s+SysEx .*asks for the Program Change receive setting\)/.test(await text('#monitor')) && /00 22 00 06 00 F7\s+SysEx .*reply: Program Change receive OFF\)/.test(await text('#monitor')) && /00 21 F7\s+SysEx .*reply: setting acknowledged\)/.test(await text('#monitor')),
      'the monitor names the read-back, its reply and the acknowledgement');
    for (const [label, tail, after] of [['Program Change send', '21 00 08 01', 'ON'], ['MIDI Soft Thru', '21 00 02 01', 'ON'], ['MIDI Soft Thru', '21 00 02 00', 'OFF'], ['MIDI Interface Mode', '21 00 0B 01', 'ON']]) {
      await flip(label);
      const got = { sent: hexes(await fresh()), sw: await swState(label) };
      check(JSON.stringify(got.sent) === JSON.stringify([SX + '11 01 7F F7', SX + tail + ' F7', SX + '22 00 ' + tail.split(' ')[2] + ' F7']) && got.sw.text === after,
        label + ' -> ' + tail + ', read back as ' + after + (label === 'MIDI Soft Thru' ? ' (setting 02, as IK\'s editor writes it)' : '') + ': ' + JSON.stringify(got));
    }
    await evaluate(`window.__reply = b => b[6] === 0x21 && b[8] === 0x0B ? [0xF0, 0x00, 0x21, 0x1A, 0x02, 0x02, 0x00, 0x21, 0xF7] : null`); // acknowledged, but not taken
    await flip('MIDI Interface Mode');
    const notTaken = { sent: hexes(await fresh()), sw: await swState('MIDI Interface Mode'), info: await text('#settingsInfo') };
    check(JSON.stringify(notTaken.sent) === JSON.stringify([SX + '11 01 7F F7', SX + '21 00 0B 00 F7', SX + '22 00 0B F7']) && notTaken.sw.text === 'ON' && /^MIDI Interface Mode OFF sent and acknowledged, but the unit reports ON \(/.test(notTaken.info),
      'if the unit reports back something other than what was sent, the switch shows what the unit reports, and the line says so: ' + JSON.stringify(notTaken));
    await evaluate(`window.__reply = b => b[6] === 0x11 ? [0xF0, 0x00, 0x21, 0x1A, 0x02, 0x02, 0x01, 0x11, 0xF7] : null`); // Enter Setup Mode refused
    await flip('MIDI Soft Thru');
    const notAcked = { sent: hexes(await fresh()), sw: await swState('MIDI Soft Thru'), info: await text('#settingsInfo') };
    check(JSON.stringify(notAcked.sent) === JSON.stringify([SX + '11 01 7F F7']) && notAcked.sw.text === 'OFF' && /^MIDI Soft Thru: nothing sent, Enter Setup Mode was not acknowledged \(the unit answered F0 00 21 1A 02 02 01 11 F7\)\.$/.test(notAcked.info),
      'if Enter Setup Mode is not acknowledged, the setting is not sent and the switch stays as it was: ' + JSON.stringify(notAcked));
    await evaluate(`window.__reply = null`);
    await fromUnit([0xF0, 0x00, 0x21, 0x1A, 0x02, 0x02, 0x27, 0x00, 0x08, 0x00, 0xF7]); await sleep(50);
    check((await swState('Program Change send')).text === 'OFF' && /^Program Change send is OFF \(the unit said so at /.test(await text('#settingsInfo')) && (await fresh()).length === 0,
      'a "setting changed" notice from the unit (27 00 08 00; seen for song mode) moves the switch, and nothing is sent in reply');
    await chooseSetting('Sync mode', 2);
    const sync2 = { sent: hexes(await fresh()), sw: await swState('Sync mode'), unit: await evaluate('window.__settings[12]'), info: await text('#settingsInfo'), play: await evaluate(`${q('#btnPlay')}.title`) };
    check(JSON.stringify(sync2.sent) === JSON.stringify([SX + '11 01 7F F7', SX + '21 00 0C 02 F7', SX + '22 00 0C F7']) && sync2.sw.value === '2' && sync2.sw.state === 'known' && sync2.unit === 2
      && /^Sync mode is EXTERNAL: the unit acknowledged it and reported it back/.test(sync2.info) && /^Play \/ Stop is off: the unit's Sync mode is EXTERNAL \(MIDI panel\), so its clock comes from MIDI IN/.test(sync2.play) && await evaluate(`${q('#btnPlay')}.disabled`),
      'Sync mode is a menu: EXTERNAL sends Enter Setup Mode, 21 00 0C 02 and reads it back (22 00 0C); Play is then off, as in IK\'s editor, and its tooltip says why: ' + JSON.stringify(sync2));
    await chooseSetting('Sync mode', 0);
    check(JSON.stringify(hexes(await fresh())) === JSON.stringify([SX + '11 01 7F F7', SX + '21 00 0C 00 F7', SX + '22 00 0C F7']) && await evaluate(`${q('#btnPlay')}.disabled`) && /Sync mode is INTERNAL \(MIDI panel\), so it plays from its own ▶ button only/.test(await evaluate(`${q('#btnPlay')}.title`)),
      'INTERNAL: 21 00 0C 00, and Play is off too');
    await chooseSetting('Sync mode', 1);
    check(JSON.stringify(hexes(await fresh())) === JSON.stringify([SX + '11 01 7F F7', SX + '21 00 0C 01 F7', SX + '22 00 0C F7']) && (await swState('Sync mode')).value === '1' && !await evaluate(`${q('#btnPlay')}.disabled`) && /^Play \(Space\)/.test(await evaluate(`${q('#btnPlay')}.title`)),
      'USB: 21 00 0C 01, and Play is on again');
    // the unit's own channels (setup parameters 03 and 04, 0-based); a mismatch with the editor's channels is flagged
    await chooseSetting('Unit listens on channel', 10);
    const ch11 = { sent: hexes(await fresh()), sw: await swState('Unit listens on channel'), unit: await evaluate('window.__settings[3]'), warn: await evaluate(`${sw('Unit listens on channel')}.querySelector('.state').className`) };
    check(JSON.stringify(ch11.sent) === JSON.stringify([SX + '11 01 7F F7', SX + '21 00 03 0A F7']) && ch11.sw.value === '10' && ch11.unit === 10 && ch11.sw.text === 'the editor sends on 10' && /warn/.test(ch11.warn)
      && /^Unit listens on channel 11 sent and acknowledged\. The unit cannot be asked for this setting/.test(await text('#settingsInfo')),
      'Unit listens on channel 11 sends 21 00 03 0A (0-based), and keeps 11 on the page: the unit\'s answer to 22 00 03 is not the channel, so it is not asked; beside it: the editor sends on 10, so the knobs would not reach the unit: ' + JSON.stringify(ch11));
    await fromUnit([0xF0, 0x00, 0x21, 0x1A, 0x02, 0x02, 0x27, 0x00, 0x04, 0x0B, 0xF7]); await sleep(50);
    check((await swState('Unit sends on channel')).value === '11' && (await swState('Unit sends on channel')).text === 'the editor listens on 10' && (await fresh()).length === 0,
      'the unit\'s notice 27 00 04 0B (OUT channel changed on the unit to 12) shows 12, and that the editor listens on 10');
    await fromUnit([0xF0, 0x00, 0x21, 0x1A, 0x02, 0x02, 0x27, 0x00, 0x04, 0x09, 0xF7]); await sleep(50);
    await evaluate(`{ const m = ${q('#chOut')}; m.value = '11'; m.dispatchEvent(new Event('change')); }`); await sleep(50);
    check((await swState('Unit listens on channel')).text === '(sent)' && (await fresh()).length === 0, 'setting the editor to send on 11 as well clears that (beside it now only "(sent)"), and sends nothing');
    await evaluate(`{ const m = ${q('#chOut')}; m.value = '10'; m.dispatchEvent(new Event('change')); }`); await chooseSetting('Unit listens on channel', 9); await fresh();
    check((await swState('Unit listens on channel')).text === '(sent)', 'both back on 10');
    // the tempo (setup parameter 18, two bytes): written as IK's editor does it, 11 01 05 then 21 20 18 hi lo, and read back (22 00 18)
    await setTempo(140);
    const t140 = { sent: hexes(await fresh()), sw: await swState('Tempo'), unit: await evaluate('window.__settings[24]'), info: await text('#settingsInfo') };
    check(JSON.stringify(t140.sent) === JSON.stringify([SX + '11 01 05 F7', SX + '21 20 18 01 0C F7', SX + '22 00 18 F7']) && t140.sw.value === '140' && t140.sw.text === 'BPM' && t140.unit === 140
      && /^Tempo is 140 BPM: the unit acknowledged it and reported it back/.test(t140.info),
      'Tempo 140 sends 11 01 05 and 21 20 18 01 0C (140 = 1 × 128 + 12), as IK\'s editor does, and reads it back (22 00 18, reply 00 22 20 18 hi lo): ' + JSON.stringify(t140));
    await evaluate(`{ const i = ${sw('Tempo')}.querySelector('input'); for (const v of [150, 151, 152]) { i.value = String(v); i.dispatchEvent(new Event('change')); } }`);
    for (let i = 0; i < 150; i++) { await sleep(20); if (!(await swState('Tempo')).busy) break; } await sleep(100);
    const quick = { sent: hexes(await fresh()).filter(h => / 21 20 18 /.test(h)), sw: await swState('Tempo'), unit: await evaluate('window.__settings[24]') };
    check(JSON.stringify(quick.sent) === JSON.stringify([SX + '21 20 18 01 16 F7', SX + '21 20 18 01 18 F7']) && quick.sw.value === '152' && quick.unit === 152,
      'quick changes (150, 151, 152) while one is being sent: only the latest waits, so 150 and 152 are sent and 151 is skipped: ' + JSON.stringify(quick));
    await setTempo(400);
    check((await fresh()).length === 0 && (await swState('Tempo')).value === '152' && /^Tempo: 30 to 299 BPM; nothing sent\.$/.test(await text('#settingsInfo')), 'a tempo outside 30-299 is not sent, and the field goes back to what the unit has');
    await fromUnit([0xF0, 0x00, 0x21, 0x1A, 0x02, 0x02, 0x27, 0x20, 0x18, 0x00, 0x64, 0xF7]); await sleep(50);
    check((await swState('Tempo')).value === '100' && /^Tempo is 100 BPM \(the unit said so at /.test(await text('#settingsInfo')) && (await fresh()).length === 0,
      'the unit\'s tempo notice (27 20 18 00 64, its Tempo knob turned) shows 100, and nothing is sent in reply');
    await flip('Tempo knob lock');
    const lock = { sent: hexes(await fresh()), sw: await swState('Tempo knob lock') };
    check(JSON.stringify(lock.sent) === JSON.stringify([SX + '11 01 7F F7', SX + '21 00 14 01 F7', SX + '22 00 14 F7']) && lock.sw.text === 'ON' && lock.sw.role === 'switch',
      'the Tempo knob lock is a switch: 21 00 14 01, read back with 22 00 14: ' + JSON.stringify(lock));
    await fromUnit([0xF0, 0x00, 0x21, 0x1A, 0x02, 0x02, 0x27, 0x00, 0x14, 0x00, 0xF7]); await sleep(50);
    check((await swState('Tempo knob lock')).text === 'OFF' && (await fresh()).length === 0, 'and follows the unit\'s notice 27 00 14 00 (unlocked on the unit)');
    const setNum = async (label, v) => { await evaluate(`{ const i = ${sw(label)}.querySelector('input'); i.value = '${v}'; i.dispatchEvent(new Event('change')); }`); for (let i = 0; i < 150; i++) { await sleep(20); if (!(await swState(label)).busy) break; } await sleep(50); };
    await setNum('Pad note length', 64);
    const pnl = { sent: hexes(await fresh()), sw: await swState('Pad note length'), unit: await evaluate('window.__settings[15]') };
    check(JSON.stringify(pnl.sent) === JSON.stringify(['B9 4D 40', SX + '22 00 0F F7']) && pnl.sw.value === '64' && pnl.sw.text === 'ms' && pnl.unit === 64,
      'Pad note length is a number in the unit settings: 64 sends CC 77 = 64 (as the chart says) and reads it back with 22 00 0F: ' + JSON.stringify(pnl));
    await setNum('Pad note length', 0);
    check((await swState('Pad note length')).text === 'held until the next note' && /^Pad note length is 0 \(held until the next note\)/.test(await text('#settingsInfo')), '0 means each note is held until that note plays again, and the page says so');
    await fresh();
    await chooseSetting('Metronome', 2);
    const met = { sent: hexes(await fresh()), sw: await swState('Metronome'), unit: await evaluate('window.__settings[13]'), info: await text('#settingsInfo') };
    check(JSON.stringify(met.sent) === JSON.stringify(['B9 4C 6B', SX + '22 00 0D F7']) && met.sw.value === '2' && met.unit === 2 && /^Metronome is PLY: the unit reported it back at .* \(CC 76 = 107\)\.$/.test(met.info),
      'Metronome is a menu in the unit settings: PLY sends CC 76 (as the chart says) and reads it back with 22 00 0D: ' + JSON.stringify(met));
    await fromUnit([0xF0, 0x00, 0x21, 0x1A, 0x02, 0x02, 0x27, 0x00, 0x0D, 0x01, 0xF7]); await sleep(50);
    check((await swState('Metronome')).value === '1' && (await fresh()).length === 0 && /^Metronome is ON \(the unit said so at /.test(await text('#settingsInfo')), 'the unit\'s notice 27 00 0D 01 (changed on the unit) shows ON, and nothing is sent in reply');
    check((await evaluate('window.__confirms')).length === confirms0, 'no question is asked before a setting is sent');
    await evaluate(`window.__unofficial = false`);

    // ---------- 7. MIDI clock: the header's BPM and ▶ / ■ (the Performance tab and its Start, Continue and Stop are gone)
    check(!(await evaluate("document.getElementById('btnStart') || document.getElementById('btnContinue') || document.getElementById('btnStop') || document.getElementById('clockState')")) && await evaluate("document.querySelector('.topbar .actions label.tempo + #btnPlay') !== null"),
      'the BPM field is in the header, just before ▶, and there are no Start, Continue and Stop buttons any more');
    await evaluate(`{ const b = ${q('#bpm')}; b.value = '120'; b.dispatchEvent(new Event('change')); }`);
    await click('#btnPlay'); await sleep(600);
    let log = await fresh();
    const ticks = log.filter(m => m.data[0] === 0xF8);
    const gaps = ticks.slice(1).map((m, i) => m.ts - ticks[i].ts);
    check(log[0].data[0] === 0xFA && typeof log[0].ts === 'number', 'Start (FA) goes first, with a timestamp');
    check(ticks.length >= 25 && ticks.length <= 45 && gaps.every(g => Math.abs(g - 20.8333) < 0.01), 'clock at 120 BPM: ' + ticks.length + ' ticks scheduled ahead, each 20.83 ms apart (timestamps)');
    check(await evaluate(`${q('#btnPlay')}.classList.contains('playing')`), 'the header button shows it is playing');
    await evaluate(`{ const b = ${q('#bpm')}; b.value = '150'; b.dispatchEvent(new Event('change')); }`); await sleep(500);
    log = await fresh();
    const t2 = log.filter(m => m.data[0] === 0xF8), tail = t2.slice(-10).map((m, i, a) => i ? m.ts - a[i - 1].ts : null).slice(1);
    check(tail.every(g => Math.abs(g - 16.6667) < 0.01), 'changing tempo while running: new spacing 16.67 ms (150 BPM)');
    await click('#btnPlay'); await sleep(350);
    log = await fresh();
    const stopAt = log.findIndex(m => m.data[0] === 0xFC);
    const lastTickTs = Math.max(...log.slice(0, stopAt).filter(m => m.data[0] === 0xF8).map(m => m.ts));
    check(stopAt >= 0 && log.slice(stopAt + 1).filter(m => m.data[0] === 0xF8).length === 0, 'Stop (FC) is sent and no clock follows it');
    check(stopAt >= 0 && log[stopAt].ts >= lastTickTs && !(await evaluate(`${q('#btnPlay')}.classList.contains('playing')`)), 'Stop is timestamped after the last scheduled tick');
    // the header's Play / Stop button: Start or Stop only (never Continue); solid orange while playing; pulses on the beat
    const cssColor = v => evaluate(`(() => { const e = document.createElement('i'); e.style.color = 'var(${v})'; document.body.appendChild(e); const c = getComputedStyle(e).color; e.remove(); return c; })()`);
    const playLook = () => evaluate(`(() => { const b = ${q('#btnPlay')}, c = getComputedStyle(b); return { text: b.textContent, playing: b.classList.contains('playing'), pressed: b.getAttribute('aria-pressed'), disabled: b.disabled, bg: c.backgroundColor, border: c.borderTopColor, beats: +b.dataset.beats || 0, title: b.title }; })()`);
    const accent = await cssColor('--accent'), accentInk = await cssColor('--accent-ink');
    const pl0 = await playLook();
    check(!pl0.disabled && pl0.text === '▶\uFE0E' && !pl0.playing && pl0.pressed === 'false' && pl0.border === accentInk && pl0.bg !== accent && /^Play \(Space\): sends MIDI Start/.test(pl0.title),
      'connected, Play is enabled: ▶ with an orange outline: ' + JSON.stringify(pl0));
    await click('#btnPlay'); await sleep(150);
    let pl = await playLook(); log = await fresh();
    check(log[0].data[0] === 0xFA && log.slice(1).every(m => m.data[0] === 0xF8) && log.length > 3 && pl.playing && pl.pressed === 'true' && pl.text === '■\uFE0E' && pl.bg === accent && await evaluate(`${q('#bpm')}.value`) === '150',
      'pressed: MIDI Start (FA) and the clock at the Tempo (150), no Continue; the button turns solid orange and shows ■: ' + JSON.stringify({ first: P.hex(log[0].data), text: pl.text, bg: pl.bg }));
    await fromUnit([0xB9, 12, 2]); await sleep(50); // Division 16
    let b0 = pl.beats; await sleep(1200); pl = await playLook(); await fresh();
    check(pl.beats - b0 >= 2 && pl.beats - b0 <= 4 && /pulses on every beat/.test(pl.title), 'it pulses on the beat: at 150 BPM every 400 ms (' + (pl.beats - b0) + ' pulses in 1.2 s)');
    await fromUnit([0xB9, 12, 3]); await sleep(50); // the unit's Division turned to 32
    b0 = (await playLook()).beats; await sleep(1200); pl = await playLook(); await fresh();
    check(pl.beats - b0 >= 2 && pl.beats - b0 <= 4, 'with Division 32 the beat is the same: still every 400 ms (' + (pl.beats - b0) + ' pulses in 1.2 s)');
    // Sync mode changed on the unit while the editor's clock runs (the notice 27 00 0C vv): Play goes off but still shows ■ and pulses, dimmed
    await fromUnit([0xF0, 0x00, 0x21, 0x1A, 0x02, 0x02, 0x27, 0x00, 0x0C, 0x00, 0xF7]); await sleep(50);
    b0 = (await playLook()).beats; await sleep(700); pl = await playLook();
    const bpmOff = await evaluate(`[${q('#bpm')}.disabled, ${q('#bpm')}.value].join('|')`);
    check(!pl.disabled && pl.playing && pl.text === '■\uFE0E' && pl.beats > b0 && /The editor's clock is still running: press to stop it/.test(pl.title) && bpmOff === 'true|',
      'when the unit reports Sync mode INTERNAL while the editor\'s clock runs, ■ stays on (so the clock can be stopped) and keeps pulsing; the BPM field goes off, empty while the unit sends no clock: ' + JSON.stringify({ disabled: pl.disabled, text: pl.text, pulses: pl.beats - b0, bpmOff }));
    const space0 = async () => { await send('Input.dispatchKeyEvent', { type: 'keyDown', key: ' ', code: 'Space', windowsVirtualKeyCode: 32 }); await send('Input.dispatchKeyEvent', { type: 'keyUp', key: ' ', code: 'Space', windowsVirtualKeyCode: 32 }); await sleep(100); };
    await evaluate(`document.activeElement && document.activeElement.blur()`); await fresh(); await space0();
    pl = await playLook();
    check((await fresh()).some(m => m.data[0] === 0xFC) && !pl.playing && pl.disabled, 'Space stops the editor\'s clock (FC); then, with Sync mode INTERNAL, Play is off (dimmed)');
    await space0(); check(!(await fresh()).length, 'and Space does nothing while Play is off because of the Sync mode');
    await fromUnit([0xF0, 0x00, 0x21, 0x1A, 0x02, 0x02, 0x27, 0x00, 0x0C, 0x01, 0xF7]); await sleep(50);
    check(!(await playLook()).disabled && await evaluate(`[${q('#bpm')}.disabled, ${q('#bpm')}.value].join('|')`) === 'false|150', 'and back to USB (27 00 0C 01), Play is on again, and the BPM field too, with the editor\'s tempo (150)');
    await click('#btnPlay'); await sleep(150); await fresh();
    const space = async () => { await send('Input.dispatchKeyEvent', { type: 'keyDown', key: ' ', code: 'Space', windowsVirtualKeyCode: 32 }); await sleep(20); await send('Input.dispatchKeyEvent', { type: 'keyUp', key: ' ', code: 'Space', windowsVirtualKeyCode: 32 }); await sleep(80); };
    await evaluate(`document.activeElement && document.activeElement.blur()`); await space(); await sleep(300);
    log = await fresh(); pl = await playLook();
    check(log.some(m => m.data[0] === 0xFC) && !log.some(m => m.data[0] === 0xFA || m.data[0] === 0xFB) && !pl.playing && pl.text === '▶\uFE0E' && pl.bg !== accent, 'the Space bar stops it (FC), and the button is ▶ with an outline again');
    await evaluate(`${q('#btnHelp')}.focus()`); await space();
    log = await fresh();
    check(log[0] && log[0].data[0] === 0xFA && (await playLook()).playing && !await evaluate(`${q('#helpDialog')}.open`), 'Space starts it again (FA), also while another button has the focus, which Space does not press (Help stays closed)');
    await evaluate(`${q('#bpm')}.focus()`); await space(); await fresh();
    check((await playLook()).playing, 'Space in a field (the Tempo) types there and does not stop playback');
    await click('#btnPlay'); await sleep(300); log = await fresh();
    check(log.some(m => m.data[0] === 0xFC) && !(await playLook()).playing, 'a press stops it (FC)');
    // with Sync mode INTERNAL the unit plays on its own and sends Start, its clock and Stop: the button follows it, dimmed
    await fromUnit([0xF0, 0x00, 0x21, 0x1A, 0x02, 0x02, 0x27, 0x00, 0x0C, 0x00, 0xF7]); await sleep(50); await fresh();
    await evaluate(`window.__tickTimer = setInterval(() => window.__fromUnit([0xF8]), 20)`); await sleep(200); // the unit's clock runs all the time
    b0 = (await playLook()).beats;
    check(!(await playLook()).playing && (await playLook()).beats === b0, 'the unit\'s clock alone (without Start) does not make the button pulse');
    await fromUnit([0xFA]); await sleep(1050); pl = await playLook();
    check(pl.disabled && pl.playing && pl.text === '■\uFE0E' && pl.beats - b0 >= 2 && pl.beats - b0 <= 3 && /The unit is playing/.test(pl.title),
      'after the unit\'s Start (FA), the dimmed button shows ■ and pulses every 24 of the unit\'s ticks (' + (pl.beats - b0) + ' pulses in about 50 ticks)');
    const det = await evaluate(`[${q('#bpm')}.disabled, ${q('#bpm')}.value]`);
    check(det[0] === true && +det[1] >= 105 && +det[1] <= 130, 'with Sync mode INTERNAL the BPM field is off and shows the tempo of the unit\'s clock (a tick every 20 ms = 125 BPM): ' + det[1]);
    await fromUnit([0xFC]); await sleep(50); b0 = (await playLook()).beats; await sleep(600); pl = await playLook();
    check(!pl.playing && pl.text === '▶\uFE0E' && pl.beats === b0, 'after the unit\'s Stop (FC) it shows ▶ and stops pulsing, though the unit\'s clock goes on');
    await evaluate(`clearInterval(window.__tickTimer)`);
    await fromUnit([0xF0, 0x00, 0x21, 0x1A, 0x02, 0x02, 0x27, 0x00, 0x0C, 0x01, 0xF7]); await sleep(50);
    check((await fresh()).length === 0 && !(await playLook()).disabled, 'nothing is sent in reply to the unit\'s transport; back to USB, Play is on again');
    const notesOffLook = await evaluate(`getComputedStyle(${q('#btnNotesOff')}).borderTopColor`);
    await click('#btnNotesOff'); await sleep(100);
    check(JSON.stringify(hexes(await fresh())) === '["B9 7B 00"]' && notesOffLook === await cssColor('--bad'), 'the header\'s All Notes Off (red outline once connected) sends CC 123 on the unit\'s channel, and nothing else');
    await click('#btnPlay'); await sleep(100); await evaluate(`window.__output.send = () => { throw new DOMException('port closed', 'InvalidStateError'); }`); await sleep(200);
    check(!(await playLook()).playing, 'if the output port dies while the clock runs, the clock stops and the display follows');
    await showTab('drum');

    // ---------- 8. snapshots
    await load();                                    // fresh page: nothing known any more
    await click('#btnConnect'); await sleep(500);
    await showTab('midi'); await fresh();
    await click('#btnSnapSave'); await sleep(50);
    check(/Nothing to save/.test(await text('#snapInfo')) && (await evaluate('window.__dl')).length === 0, 'with no known values there is nothing to save, and no file is produced');
    const good = tmpJson('snap-good.json', { format: 'uno-drum-editor-snapshot', version: 1, values: { 18: 77, 87: 4, 80: 3, 31: 10 } });
    await setFile('#fileSnap', good);
    check(/Loaded 4 values/.test(await text('#snapInfo')) && (await fresh()).length === 0, 'loading a snapshot fills the editor and sends nothing: ' + await text('#snapInfo'));
    await showTab('patterns');
    check(await knobVal(ctl('#grp-master', 'Drive')) === '77', 'Drive now shows 77');
    for (const bad of [{ format: 'nope', values: {} }, { format: 'uno-drum-editor-snapshot', values: { 18: 5, 999: 1 } }, { format: 'uno-drum-editor-snapshot', values: { 7: 200 } }, { format: 'uno-drum-editor-snapshot', values: { 5: 1 } }, { format: 'uno-drum-editor-snapshot', values: { 80: 9 } }, { format: 'uno-drum-editor-snapshot', values: { 13: 64 } }, '{not json']) {
      await setFile('#fileSnap', tmpJson('snap-bad.json', bad));
      check(/Could not load/.test(await text('#snapInfo')), 'rejects ' + (typeof bad === 'string' ? bad : JSON.stringify(bad)) + ' -> ' + (await text('#snapInfo')).slice(0, 60));
    }
    check(await knobVal(ctl('#grp-master', 'Drive')) === '77', 'a rejected snapshot changes nothing (all-or-nothing)');
    await showTab('midi');
    await click('#btnSnapSave'); await sleep(50);
    const dl = await evaluate('window.__dl');
    const saved = JSON.parse(await evaluate(`fetch(window.__dl[0].href).then(r => r.text())`));
    check(dl[0].name === 'uno-drum-snapshot.json' && saved.format === 'uno-drum-editor-snapshot' && JSON.stringify(saved.values) === JSON.stringify({ 18: 77, 31: 10, 80: 3, 87: 4 }), 'saved snapshot holds exactly the 4 known values: ' + JSON.stringify(saved.values));
    await click('#btnSnapSend'); await sleep(300);
    log = await fresh();
    check(JSON.stringify(hexes(log)) === JSON.stringify(['B9 50 03', 'B9 57 04', 'B9 12 4D', 'B9 1F 0A']), 'send-all: sound selections first, then the rest in CC order: ' + JSON.stringify(hexes(log)));

    // ---------- 9. channels persist and apply
    await evaluate(`{ const s = ${q('#chOut')}; s.value = '3'; s.dispatchEvent(new Event('change')); }`);
    await evaluate(`{ const s = ${q('#chIn')}; s.value = '4'; s.dispatchEvent(new Event('change')); }`);
    await fresh();
    await showTab('patterns');
    await evaluate(`${ctl('#grp-master', 'Output level')}.querySelector('.knob').focus()`); await press1('up'); await sleep(40);
    const ch3 = hexes(await fresh());
    check(JSON.stringify(ch3) === '["B2 07 33"]', 'with "unit listens on" = 3 messages go out on channel 3 (Output level up from the middle of 0-100: 51): ' + JSON.stringify(ch3));
    await sleep(200);
    await fromUnit([0xB9, 17, 50]); await fromUnit([0xB3, 17, 60]);
    check(await knobVal(ctl('#grp-master', 'Compressor')) === '60', 'with "unit sends on" = 4, channel-4 messages are applied and channel-10 ones ignored');
    await load();
    check(await evaluate(`${q('#chOut')}.value + ',' + ${q('#chIn')}.value`) === '3,4', 'channels are remembered after a reload');
    await evaluate(`localStorage.removeItem('uno-editor-settings')`);

    // ---------- 10. port changes
    await load(); await click('#btnConnect'); await sleep(500);
    check(/^Firmware version: 01\.03/.test(await text('#fwLine')) && /^Loading \d+%$/.test(await text('#btnConnect')), 'reconnects after reload: the firmware is read again (MIDI panel) and the button shows the loading');
    await evaluate(`window.__access.outputs.delete('out1'); window.__access.inputs.delete('in1'); window.__fire(window.__output);`); await sleep(100);
    const unplugged = await connectLook();
    check(unplugged.text === 'Connect' && unplugged.look === 'orange outline' && /^No UNO Drum MIDI port found \(ports: none\)\./.test(unplugged.title) && await text('#selOut') === '(none found)', 'unplugging: the button is back to "Connect" (orange outline), and its tooltip says no port is found: ' + JSON.stringify(unplugged));
    await click('#btnConnect'); await sleep(100);
    await evaluate(`window.__fire(window.__output)`); await sleep(100); // another port event: the label stays
    const notFound = await connectLook();
    check(notFound.text === 'No unit found' && notFound.look === 'orange outline' && /Check the USB cable/.test(notFound.title), 'pressing Connect with no unit there: "No unit found" (and another port event does not change that): ' + JSON.stringify(notFound));
    await evaluate(`window.__access.outputs.set('out1', window.__output); window.__access.inputs.set('in1', window.__input); window.__fire(window.__output);`); await sleep(400);
    const queries = (await sentAll()).filter(m => m.data[0] === 0xF0 && m.data[6] === 0x12).length;
    check(/^Loading \d+%$/.test(await text('#btnConnect')) && queries === 2, 'plugging it back in connects by itself: the version is asked for once more (2 queries in this page) and the button shows the loading');
    await waitConnected();
    check(await text('#btnConnect') === 'Connected', 'and then says "Connected"');
    await evaluate(`window.__access.inputs.delete('in1'); window.__fire(window.__input);`); await sleep(100);
    await click('#btnConnect'); await sleep(1700);
    const deaf = await connectLook();
    check(deaf.text === 'No reply' && deaf.look === 'orange outline' && /^UNO Drum: the port is there, but the unit did not answer the version query \(No reply from the UNO Drum\); there is no input port for it, so the editor cannot hear the unit\. Press to try again\.$/.test(deaf.title),
      'with no input port the version query gets no reply: "No reply", with the reason in the tooltip: ' + JSON.stringify(deaf));
    await evaluate(`window.__access.inputs.set('in1', window.__input); window.__fire(window.__input);`); await sleep(100);
    await load(); await evaluate(`window.__rejectMidi = true`);
    await click('#btnConnect'); await sleep(300);
    const refused = await connectLook();
    check(refused.text === 'No MIDI access' && /^MIDI access failed: Permission denied/.test(refused.title), 'a refused permission: "No MIDI access", explained in the tooltip: ' + JSON.stringify(refused));

    // ---------- 11. theme, help
    await load();
    const theme0 = await evaluate(`document.documentElement.dataset.theme`);
    await click('#btnTheme');
    const theme1 = await evaluate(`document.documentElement.dataset.theme`);
    check(theme1 !== theme0 && await evaluate(`localStorage.getItem('uno-theme')`) === theme1, 'theme toggles ' + theme0 + ' -> ' + theme1 + ' and is remembered (key shared with the pack builder)');
    await load();
    check(await evaluate(`document.documentElement.dataset.theme`) === theme1, 'the saved theme is applied again after a reload');
    await send('Emulation.setDeviceMetricsOverride', { width: 1000, height: 600, deviceScaleFactor: 1, mobile: false }); // small window: Help must scroll
    await click('#btnHelp'); await sleep(200);
    check(await evaluate(`${q('#helpDialog')}.open`), 'Help opens');
    const helpImgs = () => evaluate(`[...document.querySelectorAll('#helpBody img')].filter(i => i.offsetParent !== null).map(i => ({ src: i.getAttribute('src'), ok: i.complete && i.naturalWidth > 0 }))`);
    await sleep(600);
    let imgsNow = await helpImgs();
    check(imgsNow.length === 7 && imgsNow.every(i => i.ok && i.src.endsWith('-' + theme1 + '.png')), 'Help shows its 7 screenshots, all loaded, for the current theme (' + theme1 + ')');
    const changes = await evaluate(`(() => { const c = document.getElementById('changesBody'); return { releases: c.querySelectorAll('h4.release').length, items: c.querySelectorAll('h5').length, first: (c.querySelector('h4.release') || {}).textContent }; })()`);
    check(changes.releases >= 3 && changes.items >= 5 && /^Version \d+\.\d+/.test(changes.first), 'the Help ends with the change history, from CHANGES.md: ' + JSON.stringify(changes));
    await evaluate(`[...document.querySelectorAll('.help-toc a')].find(a => a.textContent === 'Troubleshooting').click()`); await sleep(300);
    check(await evaluate(`(() => { const b = ${q('#helpBody')}, t = document.getElementById('h-trouble'); const rb = b.getBoundingClientRect(), rt = t.getBoundingClientRect(); return b.scrollTop > 100 && rt.top >= rb.top - 1 && rt.top < rb.bottom; })()`), 'a Help contents link scrolls the Troubleshooting section into view');
    await click('#helpClose');
    check(!await evaluate(`${q('#helpDialog')}.open`), 'Help closes with the button');
    await click('#btnTheme'); await click('#btnHelp'); await sleep(600);
    imgsNow = await helpImgs();
    const otherTheme = await evaluate(`document.documentElement.dataset.theme`);
    check(otherTheme !== theme1 && imgsNow.length === 7 && imgsNow.every(i => i.ok && i.src.endsWith('-' + otherTheme + '.png')), 'after switching theme Help shows the ' + otherTheme + ' screenshots');
    await click('#helpClose');
    await click('#bannerHelp'); await sleep(100);
    check(await evaluate(`${q('#helpDialog')}.open`), 'the link in the preview banner opens Help');
    await press1('esc'); await sleep(200);
    check(!await evaluate(`${q('#helpDialog')}.open`), 'Esc closes Help');
    await send('Emulation.clearDeviceMetricsOverride');

    // ---------- 12. browser without Web MIDI
    await useMock('none');
    await load();
    const noMidi = await connectLook();
    check(noMidi.text === 'No Web MIDI' && /no Web MIDI\. Use Chrome or Edge/.test(noMidi.title), 'no Web MIDI: the button says so: ' + JSON.stringify(noMidi));
    await click('#btnConnect'); await sleep(100);
    check(await text('#btnConnect') === 'No Web MIDI' && await pulsed(), 'pressed, it pulses and keeps saying so');
    check(errors.length === 0, 'no runtime errors during the session ' + (errors.length ? JSON.stringify(errors) : ''));

    // ---------- 12b. a unit without firmware 1.0.3: only the version query is sent, ever (the user's decision, 2026-11-25)
    await useMock('normal', { firmware: '01.02 ##.## ##.##' });
    await load(); await click('#btnConnect'); await sleep(300); await waitConnected();
    const oldFw = { label: await text('#btnConnect'), title: await evaluate("document.getElementById('btnConnect').title"), kit: await text('#kitInfo') };
    await evaluate("document.querySelector('.pad').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerId: 1 })); document.querySelector('.pad').dispatchEvent(new PointerEvent('pointerup', { bubbles: true, button: 0, pointerId: 1 }))"); await sleep(100);
    await click('#btnRandomKit'); await sleep(200);
    await click('#btnConnect'); await sleep(300); await waitConnected(); // pressed again: the version query again, and nothing else
    const oldSent = (await sentAll()).map(m => P.hex(m.data));
    check(oldFw.label === 'Firmware 01.02' && /answered with firmware 01\.02 ##\.## ##\.##.*works only with firmware 1\.0\.3 \(01\.03\).*sends nothing else to the unit/.test(oldFw.title) && /^Not read: the unit has firmware 01\.02/.test(oldFw.kit)
      && oldSent.length === 2 && oldSent.every(h => h === 'F0 00 21 1A 02 02 12 F7'),
      'a unit with firmware 01.02: the Connect button says so, and nothing but the version query is ever sent (no reads, and pads and RANDOMISE send nothing): ' + JSON.stringify({ label: oldFw.label, sent: oldSent }));

    // ---------- 13. boundary: nothing firmware-related and nothing that writes to the unit's memory was ever sent (with a mock that
    // answers the kit requests, so that they are made: after connecting and when "Read the kit again" is pressed)
    await useMock('normal');
    await load(); await connect();
    await showTab('midi');
    for (const st of P.SETTINGS.filter(x => !x.options && !x.range && !x.panel)) for (let k = 0; k < 2; k++) await flip(st.label);
    await setTempo(140);
    await chooseSetting('Sync mode', 2); await chooseSetting('Sync mode', 0);
    await click('#btnReadKit2'); await sleep(300);
    await choosePattern(5); await sleep(400);
    await chooseKit(9); await sleep(400);
    const everything = (await sentAll()).map(m => m.data);
    const sysexes = everything.filter(d => d[0] === 0xF0).map(d => P.hex(d));
    const kindOf = h => h === 'F0 00 21 1A 02 02 12 F7' ? 'version' : h === 'F0 00 21 1A 02 02 11 01 7F F7' || h === 'F0 00 21 1A 02 02 11 01 05 F7' ? 'setup mode'
      : /^F0 00 21 1A 02 02 21 00 (0[268B] 0[01]|14 0[01]|0C 0[0-2]|0[34] 0[0-9A-F]) F7$/.test(h) || (/^F0 00 21 1A 02 02 21 20 18 0[0-2] [0-7][0-9A-F] F7$/.test(h) && (v => v >= 30 && v <= 299)(parseInt(h.split(' ')[9], 16) * 128 + parseInt(h.split(' ')[10], 16))) ? 'setting'
      : /^F0 00 21 1A 02 02 22 00 (0[23468BCDEF]|1[01234578]) F7$/.test(h) ? 'read setting'
      : h === 'F0 00 21 1A 02 02 14 F7' ? 'read current' : h === 'F0 00 21 1A 02 02 37 00 00 F7' ? 'read kit' : /^F0 00 21 1A 02 02 29 01 ([0-5][0-9A-F]|6[0-4]) 00 F7$/.test(h) && h.split(' ')[8] !== '00' ? 'read name'
      : /^F0 00 21 1A 02 02 29 02 ([0-5][0-9A-F]|6[0-4]) 00 F7$/.test(h) && h.split(' ')[8] !== '00' ? 'read pattern name'
      : /^F0 00 21 1A 02 02 37 03 0[0-9A-C] F7$/.test(h) ? 'read pattern'
      : /^F0 00 21 1A 02 02 35 00 ([0-5][0-9A-F]|6[0-4]) F7$/.test(h) && h.split(' ')[8] !== '00' ? 'select pattern'
      : /^F0 00 21 1A 02 02 33 ([0-5][0-9A-F]|6[0-4]) F7$/.test(h) && h.split(' ')[7] !== '00' ? 'select kit' : 'NOT ALLOWED ' + h;
    const kinds = {}; for (const h of sysexes) kinds[kindOf(h)] = (kinds[kindOf(h)] || 0) + 1;
    const sorted = o => JSON.stringify(Object.keys(o).sort().map(k => [k, o[k]]));
    check(sorted(kinds) === sorted({ version: 1, 'read current': 3, 'read kit': 3, 'read name': 103, 'read pattern name': 100, 'read pattern': 1 + 13, 'read setting': 16 + 13, 'setup mode': 13, setting: 13, 'select pattern': 1, 'select kit': 1 }) && !sysexes.some(h => /BOOT/.test(String.fromCharCode(...h.split(' ').map(x => parseInt(x, 16)).filter(b => b >= 32 && b < 127)))),
      'BOUNDARY: only the version query, Enter Setup Mode, the five settings (06, 08, 0B, IK\'s 02 for Soft Thru, and 0C Sync mode with 00 to 02; written once per change, and read at Connect and after each change), the three read-only kit requests (the name request for kits 1 to 100 only, also when connecting), the pattern name request (patterns 1 to 100 only, when connecting) and selecting a pattern or a kit (35 00 pp and 33 kk, 1 to 100, as IK\'s editor does; they change what is selected, not the memory) were sent; no update-mode message and nothing that writes to the unit\'s memory: ' + JSON.stringify(kinds));

    // ---------- 14. every control in every section sends the CC the chart lists for it
    await useMock('normal', SILENT);
    await load(); await click('#btnConnect'); await sleep(500); await fresh();
    const normName = s => s.toLowerCase().replace(/\(.*?\)/g, '').replace(/hh/g, 'hat').replace(/[^a-z0-9]/g, ''); // the chart writes both "Closed Hat" and "Closed HH"
    const chartCc = new Map(chart.rows.map(r => [normName(r.remark), r.cc]));                                    // the chart's own wording, test/chart-cc.json
    const IDS = ['tom1', 'tom2', 'rim', 'cowbell', 'ride', 'cymbal', 'kick1', 'kick2', 'snare', 'chh', 'ohh', 'clap'];
    const problems = []; let wired = 0;
    for (let s = 0; s < 12; s++) {
      const ctls = await evaluate(`[...document.querySelectorAll('#sections .section')[${s}].querySelectorAll('.ctl')].map(c => ({ name: (c.dataset.label || c.querySelector('.name').textContent).replace('?', '').trim(), menu: !!c.querySelector('select') }))`);
      for (let k = 0; k < ctls.length; k++) {
        const c = ctls[k], expectCc = chartCc.get(normName(NAMES[s] + ' ' + c.name));
        const target = `document.querySelectorAll('#sections .section')[${s}].querySelectorAll('.ctl')[${k}]`;
        if (c.menu) await evaluate(`{ const x = ${target}.querySelector('select'); x.selectedIndex = 1; x.dispatchEvent(new Event('change')); }`);
        else { await evaluate(`${target}.querySelector('.knob').focus()`); await press1('up'); }
        await sleep(30);
        const got = await fresh();
        wired++;
        if (expectCc === undefined || got.length !== 1 || got[0].data[0] !== 0xB9 || got[0].data[1] !== expectCc) problems.push(NAMES[s] + ' ' + c.name + ': expected CC ' + expectCc + ', sent ' + JSON.stringify(hexes(got)));
      }
    }
    check(wired === 30 && problems.length === 0, 'each of the 30 section controls sends exactly one control change, on the CC the chart lists for it' + (problems.length ? ': ' + problems.join('; ') : ''));
    const SOUND_CCS = [87, 88, 86, 89, 90, 91, 80, 81, 82, 84, 85, 83]; // manual: Tom 1, Tom 2, Rim, Cowbell, Ride, Crash (the Cymbal), Kick 1, Kick 2, Snare, Closed HH, Open HH, Clap
    const soundSent = [];
    for (let s = 0; s < 12; s++) { await chooseSound(IDS[s], 2); soundSent.push(...hexes(await fresh())); }
    check(JSON.stringify(soundSent) === JSON.stringify(SOUND_CCS.map(cc => 'B9 ' + cc.toString(16).toUpperCase().padStart(2, '0') + ' 02')), 'the 12 sound menus send the chart\'s sound selects (CC 87, 88, 86, 89, 90, 91, 80, 81, 82, 84, 85, 83), here sound 2');
    const pcmLabels = await evaluate(`[...document.querySelectorAll('#sections .section')].map(s => [...s.querySelectorAll('.ctl .name')].map(n => n.textContent.replace('?', '').trim()).join('+'))`);
    check(JSON.stringify(pcmLabels) === JSON.stringify(Array(12).fill('Tune+Decay')), 'on a PCM sound every section shows Tune and Decay (the Clap\'s Tune is CC 37): ' + JSON.stringify(pcmLabels));
    const pcmBadges = await evaluate(`[...document.querySelectorAll('#sections .section')].map(s => s.querySelectorAll('.badge').length)`);
    check(JSON.stringify(pcmBadges) === JSON.stringify([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]), 'on a PCM sound no section has a "?": the unit was seen sending every Tune and Decay with a PCM sound: ' + JSON.stringify(pcmBadges));
    check(errors.length === 0, 'no runtime errors while every control was exercised ' + (errors.length ? JSON.stringify(errors) : ''));

    // ---------- 15. the mixer sliders look the same on every strip, in both themes
    // Chrome's own styling of a slider with an accent colour once drew the Snare track white in the dark theme, and Snare and Closed HH pale (the
    // others black) in the light theme. These look at real pixels of a screenshot: above the thumb the track is dark grey (dark theme) or pale (light theme),
    // below the thumb and in the thumb it is the element's colour.
    await load(); await click('#btnConnect'); await sleep(500);
    await send('Emulation.setDeviceMetricsOverride', { width: 1300, height: 1250, deviceScaleFactor: 1, mobile: false });
    const hexRgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
    const near3 = (a, b) => Array.isArray(a) && a.length === 3 && a.every((v, i) => Math.abs(v - b[i]) <= 3);
    const pixelsAt = async pts => { // colours of the page at these viewport points (CSS px), read back from a screenshot
      const png = (await send('Page.captureScreenshot', { format: 'png' })).data;
      return evaluate(`(async () => { const img = new Image(); img.src = 'data:image/png;base64,${png}'; await img.decode(); const c = document.createElement('canvas'); c.width = img.width; c.height = img.height; const g = c.getContext('2d'); g.drawImage(img, 0, 0); const k = img.width / innerWidth; return ${JSON.stringify(pts)}.map(p => [...g.getImageData(Math.round(p.x * k), Math.round(p.y * k), 1, 1).data].slice(0, 3)); })()`);
    };
    const stripBoxes = () => evaluate(`(() => { document.getElementById('pads').scrollIntoView({ block: 'center' }); return [...document.querySelectorAll('#pads .strip input')].map(s => { const r = s.getBoundingClientRect(); return { x: r.left + r.width / 2, top: r.top, bottom: r.bottom }; }); })()`);
    const setThemeTo = async name => { if (await evaluate(`document.documentElement.dataset.theme`) !== name) { await click('#btnTheme'); await sleep(150); } };
    const SLIDER_TRACK = { dark: [59, 59, 59], light: [239, 239, 239] }; // what Chrome drew for most strips in the dark theme, and for Snare in the light one
    const sliderProblems = [];
    for (const theme of ['dark', 'light']) {
      await setThemeTo(theme);
      const boxes = await stripBoxes();
      const px = await pixelsAt(boxes.flatMap(b => [{ x: b.x, y: b.top + 20 }, { x: b.x, y: b.bottom - 9 }]));
      boxes.forEach((b, i) => {
        if (!near3(px[2 * i], SLIDER_TRACK[theme])) sliderProblems.push(theme + ' ' + ROW_NAMES[i] + ' track rgb(' + px[2 * i] + ')');
        if (!near3(px[2 * i + 1], hexRgb(RAINBOW[ROW_IDS[i]]))) sliderProblems.push(theme + ' ' + ROW_NAMES[i] + ' thumb at rest rgb(' + px[2 * i + 1] + ')');
      });
    }
    check(sliderProblems.length === 0, 'mixer sliders, no level known: in both themes every one of the 12 tracks has the same colour (dark grey / pale) with its thumb at the bottom in the element\'s colour' + (sliderProblems.length ? ': ' + sliderProblems.join('; ') : ''));
    for (const e of P.ELEMENTS) await fromUnit([0xB9, e.params[0].cc, 64]); // every Level reported as 64: the thumbs sit in the middle
    const sliderProblems2 = [];
    const slLevel = 64 / 127, thumbCentre = b => b.bottom - 9 - 102 * slLevel; // the thumb travels 102 px (track 116 px minus thumb 14 px), starting 9 px above the slider's bottom edge
    for (const theme of ['dark', 'light']) {
      await setThemeTo(theme);
      const boxes = await stripBoxes();
      const px = await pixelsAt(boxes.flatMap(b => [{ x: b.x, y: b.top + 20 }, { x: b.x, y: thumbCentre(b) - 12 }, { x: b.x, y: thumbCentre(b) }, { x: b.x, y: thumbCentre(b) + 12 }, { x: b.x, y: b.bottom - 25 }]));
      boxes.forEach((b, i) => {
        const own = hexRgb(RAINBOW[ROW_IDS[i]]), track = SLIDER_TRACK[theme];
        [['top of the track', track], ['just above the thumb', track], ['thumb', own], ['just below the thumb', own], ['filled part', own]].forEach(([what, want], j) => {
          if (!near3(px[5 * i + j], want)) sliderProblems2.push(theme + ' ' + ROW_NAMES[i] + ' ' + what + ' rgb(' + px[5 * i + j] + ')');
        });
      });
    }
    check(sliderProblems2.length === 0, 'mixer sliders at level 64: the track above the thumb is dark grey / pale on all 12 strips, and the thumb and the part below it are the element\'s colour' + (sliderProblems2.length ? ': ' + sliderProblems2.join('; ') : ''));
    await setThemeTo('dark');
    const kick = (await stripBoxes())[0]; await fresh();
    await mouse('mousePressed', kick.x, thumbCentre(kick), 1);
    for (let i = 1; i <= 6; i++) await mouse('mouseMoved', kick.x, thumbCentre(kick) - 4 * i, 1);
    await mouse('mouseReleased', kick.x, thumbCentre(kick) - 24, 0); await sleep(100);
    const dragUp = hexes(await fresh()), upTo = parseInt((dragUp[dragUp.length - 1] || '').split(' ')[2], 16);
    check(dragUp.length >= 1 && dragUp.every(h => h.startsWith('B9 14 ')) && upTo >= 85 && upTo <= 105, 'dragging the Kick 1 slider 24 px up with the mouse raises its level from 64 to about 94 (CC 20 = ' + upTo + ')');
    const kickHigh = thumbCentre(kick) - 24; // where the thumb is now
    await mouse('mousePressed', kick.x, kickHigh, 1);
    for (let i = 1; i <= 8; i++) await mouse('mouseMoved', kick.x, kickHigh + 6 * i, 1);
    await mouse('mouseReleased', kick.x, kickHigh + 48, 0); await sleep(100);
    const dragDown = hexes(await fresh()), downTo = parseInt((dragDown[dragDown.length - 1] || '').split(' ')[2], 16);
    check(dragDown.length >= 1 && downTo >= 15 && downTo <= 55 && downTo < upTo, 'and 48 px back down lowers it to about 33 (CC 20 = ' + downTo + ')');
    check(errors.length === 0, 'no runtime errors while the sliders were exercised ' + (errors.length ? JSON.stringify(errors) : ''));

    // ---------- 16. reading the current kit (SysEx not in the manual; the requests IK's editor makes). The mock answers with the replies a real unit (firmware 1.0.3) sent
    // while IK's editor started up: current kit 29, pattern 8, and the 74 bytes of that kit.
    await useMock('normal');
    await send('Emulation.setDeviceMetricsOverride', { width: 1300, height: 1250, deviceScaleFactor: 1, mobile: false });
    await load(); await watchConnect(); const during16 = await connect();
    const H = 'F0 00 21 1A 02 02 ';
    const wantKitNames = Array.from({ length: 100 }, (_, i) => H + '29 01 ' + P.hex([i + 1]) + ' 00 F7');
    const wantPatNames = Array.from({ length: 100 }, (_, i) => H + '29 02 ' + P.hex([i + 1]) + ' 00 F7');
    const startReqs = await fresh();
    const wantSettings = [H + '22 00 06 F7', H + '22 00 08 F7', H + '22 00 02 F7', H + '22 00 0B F7', H + '22 00 0C F7', H + '22 00 18 F7', H + '22 00 14 F7', H + '22 00 0E F7', H + '22 00 0D F7', H + '22 00 0F F7', H + '22 00 13 F7', H + '22 00 10 F7', H + '22 00 11 F7', H + '22 00 12 F7', H + '22 00 17 F7', H + '22 00 15 F7']; // the last: song mode, as IK's editor reads it
    check(JSON.stringify(hexes(startReqs)) === JSON.stringify([H + '12 F7', H + '14 F7', H + '37 00 00 F7', H + '29 01 1D 00 F7', ...wantSettings, H + '37 03 00 F7', ...wantKitNames, ...wantPatNames]),
      'Connect does what IK\'s editor does when it starts: the version, the current kit and pattern (14), the kit (37 00 00) and that kit\'s name (29 01 1D 00), the settings that can be read (22 00 06, 08, 02, 0B, 0C, 18, 14, 0E, 0D, 0F, 13, 10, 11, 12, 17; not the unit\'s channels), the selected pattern (37 03 00; pattern 8 has no steps, so nothing more), then the names of kits 1 to 100 (29 01 01 00 … 29 01 64 00) and of patterns 1 to 100 (29 02 01 00 … 29 02 64 00), once each and in that order, and nothing else (no control change, no kit or pattern 101)');
    const nameReqs = startReqs.filter(m => m.data[6] === 0x29), nameGaps = nameReqs.slice(1).map((m, i) => m.at - nameReqs[i].at);
    check(Math.min(...nameGaps) >= 10, 'it waits for each reply and leaves at least 10 ms before the next name request, also between the two lists, as IK\'s editor does (smallest gap ' + Math.min(...nameGaps).toFixed(1) + ' ms)');
    const log16 = await evaluate('window.__connectLog'), pct = log16.slice(1, -1).map(e => (/^Loading (\d+)%\|connect busy$/.exec(e) || [])[1]);
    check(log16[0] === 'Connecting…|connect busy waiting' && log16[log16.length - 1] === 'Connected|connect connected' && pct.length > 1 && pct.every((p, i) => p != null && (i === 0 || +p > +pct[i - 1])) && pct[0] === '0' && pct[pct.length - 1] === '99'
      && /^Loading \d+%$/.test(during16.text) && during16.fill >= 0 && during16.fill < 1 && !await connectBusy(),
      'meanwhile the Connect button is a progress bar: "Connecting…", then "Loading 0%" counting up to "Loading 99%" (300 ms in: "' + during16.text + '", filled ' + Math.round(during16.fill * 100) + '%), then "Connected" (' + pct.length + ' steps)');
    const readSw = await Promise.all(P.SETTINGS.filter(st => !st.options && !st.range && !st.panel).map(st => swState(st.label)));
    check(JSON.stringify(readSw.map(r => r.text + '/' + r.state + '/' + r.checked)) === JSON.stringify(['ON/on/true', 'OFF/off/false', 'ON/on/true', 'ON/on/true', 'OFF/off/false']) && (await swState('Sync mode')).value === '1' && (await swState('Tempo')).value === '123' && (await swState('Tempo')).text === 'BPM' && (await swState('Unit listens on channel')).state === 'unknown' && (await swState('Unit sends on channel')).state === 'unknown' && /^Read from the unit at \d\d:\d\d:\d\d\.$/.test(await text('#settingsInfo')),
      'the MIDI panel\'s switches and menu show the settings as the unit reported them (this mock answers as a real unit did: Program Change send OFF, the others ON, Sync mode USB, Tempo 123, knob lock OFF), nothing written: ' + JSON.stringify(readSw.map(r => r.text)) + ' ' + await text('#settingsInfo'));
    // Pad double velocity: read on Connect as setup parameter 0E; the switch above the pads sends CC 75 and then asks the unit again
    const padSw = () => evaluate(`(() => { const b = document.getElementById('padVelocitySwitch'); return { state: b.dataset.state, checked: b.getAttribute('aria-checked'), split: document.querySelectorAll('.pad.split').length, mode: document.getElementById('padMode').textContent }; })()`);
    const pv0 = await padSw();
    check(pv0.state === 'off' && pv0.checked === 'false' && pv0.split === 0 && /^Off:/.test(pv0.mode), 'Connect read Pad double velocity (22 00 0E, the mock unit has 00): the switch above the pads is off and the pads are whole: ' + JSON.stringify(pv0));
    await fresh(); await evaluate(`document.getElementById('padVelocitySwitch').click()`); await sleep(400);
    const pv1 = { sent: hexes(await fresh()), sw: await padSw() };
    check(JSON.stringify(pv1.sent) === JSON.stringify(['B9 4B 7F', H + '22 00 0E F7']) && pv1.sw.state === 'on' && pv1.sw.split === 12 && /^On:/.test(pv1.sw.mode),
      'pressed: CC 75 = 127, then 22 00 0E; the unit reports 01, so the switch is on and the pads are split: ' + JSON.stringify(pv1));
    await evaluate(`window.__ignorePadCc = true`); await evaluate(`document.getElementById('padVelocitySwitch').click()`); await sleep(400);
    const pv2 = { sent: hexes(await fresh()), sw: await padSw() };
    check(JSON.stringify(pv2.sent) === JSON.stringify(['B9 4B 00', H + '22 00 0E F7']) && pv2.sw.state === 'on' && pv2.sw.split === 12 && /CC 75 = 0 was sent, but the unit reports Pad double velocity on\./.test(pv2.sw.mode),
      'a unit that did not act on CC 75: the switch shows what the unit reports (still on), and the line says so: ' + JSON.stringify(pv2));
    await evaluate(`window.__ignorePadCc = false`);
    await sleep(200); await fromUnit([0xF0, 0x00, 0x21, 0x1A, 0x02, 0x02, 0x27, 0x00, 0x0E, 0x00, 0xF7]); await sleep(50);
    const pv3 = { sent: hexes(await fresh()), sw: await padSw() };
    check(pv3.sent.length === 0 && pv3.sw.state === 'off' && pv3.sw.split === 0, 'the unit\'s notice 27 00 0E 00 (switched off on the unit) turns the switch off and the pads whole; nothing is sent: ' + JSON.stringify(pv3));
    check(await evaluate(`${q('#kitNum')}.value`) === '29' && /^Kit 29 \(no name\), read from the unit at \d\d:\d\d:\d\d\.$/.test(await text('#kitInfo')), 'the Kit list shows 29, the kit the unit reported, and the line beside the Kit list names it: ' + await text('#kitInfo'));
    const named = await kitLabels();
    check(named[0] === '1: My First Kit' && named[1] === '2: BLUE MONDAY' && named[2] === '3: 4-BAR HRDFLR' && named.slice(3).every((t, i) => t === (i + 4) + ':') && named[28] === '29:',
      'the Kit list then holds "number: name", and "number:" for the kits without a name (29 among them): ' + named.slice(0, 5).join(' | ') + ' …');
    const patNamed = await patternLabels();
    check(await evaluate(`${q('#patternNum')}.value`) === '8' && patNamed[0] === '1: My First Pattern' && patNamed[1] === '2: BLUE MONDAY' && patNamed[2] === '3: 4-BAR HRDFLR' && patNamed.slice(3).every((t, i) => t === (i + 4) + ':')
      && /^Names of all 100 patterns read from the unit at \d\d:\d\d:\d\d: 3 patterns have a name\. They are in the Pattern list\.$/.test(await text('#patternInfo')),
      'the Pattern list shows 8, the pattern the unit reported with the kit read, and holds the names ("number:" without one); the PATTERNS panel says how many have one: ' + await text('#patternInfo'));
    const LEVELS = { kick1: 120, kick2: 127, snare: 127, chh: 120, ohh: 127, clap: 104, tom1: 98, tom2: 98, rim: 127, cowbell: 127, ride: 127, cymbal: 127 };
    const gotLevels = {}; for (const id of ROW_IDS) gotLevels[id] = +await evaluate(`${q('#strip-' + id + ' .val')}.textContent`);
    check(JSON.stringify(gotLevels) === JSON.stringify(LEVELS) && await evaluate(`document.querySelectorAll('#pads .strip.unknown, #pads .strip.stale').length`) === 0, 'the mixer shows the 12 levels of the kit: ' + JSON.stringify(gotLevels));
    const SOUNDS = { tom1: '4', tom2: '4', rim: '1', cowbell: '4', ride: '3', cymbal: '4', kick1: '4', kick2: 'An', snare: 'An', chh: 'An', ohh: 'An', clap: 'An' };
    const gotSounds = {}; for (const id of IDS) gotSounds[id] = await shownSound(id);
    check(JSON.stringify(gotSounds) === JSON.stringify(SOUNDS) && await evaluate(`document.querySelectorAll('#sections .section.unknown, #sections .section.stale').length`) === 0,
      'the sound menus: top-row sound bytes as they are (1-5), analog ones plus one (Kick 1 byte 03 = sound 4; 00 = An): ' + JSON.stringify(gotSounds));
    const knobsOf = id => evaluate(`[...document.querySelectorAll('#sec-${id} .ctl')].map(c => (c.dataset.label || c.querySelector('.name').textContent).replace('?', '').trim() + '=' + c.querySelector('.val').textContent + (c.querySelector('select') ? '/' + c.querySelector('select').selectedOptions[0].textContent : ''))`);
    const KNOBS = { tom1: ['Tune=82', 'Decay=127'], cymbal: ['Tune=119', 'Decay=67'], kick1: ['Tune=64', 'Decay=126'], kick2: ['Tune=30', 'Snap=60', 'Decay=23'], snare: ['Tune=40', 'Snap=60', 'Decay=77', 'LPF=127'],
      chh: ['Tune=CC value 56 (not a step)/2', 'Decay=66'], ohh: ['Tune=CC value 0/1', 'Decay=127'], clap: ['Decay=CC value 127 (not a step)/7'] };
    // Kit 29 holds Closed HH Tune 56 and Clap Decay 127 with the analog sounds, values those sounds do not use (probably set with a
    // PCM sound; the kit keeps them). They are shown on the step they reach, marked "(not a step)"; an exact step (Open HH Tune 0) is not.
    const knobProblems = [];
    for (const [id, want] of Object.entries(KNOBS)) { const got = await knobsOf(id); if (JSON.stringify(got) !== JSON.stringify(want)) knobProblems.push(id + ': ' + JSON.stringify(got)); }
    check(knobProblems.length === 0 && await evaluate(`document.querySelectorAll('#sections .ctl.unknown, #sections .ctl.stale').length`) === 0, 'the knobs and menus of the sections show the kit\'s values (Kick 1 has a PCM sound, so Tune and Decay; Closed HH Tune 56 = Type 2)' + (knobProblems.length ? ': ' + knobProblems.join('; ') : ''));
    await showTab('patterns');
    check(await knobVal(ctl('#grp-master', 'Compressor')) === '40' && await knobVal(ctl('#grp-master', 'Drive')) === '15' && await knobVal(ctl('#grp-master', 'Output level')) === '—', 'Patterns tab: Compressor 40 and Drive 15 come from the kit; Output level is not in it and stays unknown');
    await showTab('midi'); await sleep(150);
    // the header bar stays at the top of the window while a long page (MIDI) scrolls under it
    const sticky = await evaluate(`(async () => { const bar = document.querySelector('.topbar'); window.scrollTo(0, 1500); await new Promise(r => setTimeout(r, 50));
      const r = { scrolled: window.scrollY, top: bar.getBoundingClientRect().top, onTop: document.elementFromPoint(bar.getBoundingClientRect().left + 40, bar.getBoundingClientRect().top + 20).closest('.topbar') === bar };
      window.scrollTo(0, 0); return r; })()`);
    check(sticky.scrolled > 500 && sticky.top === 0 && sticky.onTop, 'the header bar stays in view, above the page, when the MIDI page is scrolled down: ' + JSON.stringify(sticky));
    check(await text('#kitRaw') === H + '00 37 00 00 ' + P.hex(CAPTURED_KIT) + ' F7', 'the MIDI panel shows the whole kit reply in hex');
    const kitRows = () => evaluate(`[...document.querySelectorAll('#kitBody tr')].map(r => [...r.children].map(td => td.textContent).concat(r.className))`);
    let rows = await kitRows();
    const zeros = rows.filter(r => r[3] === 'always 00');
    check(rows.length === 74 && zeros.length === 15 && zeros.every(r => r[1] === '00' && r[5] === '✓'), 'the byte table has 74 rows, and the 15 bytes that must be 00 are 00 and ticked');
    check(JSON.stringify(rows[14].slice(0, 6)) === JSON.stringify(['14', '62', '98', 'Tom 1 Level (confirmed on a unit)', 'CC 48 = 98', '']) && JSON.stringify(rows[6].slice(0, 5)) === JSON.stringify(['6', '03', '3', 'Kick 1 sound (0 = analog, 1-4 = sounds 2-5)', 'CC 80 = 4'])
      && rows[65][4] === 'CC 36 = 104' && rows[66][3] === 'Clap Tune' && rows[66][4] === 'CC 37 = 127' && rows[72][5] === '✓ as in uno-drum-utils' && rows[73][5] === '✓ as in uno-drum-utils', 'rows name each byte and the control it set (byte 14 = Tom 1 Level, CC 48 = 98; byte 6 = Kick 1 sound 03, CC 80 = 4); the Clap Level and Tune bytes go to CC 36 and 37, as the unit uses them; the last two bytes are 64 5F as in uno-drum-utils');
    // credit: every place the page shows the name of the community project (Help, the MIDI panel, the byte table) links to it
    const credit = await evaluate(`(() => {
      const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT), bad = []; let n = 0;
      for (let t; (t = w.nextNode());) {
        if (!t.nodeValue.includes('uno-drum-utils')) continue;
        n++;
        const a = t.parentElement.closest('a');
        if (!a || t.nodeValue !== 'uno-drum-utils' || a.href !== 'https://github.com/mungewell/uno-drum-utils' || a.target !== '_blank' || !/noopener/.test(a.rel)) bad.push(t.nodeValue.slice(0, 60));
      }
      return { n, bad };
    })()`);
    check(credit.n === 22 && credit.bad.length === 0, 'every "uno-drum-utils" shown (18 in the page and Help, 4 in the byte table) is a link to https://github.com/mungewell/uno-drum-utils that opens in a new tab: ' + JSON.stringify(credit));
    const marked = rows.map((r, i) => r[3].endsWith(' (confirmed on a unit)') ? i : -1).filter(i => i >= 0);
    check(JSON.stringify(marked) === JSON.stringify(P.KIT_CONFIRMED.bytes) && rows[6][3] === 'Kick 1 sound (0 = analog, 1-4 = sounds 2-5)', 'only the bytes a real unit confirmed say "confirmed on a unit" (Kick 1 sound is not one of them): ' + JSON.stringify(marked));
    await sleep(500);
    const monKit = await text('#monitor');
    check(/→\s+F0 00 21 1A 02 02 37 00 00 F7\s+SysEx .*asks for the current kit\)/.test(monKit) && /←\s+F0 00 21 1A 02 02 00 14 02 00 08 02 1D F7\s+SysEx .*reply: current kit 29, pattern 8\)/.test(monKit) && /reply: the current kit, 74 bytes\)/.test(monKit) && /reply: name of kit 29: empty\)/.test(monKit),
      'the monitor says what each kit request and reply is');
    // the Check column: values the editor already had are compared with the next reading
    await showTab('drum'); await sleep(200); await fresh();
    await fromUnit([0xB9, 20, 120]);  // Kick 1 Level from the unit: the kit holds 120 too
    await fromUnit([0xB9, 48, 10]);   // Tom 1 Level from the unit: the kit holds 98
    await evaluate(`${ctl(sec('tom2'), 'Tune')}.querySelector('.knob').focus()`); await press1('up'); await sleep(60); // the editor sends Tom 2 Tune 66; the kit holds 65
    check(JSON.stringify(hexes(await fresh())) === '["B9 34 42"]', 'the editor sends Tom 2 Tune 66 (one up from the kit\'s 65)');
    await showTab('midi'); await click('#btnReadKit2'); await sleep(300);
    rows = await kitRows();
    check(rows[38][5] === '✓ the same as the unit sent (120)' && rows[38][6] === 'seen' && rows[14][5] === '✗ not what the unit sent (10)' && rows[14][6] === 'bad' && rows[19][5] === '✗ not what the editor sent (66)',
      'reading again compares: Kick 1 Level agrees with the unit\'s 120; Tom 1 Level (unit sent 10) and Tom 2 Tune (editor sent 66) differ, in red: ' + JSON.stringify([rows[38][5], rows[14][5], rows[19][5]]));
    check(/Compared with the values the editor already had: 1 agree, 2 differ \(see the MIDI panel\)\.$/.test(await text('#kitSummary')) && await text('#kitSummary') === await text('#kitInfo'), 'the summary (MIDI panel and Drum panel) counts them: ' + await text('#kitSummary'));
    await showTab('drum');
    check(await evaluate(`${q('#strip-tom1 .val')}.textContent`) === '98' && await knobVal(ctl(sec('tom2'), 'Tune')) === '65', 'and the newest reading is shown (Tom 1 Level 98, Tom 2 Tune 65)');
    await fresh(); await chooseSound('kick1', 1);
    const kick1An = { sent: hexes(await fresh()), knobs: await knobsOf('kick1') };
    check(JSON.stringify(kick1An.sent) === '["B9 50 01"]' && JSON.stringify(kick1An.knobs) === JSON.stringify(['Tune=64', 'Snap=80', 'Decay=126', 'FM Tune=20', 'FM Amount=85', 'Sweep Time=69']), 'Kick 1 switched to An shows the analog values that were in the kit (Snap 80, FM Tune 20, FM Amount 85, Sweep Time 69): ' + JSON.stringify(kick1An));
    // a kit change: 33 kk, and at once the values turn "last known"; the unit acknowledges it (00 33, with the kit notice 32 kk kk,
    // as a real unit answered IK's editor), and then the editor reads the new kit
    await evaluate(`{ const i = document.getElementById('kitInfo'); window.__kitInfoLog = []; new MutationObserver(() => window.__kitInfoLog.push(i.textContent)).observe(i, { childList: true, characterData: true, subtree: true }); }`);
    const staleAtOnce = await evaluate(`(() => { const k = ${q('#kitNum')}; k.value = '5'; k.dispatchEvent(new Event('change')); return document.querySelectorAll('#pads .strip.stale').length; })()`);
    check(staleAtOnce === 12, 'kit 5: at once the values turn "last known" (' + staleAtOnce + ' mixer strips)');
    await sleep(400);
    const kit5Log = await evaluate('window.__kitInfoLog');
    check(JSON.stringify(hexes(await fresh())) === JSON.stringify([H + '33 05 F7', H + '14 F7', H + '37 00 00 F7', H + '29 01 05 00 F7']) && await evaluate(`document.querySelectorAll('.stale').length`) === 0 && /^Kit 5 \(no name\), read/.test(await text('#kitInfo'))
      && kit5Log[0] === 'Kit 5 chosen: the unit acknowledged it.' && kit5Log[1] === 'Reading the kit from the unit…',
      'kit 5 -> 33 05; the unit\'s 00 33 is reported, then the editor reads the new kit, and nothing is "last known" any more: ' + JSON.stringify(kit5Log));
    const monSel = await text('#monitor');
    check(/→\s+F0 00 21 1A 02 02 33 05 F7\s+SysEx .*selects kit 5\)/.test(monSel) && /←\s+F0 00 21 1A 02 02 00 33 F7\s+SysEx .*reply: kit selected\)/.test(monSel) && /←\s+F0 00 21 1A 02 02 32 05 05 F7\s+SysEx .*notice: kit 5\)/.test(monSel),
      'the monitor names the kit selection, the unit\'s reply and its kit notice');
    for (const n of [6, 7, 8]) { await chooseKit(n); await sleep(10); }
    await sleep(400);
    check(JSON.stringify(hexes(await fresh())) === JSON.stringify([H + '33 06 F7', H + '33 07 F7', H + '33 08 F7', H + '14 F7', H + '37 00 00 F7', H + '29 01 08 00 F7']) && await evaluate(`${q('#kitNum')}.value`) === '8', 'three quick kit changes (6, 7, 8, as with the arrow keys on the list): three 33s, then one reading (kit 8)');
    await chooseKit(8); await sleep(300);
    check(JSON.stringify(hexes(await fresh())) === JSON.stringify([H + '33 08 F7', H + '14 F7', H + '37 00 00 F7', H + '29 01 08 00 F7']) && /^Kit 8 \(no name\), read/.test(await text('#kitInfo')), 'choosing the kit the unit is already on: acknowledged (the unit sends its kit notice then too), and read again');
    await evaluate(`window.__current.kit = 2`); await fromUnit([0xC9, 1]); await sleep(500);
    check(JSON.stringify(hexes(await fresh())) === JSON.stringify([H + '14 F7', H + '37 00 00 F7', H + '29 01 02 00 F7']) && /^Kit 2 “BLUE MONDAY”, read/.test(await text('#kitInfo')), 'a Program Change from the unit (kit changed on the unit) also leads to a reading, here with the kit\'s name: ' + await text('#kitInfo'));
    check(await evaluate(`${q('#kitNum')}.value`) === '2' && (await kitLabels())[1] === '2: BLUE MONDAY' && await evaluate(`${q('#kitNum')}.selectedOptions[0].textContent`) === '2: BLUE MONDAY', 'the Kit list follows, and shows the name: "2: BLUE MONDAY"');
    await evaluate(`window.__current.kit = 3`); await fromUnit([0xF0, 0x00, 0x21, 0x1A, 0x02, 0x02, 0x32, 0x03, 0x03, 0xF7]); await sleep(300);
    check(JSON.stringify(hexes(await fresh())) === JSON.stringify([H + '14 F7', H + '37 00 00 F7', H + '29 01 03 00 F7']) && /^Kit 3 “4-BAR HRDFLR”, read/.test(await text('#kitInfo')) && await evaluate(`${q('#kitNum')}.value`) === '3',
      'a kit notice the unit sends by itself (32 03 03, as a real unit did when its kit was changed on it) moves the Kit list and leads to a reading too: ' + await text('#kitInfo'));
    await evaluate(`window.__current.kit = 2`); await click('#btnReadKit2'); await sleep(300); await fresh();
    // replies that do not have the known layout are shown but not used
    await sleep(200); await fromUnit([0xB9, 48, 33]);
    await evaluate(`window.__kitData[17] = 5`);
    await click('#btnReadKit2'); await sleep(300);
    check(/does not have the layout this editor knows \(byte 17 is 05, not 00\), so none of it was used/.test(await text('#kitInfo')) && await evaluate(`${q('#strip-tom1 .val')}.textContent`) === '33', 'a reply with a byte that should be 00 but is not: nothing is used (Tom 1 Level stays at the 33 the unit sent): ' + await text('#kitInfo'));
    await showTab('midi');
    rows = await kitRows();
    check(rows[17][5] === '✗ should be 00' && rows[17][6] === 'bad' && rows.every(r => r[4] === ''), 'the byte table shows that byte in red, and no row claims to have set a control');
    await evaluate(`window.__kitData = window.__kitData.slice(0, 73); window.__kitData[17] = 0`);
    await click('#btnReadKit2'); await sleep(300);
    check(/\(73 data bytes instead of 74\)/.test(await text('#kitSummary')), 'a reply of another length is not used either: ' + await text('#kitSummary'));
    await evaluate(`window.__kitData = ${JSON.stringify(CAPTURED_KIT)}`);
    // a status-01 reply ends the wait at once (the name is then left out)
    await evaluate(`window.__reply = b => b[6] === 0x29 ? [0xF0, 0x00, 0x21, 0x1A, 0x02, 0x02, 0x01, 0x29, 0x03, 0xF7] : null`);
    await click('#btnReadKit2'); await sleep(250);
    check(/^Kit 2, read from the unit at /.test(await text('#kitSummary')), 'a status-01 reply to the name request does not hold the reading up: ' + await text('#kitSummary'));
    await evaluate(`window.__reply = null`);
    // a unit that stops answering: said once, and no more automatic readings until one works again
    await evaluate(`window.__unofficial = false`); await fresh();
    await click('#btnReadKit2'); await sleep(1700);
    check(/^Could not read the kit: No reply from the UNO Drum\./.test(await text('#kitSummary')), 'no reply: ' + await text('#kitSummary'));
    await showTab('drum');
    await chooseKit(3); await sleep(500);
    check(JSON.stringify(hexes(await fresh())) === JSON.stringify([H + '14 F7', H + '33 03 F7']), 'after that, a kit change does not lead to another request (only 33 03 goes out, and this unit does not answer it either)');
    await evaluate(`window.__unofficial = true`);
    await chooseKit(4); await sleep(500);
    check(JSON.stringify(hexes(await fresh())) === JSON.stringify([H + '33 04 F7', H + '14 F7', H + '37 00 00 F7', H + '29 01 04 00 F7']) && /^Kit 4 \(no name\)/.test(await text('#kitInfo')),
      'when the unit answers again, a kit change it acknowledges is followed by a reading again, without "Read the kit again" being pressed: ' + await text('#kitInfo'));
    // pressing Connect again reads everything again; a refusal part-way through the kit names stops that list there and keeps what
    // it has read, and the pattern names are read all the same
    await fresh();
    const kitBefore = await evaluate(`${q('#kitNum')}.value`);
    await evaluate(`window.__kitNames[5] = 'SOFT THUMPS'; window.__reply = b => b[6] === 0x29 && b[7] === 0x01 && b[8] === 40 ? [0xF0, 0x00, 0x21, 0x1A, 0x02, 0x02, 0x01, 0x29, 0x03, 0xF7] : null`);
    await connect();
    const againReqs = hexes(await fresh()), afterRefusal = await kitLabels();
    check(JSON.stringify(againReqs) === JSON.stringify([H + '12 F7', H + '14 F7', H + '37 00 00 F7', H + '29 01 ' + P.hex([+kitBefore]) + ' 00 F7', ...wantSettings, H + '37 03 00 F7', ...wantKitNames.slice(0, 40), ...wantPatNames])
      && /^Reading the kit names stopped at kit 40: the unit answered F0 00 21 1A 02 02 01 29 03 F7\. The names of kits 1 to 39 were read; the Kit list keeps what was read before for the others\.$/.test(await text('#kitInfo'))
      && afterRefusal[0] === '1: My First Kit' && afterRefusal[4] === '5: SOFT THUMPS' && afterRefusal[39] === '40:' && await evaluate(`${q('#kitNum')}.value`) === kitBefore && /^Names of all 100 patterns read from the unit at /.test(await text('#patternInfo')),
      'pressing Connect again reads everything again; a refusal (status 01) for kit 40 stops the kit names there and the line beside the Kit list says so (kit 5\'s new name is in the list, kits 40 to 100 keep the earlier reading, the kit chosen stays), and the pattern names are read all the same: ' + await text('#kitInfo'));
    await evaluate(`window.__reply = null; window.__kitNames[5] = ''`);
    // choosing a pattern selects it on the unit with 35 00 pp, as IK's editor does; the mock answers as the unit did (00 35, then 34 00 pp pp)
    await choosePattern(3); await sleep(60);
    const chose = { sent: hexes(await fresh()), info: await text('#patternInfo'), value: await evaluate(`${q('#patternNum')}.value`) };
    check(JSON.stringify(chose.sent) === JSON.stringify([H + '35 00 03 F7']) && chose.info === 'Pattern 3 “4-BAR HRDFLR” chosen: the unit acknowledged it.' && chose.value === '3',
      'choosing pattern 3 sends 35 00 03 and nothing else, and the unit\'s 00 35 is reported: ' + JSON.stringify(chose));
    await sleep(500); // the 8 reads take about 300 ms
    const readPat3 = hexes(await fresh());
    check(/^The unit is on pattern 3 “4-BAR HRDFLR” \(it said so at \d\d:\d\d:\d\d\)\.$/.test(await text('#patternInfo')) && /←\s+F0 00 21 1A 02 02 34 00 03 03 F7\s+SysEx .*notice: pattern 3\)/.test(await text('#monitor')),
      'about 220 ms later the unit\'s pattern notice (34 00 03 03) confirms it, and the monitor names it: ' + await text('#patternInfo'));
    check(JSON.stringify(readPat3) === JSON.stringify(['00', '02', '03', '08', '09', '0A', '0B', '0C'].map(ii => H + '37 03 ' + ii + ' F7')),
      'after the notice the editor reads the pattern as IK\'s editor does: 37 03 00, then 37 03 ii for each instrument it lists (Tom 2, Rim, Kick 2, Snare, the hi-hats, Clap): ' + JSON.stringify(readPat3));
    await showTab('midi');
    const pat3 = await evaluate(`(() => ({ summary: document.getElementById('patternSummary').textContent, grid: !document.getElementById('patternGridWrap').hidden,
      cols: document.querySelectorAll('#patternGrid tr:first-child th').length - 1, rows: [...document.querySelectorAll('#patternGrid tr')].slice(1).map(tr => tr.firstChild.textContent),
      parts: document.querySelectorAll('#patternBody tr.part').length, bad: document.querySelectorAll('#patternBody tr.bad').length }))()`);
    const hhCells = await evaluate(`[...[...document.querySelectorAll('#patternGrid tr')].find(tr => tr.firstChild.textContent === 'Closed HH · Velocity').querySelectorAll('td')].map(td => td.textContent)`);
    check(/^Pattern 3 “4-BAR HRDFLR”, read from the unit at \d\d:\d\d:\d\d: 64 steps, swing 50, 7 instruments with steps \(Tom 2, Rim, Kick 2, Snare, Closed HH, Open HH, Clap\)\.$/.test(pat3.summary) && pat3.grid && pat3.cols === 64
      && JSON.stringify(pat3.rows) === JSON.stringify(['Tom 2 · Velocity', 'Rim · Velocity', 'Kick 2 · Velocity', 'Snare · Velocity', 'Closed HH · Velocity', 'Open HH · Velocity', 'Clap · Velocity']) && pat3.parts === 8 && pat3.bad === 0
      && hhCells.length === 64 && hhCells[1] === '127' && hhCells[5] === '91' && hhCells[0] === '' && hhCells[63] === '127',
      'the MIDI panel shows the pattern: length, swing and the instruments listed, a 64-step grid with one row per block with steps (Closed HH step 6 = 91), and each part: ' + pat3.summary);
    // the Patterns tab's grid: 12 rows, Kick 1 to Cymbal, and one column per step (pattern 3: 64)
    await showTab('patterns');
    const grid = () => evaluate(`(() => { const t = document.getElementById('patEditGrid'); return { rows: [...t.querySelectorAll('tbody tr')].map(tr => tr.querySelector('.inst-name').textContent),
      cols: t.querySelectorAll('thead th').length, cells: [...t.querySelectorAll('tbody tr')].map(tr => tr.querySelectorAll('button.trig').length),
      hh: [...t.querySelectorAll('tbody tr[data-inst="10"] button.trig')].map(b => b.classList.contains('high') ? 'H' : b.classList.contains('low') ? 'L' : '.').join(''),
      info: document.getElementById('patEditInfo').textContent, shown: !document.getElementById('patEditWrap').hidden }; })()`);
    const g3 = await grid();
    check(g3.shown && JSON.stringify(g3.rows) === JSON.stringify(['Cymbal', 'Ride', 'Cowbell', 'Rim', 'Tom 2', 'Tom 1', 'Clap', 'Open HH', 'Closed HH', 'Snare', 'Kick 2', 'Kick 1']) && g3.cols === 65 && g3.cells.every(n => n === 64)
      && g3.hh === '.H...L...H.....L.H...L.H.........H...L.H.L.....H.H...L..LL.HHH.H' && /^Pattern 3 “4-BAR HRDFLR”: 64 steps, swing 50, read from the unit at /.test(g3.info),
      'the Patterns tab shows the pattern as a grid: 12 rows, Cymbal at the top and Kick 1 at the bottom, 64 step columns, Closed HH as read (other velocities as the nearer of HIGH and LOW): ' + JSON.stringify({ hh: g3.hh, info: g3.info }));
    const cell = (i, st) => `document.querySelector('#patEditGrid button[data-inst="${i}"][data-step="${st}"]')`;
    const cls = async (i, st) => evaluate(`${cell(i, st)}.className + '|' + ${cell(i, st)}.title`);
    await fresh();
    const cyc = [await cls(7, 3)];
    // each click sends the whole instrument as IK's editor does: 36 03 (10 + ii) and its blocks (Kick 1: 8), after which the unit says 00 36 03
    const writes = [];
    for (let k = 0; k < 3; k++) { await evaluate(`${cell(7, 3)}.click()`); await sleep(80); cyc.push(await cls(7, 3)); writes.push(hexes(await fresh())); }
    check(JSON.stringify(cyc) === JSON.stringify(['trig|Kick 1, step 3: no trigger', 'trig high|Kick 1, step 3: HIGH (velocity 127)', 'trig low|Kick 1, step 3: LOW (velocity 80)', 'trig|Kick 1, step 3: no trigger'])
      && JSON.stringify(writes) === JSON.stringify([[H + '36 03 17 03 04 00 7F 00 00 00 00 00 00 00 F7'], [H + '36 03 17 03 04 00 50 00 00 00 00 00 00 00 F7'], [H + '36 03 17 00 00 00 00 00 00 00 00 F7']])
      && / Changed here: 3 clicks, all sent to the unit \(the pattern being edited: press STORE to keep it\)\. Lines every /.test(await text('#patEditInfo'))
      && await evaluate('window.__patternWrites') === 3,
      'clicking a step cycles it: empty, HIGH (127), LOW (80), empty, and each click sends Kick 1 to the unit as IK\'s editor does (36 03 17 and its 8 blocks): ' + JSON.stringify({ cyc, writes }));
    // quick clicks on one row go out one at a time, the last with the row's latest steps; the other blocks (automation) go back as read
    const snareRead = P.decodePatternPart(require('./pattern-samples')[3].find(m => m[9] === 9)), want = new Map(snareRead.blocks[0].steps.map(s => [s.step, s.value]));
    for (const s of [1, 5, 9, 13, 1]) { const v = P.nextTrig(want.get(s)); if (v == null) want.delete(s); else want.set(s, v); }
    await evaluate(`for (const s of [1, 5, 9, 13, 1]) document.querySelector('#patEditGrid button[data-inst="9"][data-step="' + s + '"]').click()`); await sleep(400);
    const snareWrites = (await fresh()).map(m => m.data), lastSnare = snareWrites[snareWrites.length - 1];
    const wantSnare = P.sysex.writePatternPart(9, [[...want].sort((a, b) => a[0] - b[0]).map(([step, value]) => ({ step, value })), ...snareRead.blocks.slice(1).map(b => b.steps)]);
    check(snareWrites.length >= 1 && snareWrites.length <= 5 && snareWrites.every(m => m[6] === 0x36 && m[8] === 0x19) && P.hex(lastSnare) === P.hex(wantSnare)
      && / Changed here: 8 clicks, all sent to the unit /.test(await text('#patEditInfo')),
      'quick clicks on the Snare row go out one at a time (' + snareWrites.length + ' writes), the last with its latest steps and its automation as read: ' + P.hex(lastSnare || []));
    // a store on the unit (hold PATTERN, then tap it): the unit sends 34 03 01 01 by itself (2026-11-17); nothing is sent back
    await fromUnit([0xF0, 0x00, 0x21, 0x1A, 0x02, 0x02, 0x34, 0x03, 0x01, 0x01, 0xF7]); await sleep(50);
    const storedInfo = await text('#patEditInfo');
    check(/ Changed here: 8 clicks, all sent to the unit\. The unit said at \d\d:\d\d:\d\d that a pattern was stored \(34 03 01 01\)\. Lines every /.test(storedInfo) && (await fresh()).length === 0
      && /←\s+F0 00 21 1A 02 02 34 03 01 01 F7\s+SysEx .*notice: a pattern was stored on the unit/.test(await text('#monitor')),
      'the unit\'s store notice (34 03 01 01) is shown on the grid line and in the monitor, and nothing is sent: ' + storedInfo);
    // the beat lines follow the Division the unit reports (CC 12): 3 4 = 3 steps a beat, 6 8 = 6, 16 = 4, 32 = 8
    const beats = () => evaluate(`[...document.querySelectorAll('#patEditGrid thead th.beat')].map(th => th.textContent).join(',')`);
    check(/ Lines every 4 steps: Division 4\/4\.$/.test(await text('#patEditInfo')) && await beats() === Array.from({ length: 16 }, (_, i) => i * 4 + 1).join(','),
      'Connect read the Division (setup parameter 13; the mock unit has 02 = 16), so the grid knows it: ' + await text('#patEditInfo'));
    const lines = {};
    for (const [v, name] of [[0, '3 4'], [1, '6 8'], [3, '32'], [2, '16']]) { await fromUnit([0xB9, 12, v]); await sleep(40); lines[name] = { at: await beats(), info: /Lines every \d steps: Division / .test(await text('#patEditInfo')) }; }
    const every = n => Array.from({ length: Math.ceil(64 / n) }, (_, i) => i * n + 1).join(',');
    check(lines['3 4'].at === every(3) && lines['6 8'].at === every(6) && lines['32'].at === every(8) && lines['16'].at === every(4) && Object.values(lines).every(l => l.info)
      && (await cls(7, 3)) === 'trig|Kick 1, step 3: no trigger' && / Changed here: 8 clicks, all sent/.test(await text('#patEditInfo')),
      'the beat lines move with the Division the unit sends (CC 12): every 3 steps for 3 4, 6 for 6 8, 8 for 32 and 4 for 16, and the grid and its changes stay: ' + JSON.stringify(lines['3 4']));

    const odd = await cls(10, 6);
    await evaluate(`${cell(10, 6)}.click()`); await sleep(80);
    const hhWrite = hexes(await fresh());
    check(odd === 'trig low odd|Closed HH, step 6: LOW (velocity 91)' && await cls(10, 6) === 'trig|Closed HH, step 6: no trigger' && hhWrite.length === 1 && hhWrite[0].startsWith(H + '36 03 1A ')
      && !P.decodePatternPart([...P.SYSEX_HEADER, 0x00, 0x37, 0x03, 0x0A, 0, 0, ...hhWrite[0].split(' ').slice(9, -1).map(x => parseInt(x, 16)), 0xF7]).blocks[0].steps.some(s => s.step === 6), 'another velocity (Closed HH step 6, 91) shows as LOW with a dot, and a click on it empties it: ' + odd);
    // STORE (Patterns tab): a dialog with the name (the pattern's own by default) and the slot (the current one by default)
    await click('#btnStore'); await sleep(50);
    const dlg = await evaluate(`(() => ({ open: document.getElementById('storeDialog').open, name: document.getElementById('storeName').value, slot: document.getElementById('storeSlot').value,
      n: document.getElementById('storeSlot').options.length, three: document.getElementById('storeSlot').options[2].textContent, info: document.getElementById('storeInfo').textContent }))()`);
    check(dlg.open && dlg.name === '4-BAR HRDFLR' && dlg.slot === '3' && dlg.n === 100 && dlg.three === '3: 4-BAR HRDFLR' && /^Stores the pattern in the grid \(64 steps, swing 50\) into the pattern chosen here/.test(dlg.info) && (await fresh()).length === 0,
      'STORE opens a dialog with the pattern\'s name and its slot (3) chosen, and the 100 slots by name; nothing is sent yet: ' + JSON.stringify(dlg));
    await click('#storeCancel'); await sleep(50);
    check(!(await evaluate("document.getElementById('storeDialog').open")) && (await fresh()).length === 0, 'CANCEL closes it and sends nothing');
    const tryName = async nm => { await click('#btnStore'); await sleep(30); await evaluate(`document.getElementById('storeName').value = ${JSON.stringify(nm)}; document.getElementById('storeGo').click()`); await sleep(100);
      const r = { open: await evaluate("document.getElementById('storeDialog').open"), info: await text('#storeInfo'), sent: (await fresh()).length }; await click('#storeCancel'); return r; };
    const nonAscii = await tryName('CAF\u00c9');
    check(nonAscii.open && /ASCII/.test(nonAscii.info) && !nonAscii.sent,
      'a name that is not plain ASCII is refused in the dialog, and nothing is sent: ' + JSON.stringify(nonAscii.info));
    // storing into another slot: 11 01 0A, the 14 messages two at a time (as IK's editor), the name read back, then 35 00 07 and a read
    await click('#btnStore'); await sleep(30);
    await evaluate(`document.getElementById('storeName').value = 'NEW BEAT'; document.getElementById('storeSlot').value = '42'; document.getElementById('storeGo').click()`); await sleep(1200);
    const stored = hexes(await fresh()), p3 = await evaluate('window.__patterns[3]'), p7 = await evaluate('window.__patterns[42]');
    // pattern 3 has steps on 7 instruments (Clap, Open HH, Closed HH, Snare, Kick 2, Rim, Tom 2): those are sent (7: no empty one is needed to keep
    // the messages in pairs), then part 00 again (40) with the name, as the unit does not keep the part sent with the name (2026-11-25)
    const partsWant = [0x60, 0x4C, 0x4B, 0x4A, 0x49, 0x48, 0x43, 0x42, 0x40], storeMsgs = stored.slice(1, partsWant.length + 2), nS = partsWant.length + 2;
    check(stored[0] === H + '11 01 0A F7' && storeMsgs.length === partsWant.length + 1 && storeMsgs.slice(0, partsWant.length).every((h, i) => h.startsWith(H + '28 03 2A ' + P.hex([partsWant[i]]) + ' '))
      && storeMsgs[partsWant.length] === H + '28 02 2A 00 ' + P.hex(Array.from('NEW BEAT', c => c.charCodeAt(0))) + ' F7' && stored[nS] === H + '29 02 2A 00 F7' && stored[nS + 1] === H + '35 00 2A F7'
      && stored.slice(nS + 2).join('|') === ['00', '00', '02', '03', '08', '09', '0A', '0B', '0C'].map(ii => H + '37 03 ' + ii + ' F7').join('|'),
      'STORE sends 11 01 0A, then part 00 first (60), the instruments with steps from Clap down, part 00 again (40) and the name, reads the name back, selects the pattern and reads it, as IK\'s editor does: ' + JSON.stringify(stored.map(h => h.slice(18, 32))));
    check(Object.keys(p3).every(i => JSON.stringify(p7[i]) === JSON.stringify(p3[i]) || (!(i in p7) && p3[i].slice(2).every(x => x === 0))) /* an instrument with no steps is not sent */ && Object.keys(p7).filter(i => !(i in p3)).every(i => p7[i].slice(2).every(x => x === 0)),
      'what the unit stored in pattern 42 is the pattern in the grid (with the clicks), part for part: ' + JSON.stringify(Object.keys(p3).filter(i => JSON.stringify(p7[i]) !== JSON.stringify(p3[i]) && !(!(i in p7) && p3[i].slice(2).every(x => x === 0))).map(i => [i, p3[i], p7[i]])));
    const after = { dlg: await evaluate("document.getElementById('storeDialog').open"), info: await text('#patternInfo'), sel: await evaluate("document.getElementById('patternNum').value"),
      opt: await evaluate("document.getElementById('patternNum').options[41].textContent"), grid: await text('#patEditInfo') };
    check(!after.dlg && /^Pattern 42 “NEW BEAT” stored on the unit at \d\d:\d\d:\d\d: every part acknowledged, name read back\. Length 64 and swing 50 read back\.$/.test(after.info) && after.sel === '42' && after.opt === '42: NEW BEAT'
      && /^Pattern 42 “NEW BEAT”: 64 steps, swing 50, read from the unit at /.test(after.grid) && !/Changed here/.test(after.grid),
      'after storing, the dialog closes, the line says it was stored, the list has the new name, and the grid shows pattern 42 as read: ' + JSON.stringify(after));
    // the unit's STORE bug (2026-11-24): stored in IK's order, it comes back with Length 16, swing 50. If the read-back after storing
    // shows that, the editor sends 36 03 10 LL SS again and says to store on the unit (the mock copies the bug here)
    // an empty name is allowed (the user's decision, 2026-11-24): 28 02 pp 00 with no name bytes
    await click('#btnStore'); await sleep(30);
    await evaluate("document.getElementById('storeName').value = ''; document.getElementById('storeSlot').value = '44'; document.getElementById('storeGo').click()"); await sleep(1400);
    const noName = { sent: hexes(await fresh()), info: await text('#patternInfo'), opt: await evaluate("document.getElementById('patternNum').options[43].textContent") };
    check(noName.sent.includes(H + '28 02 2C 00 F7') && /^Pattern 44 stored on the unit at \d\d:\d\d:\d\d: every part acknowledged, name read back\./.test(noName.info) && noName.opt === '44:',
      'STORE with an empty name sends 28 02 2C 00 and no name bytes; the list shows 44 with no name: ' + JSON.stringify({ info: noName.info, opt: noName.opt }));
    await evaluate('window.__storeLosesLength = true');
    await click('#btnStore'); await sleep(30);
    const warn = { hidden: await evaluate("document.getElementById('storeWarn').hidden"), way: await evaluate("!!document.getElementById('storeWay')") };
    await evaluate(`document.getElementById('storeSlot').value = '43'; document.getElementById('storeGo').click()`); await sleep(1400);
    const bug = hexes(await fresh()), bugInfo = await text('#patternInfo');
    const at35 = bug.indexOf(H + '35 00 2B F7');
    check(warn.hidden && !warn.way && bug[0] === H + '11 01 0A F7' && bug[1] === H + '28 03 2B 60 40 32 F7' && bug[2].startsWith(H + '28 03 2B 4C ')
      && at35 > 0 && bug[at35 + 1] === H + '37 03 00 F7' && bug[at35 + 2] === H + '36 03 10 40 32 F7'
      && /: every part acknowledged, name read back\. The unit read back Length 16 and swing 50 \(its STORE bug, IK's editor too\), so Length 64 and swing 50 were sent again: to keep them, store on the unit now \(hold PATTERN until the number flashes, then tap PATTERN\)\.$/.test(bugInfo),
      'no warning or test menu in the STORE dialog; if Length and Swing still came back as 16 and 50, 36 03 10 40 32 is sent and the line says to store on the unit: ' + JSON.stringify({ warn, bug: bug.map(h => h.slice(18, 33)), bugInfo }));
    await evaluate("window.__storeLosesLength = false");
    await choosePattern(42); await sleep(600); await fresh();
    // a unit that stops answering half way: the dialog stays open and says so
    await evaluate("window.__reply = (() => { let n = 0; return b => { if (b[6] === 0x28 && ++n >= 3) return []; return null; }; })()");
    await click('#btnStore'); await sleep(30); await evaluate("document.getElementById('storeGo').click()"); await sleep(2200);
    const stuck = { open: await evaluate("document.getElementById('storeDialog').open"), info: await text('#storeInfo'), sent: hexes(await fresh()) };
    await evaluate('window.__reply = null'); await click('#storeCancel');
    check(stuck.open && /^Storing stopped: No reply from the UNO Drum\. What is stored in pattern 42 may be partly changed; press STORE to try again\.$/.test(stuck.info) && stuck.sent.length === 5,
      'if the unit stops answering while storing, nothing more is sent and the dialog says so: ' + JSON.stringify({ info: stuck.info, n: stuck.sent.length }));
    // IK SAVE and IK LOAD (Patterns tab): after STORE on the Pattern row; files in IK's editor's pattern format (.unodrpt)
    await choosePattern(42); await sleep(600); await fresh();
    const ikPatBtns = await evaluate(`(() => { const s = document.getElementById('btnStore'), a = s.nextElementSibling, b = a.nextElementSibling;
      return { ids: a.id + ',' + b.id, labels: a.textContent + ',' + b.textContent, row: Math.abs(a.getBoundingClientRect().top - s.getBoundingClientRect().top) <= 4 && Math.abs(b.getBoundingClientRect().top - s.getBoundingClientRect().top) <= 4 }; })()`);
    check(ikPatBtns.ids === 'btnIkSavePattern,btnIkLoadPattern' && ikPatBtns.labels === 'IK SAVE,IK LOAD' && ikPatBtns.row, 'IK SAVE and IK LOAD come after STORE on the Pattern row: ' + JSON.stringify(ikPatBtns));
    await click('#btnIkSavePattern'); await sleep(200);
    const pSave = { sent: (await fresh()).length, file: await lastDownload(), info: await text('#patternInfo'), unit: await evaluate('window.__patterns[42]') };
    const pSaved = pSave.file && P.decodePatternFile(pSave.file.bytes);
    const sameParts = pSaved && pSaved.ok && [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].every(ii => {
      const mine = pSaved.parts.get(ii).blocks.map(b => b.steps), unit = pSave.unit[ii] ? pSave.unit[ii].slice(2) : null;
      return unit ? JSON.stringify(P.encodePatternBlocks(ii, mine)) === JSON.stringify(unit) : mine.every(b => !b.length);
    });
    check(pSave.sent === 0 && pSave.file.name === '042 NEW BEAT.unodrpt' && pSaved.length === 64 && pSaved.swing === 50 && sameParts
      && /^Pattern 42 “NEW BEAT” saved at \d\d:\d\d:\d\d as “042 NEW BEAT\.unodrpt”: the pattern in the grid, 64 steps, swing 50\.$/.test(pSave.info),
      'IK SAVE downloads the grid as “042 NEW BEAT.unodrpt”, sending nothing; the file has the 64 steps, swing 50 and every part as the unit has it: ' + JSON.stringify({ name: pSave.file && pSave.file.name, ok: pSaved && pSaved.ok, sameParts, info: pSave.info }));
    await stubFileClicks(); await click('#btnIkLoadPattern'); await sleep(30);
    const pPick = await evaluate('window.__fileClicks.join()');
    await chooseFile('ikPatternFile', IKF.KIT_097, 'not a pattern.unodrpt'); await sleep(200);
    const pBad = { sent: (await fresh()).length, info: await text('#patternInfo') };
    await chooseFile('ikPatternFile', IKF.PATTERN_097, IKF.PATTERN_097_NAME); await sleep(800);
    const pLoad = { sent: hexes(await fresh()), info: await text('#patternInfo'), grid: await text('#patEditInfo'), len: await evaluate("document.querySelectorAll('#patEditGrid thead th').length - 1") };
    const pFile = P.decodePatternFile(IKF.PATTERN_097), pWant = [H + '36 03 10 10 32 F7', ...[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map(ii => P.hex(P.sysex.writePatternPart(ii, pFile.parts.get(ii).blocks.map(b => b.steps))))];
    check(pPick === 'ikPatternFile|.unodrpt' && /^Not loaded: “not a pattern\.unodrpt” is not a pattern file as IK's editor saves them \(not a pattern file/.test(pBad.info) && pBad.sent === 0
      && pLoad.sent.length === 13 && pLoad.sent[0] === pWant[0] && pWant.every(w => pLoad.sent.includes(w)) && pLoad.len === 16
      && /^“097 Staticboy 1\.unodrpt” loaded at \d\d:\d\d:\d\d: 16 steps, swing 50, sent to the unit, which plays it as pattern 42\. Press STORE to keep it\. STORE offers “Staticboy 1”, the name in the file name\.$/.test(pLoad.info)
      && /^Pattern 42 “NEW BEAT”: 16 steps, swing 50, loaded from “097 Staticboy 1\.unodrpt” at /.test(pLoad.grid),
      'IK LOAD asks for a .unodrpt file; a file that is not a pattern is refused and nothing sent; a pattern file goes into the grid and to the unit: 36 03 10 10 32, then every instrument (36 03 11-1C): ' + JSON.stringify({ pPick, bad: pBad.info, sent: pLoad.sent.map(h => h.slice(18, 30)), info: pLoad.info, grid: pLoad.grid }));
    await click('#btnStore'); await sleep(30);
    const pOffered = await evaluate("document.getElementById('storeName').value"); await click('#storeCancel');
    check(pOffered === 'Staticboy 1', 'after IK LOAD the STORE dialog offers the name from the file name: ' + pOffered);
    // pattern 21 (a real unit, 2026-11-24): Cowbell Tune automation with the second bitfield set. It is read whole (STORE is not
    // refused), and a click on a Cowbell step writes the Tune block back as it was read
    await choosePattern(21); await sleep(800); await fresh();
    const p21 = { grid: await text('#patEditInfo') };
    await evaluate(`document.querySelector('#patEditGrid button.trig[data-inst="4"][data-step="1"]').click()`); await sleep(300);
    p21.sent = hexes(await fresh());
    const cow = P.decodePatternPart(require('./pattern-samples')[21].find(m => m[9] === 4)), cowWant = cow.blocks.map(b => b.steps.slice());
    cowWant[0].unshift({ step: 1, value: P.TRIG.high });
    check(!/Not received/.test(p21.grid) && p21.sent.length === 1 && p21.sent[0] === P.hex(P.sysex.writePatternPart(4, cowWant)) && p21.sent[0].includes('10 03 78 03 03 78 03 36 31 01 01 01 2A 75 7C 00'),
      'pattern 21: the Cowbell part with the second bitfield in its Tune block is read whole, and a click writes that block back as it was read: ' + JSON.stringify(p21));
    // Automation (the user's design, 2026-11-24): a click on an instrument's name shows only its row, its parameters (Level first) and
    // a column per step; on pattern 60 (a real unit's): Kick 2 Tune on all 16 steps, the second bitfield set on all of them
    await choosePattern(60); await sleep(800); await fresh();
    const gridRows = () => evaluate("[...document.querySelectorAll('#patEditGrid tbody tr')].map(r => r.className || ('row' + r.dataset.inst)).join()");
    const rowsBefore = await gridRows();
    // the names: grey-edged without automation, orange-edged with it (pattern 60: Kick 2 Tune, Snare Decay), filled when open
    const nameLook = () => evaluate("[...document.querySelectorAll('#patEditGrid button.inst-name')].map(b => b.dataset.inst + (b.classList.contains('has') ? '+' : '') + (b.classList.contains('on') ? '*' : '') + ':' + getComputedStyle(b).borderTopColor).join('|')");
    const looks = await nameLook(), nameAccent = await evaluate("getComputedStyle(document.documentElement).getPropertyValue('--accent').trim()");
    const rgb = h => 'rgb(' + [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16)).join(', ') + ')';
    const look = Object.fromEntries(looks.split('|').map(x => x.split(':')));
    check(Object.keys(look).filter(k => k.endsWith('+')).join() === '9+,8+' && look['8+'] === rgb(nameAccent) && look['9+'] === rgb(nameAccent) && look['7'] !== rgb(nameAccent),
      'the instrument names with automation (Kick 2, Snare) have an orange edge, the others a grey one: ' + looks);
    const panelBottom = () => evaluate("(() => { const w = document.getElementById('patEditWrap'), n = w.nextElementSibling; return [Math.round(w.getBoundingClientRect().height), Math.round(document.querySelector('.pat-edit-panel').getBoundingClientRect().bottom)].join(); })()");
    const heightAll = await panelBottom();
    await evaluate("document.querySelector('#patEditGrid button.inst-name[data-inst=\"8\"]').click()"); await sleep(100);
    const heightAuto = await panelBottom();
    check(heightAll === heightAuto, 'the grid and the panel keep their height when automation opens (no jump of the text below): ' + heightAll + ' / ' + heightAuto);
    const autoOpen = { rows: await gridRows(), params: await evaluate("[...document.querySelectorAll('#patEditGrid button.auto-param')].map(b => b.textContent + (b.classList.contains('on') ? '*' : '')).join()"),
      name: await evaluate("(b => b.classList.contains('on') + '|' + b.getAttribute('aria-pressed'))(document.querySelector('#patEditGrid button.inst-name[data-inst=\"8\"]'))"),
      level: await evaluate("[...document.querySelectorAll('#patEditGrid .auto-col')].filter(c => c.classList.contains('set')).length"), sent: (await fresh()).length };
    check(rowsBefore.split(',').length === 12 && autoOpen.rows === 'row8,auto,auto-x' && autoOpen.params === 'Level*,Tune,Decay,Snap' && autoOpen.name === 'true|true' && autoOpen.level === 0 && autoOpen.sent === 0,
      'a click on Kick 2 shows only its row, then its parameters (Level chosen first; not Velocity, the trig row) and a column per step, sending nothing: ' + JSON.stringify(autoOpen));
    await evaluate("document.querySelector('#patEditGrid button.auto-param[data-k=\"2\"]').click()"); await sleep(100);
    const tuneVals = await evaluate("[...document.querySelectorAll('#patEditGrid .auto-col')].map(c => c.querySelector('.auto-val').textContent).join(' ')");
    check(tuneVals === '108 104 101 98 99 96 83 76 73 69 62 122 120 117 114 111', 'Tune shows each step\'s value in its column: ' + tuneVals);
    const colAt = (step, frac) => evaluate(`(() => { const r = document.querySelector('#patEditGrid .auto-col[data-step="${step}"]').getBoundingClientRect(); return [r.left + r.width / 2, r.bottom - r.height * ${frac}]; })()`);
    const ptr = (type, sel, [x, y]) => evaluate(`(() => { const t = ${sel ? "document.querySelector('" + sel + "')" : 'window'}; t.dispatchEvent(new PointerEvent('${type}', { bubbles: true, cancelable: true, button: 0, clientX: ${x}, clientY: ${y}, pointerId: 1 })); })()`);
    const xAt = step => evaluate(`(() => { const r = document.querySelector('#patEditGrid button.ax[data-step="${step}"]').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`);
    // X on step 11, as in IK's editor's capture; a press at 3/4 of column 11 puts a value back; a drag to the top, wandering over
    // column 5, changes only step 11; a drag across the Xs of 12 and 13 takes both away; the down arrow takes 1 off
    await ptr('pointerdown', '#patEditGrid button.ax[data-step="11"]', await xAt(11)); await ptr('pointerup', null, await xAt(11)); await sleep(200);
    const afterX = { val: await evaluate("document.querySelector('#patEditGrid .auto-col[data-step=\"11\"]').classList.contains('set')"), sent: hexes(await fresh()) };
    const p60 = P.decodePatternPart(require('./pattern-samples')[60].find(m => m[9] === 8)), aWant = p60.blocks.map(b => b.steps.map(x => Object.assign({}, x)));
    aWant[2] = aWant[2].filter(x => x.step !== 11);
    const xWant = P.hex(P.sysex.writePatternPart(8, aWant));
    await ptr('pointerdown', '#patEditGrid .auto-col[data-step="11"]', await colAt(11, 0.75)); await ptr('pointerup', null, await colAt(11, 0.75)); await sleep(200);
    const aPress = { val: await text('#patEditGrid .auto-col[data-step="11"] .auto-val'), sent: hexes(await fresh()) };
    await ptr('pointerdown', '#patEditGrid .auto-col[data-step="11"]', await colAt(11, 0.75));
    await ptr('pointermove', null, await colAt(5, 0.5)); await ptr('pointermove', null, await colAt(5, 1.2)); await ptr('pointerup', null, await colAt(5, 1.2)); await sleep(300);
    const aDrag = { v11: await text('#patEditGrid .auto-col[data-step="11"] .auto-val'), v5: await text('#patEditGrid .auto-col[data-step="5"] .auto-val'),
      between: await evaluate("[10, 9, 8, 7, 6].map(s => document.querySelector('#patEditGrid .auto-col[data-step=\"' + s + '\"] .auto-val').textContent).join(' ')"), sent: hexes(await fresh()) };
    await ptr('pointerdown', '#patEditGrid button.ax[data-step="12"]', await xAt(12)); await ptr('pointermove', null, await xAt(13)); await ptr('pointerup', null, await xAt(13)); await sleep(300);
    const aDels = { set: await evaluate("[...document.querySelectorAll('#patEditGrid .auto-col')].filter(c => c.classList.contains('set')).map(c => c.dataset.step).join()"), sent: hexes(await fresh()) };
    await evaluate("document.querySelector('#patEditGrid .auto-col[data-step=\"11\"]').focus()");
    await evaluate("document.querySelector('#patEditGrid .auto-col[data-step=\"11\"]').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }))"); await sleep(300);
    const aKey = { v11: await text('#patEditGrid .auto-col[data-step="11"] .auto-val'), sent: hexes(await fresh()) };
    aWant[2] = aWant[2].filter(x => x.step < 5 || x.step > 13);
    for (const [step, value] of [[5, 127], [6, 69], [7, 74], [8, 80], [9, 85], [10, 90], [11, 94]]) aWant[2].push({ step, value });
    const finalWant = P.hex(P.sysex.writePatternPart(8, aWant));
    check(!afterX.val && afterX.sent.length === 1 && afterX.sent[0] === xWant && aPress.val === '95' && aPress.sent.length === 1 && aPress.sent[0].startsWith(H + '36 03 18 ')
      && aDrag.v11 === '95' && aDrag.v5 === '127' && aDrag.between === '90 85 80 74 69' && aDrag.sent.length >= 1 && aDels.set === '1,2,3,4,5,6,7,8,9,10,11,14,15,16' && aKey.v11 === '94' && aKey.sent.length === 1 && aKey.sent[0] === finalWant
      && [...afterX.sent, ...aPress.sent, ...aDrag.sent, ...aDels.sent, ...aKey.sent].every(h => h.startsWith(H + '36 03 18 ')),
      'X takes step 11\'s value away (36 03 18 without it); a press at 3/4 of the column sets 95; a drag from it to step 5 at half height and then to the top draws 5 to 11 (127 on 5, the steps between on the line from 95 to 64); a drag across the Xs takes 12 and 13 away; the down arrow takes 1 off; each change is sent as Kick 2\'s whole part, and the steps changed here lose the second bitfield, the others keep it: '
      + JSON.stringify({ afterX: afterX.sent.map(h => h.slice(27, 90)), aPress: aPress.val, aDrag: [aDrag.v11, aDrag.v5, aDrag.between, aDrag.sent.length], aDels: aDels.set, aKey: aKey.v11, last: aKey.sent.map(h => h.slice(27, 120)), aWant: finalWant.slice(27, 120) }));
    // the ✕ under the row's ✕ (the user's request, 2026-11-24): every value of the parameter shown; only with values to take away
    const allBtn = "document.querySelector('#patEditGrid tr.auto-x button.rowbtn[data-act=\"autoclear\"]')";
    const allAt = await evaluate(`(() => { const a = ${allBtn}, c = document.querySelector('#patEditGrid tr[data-inst="8"]:not(.auto):not(.auto-x) button.rowbtn[data-act="clear"]'), ra = a.getBoundingClientRect(), rc = c.getBoundingClientRect(), ax = document.querySelector('#patEditGrid button.ax').getBoundingClientRect();
      return { label: a.textContent, k: a.dataset.k, size: Math.round(ra.width) + 'x' + Math.round(ra.height), disabled: a.disabled, under: Math.abs(ra.left - rc.left) <= 1 && ra.top > rc.bottom, inline: Math.abs((ra.top + ra.bottom) / 2 - (ax.top + ax.bottom) / 2) <= 1 }; })()`);
    await evaluate(`${allBtn}.click()`); await sleep(300);
    aWant[2] = [];
    const allDone = { set: await evaluate("document.querySelectorAll('#patEditGrid .auto-col.set').length"), disabled: await evaluate(`${allBtn}.disabled`), sent: hexes(await fresh()) };
    await evaluate("document.querySelector('#patEditGrid button.auto-param[data-k=\"1\"]').click()"); await sleep(100);
    const levelAll = await evaluate(`${allBtn}.disabled + '|' + ${allBtn}.dataset.k`);
    check(allAt.label === '✕' && allAt.k === '2' && allAt.size === '20x20' && !allAt.disabled && allAt.under && allAt.inline && allDone.set === 0 && allDone.disabled && allDone.sent.length === 1 && allDone.sent[0] === P.hex(P.sysex.writePatternPart(8, aWant)) && levelAll === 'true|1',
      'the ✕ under Kick 2\'s ✕, in line with the Xs, takes every Tune value away in one write (36 03 18), then cannot be pressed; on Level (no values) it cannot be pressed: ' + JSON.stringify({ allAt, allDone: [allDone.set, allDone.disabled, allDone.sent.length], levelAll }));
    // Shift: a straight line from the press, following the pointer; the steps it leaves get back what they had (here, on Level: no value)
    const shPtr = (type, sel, [x, y], shift) => evaluate(`(() => { const t = ${sel ? "document.querySelector('" + sel + "')" : 'window'}; t.dispatchEvent(new PointerEvent('${type}', { bubbles: true, cancelable: true, button: 0, clientX: ${x}, clientY: ${y}, pointerId: 1, shiftKey: ${!!shift} })); })()`);
    const levelVals = () => evaluate("[...document.querySelectorAll('#patEditGrid .auto-col')].slice(0, 10).map(c => c.querySelector('.auto-val').textContent || '-').join(' ')");
    await shPtr('pointerdown', '#patEditGrid .auto-col[data-step="2"]', await colAt(2, 0), true);
    await shPtr('pointermove', null, await colAt(10, 1), true);
    const lineLong = await levelVals();
    await shPtr('pointermove', null, await colAt(6, 0.5), true);
    const lineBack = await levelVals();
    await shPtr('pointermove', null, await colAt(8, 1), false); await shPtr('pointerup', null, await colAt(8, 1), false); await sleep(300);
    const lineFree = await levelVals(), lineSent = hexes(await fresh());
    const lvWant = p60.blocks.map(() => []); lvWant[2] = []; lvWant[0] = aWant[0];
    for (let j = 1; j < aWant.length; j++) lvWant[j] = j === 1 ? [[2, 0], [3, 16], [4, 32], [5, 48], [6, 64], [7, 96], [8, 127]].map(([step, value]) => ({ step, value })) : aWant[j];
    check(lineLong === '- 0 16 32 48 64 79 95 111 127' && lineBack === '- 0 16 32 48 64 - - - -' && lineFree === '- 0 16 32 48 64 96 127 - -'
      && lineSent.length >= 1 && lineSent.every(h => h.startsWith(H + '36 03 18 ')) && lineSent[lineSent.length - 1] === P.hex(P.sysex.writePatternPart(8, lvWant)),
      'with Shift a drag draws a straight line from the press (step 2 at 0 to step 10 at 127), redrawn as the pointer moves back to step 6 at half height (7 to 10 empty again); without Shift it draws freely on from there: ' + JSON.stringify({ lineLong, lineBack, lineFree, n: lineSent.length }));
    await evaluate(`${allBtn}.click()`); await sleep(300); await fresh();
    await evaluate("document.querySelector('#patEditGrid button.inst-name[data-inst=\"8\"]').click()"); await sleep(100);
    check((await gridRows()).split(',').length === 12, 'a second click on the name shows every instrument again');
    await choosePattern(42); await sleep(800); await fresh();
    // ◀ and ▶ beside the Pattern list: one pattern down or up (35 00 pp)
    await fresh(); await click('#patternNext'); await sleep(400);
    const pNext = { sent: hexes(await fresh()), val: await evaluate("document.getElementById('patternNum').value") };
    await click('#patternPrev'); await sleep(400);
    const pPrev = { sent: hexes(await fresh()), val: await evaluate("document.getElementById('patternNum').value") };
    check(pNext.val === '43' && pNext.sent[0] === H + '35 00 2B F7' && pPrev.val === '42' && pPrev.sent[0] === H + '35 00 2A F7',
      '▶ selects the next pattern (35 00 2B), ◀ the one before (35 00 2A): ' + JSON.stringify({ pNext: pNext.sent.slice(0, 2), pPrev: pPrev.sent.slice(0, 2) }));
    await choosePattern(3); await sleep(600); await fresh(); // back to pattern 3 for the checks below
    const seqNow = async () => ({ len: await evaluate("document.querySelector('#seqLength select').selectedOptions[0] ? document.querySelector('#seqLength select').selectedOptions[0].textContent : ''"), swing: await text('#seqSwing .swing-val'),
      cols: await evaluate("document.querySelectorAll('#patEditGrid thead th').length - 1"), info: await text('#patEditInfo') });
    const seqRead = await seqNow();
    await fromUnit([0xB9, 13, 15]); await fromUnit([0xB9, 9, 60]); await sleep(30);
    const seqTurned = await seqNow();
    check(seqRead.len === '64' && seqRead.swing === '50' && seqRead.cols === 64 && seqTurned.len === '16' && seqTurned.swing === '60' && seqTurned.cols === 16 && /^Pattern 3 “4-BAR HRDFLR”: 16 steps, swing 60, /.test(seqTurned.info) && (await fresh()).length === 0,
      'reading a pattern sets Length and Swing to its own (64, 50); the unit turning LENGTH (CC 13 = 15) and SWING (CC 9 = 60) changes the grid to 16 steps and swing 60: ' + JSON.stringify({ seqRead: [seqRead.len, seqRead.swing, seqRead.cols], seqTurned: [seqTurned.len, seqTurned.swing, seqTurned.cols] }));
    // the six buttons after each instrument's name (M S R X < >): 16 x 16, right-aligned against step 1, within the row's height
    const p3Before = await evaluate('JSON.stringify(window.__patterns[3])');
    const rb = await evaluate(`(() => { const t = document.getElementById('patEditGrid'); return [...t.querySelectorAll('tbody tr')].map(tr => {
      const bs = [...tr.querySelectorAll('button.rowbtn')], r = bs.map(b => b.getBoundingClientRect()), trigs = tr.querySelectorAll('button.trig'), s1 = trigs[0].getBoundingClientRect(), row = tr.getBoundingClientRect();
      const x = tr.querySelector('button.rowbtn[data-act=clear]'), xr = x.getBoundingClientRect(), last = trigs[trigs.length - 1].getBoundingClientRect(), xs = getComputedStyle(x), bad = getComputedStyle(document.querySelector('.topbar button.notes-off'));
      return { labels: bs.map(b => b.textContent).join(''), acts: bs.map(b => b.dataset.act).join(','), sq: r.every((x, j) => Math.round(x.width) === (j === 6 ? 20 : 16) && Math.round(x.height) === (j === 6 ? 20 : 16)),
        gap: Math.round(s1.left - r[5].right), xAfter: x.parentElement === tr.lastElementChild && xr.left > last.right && xr.left - last.right <= 10, xColour: xs.color === bad.color && xs.borderTopColor === bad.borderTopColor, fits: r.every(x => x.top >= row.top && x.bottom <= row.bottom), name: tr.querySelector('.inst-name').textContent }; }); })()`);
    check(rb.length === 12 && rb.every(r => r.labels === 'MSR◀︎▶︎✕' && r.acts === 'mute,solo,random,left,right,copy,clear' && r.xAfter && r.xColour && r.sq && r.fits && r.gap >= 0 && r.gap <= 10),
      'each grid row has M, S, R, ◀, ▶ and the copy button after the name, right-aligned against step 1, and ✕ (red, as All notes off) after the last step (20 x 20; the others 16 x 16), all within the row: ' + JSON.stringify(rb[0]));
    const clearOk = await evaluate(`[...document.querySelectorAll('#patEditGrid tbody tr[data-inst]')].every(tr => tr.querySelector('button.rowbtn[data-act=clear]').disabled === !tr.querySelector('button.trig.low, button.trig.high, button.trig.on'))`);
    const someOff = await evaluate(`[...document.querySelectorAll('#patEditGrid button.rowbtn[data-act=clear]')].map(b => b.disabled ? 0 : 1).join('')`);
    check(clearOk, 'each row\'s ✕ can be pressed only when the row has steps: ' + someOff);
    const rowBtn = (i, a) => `document.querySelector('#patEditGrid button.rowbtn[data-inst="${i}"][data-act="${a}"]')`;
    const gridRow = i => evaluate(`[...document.querySelectorAll('#patEditGrid tr[data-inst="${i}"] button.trig')].map(b => b.classList.contains('high') ? 'H' : b.classList.contains('low') ? 'L' : '.').join('')`);
    const steps8 = h => P.decodePatternPart([...P.SYSEX_HEADER, 0x00, 0x37, 0x03, 0x08, 0, 0, ...h.split(' ').slice(9, -1).map(x => parseInt(x, 16)), 0xF7]).blocks
      .map(b => Object.assign({}, b, { steps: b.steps.map(({ step, value }) => ({ step, value })) })); // no later hits here: step and value
    await fresh();
    await evaluate(`${rowBtn(8, 'clear')}.click()`); await sleep(100);
    const cleared = hexes(await fresh());
    check(await gridRow(8) === '.'.repeat(16) && cleared.length === 1 && cleared[0].startsWith(H + '36 03 18 ') && steps8(cleared[0]).every(b => b.steps.length === 0),
      'X clears Kick 2: every step (and its automation) goes, and the part is sent (36 03 18): ' + cleared[0]);
    const clearOff = await evaluate(`${rowBtn(8, 'clear')}.disabled`);
    await evaluate(`${cell(8, 1)}.click()`); await sleep(100);
    const clearOn = await evaluate(`!${rowBtn(8, 'clear')}.disabled`);
    await evaluate(`${cell(8, 1)}.click(); ${cell(8, 1)}.click()`); await sleep(200); await fresh();
    check(clearOff && clearOn && await evaluate(`${rowBtn(8, 'clear')}.disabled`), 'Kick 2\'s ✕ cannot be pressed once it is cleared, can again with a step, and not when that step is emptied');
    // dragging a step up or down sets its velocity (0.8 a pixel, as a knob), with the value shown above it while dragging
    const velDragTo = (i, st, dys, shift) => evaluate(`(async () => { const b = ${cell(i, st)}, r = b.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2, tips = [];
      const pe = (t, t2, yy) => t2.dispatchEvent(new PointerEvent(t, { bubbles: true, button: 0, buttons: 1, pointerId: 1, clientX: x, clientY: yy, shiftKey: ${!!shift} }));
      pe('pointerdown', b, y);
      for (const dy of ${JSON.stringify(dys)}) { pe('pointermove', window, y + dy); const t = document.getElementById('velTip'); tips.push(t.hidden ? null : t.textContent); }
      const tipBox = document.getElementById('velTip').getBoundingClientRect(), during = getComputedStyle(document.getElementById('patEditGrid')).pointerEvents === 'none' && getComputedStyle(b).cursor === 'ns-resize' && getComputedStyle(document.body).cursor === 'ns-resize';
      pe('pointerup', window, y + ${dys[dys.length - 1]}); b.click(); // the click a browser sends after the drag: not a cycle
      await new Promise(r => setTimeout(r, 150));
      return { tips, above: tipBox.bottom <= r.top + 1, after: document.getElementById('velTip').hidden, title: b.title, during, ended: !document.body.classList.contains('vel-dragging') && getComputedStyle(b).cursor === 'pointer' && getComputedStyle(document.getElementById('patEditGrid')).pointerEvents !== 'none' }; })()`);
    const vup = await velDragTo(8, 4, [2, -40, -100]), upSent = hexes(await fresh());
    check(JSON.stringify(vup.tips) === JSON.stringify([null, '32', '80']) && vup.above && vup.after && vup.during && vup.ended && vup.title === 'Kick 2, step 4: LOW (velocity 80)'
      && upSent.length === 1 && JSON.stringify(steps8(upSent[upSent.length - 1])[0].steps) === JSON.stringify([{ step: 4, value: 80 }]),
      'dragging an empty step up 100 pixels sets velocity 80, shown above the step while dragging (not for the first 2 pixels), with the up-down cursor and no hover borders in the grid until it ends, and sends it once, on release; the click after it does not cycle the step: ' + JSON.stringify({ vup, n: upSent.length }));
    const vfine = await velDragTo(8, 4, [-50], true), fineSent = hexes(await fresh());
    const vdown = await velDragTo(8, 4, [300]), downSent = hexes(await fresh());
    check(fineSent.length === 1 && downSent.length === 1 && vfine.title === 'Kick 2, step 4: LOW (velocity 90)' && JSON.stringify(steps8(fineSent[fineSent.length - 1])[0].steps) === JSON.stringify([{ step: 4, value: 90 }])
      && JSON.stringify(vdown.tips) === JSON.stringify(['0']) && vdown.title === 'Kick 2, step 4: no trigger' && steps8(downSent[downSent.length - 1])[0].steps.length === 0
      && / Changed here: \d+ clicks/.test(await text('#patEditInfo')),
      'with Shift the drag is finer (50 pixels: 80 to 90), and dragging down to 0 empties the step: ' + JSON.stringify({ fine: vfine.title, down: vdown.tips }));
    await evaluate(`${cell(8, 1)}.click(); ${cell(8, 16)}.click(); ${cell(8, 16)}.click()`); await sleep(200); await fresh(); // step 1 HIGH, step 16 LOW
    await evaluate(`${rowBtn(8, 'left')}.click()`); await sleep(100);
    const left = { row: await gridRow(8), sent: hexes(await fresh()) };
    await evaluate(`${rowBtn(8, 'right')}.click(); ${rowBtn(8, 'right')}.click()`); await sleep(200);
    const right = { row: await gridRow(8), sent: hexes(await fresh()) }, rightLast = right.sent[right.sent.length - 1];
    check(left.row === '.'.repeat(14) + 'LH' && left.sent.length === 1 && JSON.stringify(steps8(left.sent[0])[0].steps) === JSON.stringify([{ step: 15, value: 80 }, { step: 16, value: 127 }])
      && right.row === 'LH' + '.'.repeat(14) && JSON.stringify(steps8(rightLast)[0].steps) === JSON.stringify([{ step: 1, value: 80 }, { step: 2, value: 127 }]),
      '< shifts Kick 2 left (step 1 wraps to step 16), > shifts it right (step 16 wraps to step 1), and each is sent: ' + JSON.stringify([left.row, right.row]));
    const rnd = [];
    for (let k = 0; k < 6; k++) { await evaluate(`${rowBtn(8, 'random')}.click()`); await sleep(100); const sent = hexes(await fresh()); rnd.push({ row: await gridRow(8), steps: sent.length ? steps8(sent[sent.length - 1]) : null }); }
    check(rnd.every(r => /^[H.]{16}$/.test(r.row) && (r.row.match(/H/g) || []).length >= 1 && r.steps && r.steps[0].steps.length === (r.row.match(/H/g) || []).length
      && r.steps[0].steps.every(s => s.value === 127 && r.row[s.step - 1] === 'H') && r.steps.slice(1).every(b => b.steps.length === 0)),
      'R clears Kick 2 and sets 1 to 16 random steps at HIGH (127), and sends it: ' + rnd.map(r => r.row).join(' '));
    // R keeps the automation (the user, 2026-11-24): Tune 64 on step 3, then R
    await evaluate("document.querySelector('#patEditGrid button.inst-name[data-inst=\"8\"]').click()"); await sleep(100);
    await evaluate("document.querySelector('#patEditGrid button.auto-param[data-k=\"2\"]').click()"); await sleep(100);
    await ptr('pointerdown', '#patEditGrid .auto-col[data-step="3"]', await colAt(3, 0.5)); await ptr('pointerup', null, await colAt(3, 0.5)); await sleep(200); await fresh();
    await evaluate(`${rowBtn(8, 'random')}.click()`); await sleep(200);
    const rKeep = { sent: hexes(await fresh()), val: await text('#patEditGrid .auto-col[data-step="3"] .auto-val') };
    const rKeepSteps = rKeep.sent.length ? steps8(rKeep.sent[rKeep.sent.length - 1]) : null;
    check(rKeep.val === '64' && rKeepSteps && rKeepSteps[0].steps.length >= 1 && JSON.stringify(rKeepSteps[2].steps) === '[{"step":3,"value":64}]' && rKeepSteps.slice(1).every((b, j) => j === 1 || b.steps.length === 0),
      'R sets new random trigs but keeps the automation (Tune 64 on step 3), and sends both: ' + JSON.stringify({ val: rKeep.val, blocks: rKeepSteps && rKeepSteps.map(b => b.steps.length) }));
    await evaluate(`${rowBtn(8, 'clear')}.click()`); await sleep(200);
    await evaluate("document.querySelector('#patEditGrid button.inst-name[data-inst=\"8\"]').click()"); await sleep(100); await fresh();
    // M: the instrument's Level (Kick 2: CC 27) to 0 and back; S: every other instrument's Level to 0 and back; Solo wins over Mute
    const lvl = id => evaluate(`document.querySelector('#strip-${id} .val').textContent`);
    const k2 = await lvl('kick2'), k1 = await lvl('kick1');
    const on = (i, a) => evaluate(`${rowBtn(i, a)}.classList.contains('on') + '|' + ${rowBtn(i, a)}.getAttribute('aria-pressed') + '|' + getComputedStyle(${rowBtn(i, a)}).backgroundColor`);
    await evaluate(`${rowBtn(8, 'mute')}.click()`); await sleep(50);
    const muted = { sent: hexes(await fresh()), btn: await on(8, 'mute'), lvl: await lvl('kick2') };
    await evaluate(`${rowBtn(8, 'mute')}.click()`); await sleep(50);
    const unmuted = { sent: hexes(await fresh()), btn: await on(8, 'mute'), lvl: await lvl('kick2') };
    check(/^\d+$/.test(k2) && +k2 > 0 && JSON.stringify(muted.sent) === '["B9 1B 00"]' && muted.btn === 'true|true|rgb(245, 197, 66)' && muted.lvl === '0'
      && JSON.stringify(unmuted.sent) === JSON.stringify(['B9 1B ' + P.hex([+k2])]) && /^false\|false\|/.test(unmuted.btn) && unmuted.lvl === k2,
      'M mutes Kick 2 (CC 27 = 0, the button yellow) and a second press gives back its Level (' + k2 + '): ' + JSON.stringify([muted, unmuted]));
    await evaluate(`${rowBtn(7, 'solo')}.click()`); await sleep(50);
    const soloed = { sent: hexes(await fresh()), btn: await on(7, 'solo') };
    const otherCcs = [8, 9, 10, 11, 12, 1, 2, 3, 4, 5, 6].map(i => P.ELEMENTS[i - 1].params[0].cc);
    check(JSON.stringify(soloed.sent) === JSON.stringify(otherCcs.map(c => 'B9 ' + P.hex([c]) + ' 00')) && /^true\|true\|rgb\((46, 232, 92|21, 145, 46)\)$/.test(soloed.btn),
      'S on Kick 1 sets the 11 other instruments\' Levels to 0 (the button green), and not Kick 1\'s: ' + JSON.stringify(soloed));
    await evaluate(`${rowBtn(7, 'mute')}.click()`); await sleep(50);
    const muteWhileSolo = hexes(await fresh());
    await evaluate(`${rowBtn(7, 'solo')}.click()`); await sleep(50);
    const unsolo = hexes(await fresh());
    await evaluate(`${rowBtn(7, 'mute')}.click()`); await sleep(50);
    const unmute1 = hexes(await fresh());
    check(muteWhileSolo.length === 0 && unsolo.length === 12 && unsolo.includes('B9 14 00') && unsolo.includes('B9 1B ' + P.hex([+k2])) && JSON.stringify(unmute1) === JSON.stringify(['B9 14 ' + P.hex([+k1])]),
      'Solo wins over Mute: muting soloed Kick 1 sends nothing; un-soloing gives the others their Levels back and then Kick 1 is muted (CC 20 = 0); un-muting gives its Level (' + k1 + ') back: ' + JSON.stringify({ muteWhileSolo, unsolo, unmute1 }));
    await evaluate(`${rowBtn(9, 'mute')}.click()`); await sleep(200); await fresh(); // past the time in which a CC from the unit is taken as the echo of one sent
    await fromUnit([0xB9, 31, 90]); await sleep(50);
    const knobWins = { btn: await on(9, 'mute'), sent: hexes(await fresh()) };
    await evaluate(`${rowBtn(9, 'mute')}.click()`); await sleep(50); const remute = hexes(await fresh());
    await evaluate(`${rowBtn(9, 'mute')}.click()`); await sleep(50); const reback = hexes(await fresh());
    check(/^false\|/.test(knobWins.btn) && knobWins.sent.length === 0 && JSON.stringify(remute) === '["B9 1F 00"]' && JSON.stringify(reback) === '["B9 1F 5A"]',
      'a Level the unit sends for a muted instrument (Snare, CC 31 = 90) unmutes it (the knob wins); muting again then gives back 90: ' + JSON.stringify({ knobWins, remute, reback }));
    // CLEAR PATTERN (top right, above the X column): 36 03 10 10 32 (16 steps, swing 50), then every instrument empty, as IK's editor
    const clrBtn = await evaluate(`(() => { const b = document.getElementById('btnClearPattern'), r = b.getBoundingClientRect(), x = document.querySelector('#patEditGrid tbody button.rowbtn[data-act=clear]').getBoundingClientRect(),
      t = document.getElementById('patEditGrid').getBoundingClientRect(), s = getComputedStyle(b), sx = getComputedStyle(document.querySelector('.topbar button.notes-off'));
      return { text: b.textContent, red: s.color === sx.color && s.borderTopColor === sx.borderTopColor, rightAligned: Math.abs(r.right - x.right) <= 4, above: r.bottom <= t.top }; })()`);
    check(clrBtn.text === 'CLEAR PATTERN' && clrBtn.red && clrBtn.rightAligned && clrBtn.above, 'CLEAR PATTERN is red (as All notes off), above the grid, right-aligned with the column of X buttons: ' + JSON.stringify(clrBtn));
    await fresh();
    await click('#btnClearPattern'); await sleep(600);
    const cleared13 = hexes(await fresh()), wantClear = ['10 10 32', '11 00 00 00 00', '12 00 00 00 00', '13 00 00 00 00', '14 00 00 00 00', '15 00 00 00 00', '16 00 00 00 00', '17 00 00 00 00 00 00 00 00', '18 00 00 00 00 00', '19 00 00 00 00 00 00', '1A 00 00 00 00', '1B 00 00 00 00', '1C 00 00 00 00'].map(x => H + '36 03 ' + x + ' F7');
    const clearedGrid = await evaluate(`[...document.querySelectorAll('#patEditGrid button.trig')].every(b => b.className === 'trig')`);
    const clearedSeq = await seqNow();
    check(JSON.stringify(cleared13) === JSON.stringify(wantClear) && clearedGrid && clearedSeq.len === '16' && clearedSeq.swing === '50' && clearedSeq.cols === 16 && / Changed here: \d+ clicks, all sent to the unit/.test(clearedSeq.info),
      'CLEAR PATTERN sends the length and swing (16, 50) and then every instrument empty, byte for byte as IK\'s editor, and the grid, Length and Swing show it: ' + JSON.stringify({ n: cleared13.length, first: cleared13[0], seq: [clearedSeq.len, clearedSeq.swing] }));
    // UNDO (0.5): CLEAR PATTERN can be taken back until the pattern is changed in another way
    check(!(await evaluate("document.getElementById('btnUndoPattern').disabled")), 'after CLEAR PATTERN, UNDO can be pressed');
    // REPEAT (0.5): Kick 2 steps 1 HIGH and 3 LOW, Snare step 2 HIGH; REPEAT to 32 copies the 16 steps once more and sets the length
    await evaluate(`${cell(8, 1)}.click(); ${cell(8, 3)}.click(); ${cell(8, 3)}.click(); ${cell(9, 2)}.click()`); await sleep(300); await fresh();
    const undoAfterClick = await evaluate("document.getElementById('btnUndoPattern').disabled");
    const repOpts = await evaluate("[...document.querySelectorAll('#patRepeat option')].map(o => o.value + '=' + o.textContent).join('|')");
    await evaluate("(() => { const s = document.getElementById('patRepeat'); s.value = '32'; s.dispatchEvent(new Event('change')); })()"); await sleep(600);
    const rep = { sent: hexes(await fresh()), k2: await gridRow(8), sn: await gridRow(9), seq: await seqNow() };
    const k2_16 = 'H.L' + '.'.repeat(13), sn16 = '.H' + '.'.repeat(14);
    check(undoAfterClick && repOpts.startsWith('=REPEAT|32=×2 → 32 (2 bars)|48=×3 → 48 (3 bars)|64=×4 → 64 (4 bars)') && rep.k2 === k2_16 + k2_16 && rep.sn === sn16 + sn16 && rep.seq.len === '32' && rep.seq.cols === 32
      && rep.sent.length === 13 && rep.sent[0] === H + '36 03 10 20 32 F7' && /Repeated steps 1-16 ×2: 32 steps \(2 bars\)/.test(rep.seq.info),
      'REPEAT ×2 (offered with ×3 and ×4, in bars) copies steps 1-16 to 17-32, sets Length 32, and sends the length and the 12 rows; a click in the grid had made CLEAR PATTERN no longer undoable: ' + JSON.stringify({ repOpts, k2: rep.k2, n: rep.sent.length, first: rep.sent[0] }));
    await click('#btnUndoPattern'); await sleep(600);
    const und = { sent: hexes(await fresh()), k2: await gridRow(8), seq: await seqNow(), dis: await evaluate("document.getElementById('btnUndoPattern').disabled") };
    check(und.k2 === k2_16 && und.seq.len === '16' && und.sent[0] === H + '36 03 10 10 32 F7' && und.sent.length === 3 && und.dis && /Undone: REPEAT to 32 steps/.test(und.seq.info),
      'UNDO takes REPEAT back: Length 16 and the rows as they were, sending the length and the two rows that changed; then it cannot be pressed: ' + JSON.stringify({ k2: und.k2, sent: und.sent }));
    // COPY / PASTE: drag across the step numbers 1 to 4, COPY, click step number 9, PASTE: steps 9-12 get steps 1-4 (Replace)
    const headAt = st => evaluate(`(() => { const th = document.querySelector('#patEditGrid thead th[data-step="${st}"]'); th.scrollIntoView({ block: 'center' }); const r = th.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`);
    const headPtr = (type, xy, shift) => evaluate(`(() => { const t = ${type === 'pointerdown' ? 'document.elementFromPoint(' + xy[0] + ', ' + xy[1] + ')' : 'window'}; t.dispatchEvent(new PointerEvent('${type}', { bubbles: true, button: 0, buttons: 1, pointerId: 1, clientX: ${xy[0]}, clientY: ${xy[1]}, shiftKey: ${!!shift} })); })()`);
    await evaluate(`${cell(8, 10)}.click(); ${cell(8, 11)}.click()`); await sleep(300); await fresh(); // steps 10 and 11 to be replaced (11 by empty)
    const hd1 = await headAt(1), hd4 = await headAt(4);
    await headPtr("pointerdown", hd1); await headPtr("pointermove", hd4); await headPtr("pointerup", hd4);
    const selCols = await evaluate("[...document.querySelectorAll('#patEditGrid thead th.sel')].map(t => t.dataset.step).join(',')");
    const copyOk = !(await evaluate("document.getElementById('btnCopySteps').disabled")) && await evaluate("document.getElementById('btnPasteSteps').disabled");
    await click('#btnCopySteps');
    const hd9 = await headAt(9); await headPtr("pointerdown", hd9); await headPtr("pointerup", hd9);
    await click('#btnPasteSteps'); await sleep(600);
    const pst = { sent: hexes(await fresh()), k2: await gridRow(8), sn: await gridRow(9), info: await text('#patEditInfo'), sel: await evaluate("[...document.querySelectorAll('#patEditGrid thead th.sel')].map(t => t.dataset.step).join(',')") };
    check(selCols === '1,2,3,4' && copyOk && pst.k2 === 'H.L.....H.L.....' && pst.sn === '.H.......H......' && pst.sent.length === 12 && pst.sel === '9,10,11,12' && /Pasted pattern \d+, steps 1-4 at step 9\./.test(pst.info),
      'dragging across the step numbers 1-4 selects them; COPY, then step number 9 and PASTE puts them at 9-12 for every instrument, replacing what was there (step 11 emptied, step 10 LOW), and sends the 12 rows: ' + JSON.stringify({ selCols, k2: pst.k2, sn: pst.sn, n: pst.sent.length }));
    await evaluate("document.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true }))"); await sleep(600);
    const pundo = { k2: await gridRow(8), sn: await gridRow(9), sent: hexes(await fresh()) };
    check(pundo.k2 === 'H.L......HH.....' && pundo.sn === sn16 && pundo.sent.length === 2, 'Ctrl+Z takes the PASTE back (Kick 2 steps 10 and 11 again, the Snare as before), sending the two rows that changed: ' + JSON.stringify(pundo));
    // the row copy button: copy on Kick 2, the others turn to paste; paste on Tom 1 (inst 1); a second press on the lit copy cancels
    const copyBtns = () => evaluate("[...document.querySelectorAll('#patEditGrid button.rowbtn[data-act=copy]')].map(b => b.classList.contains('on') ? 'C' : b.classList.contains('paste') ? 'p' : 'c').join('')");
    const c0 = await copyBtns();
    await evaluate(`${rowBtn(8, 'copy')}.click()`); const c1 = await copyBtns();
    await evaluate(`${rowBtn(8, 'copy')}.click()`); const c2 = await copyBtns();
    check(c0 === 'c'.repeat(12) && c1.split('').filter(x => x === 'p').length === 11 && c1.includes('C') && c2 === 'c'.repeat(12) && (await fresh()).length === 0,
      'the row copy button: pressed, it lights and the other 11 rows show paste; pressed again, all are copy again and nothing is sent: ' + JSON.stringify([c0, c1, c2]));
    await evaluate(`${rowBtn(8, 'copy')}.click()`); await evaluate(`${rowBtn(1, 'copy')}.click()`); await sleep(400);
    const rc = { t1: await gridRow(1), k2: await gridRow(8), sent: hexes(await fresh()), btns: await copyBtns(), undo: !(await evaluate("document.getElementById('btnUndoPattern').disabled")) };
    check(rc.t1 === rc.k2 && rc.t1 === 'H.L......HH.....' && rc.sent.length === 1 && rc.sent[0].startsWith(H + '36 03 11 ') && rc.btns === 'c'.repeat(12) && rc.undo,
      'pasting Kick 2\'s row onto Tom 1 copies its steps, sends Tom 1 (36 03 11), turns every button back to copy, and can be undone: ' + JSON.stringify(rc));
    await click('#btnUndoPattern'); await sleep(400); await fresh();
    check(await gridRow(1) === '.'.repeat(16), 'UNDO takes the row paste back (Tom 1 empty again)');
    // the pattern WIZARD: a dialog with the styles and a preview; the dice change the unlocked instruments only; LOAD INTO GRID sends
    // the pattern as CLEAR PATTERN does (36 03 10 LL SS, then the 12 instruments) and the style's Division (CC 12)
    const divBefore = await evaluate(`document.querySelector('#seqDivision button[aria-pressed="true"]').dataset.index`);
    await click('#btnWizard'); await sleep(100);
    const wiz0 = await evaluate(`(() => { const d = document.getElementById('wizDialog'); return { open: d.open, styles: [...document.querySelectorAll('#wizStyle option')].map(o => o.value).join(','),
      rows: document.querySelectorAll('#wizPreview tr').length, cols: document.querySelectorAll('#wizPreview tr:first-child td').length, go: document.getElementById('wizGo').disabled, fits: (w => w.scrollWidth <= w.clientWidth)(document.querySelector('.wiz-preview-wrap')) }; })()`);
    check(wiz0.open && wiz0.styles === 'rock,pop,funk,disco,house,techno,onedrop,bossa,shuffle,blues,waltz' && wiz0.rows >= 4 && wiz0.cols === 64 && !wiz0.go && wiz0.fits,
      'WIZARD opens a dialog with 11 styles and a preview of the pattern (Rock, 4 bars = 64 steps) that fits without scrolling, ready to load: ' + JSON.stringify(wiz0));
    await evaluate(`(() => { const s = document.getElementById('wizStyle'); s.value = 'blues'; s.dispatchEvent(new Event('change')); })()`); await sleep(50);
    await evaluate(`(() => { const b = document.getElementById('wizBars'); b.value = '2'; b.dispatchEvent(new Event('change')); })()`); await sleep(50);
    const previewRow = n => evaluate(`(() => { const r = [...document.querySelectorAll('#wizPreview tr')].find(t => t.querySelector('th').textContent === '${n}'); return r ? [...r.querySelectorAll('i')].map(i => i.classList.contains('on') ? 'x' : '-').join('') : null; })()`);
    await evaluate(`[...document.querySelectorAll('#wizLocks button')].find(b => /Snare/.test(b.textContent)).click()`); await sleep(50);
    const snare0 = await previewRow('Snare'), hats0 = [];
    for (let i = 0; i < 6; i++) { await click('#wizRoll'); await sleep(30); hats0.push(await previewRow('Kick 1')); }
    const snare1 = await previewRow('Snare'), lockText = await evaluate(`[...document.querySelectorAll('#wizLocks button')].find(b => /Snare/.test(b.textContent)).textContent`);
    check(snare0 && snare0.length === 24 && snare1 === snare0 && new Set(hats0).size > 1 && lockText === '🔒 Snare',
      'Blues, 2 bars (24 steps): with the Snare locked, 🎲 ROLL changes the other instruments (Kick 1 took ' + new Set(hats0).size + ' forms in 6 rolls) and leaves the Snare as it was: ' + snare0);
    const wizNotes = await evaluate(`document.querySelectorAll('#wizPreview i.on').length`);
    await shot('wizard');
    await fresh();
    await click('#wizGo'); await sleep(600);
    const wizSent = hexes(await fresh()), wizParts = wizSent.filter(x => x.startsWith(H + '36 03 ')).map(x => x.slice(H.length + 6, H.length + 8));
    const wizSeq = await seqNow(), wizGrid = await evaluate(`document.querySelectorAll('#patEditGrid button.trig:not([class="trig"])').length`);
    check(!await evaluate(`document.getElementById('wizDialog').open`) && wizSent.includes('B9 0C 00') && wizSent.some(x => x === H + '36 03 10 18 32 F7') && wizParts.join(',') === '10,11,12,13,14,15,16,17,18,19,1A,1B,1C'
      && wizSeq.len === '24' && wizSeq.swing === '50' && wizSeq.cols === 24 && wizGrid === wizNotes && /made by the wizard \(Blues \(12\/8\)\)/.test(wizSeq.info),
      'LOAD INTO GRID: Division 3 4 (CC 12 = 0), the length and swing (24, 50), then the 12 instruments, and the grid shows the ' + wizNotes + ' notes of the preview: ' + JSON.stringify({ wizParts, len: wizSeq.len, wizGrid, info: wizSeq.info.slice(0, 80) }));
    await shot('wizard-loaded-dark'); { const th = await evaluate(`document.documentElement.dataset.theme || ''`); await evaluate(`document.documentElement.dataset.theme = 'light'`); await sleep(50); await shot('wizard-loaded-light'); await evaluate(`document.documentElement.dataset.theme = '${th}'`); }
    await click('#btnStore'); await sleep(50);
    check(await evaluate(`document.getElementById('storeName').value`) === 'Blues (12/8)', 'STORE then offers the style\'s name as the pattern name');
    await click('#storeCancel'); await sleep(50);
    // back to the cleared 16-step pattern and the Division the checks below expect
    await evaluate(`document.querySelector('#seqDivision button[data-index="${divBefore}"]').click()`); await click('#btnClearPattern'); await sleep(600); await fresh();
    // ---------- the SONG tab: it is the song mode switch (11 04 01 when it opens, 11 04 00 when it is left; the user's design); it reads
    // the song when it opens (22 00 15, 37 04 00, as IK's editor reads them); every change sends the whole song (36 04 00 ...) and reads
    // it back. The mock has the user's song: 8 cells, 1 1 2 3 and four empty.
    await fresh();
    await showTab('song'); await sleep(300);
    const songCells = n => evaluate(`[...document.querySelectorAll('#songGrid .song-cell')].slice(0, ${n}).map(c => c.classList.contains('off') ? 'off' : c.querySelector('.song-pat').textContent || '-').join(' ')`);
    const songInfo = () => text('#songInfo');
    const s0 = { sent: hexes(await fresh()), cells: await songCells(9), info: await songInfo(), toggle: await evaluate(`!!document.getElementById('songMode')`),
      name3: await evaluate(`document.querySelector('#songGrid .song-cell[data-cell="3"] .song-name').textContent + '|' + document.querySelector('#patternNum').options[1].textContent`),
      n: await evaluate(`document.querySelectorAll('#songGrid .song-cell').length`), len: await evaluate(`document.getElementById('songLength').value`) };
    check(JSON.stringify(s0.sent) === JSON.stringify([H + '11 04 01 F7', H + '22 00 15 F7', H + '37 04 00 F7']) && s0.n === 64 && s0.cells === '1 1 2 3 - - - - off' && s0.len === '8' && !s0.toggle
      && s0.name3.split('|')[1] === '2: ' + s0.name3.split('|')[0] && /^The song: 8 cells, 4 set \(read from the unit at .*\)\. Song mode is ON on the unit\.$/.test(s0.info),
      'SONG tab: opening it switches song mode on (11 04 01; no switch of its own) and reads song mode (22 00 15) and the song (37 04 00); 64 cells, the 8 of the song numbered, 1 1 2 3 with their names, then four empty: ' + JSON.stringify(s0));
    // the lengths the editor has learned (pattern 3: read earlier, 64 steps; 1 and 2: never read here), and the timeline
    const songSteps = n => evaluate(`[...document.querySelectorAll('#songGrid .song-cell')].slice(0, ${n}).map(c => c.querySelector('.song-steps').textContent || '-').join('|')`);
    const timeline = () => evaluate(`(() => ({ blocks: [...document.querySelectorAll('#songBlocks .song-block')].map(b => b.textContent + (b.classList.contains('unknown') ? '?' : '') + (b.classList.contains('playing') ? '*' : '') + ':' + b.style.flexGrow).join(' '),
      ticks: [...document.querySelectorAll('#songTicks .song-tick')].map(t => t.textContent).join(' '), info: document.getElementById('songTimeInfo').textContent, head: !document.getElementById('songPlayhead').hidden }))()`);
    const t0 = { steps: await songSteps(5), tl: await timeline() };
    const tm = /at (\d+) BPM .*?, (\d) steps a beat/.exec(t0.tl.info), stepSec = tm ? 60 / (+tm[1] * +tm[2]) : 0, loop = (16 + 16 + 16 + 64) * stepSec;
    check(t0.steps === '? steps|? steps|? steps|64 steps|-' && t0.tl.blocks === '1?:16 1?:16 2?:16 3:64' && !t0.tl.head && stepSec > 0
      && t0.tl.info.startsWith('One loop of the song: about ' + Math.floor(Math.round(loop) / 60) + ':' + String(Math.round(loop) % 60).padStart(2, '0') + ' (112 steps) at ') && /Not known yet: the length of patterns 1, 2 \(drawn as 16 steps/.test(t0.tl.info) && /^0:00 .* ≈\d+:\d\d$/.test(t0.tl.ticks),
      'each cell shows its pattern\'s length as far as the editor has learned it (pattern 3 was read: 64 steps; 1 and 2: "? steps"), and the timeline has a block per set cell, as long as its steps (unknown ones hatched, as 16), the time in m:ss and one loop\'s length: ' + JSON.stringify(t0));
    // the unit's notice at the start of each pattern of the song (34 00 pp 62): the cell playing lights up, the next cell with that pattern
    const playingCells = () => evaluate(`[...document.querySelectorAll('#songGrid .song-cell.playing')].map(c => c.dataset.cell).join(',')`);
    const nt = p => [0xF0, 0x00, 0x21, 0x1A, 0x02, 0x02, 0x34, 0x00, p, 0x62, 0xF7];
    const play = [];
    for (const p of [1, 1, 2, 3, 1]) { await fromUnit(nt(p)); play.push(await playingCells()); }
    await sleep(300); await shot('song-playing');
    const tPlay = await timeline(), sentPlay = hexes(await fresh());
    // measured: two notices 4 steps apart (timed in the page), for pattern 1
    await evaluate(`window.__fromUnit(${JSON.stringify(nt(1))}); setTimeout(() => window.__fromUnit(${JSON.stringify(nt(2))}), ${Math.round(4 * stepSec * 1000)})`); await sleep(Math.round(4 * stepSec * 1000) + 200);
    const measured = { steps: await songSteps(4), playing: await playingCells() };
    await fromUnit([0xFC]); await sleep(50);
    const stopped = { playing: await playingCells(), head: (await timeline()).head };
    check(play.join(' ') === '1 2 3 4 1' && tPlay.head && /\*/.test(tPlay.blocks.split(' ')[0]) && sentPlay.length === 0 && measured.steps === '≈4 steps|≈4 steps|? steps|64 steps' && measured.playing === '3' && stopped.playing === '' && !stopped.head,
      'while the song plays, the unit\'s notices (34 00 pp 62) light the cell playing (1 1 2 3 1 -> cells 1 2 3 4 1) and its block, with a line on the timeline, and nothing is sent; a pattern\'s length is measured from them (≈4 steps); Stop clears it: ' + JSON.stringify({ play, measured, stopped }));
    const songCell = (i, part = 'song-set') => `document.querySelector('#songGrid .song-cell[data-cell="${i}"] .${part}')`;
    await evaluate(`${songCell(5)}.click()`); await sleep(50);
    const pick = await evaluate(`(() => { const p = document.getElementById('songPick'); return { open: !p.hidden, n: p.querySelectorAll('#songPickGrid button').length, title: document.getElementById('songPickTitle').textContent, focus: document.activeElement.dataset.p }; })()`);
    await shot('song-pick');
    await evaluate(`document.querySelector('#songPickGrid button[data-p="90"]').click()`); await sleep(300);
    await shot('song');
    const s1 = { sent: hexes(await fresh()), cells: await songCells(8), info: await songInfo(), closed: await evaluate(`document.getElementById('songPick').hidden`) };
    check(pick.open && pick.n === 100 && pick.title === 'Cell 5: choose a pattern' && pick.focus === '1' && s1.closed && JSON.stringify(s1.sent) === JSON.stringify([H + '36 04 00 08 1F 00 00 00 01 02 59 00 00 00 F7', H + '37 04 00 F7'])
      && s1.cells === '1 1 2 3 90 - - -' && /1 change sent; read back at .*: the unit has it\./.test(s1.info),
      'a click on cell 5 opens a 10 x 10 picker of the patterns; 90 sets it: the whole song is sent (mask 1F, pattern 90 = 59) and read back: ' + JSON.stringify({ pick, s1 }));
    await evaluate(`${songCell(2, 'song-x')}.click()`); await sleep(300);
    const s2 = { sent: hexes(await fresh()), cells: await songCells(8) };
    await evaluate(`(() => { const s = document.getElementById('songLength'); s.value = '10'; s.dispatchEvent(new Event('change')); })()`); await sleep(300);
    const s3 = { sent: hexes(await fresh()), cells: await songCells(11) };
    check(s2.sent[0] === H + '36 04 00 08 1D 00 00 00 01 02 59 00 00 00 F7' && s2.cells === '1 - 2 3 90 - - -' && s3.sent[0] === H + '36 04 00 0A 1D 00 00 00 01 02 59 00 00 00 00 00 F7' && s3.cells === '1 - 2 3 90 - - - - - off',
      '✕ empties cell 2 (mask 1D); Length 10 sends 10 cells, with a second mask byte: ' + JSON.stringify({ s2, s3 }));
    for (const n of ['3', '8']) { await evaluate(`(() => { const s = document.getElementById('songLength'); s.value = '${n}'; s.dispatchEvent(new Event('change')); })()`); await sleep(300); }
    const s4 = { sent: hexes(await fresh()).filter(x => /36 04/.test(x)), cells: await songCells(9) };
    check(JSON.stringify(s4.sent) === JSON.stringify([H + '36 04 00 03 05 00 00 01 F7', H + '36 04 00 08 05 00 00 00 01 00 00 00 00 00 F7']) && s4.cells === '1 - 2 - - - - - off',
      'Length 3 and then 8 again: the cells past 3 are emptied, as IK\'s editor does: ' + JSON.stringify(s4));
    const tabNow = () => evaluate(`document.querySelector('.tab-btn.active').dataset.tab`);
    await showTab('drum'); await sleep(200);
    const s5a = { sent: hexes(await fresh()), tab: await tabNow() };
    await evaluate(`window.__settings[21] = 1`); await fromUnit([0xF0, 0x00, 0x21, 0x1A, 0x02, 0x02, 0x27, 0x00, 0x15, 0x01, 0xF7]); await sleep(300); // SONG pressed on the unit
    const s5b = { sent: hexes(await fresh()), tab: await tabNow(), info: await songInfo() };
    await evaluate(`window.__settings[21] = 0`); await fromUnit([0xF0, 0x00, 0x21, 0x1A, 0x02, 0x02, 0x27, 0x00, 0x15, 0x00, 0xF7]); await sleep(200); // and again
    const s5c = { sent: hexes(await fresh()), tab: await tabNow() };
    check(JSON.stringify(s5a.sent) === JSON.stringify([H + '11 04 00 F7']) && s5a.tab === 'drum' && JSON.stringify(s5b.sent) === JSON.stringify([H + '22 00 15 F7', H + '37 04 00 F7']) && s5b.tab === 'song' && /Song mode is ON on the unit\./.test(s5b.info)
      && s5c.sent.length === 0 && s5c.tab === 'drum',
      'leaving the SONG tab switches song mode off (11 04 00); SONG pressed on the unit (27 00 15 01) opens the tab and reads the song, without sending song mode; pressed again (27 00 15 00), back to the tab before: ' + JSON.stringify({ s5a, s5b, s5c }));
    await showTab('song'); await sleep(300); await fresh();
    await evaluate(`window.__songIgnored = true`);
    await evaluate(`${songCell(6)}.click()`); await sleep(50); await evaluate(`document.querySelector('#songPickGrid button[data-p="7"]').click()`); await sleep(300);
    const s6 = { cells: await songCells(8), info: await songInfo() };
    await evaluate(`window.__songIgnored = false`); await fresh();
    check(s6.cells === '1 - 2 - - - - -' && /is not the one sent: the unit kept its own, shown here\./.test(s6.info), 'a change the unit does not keep: the read-back shows the unit\'s song, and says so: ' + JSON.stringify(s6));
    await evaluate(`window.__song = [0x04, 0x0F, 0x62, 0x62, 0x63, 0x00]`);
    await fromUnit([0xF0, 0x00, 0x21, 0x1A, 0x02, 0x02, 0x34, 0x02, 0x01, 0xF7]); await sleep(300);
    const s7 = { sent: hexes(await fresh()), cells: await songCells(5), len: await evaluate(`document.getElementById('songLength').value`) };
    check(s7.sent.includes(H + '37 04 00 F7') && s7.cells === '99 99 100 1 off' && s7.len === '4', 'the unit\'s notice that its song changed (34 02 01): the song is read again: ' + JSON.stringify(s7));
    await click('#btnClearSong'); await sleep(300);
    const s8 = { sent: hexes(await fresh()).filter(x => /36 04/.test(x)), cells: await songCells(5), confirm: await evaluate(`window.__confirms[window.__confirms.length - 1]`) };
    check(JSON.stringify(s8.sent) === JSON.stringify([H + '36 04 00 04 00 00 00 00 00 F7']) && s8.cells === '- - - - off' && /^Empty all 4 set cells of the song on the unit\?/.test(s8.confirm),
      'CLEAR SONG asks, then empties every cell (the length stays): ' + JSON.stringify(s8));
    // in song mode the unit refuses a pattern change (01 35 06, the user's unit, 2026-11-26): the line says why
    await evaluate(`window.__reply = b => b[6] === 0x35 ? [0xF0, 0x00, 0x21, 0x1A, 0x02, 0x02, 0x01, 0x35, 0x06, 0xF7] : null`);
    const backOnSong = await tabNow();
    await evaluate(`(() => { const s = document.getElementById('patternNum'); s.value = '9'; s.dispatchEvent(new Event('change')); })()`); await sleep(200);
    const songRefused = await text('#patternInfo');
    await evaluate(`window.__reply = null`);
    check(backOnSong === 'song' && /^Could not select pattern 9: .*01 35 06.*The unit is in song mode, in which it does not change pattern: leave the SONG tab \(or press SONG on the unit\) to switch it off\.$/.test(songRefused),
      'a pattern change the unit refuses in song mode (01 35 06) says why: ' + songRefused);
    await fresh(); await evaluate(`window.__settings[21] = 0`); await fromUnit([0xF0, 0x00, 0x21, 0x1A, 0x02, 0x02, 0x27, 0x00, 0x15, 0x00, 0xF7]); await sleep(200); // song mode off on the unit
    const offTab = { tab: await tabNow(), sent: hexes(await fresh()) };
    check(offTab.tab === 'drum' && offTab.sent.length === 0, 'song mode switched off on the unit, on the SONG tab: back to the tab before (Kits), and nothing sent: ' + JSON.stringify(offTab));
    await evaluate(`window.__song = [0x08, 0x0F, 0x00, 0x00, 0x00, 0x01, 0x02, 0x00, 0x00, 0x00, 0x00]; window.__settings[21] = 0`);
    await showTab('patterns'); await sleep(50); await fresh();
    // later hits (the second bitfield; pattern 37 as the unit sent it after a Roll type 3 4 roll): shown in the grid, and set step by
    // step in the hits panel (right-click on a step)
    await choosePattern(37); await sleep(600); await fresh();
    const lateCells = () => evaluate(`[...document.querySelectorAll('#patEditGrid button.trig[data-inst="9"]')].filter(b => b.classList.contains('high')).map(b => b.dataset.step + (b.classList.contains('late-only') ? '-' : '') + (b.classList.contains('has-late') ? '+' + Math.round(parseFloat(b.style.getPropertyValue('--late')) * 12) : '')).join(' ')`);
    const late0 = await lateCells();
    check(late0 === '1 5 9 10-+4 11-+8 13 14-+4', 'pattern 37: the Snare\'s later hits show where they play (twelfths of the step), and steps with the later hit only are marked: ' + late0);
    const snareStep = n => `document.querySelector('#patEditGrid button.trig[data-inst="9"][data-step="${n}"]')`;
    await evaluate(`${snareStep(10)}.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))`); await sleep(50);
    const panel = () => evaluate(`(() => { const p = document.getElementById('hitsPanel'); return { open: !p.hidden, title: document.getElementById('hitsTitle').textContent, on: [...p.querySelectorAll('button.tw')].filter(b => b.classList.contains('on')).map(b => b.dataset.k).join(','), info: document.getElementById('hitsInfo').textContent }; })()`);
    const p0 = await panel();
    const box = k => evaluate(`document.querySelector('#hitsPanel button.tw[data-k="${k}"]').click()`);
    const snareWrite = steps => P.hex(P.sysex.writePatternPart(9, [steps.map(([step, main, late]) => Object.assign({ step, value: 127 }, main ? {} : { main: false }, late != null ? { late } : {}))]));
    const base = [[1, 1], [5, 1], [9, 1], [11, 0, 7], [13, 1], [14, 0, 3]];
    const withStep10 = x => [...base.slice(0, 3), [10, ...x], ...base.slice(3)];
    await box(0); await sleep(80); const w1 = hexes(await fresh()), p1 = await panel();
    await box(6); await sleep(80); const w2 = hexes(await fresh()), p2 = await panel();
    await box(6); await sleep(80); const w3 = hexes(await fresh());
    await box(0); await sleep(80); const w4 = hexes(await fresh()), p4 = await panel(), late4 = await lateCells();
    check(p0.open && p0.title === 'Snare, step 10' && p0.on === '4' && /^One hit, 4\/12 of a step after the step, velocity 127\.$/.test(p0.info)
      && JSON.stringify(w1) === JSON.stringify([snareWrite(withStep10([1, 3]))]) && p1.on === '0,4'
      && JSON.stringify(w2) === JSON.stringify([snareWrite(withStep10([1, 5]))]) && p2.on === '0,6' && /and one 6\/12 of a step later/.test(p2.info)
      && JSON.stringify(w3) === JSON.stringify(['F0 00 21 1A 02 02 36 03 19 00 00 00 00 00 00 F7', snareWrite(withStep10([1]))]) // a later hit taken away: the row empty first (the unit keeps later hits otherwise)
      && JSON.stringify(w4) === JSON.stringify([snareWrite(base)]) && p4.on === '' && /^No trigger/.test(p4.info) && late4 === '1 5 9 11-+8 13 14-+4',
      'right-click on Snare step 10 opens its hits (the later hit at 4/12); the boxes add the hit on the step, move the later hit to 6/12, take it away (sending the row empty first, as the unit keeps a later hit a write leaves out), and with no hit left the step is empty, each sent at once: ' + JSON.stringify({ p0, p1: p1.on, p2: p2.on, p4: p4.on, late4, writes: [w1, w2, w3, w4].map(w => w.length) }));
    await box(5); await sleep(80); const silentTry = { sent: hexes(await fresh()).length, info: (await panel()).info, grey: await evaluate(`[...document.querySelectorAll('#hitsPanel button.tw.silent')].map(b => b.dataset.k).join(',')`) };
    await box(9); await sleep(80); const w5 = hexes(await fresh()), late5 = await lateCells();
    check(silentTry.sent === 0 && /^Not set: the unit keeps a later hit 5\/12/.test(silentTry.info) && silentTry.grey === '1,2,5,7,10,11', 'the twelfths the unit keeps but does not play (1, 2, 5, 7, 10, and 11, which plays two hits) are greyed and cannot be set: ' + JSON.stringify(silentTry));
    check(JSON.stringify(w5) === JSON.stringify([snareWrite(withStep10([0, 8]))]) && late5 === '1 5 9 10-+9 11-+8 13 14-+4', 'on an empty step a box makes a trigger (HIGH) with that hit only: ' + late5);
    await evaluate(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`); await sleep(30);
    const closed = !(await panel()).open;
    await evaluate(`document.querySelector('#patEditGrid button.rowbtn[data-inst="9"][data-act=right]').click()`); await sleep(80);
    const w6 = hexes(await fresh()), late6 = await lateCells();
    check(closed && late6 === '2 6 10 11-+9 12-+8 14 15-+4' && w6.length === 2 && w6[0] === 'F0 00 21 1A 02 02 36 03 19 00 00 00 00 00 00 F7' && /^F0 00 21 1A 02 02 36 03 19 0F /.test(w6[1]), 'Esc closes the panel; ▶︎ moves the later hits with their steps (the row is sent empty first, since steps 11 and 14 lose theirs): ' + late6);
    const midiRow = await evaluate(`[...document.querySelectorAll('#patternBody tr')].map(r => r.textContent).find(t => /Velocity/.test(t) && /later/.test(t)) || ''`);
    check(/00 4C/.test(midiRow) && /10 = 127, later 03 only/.test(midiRow), 'the MIDI panel shows the second bitfield and the later hits: ' + midiRow.slice(0, 160));
    await choosePattern(3); await sleep(600); await fresh();
    // the running step: the step numbers are circles, and the one being played lights, counted from the unit's Start in clock ticks
    const stepNums = await evaluate(`(() => { const n = [...document.querySelectorAll('#patEditGrid thead .stepnum')], r = n[0].getBoundingClientRect(), s = getComputedStyle(n[0]);
      return { n: n.length, text: n.map(x => x.textContent).join(','), round: s.borderRadius === '50%' && Math.round(r.width) === 16 && Math.round(r.height) === 16, lit: n.filter(x => x.classList.contains('now')).length }; })()`);
    check(stepNums.n === 16 && stepNums.text === Array.from({ length: 16 }, (_, i) => i + 1).join(',') && stepNums.round && stepNums.lit === 0,
      'the step numbers above the grid are 16 x 16 circles, none lit while nothing plays: ' + JSON.stringify(stepNums));
    const litStep = () => evaluate(`[...document.querySelectorAll('#patEditGrid thead .stepnum.now')].map(x => x.textContent).join(',')`);
    const unitTicksN = n => evaluate(`for (let i = 0; i < ${n}; i++) window.__fromUnit([0xF8])`);
    await fromUnit([0xFA]); await unitTicksN(1); const run1 = await litStep();
    await unitTicksN(5); const run1b = await litStep(); await unitTicksN(1); const run2 = await litStep();
    await unitTicksN(6 * 14); const run16 = await litStep(); await unitTicksN(6); const runWrap = await litStep();
    await fromUnit([0xB9, 12, 0]); await sleep(30); await unitTicksN(8); const run34 = await litStep(); // 3/4: 8 ticks a step
    await fromUnit([0xB9, 12, 2]); await sleep(30);
    await fromUnit([0xFC]); await sleep(30); const runStop = await litStep();
    check(run1 === '1' && run1b === '1' && run2 === '2' && run16 === '16' && runWrap === '1' && run34 === '14' && runStop === '' && (await fresh()).length === 0,
      'with the unit playing, the lit step follows its clock from Start: 6 ticks a step in 4/4 (step 1, still 1 after 6 ticks, 2 on the 7th, 16, then back to 1 at the length), 8 a step in 3/4, and none after Stop: ' + JSON.stringify({ run1, run1b, run2, run16, runWrap, run34, runStop }));
    await evaluate(`window.__patterns[3] = ${p3Before}`); // the mock's pattern 3 as it was, for the checks below
    await evaluate("document.getElementById('btnReadPattern').click()"); await sleep(500); await fresh();
    // STORE on the Kits tab: the same dialog, for the kit (its name by default) and the kit slot (the current one by default)
    await showTab('drum');
    const kitWas = await evaluate("document.getElementById('kitNum').value"), kitNameBefore = await evaluate(`window.__kitNames[${kitWas}] || ''`);
    const storeKitBtn = await evaluate(`(() => { const b = document.getElementById('btnStoreKit'), x = document.querySelector('.topbar button.notes-off'), s = getComputedStyle(b), sx = getComputedStyle(x);
      return { text: b.textContent, red: s.color === sx.color && s.borderTopColor === sx.borderTopColor, after: b.previousElementSibling.querySelector('#kitNum') != null }; })()`);
    await click('#btnStoreKit'); await sleep(50);
    const kdlg = await evaluate(`(() => ({ open: document.getElementById('storeDialog').open, title: document.getElementById('storeTitle').textContent, nameLab: document.getElementById('storeNameLabel').textContent,
      slotLab: document.getElementById('storeSlotLabel').textContent, name: document.getElementById('storeName').value, max: document.getElementById('storeName').maxLength, slot: document.getElementById('storeSlot').value,
      n: document.getElementById('storeSlot').options.length, info: document.getElementById('storeInfo').textContent }))()`);
    check(storeKitBtn.text === 'STORE' && storeKitBtn.red && storeKitBtn.after && kdlg.open && kdlg.title === 'Store kit' && kdlg.nameLab === 'Kit name' && kdlg.slotLab === 'Kit' && kdlg.slot === kitWas
      && kdlg.name === kitNameBefore.slice(0, 17) && kdlg.max === 17 && kdlg.n === 100 && /^Stores the kit the unit is playing now/.test(kdlg.info) && (await fresh()).length === 0,
      'STORE on the Kits tab (red, beside the Kit list) opens the dialog for a kit: its name, its slot (' + kitWas + ') chosen, 100 kit slots, names up to 17 characters; nothing is sent yet: ' + JSON.stringify(kdlg));
    await click('#storeCancel'); await sleep(30);
    const tooLong = await (async () => { await click('#btnStoreKit'); await sleep(30); await evaluate(`document.getElementById('storeName').maxLength = 99; document.getElementById('storeName').value = 'X'.repeat(18); document.getElementById('storeGo').click()`); await sleep(100);
      const r = { open: await evaluate("document.getElementById('storeDialog').open"), info: await text('#storeInfo'), sent: (await fresh()).length }; await click('#storeCancel'); return r; })();
    check(tooLong.open && /name can have at most 17 characters/.test(tooLong.info) && tooLong.sent === 0, 'a kit name longer than 17 characters is refused, and nothing is sent: ' + tooLong.info);
    // a muted instrument: the dialog says its Level 0 would be stored
    await showTab('patterns'); await evaluate(`document.querySelector('#patEditGrid button.rowbtn[data-inst="8"][data-act="mute"]').click()`); await sleep(50); await fresh();
    await showTab('drum'); await click('#btnStoreKit'); await sleep(30);
    const mutedInfo = await text('#storeWarn'), mutedWarn = await evaluate(`(() => { const w = document.getElementById('storeWarn'), s = getComputedStyle(w), b = document.querySelector('.banner b'), i = w.querySelector('.info-icon');
      return { shown: !w.hidden, first: w.previousElementSibling.id === 'storeTitle', colour: s.color === getComputedStyle(b).color, bold: +s.fontWeight >= 600, icon: !!i && getComputedStyle(i).borderRadius === '50%' && i.textContent === 'i',
        inInfo: /Muted/.test(document.getElementById('storeInfo').textContent) }; })()`);
    await click('#storeCancel');
    await showTab('patterns'); await evaluate(`document.querySelector('#patEditGrid button.rowbtn[data-inst="8"][data-act="mute"]').click()`); await sleep(50); await fresh(); await showTab('drum');
    check(/Muted or soloed [(]M and S, on the Kits and Patterns tabs[)]: Kick 2 is at Level 0 now, so 0 would be stored as its Level[.] Turn M and S off first/.test(mutedInfo) && mutedWarn.shown && mutedWarn.first && mutedWarn.colour && !mutedWarn.bold && mutedWarn.icon && !mutedWarn.inInfo,
      'with Kick 2 muted, the kit STORE dialog says first, in its own paragraph in the warning colour (not bold) after a round i, that its Level 0 would be stored: ' + JSON.stringify({ mutedInfo, mutedWarn }));
    check(await evaluate("(() => { document.getElementById('btnStoreKit').click(); const h = document.getElementById('storeWarn').hidden; document.getElementById('storeCancel').click(); return h; })()"), 'with nothing muted or soloed, the warning is not shown');
    // storing into kit 42: 37 00 00, 11 01 0A, 28 00 2A 00 + the kit as read, 28 01 2A 00 + name, the name read back, then 33 2A and a kit read
    const kitBytes = await evaluate('window.__kitData');
    await click('#btnStoreKit'); await sleep(30);
    await evaluate(`document.getElementById('storeName').value = 'MY KIT'; document.getElementById('storeSlot').value = '42'; document.getElementById('storeGo').click()`); await sleep(1500);
    const kStoredMsgs = hexes(await fresh());
    const kafter = { dlg: await evaluate("document.getElementById('storeDialog').open"), info: await text('#kitInfo'), sel: await evaluate("document.getElementById('kitNum').value"),
      opt: await evaluate("document.getElementById('kitNum').options[41].textContent"), kept: await evaluate('JSON.stringify(window.__storedKits && window.__storedKits[42])') };
    check(kStoredMsgs[0] === H + '37 00 00 F7' && kStoredMsgs[1] === H + '11 01 0A F7' && kStoredMsgs[2] === H + '28 00 2A 00 ' + P.hex(kitBytes) + ' F7'
      && kStoredMsgs[3] === H + '28 01 2A 00 ' + P.hex(Array.from('MY KIT', c => c.charCodeAt(0))) + ' F7' && kStoredMsgs[4] === H + '29 01 2A 00 F7' && kStoredMsgs[5] === H + '33 2A F7' && kStoredMsgs.slice(6).includes(H + '37 00 00 F7')
      && kafter.kept === JSON.stringify(kitBytes),
      'kit STORE reads the kit, sends 11 01 0A, the kit as read (28 00 2A 00) and the name (28 01 2A 00), reads the name back, then selects kit 42 and reads it, as IK\'s editor does: ' + JSON.stringify(kStoredMsgs.slice(0, 7).map(h => h.slice(18, 36))));
    check(!kafter.dlg && /^Kit 42 “MY KIT” stored on the unit at \d\d:\d\d:\d\d: the kit and its name acknowledged, name read back\.$/.test(kafter.info) && kafter.sel === '42' && kafter.opt === '42: MY KIT',
      'after storing the kit, the dialog closes, the line says it was stored, and the Kit list is on 42 with the new name: ' + JSON.stringify(kafter));
    // ◀ and ▶ beside the Kit list: one kit down or up, selected on the unit as choosing it in the list does (33 kk)
    await fresh(); await click('#kitNext'); await sleep(400);
    const kNext = { sent: hexes(await fresh()), val: await evaluate("document.getElementById('kitNum').value") };
    await click('#kitPrev'); await sleep(400);
    const kPrev = { sent: hexes(await fresh()), val: await evaluate("document.getElementById('kitNum').value") };
    await evaluate("document.getElementById('kitNum').value = '100'; document.getElementById('kitNum').dispatchEvent(new Event('change'))"); await sleep(400); await fresh();
    await click('#kitNext'); await sleep(400);
    const kWrapUp = { sent: hexes(await fresh()), val: await evaluate("document.getElementById('kitNum').value") };
    await click('#kitPrev'); await sleep(400); const kWrapDown = { sent: hexes(await fresh()), val: await evaluate("document.getElementById('kitNum').value") };
    await evaluate("document.getElementById('kitNum').value = '42'; document.getElementById('kitNum').dispatchEvent(new Event('change'))"); await sleep(400); await fresh();
    check(kNext.val === '43' && kNext.sent[0] === H + '33 2B F7' && kPrev.val === '42' && kPrev.sent[0] === H + '33 2A F7' && kWrapUp.val === '1' && kWrapUp.sent[0] === H + '33 01 F7' && kWrapDown.val === '100' && kWrapDown.sent[0] === H + '33 64 F7',
      '▶ selects the next kit (33 2B), ◀ the one before (33 2A); they wrap round, as the DATA knob on the unit does: ▶ at 100 goes to 1, ◀ at 1 to 100: ' + JSON.stringify({ kNext: kNext.val, kPrev: kPrev.val, kWrapUp, kWrapDown }));
    // IK SAVE and IK LOAD (Kits tab): after STORE on the Kit row; files in IK's editor's kit format (.unodrp, the 74 kit bytes)
    const ikKitBtns = await evaluate(`(() => { const s = document.getElementById('btnStoreKit'), a = s.nextElementSibling, b = a.nextElementSibling;
      return { ids: a.id + ',' + b.id, labels: a.textContent + ',' + b.textContent, row: Math.abs(a.getBoundingClientRect().top - s.getBoundingClientRect().top) <= 4 && Math.abs(b.getBoundingClientRect().top - s.getBoundingClientRect().top) <= 4 }; })()`);
    check(ikKitBtns.ids === 'btnIkSaveKit,btnIkLoadKit' && ikKitBtns.labels === 'IK SAVE,IK LOAD' && ikKitBtns.row, 'IK SAVE and IK LOAD come after STORE on the Kit row: ' + JSON.stringify(ikKitBtns));
    await fresh(); await click('#btnIkSaveKit'); await sleep(300);
    const kSave = { sent: hexes(await fresh()), file: await lastDownload(), info: await text('#kitInfo'), kit: await evaluate('window.__kitData') };
    check(kSave.sent[0] === H + '37 00 00 F7' && kSave.file && kSave.file.name === '042 MY KIT.unodrp' && JSON.stringify(kSave.file.bytes) === JSON.stringify(kSave.kit)
      && /^Kit 42 “MY KIT” saved at \d\d:\d\d:\d\d as “042 MY KIT\.unodrp”: the kit the unit is playing, read from it just now\.$/.test(kSave.info),
      'IK SAVE reads the kit (37 00 00) and downloads its 74 bytes as “042 MY KIT.unodrp” (number, space, name): ' + JSON.stringify({ sent: kSave.sent, name: kSave.file && kSave.file.name, n: kSave.file && kSave.file.bytes.length, info: kSave.info }));
    await stubFileClicks(); await click('#btnIkLoadKit'); await sleep(30);
    const kPick = await evaluate('window.__fileClicks.join()');
    await chooseFile('ikKitFile', IKF.PATTERN_097, 'not a kit.unodrp'); await sleep(200);
    const kBad = { sent: (await fresh()).length, info: await text('#kitInfo') };
    await chooseFile('ikKitFile', IKF.KIT_097, IKF.KIT_097_NAME); await sleep(300);
    const kLoad = { sent: hexes(await fresh()).map(h => h.split(' ').map(x => parseInt(x, 16))), info: await text('#kitInfo') };
    const kWant = P.decodeKitFile(IKF.KIT_097).fields.filter(f => f.cc != null), kOrder = [...kWant.filter(f => f.kind === 'sound'), ...kWant.filter(f => f.kind !== 'sound')];
    check(kPick === 'ikKitFile|.unodrp' && /^Not loaded: “not a kit\.unodrp” is not a kit file as IK's editor saves them/.test(kBad.info) && kBad.sent === 0
      && kLoad.sent.length === 57 && kLoad.sent.every((m, i) => m[0] === 0xB9 && m[1] === kOrder[i].cc && m[2] === kOrder[i].ccValue)
      && /^“097 Fudgey Bunkers\.unodrp” loaded at \d\d:\d\d:\d\d: its sounds, levels and knobs \(57 values\) sent to the unit, which plays them as kit 42\. Press STORE to keep it\. STORE offers “Fudgey Bunkers”, the name in the file name\.$/.test(kLoad.info),
      'IK LOAD asks for a .unodrp file; a file that is not a kit is refused and nothing sent; a kit file is sent as its 57 CCs, the 12 sounds first: ' + JSON.stringify({ kPick, bad: kBad.info, n: kLoad.sent.length, info: kLoad.info }));
    await click('#btnStoreKit'); await sleep(30);
    const kOffered = await evaluate("document.getElementById('storeName').value"); await click('#storeCancel');
    check(kOffered === 'Fudgey Bunkers', 'after IK LOAD the STORE dialog offers the name from the file name: ' + kOffered);
    // ARCHIVE and RESTORE (the user's design, 2026-11-25): all 100 kits / patterns in one file; the unit on Sync USB meanwhile, and stopped
    const bulkDone = async () => { for (let i = 0; i < 900 && await evaluate("document.getElementById('bulkCancel').textContent") !== 'CLOSE'; i++) await sleep(50); };
    const bulkState = () => evaluate(`(() => { const d = document.getElementById('bulkDialog'), $ = id => document.getElementById(id);
      return { open: d.open, title: $('bulkTitle').textContent, go: $('bulkGo').textContent, goHidden: $('bulkGo').hidden, goOff: $('bulkGo').disabled, first: !$('bulkFirst').hidden, cancel: $('bulkCancel').textContent,
        list: [...$('bulkList').children].map(li => li.textContent), listShown: !$('bulkList').hidden, confirm: !$('bulkConfirmRow').hidden, verify: $('bulkVerify').dataset.state, info: $('bulkInfo').textContent, warn: $('bulkWarnText').textContent }; })()`);
    const archiveText = async () => { const d = await lastDownload(); return d && { name: d.name, text: Buffer.from(d.bytes).toString('utf8') }; };
    const at = (list, h, from = 0) => list.findIndex((x, i) => i >= from && x === h);
    const kit5 = (await evaluate('window.__kitData')).slice(); kit5[14] = 0x11; kit5[15] = 0x22;
    await evaluate(`window.__kitBank[5] = ${JSON.stringify(kit5)}; window.__kitNames[5] = 'FIVE'; window.__settings[12] = 0; window.__syncLag = 2; window.__dl.length = 0`); await fresh(); // the unit on Sync INTERNAL, slow to report a new Sync mode
    const aBtns = await evaluate(`(() => { const f = document.getElementById('ikKitFile'), a = f.nextElementSibling, b = a.nextElementSibling, l = document.getElementById('btnIkLoadKit').getBoundingClientRect(), sv = document.getElementById('btnIkSaveKit').getBoundingClientRect(), ra = a.getBoundingClientRect(), rb = b.getBoundingClientRect();
      return { ids: a.id + ',' + b.id, labels: a.textContent + ',' + b.textContent, pairGap: Math.round(rb.left - ra.right), ikGap: Math.round(l.left - sv.right), gapBefore: Math.round(ra.left - l.right), red: getComputedStyle(b).color === getComputedStyle(document.getElementById('btnStoreKit')).color }; })()`);
    check(aBtns.ids === 'btnArchiveKits,btnRestoreKits' && aBtns.labels === 'ARCHIVE,RESTORE' && aBtns.pairGap === aBtns.ikGap && aBtns.gapBefore > aBtns.pairGap && aBtns.red,
      'ARCHIVE and RESTORE come after IK SAVE and IK LOAD, a pair as close as those (RESTORE red, as STORE): ' + JSON.stringify(aBtns));
    await evaluate("document.getElementById('btnArchiveKits').click()"); await sleep(100);
    const aOpen = await bulkState();
    check(aOpen.open && aOpen.title === 'Archive all kits' && aOpen.go === 'ARCHIVE' && !aOpen.goOff && !aOpen.first && !aOpen.listShown && !aOpen.confirm && /changes to the current kit that are not stored are lost/.test(aOpen.warn) && /Sync mode is set to USB/.test(aOpen.warn) && (await fresh()).length === 0,
      'ARCHIVE opens its dialog first (what it does, and that unstored changes are lost and the Sync mode is set to USB meanwhile), sending nothing: ' + JSON.stringify(aOpen));
    await evaluate("document.getElementById('bulkGo').click()"); await bulkDone();
    const aDone = { st: await bulkState(), sent: hexes(await fresh()), file: await archiveText(), sync: await evaluate('window.__settings[12]'), note: await evaluate("localStorage.getItem('uno-editor-bulk-sync')"), kit: await evaluate("document.getElementById('kitNum').value") };
    const aArch = aDone.file && P.decodeArchive(aDone.file.text, 'kit');
    const iUsb = at(aDone.sent, H + '21 00 0C 01 F7'), iStop = at(aDone.sent, 'FC'), iFirst = at(aDone.sent, H + '33 01 F7'), iLastRead = at(aDone.sent, H + '29 01 64 00 F7');
    const iStop2 = at(aDone.sent, 'FC', iLastRead), iBack = at(aDone.sent, H + '21 00 0C 00 F7', iLastRead), iSel = at(aDone.sent, H + '33 2A F7', iBack);
    check(aDone.sent[0] === H + '22 00 0C F7' && iUsb > 0 && iStop > iUsb && iFirst > iStop && aDone.sent.slice(iFirst, iFirst + 4).join() === [H + '33 01 F7', H + '14 F7', H + '37 00 00 F7', H + '29 01 01 00 F7'].join()
      && aDone.sent.slice(0, iSel).filter(h => h.startsWith(H + '37 00 00')).length === 100 && iStop2 > iLastRead && iBack > iStop2 && iSel > iBack && aDone.sync === 0 && aDone.note === 'null' && aDone.kit === '42'
      && !aDone.sent.some(h => /^F0 00 21 1A 02 02 28 /.test(h)),
      'ARCHIVE reads the Sync mode (22 00 0C), sets USB (21 00 0C 01) and sends Stop; then for each kit 33 kk, 14, 37 00 00 and its name; then Stop again, INTERNAL back (21 00 0C 00), and kit 42 selected again; nothing stored: ' + JSON.stringify({ first: aDone.sent.slice(0, 6), n: aDone.sent.length, sync: aDone.sync, n37: aDone.sent.filter(h => h.startsWith(H + '37 00 00')).length, after1: aDone.sent.slice(iFirst, iFirst + 4), idx: [iUsb, iStop, iFirst, iLastRead, iStop2, iBack, iSel], note: aDone.note, kit: aDone.kit, info: aDone.st.info }));
    check(aDone.file && /^\d{4}-\d\d-\d\d_\d\d-\d\d-\d\d\.unodrkits$/.test(aDone.file.name) && aArch.ok && aArch.items[0].name === 'My First Kit' && aArch.items[4].name === 'FIVE' && JSON.stringify(aArch.items[4].bytes) === JSON.stringify(kit5)
      && JSON.stringify(aArch.items[0].bytes) === JSON.stringify(await evaluate('window.__kitData')) && JSON.parse(aDone.file.text).items[4].file === '005 FIVE.unodrp'
      && aDone.st.cancel === 'CLOSE' && aDone.st.goHidden && /^All 100 kits read and saved as “\d{4}-.*\.unodrkits” at \d\d:\d\d:\d\d\. Sync mode is back to INTERNAL and the unit is stopped\. The unit is on kit 42 again\.$/.test(aDone.st.info),
      'the archive downloads as “date_time.unodrkits”: all 100 kits, each as read (kit 5 its own bytes) with its name, and the dialog says so: ' + JSON.stringify({ name: aDone.file && aDone.file.name, problems: aArch && aArch.problems, info: aDone.st.info }));
    check(aDone.sent.slice(iBack).filter(h => h === H + '22 00 0C F7').length === 3 && aDone.sent.slice(iUsb, iStop).filter(h => h === H + '22 00 0C F7').length === 3,
      'the unit answers the old Sync mode twice after each change: the editor reads it again (3 reads) until it reports the one sent, and does not call it a failure');
    await evaluate('window.__syncLag = 0');
    await click('#bulkCancel'); await sleep(400); await fresh(); // the kit read after kit 42 is selected again
    // a request the unit does not answer (a real unit, kit 11, 2026-11-25: it sent the kit by itself and did not answer the name
    // request): it is asked again, and the run goes on
    await evaluate("window.__dropped = []; window.__reply = b => { const h = b.map(x => x.toString(16).padStart(2, '0')).join(' '); if ((h.endsWith('29 01 0b 00 f7') || h.endsWith('33 22 f7')) && !window.__dropped.includes(h)) { window.__dropped.push(h); return []; } return null; }");
    await evaluate("document.getElementById('btnArchiveKits').click()"); await sleep(50);
    await evaluate("document.getElementById('bulkGo').click()"); await bulkDone();
    const aRetry = { st: await bulkState(), sent: hexes(await fresh()), file: await archiveText() };
    await evaluate('window.__reply = null; window.__dl.length = 1'); // as the STOP check below expects: one ARCHIVE download before it
    const rArch = aRetry.file && P.decodeArchive(aRetry.file.text, 'kit');
    check(rArch && rArch.ok && aRetry.sent.filter(h => h === H + '29 01 0B 00 F7').length === 2 && aRetry.sent.filter(h => h === H + '33 22 F7').length === 2
      && / 2 reads were asked again, as the unit did not answer the first time\. Sync mode is back/.test(aRetry.st.info) && /^All 100 kits read and saved/.test(aRetry.st.info),
      'ARCHIVE asks again when the unit does not answer a read (the name of kit 11) or a select (kit 34), and finishes: ' + aRetry.st.info);
    await click('#bulkCancel'); await sleep(400); await fresh();
    // STOP: once the kit being read is done
    await evaluate("document.getElementById('btnArchiveKits').click()"); await sleep(50);
    await evaluate("document.getElementById('bulkGo').click(); document.getElementById('bulkCancel').click()"); await bulkDone();
    const aStop = { st: await bulkState(), dl: await evaluate('window.__dl.length'), sent: hexes(await fresh()), sync: await evaluate('window.__settings[12]') };
    check(/^Stopped before kit 1: nothing was saved\. Sync mode is back to INTERNAL/.test(aStop.st.info) && aStop.dl === 1 && aStop.sync === 0 && !aStop.sent.slice(0, at(aStop.sent, H + '33 2A F7')).some(h => h.startsWith(H + '37 00 00')),
      'STOP during ARCHIVE stops before the next kit: nothing saved, and the Sync mode put back: ' + aStop.st.info);
    await click('#bulkCancel'); await sleep(400); await fresh();
    // RESTORE: a file that is not an archive of kits is refused, and nothing sent
    await stubFileClicks(); await evaluate("document.getElementById('btnRestoreKits').click()"); await sleep(30);
    const rPick = await evaluate('window.__fileClicks.join()');
    const enc = t => Array.from(Buffer.from(t, 'utf8'));
    const asPatterns = JSON.stringify(Object.assign(JSON.parse(aDone.file.text), { kind: 'patterns' }));
    await chooseFile('restoreKitsFile', enc(asPatterns), 'x.unodrkits'); await sleep(200);
    const rBad = { info: await text('#kitInfo'), open: await evaluate("document.getElementById('bulkDialog').open"), sent: (await fresh()).length };
    check(rPick === 'restoreKitsFile|.unodrkits' && /^Not restored: “x\.unodrkits” is not an archive of all 100 kits as ARCHIVE saves them \(an archive of patterns, not of kits\)\. Nothing was sent\.$/.test(rBad.info) && !rBad.open && rBad.sent === 0,
      'RESTORE asks for a .unodrkits file; an archive of patterns is refused before anything is sent: ' + JSON.stringify(rBad));
    // RESTORE: only onto the firmware the archive was made from (the user, 2026-11-25)
    await chooseFile('restoreKitsFile', enc(JSON.stringify(Object.assign(JSON.parse(aDone.file.text), { firmware: '01.02 ##.## ##.##' }))), 'old.unodrkits'); await sleep(200);
    const rFw = { info: await text('#kitInfo'), open: await evaluate("document.getElementById('bulkDialog').open"), sent: (await fresh()).length };
    await chooseFile('restoreKitsFile', enc(JSON.stringify(Object.assign(JSON.parse(aDone.file.text), { firmware: null }))), 'none.unodrkits'); await sleep(200);
    const rFw2 = { info: await text('#kitInfo'), open: await evaluate("document.getElementById('bulkDialog').open") };
    check(JSON.parse(aDone.file.text).firmware === '01.03 ##.## ##.##' && /^Not restored: “old\.unodrkits” was archived from a unit with firmware 01\.02, and this unit has 01\.03\. .*Nothing was sent\.$/.test(rFw.info) && !rFw.open && rFw.sent === 0
      && /^Not restored: “none\.unodrkits” does not say which firmware it was archived from, and this unit has 01\.03\./.test(rFw2.info) && !rFw2.open,
      'the archive keeps the unit\'s firmware; RESTORE refuses an archive from other firmware (01.02 onto 01.03), or one that does not say, before anything is sent: ' + JSON.stringify([rFw.info, rFw2.info]));
    // RESTORE: kit 7 gets kit 5's bytes and a new name; CONFIRM only with the switch on
    const rj = JSON.parse(aDone.file.text); rj.items[6].name = 'SEVEN'; rj.items[6].data = rj.items[4].data;
    await evaluate('window.__storedKits = {}');
    await chooseFile('restoreKitsFile', enc(JSON.stringify(rj)), aDone.file.name); await sleep(200);
    const rOpen = await bulkState();
    await evaluate("document.getElementById('bulkConfirm').click()"); await sleep(30);
    const rArmed = await bulkState();
    check(rOpen.open && rOpen.title === 'Restore all kits' && rOpen.go === 'CONFIRM' && rOpen.goOff && rOpen.first && rOpen.listShown && rOpen.list.length === 100 && rOpen.list[0] === '1: My First Kit' && rOpen.list[6] === '7: SEVEN' && rOpen.list[9] === '10: (no name)'
      && rOpen.verify === 'on' && /there is no undo/.test(rOpen.warn) && !rArmed.goOff && (await fresh()).length === 0,
      'a good archive opens RESTORE: the names in it, Check on, ARCHIVE THE UNIT FIRST, and CONFIRM only once “Replace all 100 kits” is on; nothing sent yet: ' + JSON.stringify({ title: rOpen.title, go: [rOpen.go, rOpen.goOff, rArmed.goOff], list: rOpen.list.slice(0, 3) }));
    await evaluate("document.getElementById('bulkGo').click()"); await bulkDone();
    const rDone = { st: await bulkState(), sent: hexes(await fresh()), stored: await evaluate('window.__storedKits'), names: await evaluate('window.__kitNames'), sync: await evaluate('window.__settings[12]') };
    const i1 = at(rDone.sent, H + '11 01 0A F7');
    check(Object.keys(rDone.stored).length === 100 && JSON.stringify(rDone.stored[7]) === JSON.stringify(kit5) && JSON.stringify(rDone.stored[5]) === JSON.stringify(kit5) && rDone.names[7] === 'SEVEN' && rDone.names[1] === 'My First Kit'
      && rDone.sent.slice(i1, i1 + 3).map(h => h.slice(0, 30)).join() === [H + '11 01 0A F7', H + '28 00 01 00 ', H + '28 01 01 00 '].map(h => h.slice(0, 30)).join() && rDone.sent.filter(h => h === H + '11 01 0A F7').length === 100
      && i1 > at(rDone.sent, H + '21 00 0C 01 F7') && rDone.sync === 0 && !rDone.sent.slice(i1, at(rDone.sent, H + '28 01 64 00 ') + 1).some(h => h.startsWith(H + '33 '))
      && /^All 100 kits stored\. Checked: all 100 read back exactly as in the archive\. Sync mode is back to INTERNAL and the unit is stopped\. The unit is on kit 42 again\.$/.test(rDone.st.info),
      'CONFIRM stores every kit into its slot (11 01 0A, 28 00 kk 00 + data, 28 01 kk 00 + name; no selecting), then reads all 100 back and finds them as in the archive; the Sync mode is put back: ' + JSON.stringify({ n: Object.keys(rDone.stored).length, info: rDone.st.info }));
    await click('#bulkCancel'); await sleep(400); await fresh();
    // patterns: the unit on Sync EXTERNAL; ARCHIVE, then RESTORE of that archive, checked. Pattern 78 has the Cowbell part a real
    // second-hand unit had (2026-11-25): a byte more than the editor reads, so it is archived as sent, marked, and left alone by RESTORE
    const odd78 = [...P.patternMaskBytes([4]), 0x10, 0x01, 0x00, 0x00, 0x22, 0x44, 0x00, 0x03, 0x03, 0x03, 0x03, 0x7F, 0x7F, 0x7F, 0x7F, 0x7F, 0x00, 0x00, 0x00, 0x00];
    await evaluate('window.__patterns[78] = ' + JSON.stringify({ 0: [...P.patternMaskBytes([4]), 0x10, 0x32], 4: odd78 }));
    const patsBefore = await evaluate('JSON.parse(JSON.stringify(window.__patterns))');
    await evaluate("window.__settings[12] = 2; window.__dl.length = 0"); await fresh();
    await evaluate("document.getElementById('btnArchivePatterns').click()"); await sleep(50);
    const pOpen = await bulkState();
    const ikWarn = await evaluate(`(() => { const w = document.getElementById('bulkIkWarn'), y = document.getElementById('bulkWarn'); return { shown: !w.hidden && w.offsetHeight > 0, text: w.textContent, icon: !!w.querySelector('svg.warn-icon'), above: w.getBoundingClientRect().bottom <= y.getBoundingClientRect().top, red: getComputedStyle(w).color !== getComputedStyle(y).color }; })()`);
    check(ikWarn.shown && ikWarn.text === 'It is recommended to close the Official IK UNO Drum Editor and prevent communication from other MIDI devices or applications during this process.' && ikWarn.icon && ikWarn.above && ikWarn.red,
      'the ARCHIVE dialog warns in red, above the yellow note, to close IK\'s editor: ' + JSON.stringify(ikWarn));
    await evaluate("document.getElementById('bulkGo').click()"); await bulkDone();
    const pDone = { st: await bulkState(), sent: hexes(await fresh()), file: await archiveText(), sync: await evaluate('window.__settings[12]') };
    const pArch = pDone.file && P.decodeArchive(pDone.file.text, 'pattern');
    const replyOf = (p, ii) => { const pt = patsBefore[p] || {}, mask = pt[0] ? pt[0].slice(0, 2) : [0, 0], blocks = [0, 4, 4, 4, 4, 4, 4, 8, 5, 6, 4, 4, 4][ii];
      return [0xF0, 0x00, 0x21, 0x1A, 0x02, 0x02, 0x00, 0x37, 0x03, ii, ...(pt[ii] || (ii ? [...mask, ...Array(blocks).fill(0)] : [...mask, 0x10, 0x32])), 0xF7]; };
    const pFileWant = p => { const head = P.decodePatternPart(replyOf(p, 0)); return P.patternFileFromReplies(new Map([0, ...head.instruments].map(ii => [ii, replyOf(p, ii)]))); };
    const pOk = pArch && pArch.ok && pArch.items.every(it => JSON.stringify(it.bytes) === JSON.stringify(pFileWant(it.slot)));
    const p78 = pArch && pArch.items[77], why78 = 'Cowbell: 1 bytes after the last block';
    check(pArch && pArch.ok && JSON.stringify(p78.skip) === JSON.stringify([why78]) && pArch.items.filter(it => it.skip).length === 1 && JSON.parse(pDone.file.text).items[77].problems[0] === why78 && !('problems' in JSON.parse(pDone.file.text).items[76])
      && pDone.st.info.includes('1 of them does not read as the editor expects, and is kept exactly as the unit sent it, marked so that RESTORE leaves that slot alone: pattern 78 (' + why78 + ').'),
      'ARCHIVE does not stop at a pattern it cannot read all of (78): it keeps it as the unit sent it, with "problems" in the archive, and says so: ' + pDone.st.info);
    check(pOpen.title === 'Archive all patterns' && pDone.sent[0] === H + '22 00 0C F7' && at(pDone.sent, H + '21 00 0C 01 F7') > 0 && pDone.sync === 2 && pOk && pArch.items[0].name === 'My First Pattern'
      && /^\d{4}-.*\.unodrpatterns$/.test(pDone.file.name) && pDone.sent.filter(h => h.startsWith(H + '35 00 ')).length === 101 && /^All 100 patterns read and saved as .* Sync mode is back to EXTERNAL and the unit is stopped\. The unit is on pattern \d+ again\.$/.test(pDone.st.info),
      'ARCHIVE on the Patterns tab: Sync EXTERNAL to USB and back; every pattern (35 00 pp, 14, 37 03 00 and its instruments, its name) in a .unodrpatterns file, each part byte for byte as the unit sent it: ' + JSON.stringify({ ok: pOk, problems: pArch && pArch.problems.slice(0, 3), info: pDone.st.info }));
    await click('#bulkCancel');
    await chooseFile('restorePatternsFile', enc(pDone.file.text), pDone.file.name); await sleep(200);
    const prOpen = await evaluate("({ confirm: document.getElementById('bulkConfirmText').textContent, warn: document.getElementById('bulkWarnText').textContent, li: document.querySelectorAll('#bulkList li')[77].textContent })");
    await evaluate("document.getElementById('bulkConfirm').click()"); await sleep(30);
    await evaluate("window.__patterns[78] = { 0: [0, 0, 0x08, 0x32] }"); // changed on the unit since: RESTORE must leave it so
    await evaluate("document.getElementById('bulkGo').click()"); await bulkDone();
    const prDone = { st: await bulkState(), sent: hexes(await fresh()), sync: await evaluate('window.__settings[12]'), p78: await evaluate('JSON.stringify(window.__patterns[78])') };
    const ip = at(prDone.sent, H + '11 01 0A F7');
    check(prOpen.confirm === 'Replace 99 of the 100 patterns on the unit' && /^Every pattern on the unit \(1 to 100\) except 78 \(marked when archived/.test(prOpen.warn) && / \(left as it is\)$/.test(prOpen.li)
      && prDone.p78 === JSON.stringify({ 0: [0, 0, 8, 0x32] }) && !prDone.sent.some(h => h.startsWith(H + '28 03 4E ') || h.startsWith(H + '35 00 4E '))
      && prDone.st.info.includes('99 patterns stored. Left as it is on the unit, as it was marked when archived: pattern 78 (' + why78 + '). Checked: all 99 stored read back exactly as in the archive.'),
      'RESTORE leaves the marked pattern 78 alone (not stored, not checked) and says so: ' + JSON.stringify({ prOpen, info: prDone.st.info }));
    check(prDone.sent[ip + 1].startsWith(H + '28 03 01 60 ') && /^F0 00 21 1A 02 02 28 0[23] 01 /.test(prDone.sent[ip + 2])
      && prDone.sent.filter(h => h === H + '11 01 0A F7').length === 99 && prDone.sync === 2,
      'RESTORE of that archive stores the patterns as STORE does (part 00 first, flagged 60, then the instruments with steps) and reads them back the same: ' + JSON.stringify([prDone.sent[ip + 1], prDone.sent[ip + 2], prDone.st.info]));
    await click('#bulkCancel'); await sleep(600); await fresh(); // the pattern read after it is selected again
    // RESET and RANDOM (right of the Kit row): CCs rsent at once, sound first for each element
    const kitToolBox = await evaluate(`(() => { const t = document.getElementById('kitTools'), row = t.parentElement.getBoundingClientRect(), r = t.getBoundingClientRect(), b = [...t.querySelectorAll('button:not(.toggle)')];
      return { labels: b.map(x => x.textContent).join(','), right: Math.abs(row.right - r.right) <= 2, sameRow: Math.abs(r.top - document.getElementById('btnStoreKit').getBoundingClientRect().top) <= 4 }; })()`);
    check(kitToolBox.labels === 'RANDOMISE,RESET' && kitToolBox.right && kitToolBox.sameRow, 'RANDOMISE and RESET are on the Kit row with STORE, at its right end: ' + JSON.stringify(kitToolBox));
    const ccOf = h => { const b = h.split(' ').map(x => parseInt(x, 16)); return b[0] === 0xB9 ? [b[1], b[2]] : null; };
    await fresh();
    await click('#btnResetKit'); await sleep(100);
    const resetSent = hexes(await fresh()).map(ccOf), resetWant = [];
    const resetBase = { kick1: { snap: 64, fmTune: 0, fmAmount: 0, sweep: 0 }, kick2: { snap: 64 }, snare: { snap: 64, lpf: 127 }, chh: { tune: 0 }, ohh: { tune: 0 }, clap: { decay: 0 } };
    for (const e of P.ELEMENTS) {
      resetWant.push([e.sound, 1]);
      for (const p of P.paramsFor(e, 1)) {
        const own = (resetBase[e.id] || {})[p.id];
        resetWant.push([p.cc, p.id === 'level' ? 127 : p.kind === 'select' ? P.selectValue(p, own || 0) : own != null ? own : p.id === 'tune' ? 64 : 127]);
      }
    }
    const resetKnobs = await evaluate(`[...document.querySelectorAll('#sec-kick1 .ctl')].map(c => (c.querySelector('.name') || {}).textContent + '=' + (c.querySelector('.val') || {}).textContent).join(' ')`);
    check(JSON.stringify(resetSent) === JSON.stringify(resetWant) && resetSent.some(([c, v]) => c === 40 && v === 0) && resetSent.some(([c, v]) => c === 38 && v === 0) && !resetSent.some(([c]) => c === 37)
      && /^Kit reset at /.test(await text('#kitInfo')) && await evaluate(`document.querySelector('#sec-kick1 .sec-sound').value`) === '1',
      'RESET sends sound 1 (An), Level 127, Tune 64 and Decay 127 for every element, Snap 64, Kick 1 FM Tune, FM Amount and Sweep 0, Snare LPF 127, both hi-hats Tune 1 (CC 0) and Clap Decay 0, and the knobs follow: ' + resetKnobs);
    const levelCcs = new Set(P.ELEMENTS.map(e => e.params[0].cc)), randomProblems = [];
    for (let k = 0; k < 8; k++) {
      await click('#btnRandomKit'); await sleep(60);
      const rsent = hexes(await fresh()).map(ccOf);
      let i = 0;
      for (const e of P.ELEMENTS) {
        const [sc, sound] = rsent[i++] || [];
        if (sc !== e.sound || !(sound >= 1 && sound <= 5)) { randomProblems.push(e.id + ': sound ' + sc + '=' + sound); break; }
        const rexpect = P.paramsFor(e, sound).filter(p => p.id !== 'level');
        if (e.analog && sound > 1 && rexpect.map(p => p.id).sort().join() !== 'decay,tune') randomProblems.push(e.id + ': PCM controls ' + rexpect.map(p => p.id));
        for (const p of rexpect) {
          const [c, v] = rsent[i++] || [];
          const okV = p.kind === 'select' ? (p.values || []).includes(v) || (!p.values && v >= 0 && v <= 127) : v >= p.min && v <= p.max;
          if (c !== p.cc || !okV) randomProblems.push(e.id + ' ' + p.id + ': ' + c + '=' + v);
        }
      }
      if (i !== rsent.length) randomProblems.push('extra CCs: ' + JSON.stringify(rsent.slice(i)));
      if (rsent.some(x => x && levelCcs.has(x[0]))) randomProblems.push('a Level was sent');
    }
    check(randomProblems.length === 0 && /^Kit randomised at /.test(await text('#kitInfo')),
      'RANDOMISE (8 times) sends a sound 1-5 for each element, then random values for its controls: all of them with An on the analog elements, only Tune and Decay with a PCM sound, never a Level: ' + JSON.stringify(randomProblems.slice(0, 5)));
    // Exclude An (beside RANDOMISE): off at first; on, the analog elements never get An (sound 1), the others still get 1-5; kept in the browser
    const exOff = await evaluate(`document.getElementById('randExcludeAn').getAttribute('aria-checked')`);
    await click('#randExcludeAn'); await fresh();
    const exSounds = {};
    for (let k = 0; k < 12; k++) {
      await click('#btnRandomKit'); await sleep(60);
      const xs = hexes(await fresh()).map(ccOf).filter(Boolean);
      for (const e of P.ELEMENTS) { const hit = xs.find(([c]) => c === e.sound); if (hit) (exSounds[e.id] = exSounds[e.id] || new Set()).add(hit[1]); }
    }
    const exAn = P.ELEMENTS.filter(e => e.analog && exSounds[e.id] && exSounds[e.id].has(1)).map(e => e.id);
    const exPcmOne = P.ELEMENTS.some(e => !e.analog && exSounds[e.id] && exSounds[e.id].has(1));
    const exKept = await evaluate(`localStorage.getItem('uno-editor-exclude-an')`), exInfo = await text('#kitInfo');
    await click('#randExcludeAn'); await fresh();
    check(exOff === 'false' && exAn.length === 0 && exPcmOne && exKept === 'true' && /PCM only, no An/.test(exInfo) && P.ELEMENTS.every(e => exSounds[e.id]),
      'Exclude An: off at first; on, 12 RANDOMISEs never give An to Kick 1, Kick 2, Snare, the hi-hats or Clap (the PCM-only elements still get sound 1), kept in the browser: ' + JSON.stringify({ exOff, exAn, exPcmOne, exKept, exInfo }));
    // M, S and R in each Kits section: M and S are the pattern grid's Mute and Solo (one state, shown on both tabs); R randomises one element
    const secBtns = await evaluate(`[...document.querySelectorAll('#sections .section')].map(s => [...s.querySelectorAll('.sec-head button.rowbtn')].map(b => b.textContent).join('')).join(',')`);
    const bothOn = (ii, act) => evaluate(`[...document.querySelectorAll('button.rowbtn[data-inst="${ii}"][data-act="${act}"]')].map(b => b.classList.contains('on') + ':' + (b.closest('#sections') ? 'kits' : 'grid')).sort().join(',')`);
    await fresh();
    await click('#sec-kick2 button.rowbtn[data-act=mute]'); await sleep(50);
    const kMute = { sent: hexes(await fresh()), on: await bothOn(8, 'mute') };
    await showTab('patterns'); await evaluate(`document.querySelector('#patEditGrid button.rowbtn[data-inst="7"][data-act="solo"]').click()`); await sleep(50); await showTab('drum');
    const kSolo = { sent: hexes(await fresh()).length, on: await bothOn(7, 'solo') };
    await click('#sec-kick1 button.rowbtn[data-act=solo]'); await sleep(50); await click('#sec-kick2 button.rowbtn[data-act=mute]'); await sleep(50);
    const kOff = { sent: hexes(await fresh()), mute: await bothOn(8, 'mute'), solo: await bothOn(7, 'solo') };
    check(secBtns === Array(12).fill('MSR').join(',') && JSON.stringify(kMute.sent) === '["B9 1B 00"]' && kMute.on === 'true:grid,true:kits' && kSolo.sent === 10 && kSolo.on === 'true:grid,true:kits'
      && kOff.mute === 'false:grid,false:kits' && kOff.solo === 'false:grid,false:kits' && kOff.sent.includes('B9 1B 7F') && kOff.sent.length === 11,
      'every Kits section has M, S and R; M and S there are the same Mute and Solo as on the pattern grid, lit on both tabs whichever is pressed: ' + JSON.stringify({ kMute, kSolo, kOff: kOff.sent.length }));
    await click('#sec-snare button.rowbtn[data-act=random]'); await sleep(60);
    const oneRandom = hexes(await fresh()).map(ccOf), snare = P.ELEMENTS.find(e => e.id === 'snare'), snareCcs = new Set([snare.sound, ...snare.params.slice(1).map(p => p.cc)]);
    const snareSound = oneRandom[0] && oneRandom[0][1], snareWant = snareSound ? P.paramsFor(snare, snareSound).filter(p => p.id !== 'level').map(p => p.cc) : [];
    check(oneRandom.length >= 3 && oneRandom[0][0] === snare.sound && snareSound >= 1 && snareSound <= 5 && JSON.stringify(oneRandom.slice(1).map(x => x[0])) === JSON.stringify(snareWant) && oneRandom.every(x => snareCcs.has(x[0]))
      && /^Snare randomised at /.test(await text('#kitInfo')),
      'R in the Snare section randomises the Snare only, by the RANDOMISE rules (sound ' + snareSound + ', then ' + (snareSound === 1 ? 'all its knobs' : 'Tune and Decay') + '), not its Level: ' + JSON.stringify(oneRandom));
    await chooseKit(kitWas); await sleep(600); await fresh(); // back to the kit the checks below expect
    await showTab('patterns');
    await showTab('midi');

    // parts that arrive without the editor asking (as with IK's editor open on the same port): pattern 98, as a unit sent it
    await evaluate(`window.__pushed = ${JSON.stringify(require('./pattern-samples')[98])}; window.__pushed.forEach((m, i) => setTimeout(() => window.__fromUnit(m), 20 * i))`); await sleep(400);
    const pushed = { summary: await text('#patternSummary'), rows: await evaluate(`document.querySelectorAll('#patternGrid tr').length - 1`), sent: (await fresh()).length };
    check(/, sent by the unit at \d\d:\d\d:\d\d: 16 steps, swing 50, 6 instruments with steps \(Rim, Kick 1, Kick 2, Snare, Closed HH, Open HH\)\.$/.test(pushed.summary) && pushed.rows === 6 && pushed.sent === 0,
      'pattern parts the unit sends without being asked are shown too, and nothing is sent: ' + JSON.stringify(pushed));
    await showTab('drum');
    await choosePattern(3); await sleep(400);
    check(JSON.stringify(hexes(await fresh())) === JSON.stringify([H + '35 00 03 F7']) && await text('#patternInfo') === 'Pattern 3 “4-BAR HRDFLR” chosen: the unit acknowledged it.', 'choosing the pattern the unit is already on: acknowledged, and no notice (as on the unit)');
    await fromUnit([0xF0, 0x00, 0x21, 0x1A, 0x02, 0x02, 0x34, 0x00, 0x07, 0x07, 0xF7]); await sleep(50);
    check(await evaluate(`${q('#patternNum')}.value`) === '7' && /^The unit is on pattern 7 \(it said so at /.test(await text('#patternInfo')), 'a pattern notice the unit sends by itself (34 00 07 07) moves the Pattern list to 7');
    await sleep(300); await fresh(); // the editor read the pattern after that notice
    await fromUnit([0xF0, 0x00, 0x21, 0x1A, 0x02, 0x02, 0x34, 0x00, 0x60, 0x62, 0xF7]); await sleep(50);
    check(await evaluate(`${q('#patternNum')}.value`) === '7' && (await fresh()).length === 0, 'a notice with two different numbers (34 00 60 62, seen in song mode) leaves the list alone, and nothing is sent in reply');
    // a second press of Connect while it is still reading does nothing
    await click('#btnConnect'); await sleep(150);
    const whileBusy = await text('#btnConnect');
    await click('#btnConnect'); await waitConnected();
    const sentWhile = hexes(await fresh());
    check(/^Loading \d+%$/.test(whileBusy) && sentWhile.length === 228 && sentWhile.filter(h => h.startsWith(H + '37 03 ')).length === 8 && sentWhile.filter(h => h.startsWith(H + '22 00 ')).length === 16 && sentWhile.filter(h => h === H + '12 F7').length === 1 && sentWhile.filter(h => h === H + '14 F7').length === 1
      && sentWhile.filter(h => h.startsWith(H + '29 01 ')).length === 101 && sentWhile.filter(h => h.startsWith(H + '29 02 ')).length === 100,
      'pressing Connect again while it is still reading ("' + whileBusy + '") does nothing: one version query, one kit read, each setting, every name and the 8 parts of the pattern once (' + sentWhile.length + ' requests)');
    // the unit's port goes away while the names are being read: they are dropped, and the button says Connect again
    await click('#btnConnect');
    for (let i = 0; i < 50 && !/^Loading ([8-9]|\d\d)/.test(await text('#btnConnect')); i++) await sleep(20); // past the settings (14 of 214 steps, under 7%), into the kit names
    await evaluate(`window.__access.outputs.delete('out1'); window.__fire(window.__output)`); await sleep(1700);
    check(JSON.stringify(await kitLabels()) === JSON.stringify(kitList0) && JSON.stringify(await patternLabels()) === JSON.stringify(patternList0) && await text('#btnConnect') === 'Connect' && !await connectBusy()
      && /^Reading the kit names stopped: the unit's MIDI port changed, so the names were dropped\.$/.test(await text('#kitInfo')),
      'the unit\'s port goes away while the kit names are read: the kit and pattern names are dropped (both lists are 1 to 100 again), the line beside the Kit list says so, and the button says Connect again: ' + await text('#kitInfo'));
    check((await Promise.all(P.SETTINGS.filter(st => !st.panel).map(st => swState(st.label)))).every(r => r.state === 'unknown') && await text('#settingsInfo') === 'Not connected: Connect reads them from the unit.',
      'and the settings switches go back to not known');
    await fresh();
    await evaluate(`window.__access.outputs.set('out1', window.__output); window.__fire(window.__output)`); await sleep(300); await waitConnected();
    const relabelled = { kits: (await kitLabels()).filter((t, i) => t !== String(i + 1)).length, patterns: (await patternLabels()).filter((t, i) => t !== String(i + 1)).length, sent: (await fresh()).length };
    check(relabelled.kits === 100 && relabelled.patterns === 100 && relabelled.sent === 228, 'when the port is back, the editor connects by itself and reads everything again: ' + JSON.stringify(relabelled));
    await fresh();
    // an ARCHIVE or RESTORE that could not put the Sync mode back (the page closed meanwhile): the next Connect offers to
    await evaluate(`localStorage.setItem('uno-editor-bulk-sync', JSON.stringify({ raw: 0, name: 'INTERNAL', at: '2026-11-25T10:00:00.000Z', port: 'UNO Drum' })); window.__settings[12] = 1`);
    await click('#btnConnect'); await waitConnected();
    for (let i = 0; i < 100 && !await evaluate("document.getElementById('bulkDialog').open"); i++) await sleep(50);
    const offer = { open: await evaluate("document.getElementById('bulkDialog').open"), title: await text('#bulkTitle'), go: await text('#bulkGo'), cancel: await text('#bulkCancel'), text: await text('#bulkText') };
    await fresh(); await evaluate("document.getElementById('bulkGo').click()"); await sleep(400);
    const offerDone = { sent: hexes(await fresh()), sync: await evaluate('window.__settings[12]'), note: await evaluate("localStorage.getItem('uno-editor-bulk-sync')"), open: await evaluate("document.getElementById('bulkDialog').open") };
    check(offer.open && offer.title === 'Sync mode' && offer.go === 'PUT IT BACK TO INTERNAL' && offer.cancel === 'LEAVE IT ON USB' && /could not put it back/.test(offer.text)
      && offerDone.sent.includes(H + '21 00 0C 00 F7') && offerDone.sync === 0 && offerDone.note === 'null' && !offerDone.open,
      'after an ARCHIVE or RESTORE that could not put the Sync mode back, Connect offers to: PUT IT BACK TO INTERNAL sends 21 00 0C 00: ' + JSON.stringify({ offer, sent: offerDone.sent }));
    await fresh();
    check(errors.length === 0, 'no runtime errors while reading kits ' + (errors.length ? JSON.stringify(errors) : ''));
    await evaluate(`window.__current.kit = 29`); await click('#btnReadKit2'); await sleep(300);
    if (await evaluate(`document.documentElement.dataset.theme`) !== 'dark') await click('#btnTheme');
    console.log('  screenshot ' + await shot('dark-drum-kit-read'));
    await showTab('midi'); await evaluate(`document.getElementById('kitBody').closest('.panel').scrollIntoView()`); await sleep(100);
    console.log('  screenshot ' + await shot('dark-midi-kit-read'));
    await useMock('normal', SILENT);

    // ---------- screenshots (for a look by eye)
    await load(); await click('#btnConnect'); await sleep(500);
    await send('Emulation.setDeviceMetricsOverride', { width: 1300, height: 1250, deviceScaleFactor: 1, mobile: false });
    if (await evaluate(`document.documentElement.dataset.theme`) !== 'dark') await click('#btnTheme');
    console.log('  screenshot ' + await shot('dark-drum-nothing-known'));
    const KIT = [[80, 1], [81, 3], [82, 1], [83, 1], [84, 1], [85, 1], [86, 1], [87, 2], [88, 3], [89, 4], [90, 5], [91, 2],
      [48, 70], [51, 90], [57, 40], [60, 110], [20, 100], [27, 100], [31, 85], [39, 100], [37, 75],
      [49, 64], [50, 90], [21, 64], [22, 30], [23, 80], [24, 50], [25, 20], [26, 90], [32, 50], [33, 110], [34, 45], [35, 100], [40, 40], [41, 35], [43, 70], [44, 85], [38, 60],
      [7, 100], [17, 40], [18, 60], [9, 64], [71, 70], [75, 127]];
    for (const [cc, v] of KIT) await fromUnit([0xB9, cc, v]);
    await sleep(200);
    for (const theme of ['dark', 'light']) {
      if (await evaluate(`document.documentElement.dataset.theme`) !== theme) await click('#btnTheme');
      for (const tab of ['drum', 'patterns', 'midi']) { await showTab(tab); await sleep(100); console.log('  screenshot ' + await shot(theme + '-' + tab)); }
      await click('#btnHelp'); await sleep(700); console.log('  screenshot ' + await shot(theme + '-help')); await click('#helpClose');
    }
    await showTab('drum');
    // narrower windows, each tall enough to show the whole Drum page
    for (const w of [1000, 800, 480]) { await send('Emulation.setDeviceMetricsOverride', { width: w, height: { 1000: 1300, 800: 1900, 480: 2700 }[w], deviceScaleFactor: 1, mobile: false }); await sleep(200);
      const g = await headerGeo(), oneRow = w >= 900;
      check(g.tabs.every(t => near1(t.bottom, g.bar.bottom)) && (oneRow ? g.tabs.every(t => near1(t.top, g.connect.top)) : g.tabs.every(t => t.top >= g.connect.bottom)) && near1(g.connect.top, g.logo.top) && g.theme.right <= w - 17,
        w + ' px wide: ' + (oneRow ? 'one row' : 'the tabs have a row of their own under the logo and the buttons') + ', still sitting on the bar\'s bottom rule, and nothing sticks out: ' + JSON.stringify({ tabs: [g.tabs[0].top, g.tabs[0].bottom], connect: [g.connect.top, g.connect.bottom], bar: g.bar.bottom, themeRight: g.theme.right })); console.log('  screenshot ' + await shot('light-drum-' + w + 'px')); }
    ws.close();
  } finally {
    // wait for the browser (and its child processes) to exit before deleting its temporary profile
    const exited = new Promise(r => { if (browser.exitCode !== null) r(); else browser.once('exit', r); });
    browser.kill(); server.kill();
    await Promise.race([exited, sleep(5000)]);
    await sleep(500);
    try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }); }
    catch (e) { console.warn('note: could not delete temporary browser profile ' + profile + ' (' + e.code + ')'); }
  }
  console.log(failures ? failures + ' check(s) FAILED' : 'all browser checks passed');
  process.exit(failures ? 1 : 0);
}
main().catch(e => { console.error(e); process.exit(1); });
