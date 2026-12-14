/* UNO Drum Editor - user interface. Protocol facts live in protocol.js; the MIDI link in midi.js. */
(function () {
  'use strict';
  const P = window.UnoProtocol;
  const L = new window.UnoLink();
  const $ = id => document.getElementById(id);
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  // Anything held by the pointer or keyboard (pads, Stutter, Roll) is let go when the window loses focus, so nothing hangs.
  const releasers = new Set();
  window.addEventListener('blur', () => releasers.forEach(f => f()));
  const store = {
    get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* storage blocked: keep going without it */ } },
  };
  // ARCHIVE and RESTORE (see there): while one runs, the editor does not react to the unit's kit and pattern notices or read by itself
  const bulk = { active: false, cancel: false, kind: 'kit', mode: 'archive', phase: 'ready', archive: null, fileName: null, resumeAt: null, at: 0, sync: null, lines: [] };
  // One colour per element, in the order of P.ELEMENTS (top row of pads, then bottom row), as on the unit.
  const COLORS = ['#ff6a2b', '#ff8f3f', '#ffb454', '#e8d44d', '#9fd356', '#4cc38a', '#3fb6d3', '#4f8ef7', '#7c6cf2', '#b061e8', '#e05bb5', '#f0607a'];

  // ------------------------------------------------------------ state
  // values: cc -> { value, stale, from }.  Only what the editor sent or the unit reported is known; nothing is invented.
  const values = new Map();
  const bound = new Map(); // cc -> Set of controls ({ update(entry|null) })
  let kit = 1;

  function bind(cc, control) { if (!bound.has(cc)) bound.set(cc, new Set()); bound.get(cc).add(control); control.update(values.get(cc) || null); }
  function unbind(controls) { for (const c of controls) for (const set of bound.values()) set.delete(c); }
  function refreshCc(cc) { for (const c of bound.get(cc) || []) c.update(values.get(cc) || null); }
  var patGridReady = false; // set once the pattern grid exists (further down): from then on a Division change redraws its beat lines
  function applyValue(cc, value, from) { values.set(cc, { value, stale: false, from }); refreshCc(cc); if (patGridReady) patFollowCc(cc, value); }
  // the Division is global (not in a kit or pattern) and the kit read does not refresh it: a kit change does not mark it; nor the
  // pattern's length and swing (CC 13, CC 9): they belong to the pattern, not the kit
  // (only on a kit change: Mute and Solo are forgotten too, as the unit loads the new kit's levels)
  function markAllStale() { if (patGridReady) mixReset(); for (const [cc, e] of values) { if (P.SETTINGS.some(s => s.cc === cc && s.keepControl) || P.GLOBAL.some(g => g.cc === cc && g.group === 'sequencer')) continue; e.stale = true; refreshCc(cc); } }

  // ------------------------------------------------------------ sending
  const lastSent = new Map(), timers = new Map(), pending = new Map();
  let warnedAt = -1e9;
  function notConnected(e) {
    if (performance.now() - warnedAt > 3000) { warnedAt = performance.now(); nudgeConnect((e && e.message) || 'Not connected'); }
  }
  function doSend(cc, value) { lastSent.set(cc, performance.now()); try { L.cc(cc, value); } catch (e) { notConnected(e); } }
  /**
   * Send a CC. Knobs and sliders are limited to one message per ~20 ms per control (the last value always goes out), so
   * dragging does not flood the unit. Buttons and menus (`immediate`) always go out at once and in order, so a quick tap
   * on a momentary button is never merged away.
   */
  function sendCc(cc, value, immediate) {
    if (immediate) { clearTimeout(timers.get(cc)); timers.delete(cc); pending.delete(cc); doSend(cc, value); return; }
    if (timers.has(cc)) { pending.set(cc, value); return; }
    const wait = 20 - (performance.now() - (lastSent.get(cc) || -1e9));
    if (wait <= 0) { doSend(cc, value); return; }
    pending.set(cc, value);
    timers.set(cc, setTimeout(() => { timers.delete(cc); doSend(cc, pending.get(cc)); }, wait));
  }
  function userSet(cc, value, immediate) { applyValue(cc, value, 'editor'); sendCc(cc, value, immediate); if (cc === 70) readStutterAmountSoon(); }
  // After the editor changes the Stutter type, the Stutter amount is read back (setup parameter 11; the user's request, 2026-11-17):
  // the unit keeps one amount for types 1-8 (1-12, setup parameter 11) and another for types 9 and 10 (50-100, 12), and remembers each
  // when the type moves between the two (the user, 2026-11-17), but it does not send the amount when the type changes. Both are read.
  let amountReadTimer = null;
  function readStutterAmountSoon() {
    clearTimeout(amountReadTimer);
    amountReadTimer = setTimeout(async () => {
      if (!L.output) return;
      for (const id of ['stutterAmountSetting', 'stutterAmountHighSetting']) {
        try { setFromUnit(P.SETTINGS.find(x => x.id === id), await L.readSetting(id)); } catch (e) { /* no answer: the amount keeps its last value */ }
      }
    }, 30);
  }

  // ------------------------------------------------------------ controls
  const badge = p => {
    if (p.encoding !== 'unconfirmed') return null;
    const b = el('span', 'badge', '?');
    b.title = 'Value encoding not documented. ' + (p.note || '') + ' Check the “What the unit has sent” table on the MIDI panel.';
    return b;
  };
  const setClasses = (root, e) => { root.classList.toggle('unknown', !e); root.classList.toggle('stale', !!(e && e.stale)); };

  // The name shown inside a knob's ring: one or two short lines. The full name is in the tooltip and the knob's aria-label.
  const KNOB_LINES = { 'FM Tune': ['FM', 'Tune'], 'FM Amount': ['FM', 'Amt'], 'Sweep Time': ['Sweep', 'Time'], 'Compressor': ['Comp'], 'Pattern length': ['Length'],
    'Output level': ['Output', 'Level'], 'Stutter amount': ['Stutter', 'Amt'], 'Pad note length': ['Note', 'Length'] };
  const knobLines = label => KNOB_LINES[label] || (label.length > 6 && label.includes(' ') ? label.split(' ').slice(0, 2) : [label]);
  function makeKnob(p) {
    let min = p.min != null ? p.min : 0, max = p.max != null ? p.max : 127; // setRange() changes them (the stutter amount follows the stutter type)
    const shift = p.displayOffset || 0;
    const root = el('div', 'ctl unknown');
    const knob = el('div', 'knob');
    const C = 2 * Math.PI * 24, A = C * 0.75;
    knob.innerHTML = '<svg viewBox="0 0 60 60" aria-hidden="true"><circle class="track" cx="30" cy="30" r="24" stroke-dasharray="' + A + ' ' + C + '"/>' +
      '<circle class="arc" cx="30" cy="30" r="24" stroke-dasharray="0 ' + C + '"/><circle class="dotp" cx="30" cy="30" r="3"/></svg>';
    knob.tabIndex = 0; knob.setAttribute('role', 'slider'); knob.setAttribute('aria-label', p.label);
    knob.setAttribute('aria-valuemin', min); knob.setAttribute('aria-valuemax', max);
    // the name and the value sit inside the ring (the user's design, 2026-11-14), to make the panels more compact
    const name = el('div', 'name'); for (const line of knobLines(p.label)) name.appendChild(el('span', 'line', line));
    const val = el('div', 'val', '—'), inner = el('div', 'inner'); inner.append(name, val);
    const b = badge(p); if (b) inner.appendChild(b);
    knob.appendChild(inner); root.dataset.label = p.label;
    root.append(knob);
    root.title = p.note ? p.label + ': ' + p.note : p.label;
    const arc = knob.querySelector('.arc'), dot = knob.querySelector('.dotp');
    let v = null;
    function draw() {
      const f = v == null ? 0 : clamp((v - min) / (max - min), 0, 1); // a value outside the current range (see setRange) is drawn at the end it is beyond
      arc.setAttribute('stroke-dasharray', A * f + ' ' + C);
      const ang = (135 + 270 * f) * Math.PI / 180;
      dot.setAttribute('cx', 30 + 24 * Math.cos(ang)); dot.setAttribute('cy', 30 + 24 * Math.sin(ang));
      // displayOffset: the unit shows a number other than the CC value (Pattern length: CC 0 to 63 is shown as 1 to 64 steps)
      val.textContent = v == null ? '—' : String(v + shift);
      val.title = v == null || !shift ? '' : 'CC value ' + v;
      if (v == null) { knob.removeAttribute('aria-valuenow'); knob.removeAttribute('aria-valuetext'); } else { knob.setAttribute('aria-valuenow', v); if (shift) knob.setAttribute('aria-valuetext', String(v + shift)); }
    }
    function commit(nv) { nv = clamp(Math.round(nv), min, max); if (nv !== v) { v = nv; draw(); userSet(p.cc, v); } }
    const mid = () => Math.round((min + max) / 2);
    let drag = null;
    knob.addEventListener('pointerdown', e => { knob.setPointerCapture(e.pointerId); drag = { y: e.clientY, v: v == null ? mid() : v }; e.preventDefault(); knob.focus(); });
    knob.addEventListener('pointermove', e => { if (drag) commit(drag.v + (drag.y - e.clientY) * (e.shiftKey ? 0.2 : 0.8) * ((max - min) / 127)); });
    const end = () => { drag = null; };
    knob.addEventListener('pointerup', end); knob.addEventListener('pointercancel', end);
    // Only a knob you have clicked (so it has focus) reacts to the wheel; otherwise scrolling the page past it must not send anything.
    knob.addEventListener('wheel', e => {
      if (document.activeElement !== knob) return;
      e.preventDefault(); commit((v == null ? mid() : v) + (e.deltaY < 0 ? 1 : -1) * (e.shiftKey ? 5 : 1));
    }, { passive: false });
    knob.addEventListener('keydown', e => {
      const big = e.shiftKey ? 5 : 1, cur = v == null ? mid() : v;
      const next = { ArrowUp: cur + big, ArrowRight: cur + big, ArrowDown: cur - big, ArrowLeft: cur - big, PageUp: cur + 10, PageDown: cur - 10, Home: min, End: max }[e.key];
      if (next !== undefined) { e.preventDefault(); commit(next); }
    });
    return {
      root,
      update(e) { v = e ? e.value : null; setClasses(root, e); draw(); },
      setRange(lo, hi) { if (lo === min && hi === max) return; min = lo; max = hi; knob.setAttribute('aria-valuemin', min); knob.setAttribute('aria-valuemax', max); draw(); },
    };
  }

  function makeSelect(p) {
    const root = el('div', 'ctl unknown');
    const sel = el('select'); sel.setAttribute('aria-label', p.label);
    p.options.forEach((o, i) => sel.appendChild(new Option(o, String(i))));
    sel.selectedIndex = -1;
    const name = el('div', 'name', p.label); const b = badge(p); if (b) name.appendChild(b);
    const val = el('div', 'val', '—');
    root.append(name, sel, val);
    root.title = p.note ? p.label + ': ' + p.note : p.label;
    sel.onchange = () => { const i = +sel.value; userSet(p.cc, P.selectValue(p, i), true); };
    return {
      root,
      update(e) {
        setClasses(root, e);
        sel.selectedIndex = e ? P.selectIndex(p, e.value) : -1;
        // A value that is not one of the unit's own steps (a kit can hold one, set while a PCM sound was selected) is said to be so.
        const off = !!(e && p.values && !p.values.includes(e.value));
        val.textContent = e ? 'CC value ' + e.value : '—';
        if (off) val.appendChild(el('span', 'offstep', ' (not a step)')); // on a line of its own (css), so a narrow section does not break it
        val.title = off ? 'With this sound the unit sends only ' + p.values.join(', ') + '. This value was probably set while a PCM sound was selected (a kit keeps it). It is shown on the step below it' +
          (p.stepBelowSeen ? ', which is what the unit does: ' + p.stepBelowSeen + '.' : '; the unit does that with the Clap Decay, but for this control it has not been checked.') : '';
      },
    };
  }

  function makeSwitch(p) {
    const root = el('div', 'ctl unknown');
    const btn = el('button', 'switch', p.label); btn.type = 'button'; btn.setAttribute('aria-pressed', 'false');
    const b = badge(p); if (b) btn.appendChild(b);
    const val = el('div', 'val', '—');
    root.append(btn, val);
    root.title = p.note ? p.label + ': ' + p.note : p.label;
    const set = on => userSet(p.cc, on ? 127 : 0, true);
    if (p.momentary) {
      let held = false;
      const press = () => { if (!held) { held = true; set(true); } };
      const release = () => { if (held) { held = false; set(false); } };
      releasers.add(release);
      btn.addEventListener('pointerdown', e => { btn.setPointerCapture(e.pointerId); press(); });
      btn.addEventListener('pointerup', release); btn.addEventListener('pointercancel', release); btn.addEventListener('lostpointercapture', release);
      btn.addEventListener('keydown', e => { if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) { e.preventDefault(); press(); } });
      btn.addEventListener('keyup', e => { if (e.key === ' ' || e.key === 'Enter') release(); });
    } else {
      btn.onclick = () => set(btn.getAttribute('aria-pressed') !== 'true');
    }
    return {
      root,
      update(e) { setClasses(root, e); btn.setAttribute('aria-pressed', e && e.value >= 64 ? 'true' : 'false'); val.textContent = e ? (e.value >= 64 ? 'on' : 'off') + ' (' + e.value + ')' : '—'; },
    };
  }

  const makeControl = p => (p.kind === 'select' ? makeSelect(p) : p.kind === 'switch' ? makeSwitch(p) : makeKnob(p));

  // ------------------------------------------------------------ drum panel
  // All 12 elements are shown at once, in two rows of six like the pads on the unit. Each section has a menu for the
  // element's sound and the knobs that go with it. Level is not in the sections: the mixer below is where it lives.
  // Every element is assumed to have 5 sounds (the factory layout). The real number depends on the sound bank in the
  // unit, which this editor cannot read yet. This constant is the only place the number is set.
  const SOUND_COUNT = 5;
  const soundLabel = (e, n) => (e.analog && n === 1 ? 'An' : String(n)); // sound 1 of the six analog elements is the analog generator
  // An analog element shows its analog controls while its sound is unknown or 1, and Tune/Decay once a PCM sound (2 to 5) is chosen.
  const controlSet = (e, sound) => (e.analog && (sound == null || sound === 1) ? 'analog' : 'pcm');
  const sectionParams = (e, sound) => P.paramsFor(e, sound).filter(p => p.id !== 'level');
  function soundTitle(e, en) {
    const what = e.analog ? 'An is the analog generator (CC value 1); 2 to ' + SOUND_COUNT + ' are PCM sounds.' : 'All sounds are PCM.';
    const now = !en ? 'Not known yet: pick one here, or choose it on the unit.' : en.stale ? 'Last known: ' + en.value + ' (the unit may have changed it).' : 'Current: ' + en.value + '.';
    return e.name + ' sound (CC ' + e.sound + '). ' + what + ' ' + now;
  }

  function makeSection(e, i) {
    const root = el('div', 'section unknown'); root.id = 'sec-' + e.id; root.style.setProperty('--c', COLORS[i]);
    root.setAttribute('role', 'group'); root.setAttribute('aria-label', e.name);
    const name = el('h3', 'sec-name', e.name); name.title = e.name;
    const sel = el('select', 'sec-sound'); sel.setAttribute('aria-label', e.name + ' sound');
    const none = new Option('—', ''); none.disabled = true; none.hidden = true; sel.appendChild(none); // what the menu shows while the sound is not known
    for (let n = 1; n <= SOUND_COUNT; n++) sel.appendChild(new Option(soundLabel(e, n), String(n)));
    // M, S and R (the user's design, 2026-11-20): M and S are the same Mute and Solo as on the pattern grid (one state, shown in both
    // places); R randomises this element as RANDOMISE does the kit
    const btns = el('div', 'rowbtns sec-btns');
    for (const [act, label, what] of [['mute', 'M', 'mute (Level to 0, and back), as M on the pattern grid'], ['solo', 'S', 'solo (the other instruments’ Levels to 0, and back), as S on the pattern grid'], ['random', 'R', 'random sound and knobs, as RANDOMISE (not the Level)']]) {
      const b = el('button', 'rowbtn', label); b.type = 'button'; b.dataset.act = act; b.dataset.inst = i + 1;
      b.title = e.name + ': ' + what; b.setAttribute('aria-label', b.title); btns.appendChild(b);
    }
    const head = el('div', 'sec-head'); head.append(name, btns, sel);
    const body = el('div', 'sec-knobs');
    root.append(head, body);

    let shown = [], set = null, extra = null;
    function setControls(next, sound) {
      if (next === set) return; // same controls as before: leave the knobs alone (one of them may be in the middle of a drag)
      set = next; unbind(shown); shown = []; body.textContent = '';
      const params = sectionParams(e, sound);
      body.style.setProperty('--cols', String(params.length === 4 ? 2 : Math.min(params.length, 3)));
      for (const p of params) {
        const c = makeControl(p);
        c.root.title = e.name + ' ' + p.label + ' (CC ' + p.cc + ')' + (p.note ? ': ' + p.note : ''); // the section header names the element, a bare "Tune" tooltip would not
        shown.push(c); body.appendChild(c.root); bind(p.cc, c);
      }
    }
    function showSound(sound) {
      // A sound number outside the assumed list (for example from a sound bank with more sounds) is shown as it is.
      if (extra && +extra.value !== sound) { extra.remove(); extra = null; }
      if (sound != null && !extra && !(sound >= 1 && sound <= SOUND_COUNT)) { extra = new Option(String(sound), String(sound)); sel.appendChild(extra); }
      sel.value = sound == null ? '' : String(sound);
    }
    bind(e.sound, {
      update(en) {
        const sound = en ? en.value : null;
        setClasses(root, en); sel.title = soundTitle(e, en);
        showSound(sound); setControls(controlSet(e, sound), sound);
      },
    });
    sel.onchange = () => { if (sel.value !== '') userSet(e.sound, +sel.value, true); };
    return root;
  }
  function renderSections() {
    const box = $('sections'); box.textContent = '';
    P.ELEMENTS.forEach((e, i) => box.appendChild(makeSection(e, i)));
  }

  // RESET and RANDOMISE (Kits tab; the user's design, 2026-11-20). Both send the CCs at once, each as if its control were turned, sound
  // first so the knobs that go with the sound follow it. They change the kit the unit is playing, not the stored one (press STORE).
  // RESET: every Level 127, every sound 1 (An on the analog elements), Tune 64 and Decay 127, and these exceptions (the user's list):
  // select controls take their step (index), the others their CC value.
  const KIT_BASE = {
    kick1: { snap: 64, fmTune: 0, fmAmount: 0, sweep: 0 }, kick2: { snap: 64 }, snare: { snap: 64, lpf: 127 },
    chh: { tune: 0 }, ohh: { tune: 0 }, clap: { decay: 0 }, // Closed and Open HH Tune 1 (CC 0); Clap Decay 0 (CC 0)
  };
  function baseValue(e, p) {
    if (p.id === 'level') return 127;
    const own = (KIT_BASE[e.id] || {})[p.id];
    if (p.kind === 'select') return P.selectValue(p, own != null ? own : 0);
    return own != null ? own : p.id === 'tune' ? 64 : p.id === 'decay' ? 127 : null;
  }
  const randInt = n => Math.floor(Math.random() * n);
  function kitButtonsOk() { if (L.output) return true; notConnected(new Error('Not connected: press Connect first')); return false; }
  // M, S and R in the sections' heads
  $('sections').addEventListener('click', ev => {
    const b = ev.target.closest('button.rowbtn'); if (!b) return;
    const ii = +b.dataset.inst, e = P.ELEMENTS[ii - 1];
    if (b.dataset.act === 'random') { if (!kitButtonsOk()) return; randomiseElement(e); kitInfo(e.name + ' randomised at ' + clockTime(new Date()) + ': its sound and knobs (not its Level), sent to the unit. Press STORE to keep it.'); return; }
    toggleMix(b.dataset.act, ii, 'kits');
  });
  $('btnResetKit').onclick = () => {
    if (!kitButtonsOk()) return;
    for (const e of P.ELEMENTS) {
      userSet(e.sound, 1, true);
      for (const p of P.paramsFor(e, 1)) { const v = baseValue(e, p); if (v != null) userSet(p.cc, v, true); }
    }
    kitInfo('Kit reset at ' + clockTime(new Date()) + ': every Level 127, sound 1 (An), Tune 64 and Decay 127 (with the usual exceptions), sent to the unit. Press STORE to keep it.');
  };
  // RANDOMISE: a random sound for each element (1 to 5), then random values for the controls that sound has: all of them with An on the
  // analog elements, Tune and Decay with a PCM sound. The Levels (mixer) are left as they are. With Exclude An on (the user, 2026-12-11;
  // kept in the browser), the analog elements (Kick 1, Kick 2, Snare, Closed and Open HH, Clap) get a PCM sound, 2 to 5, so every
  // element ends up on a PCM sound. It holds for R in a section too.
  const excludeAn = $('randExcludeAn');
  const excludeAnOn = () => excludeAn.dataset.state === 'on';
  const showExcludeAn = on => { excludeAn.dataset.state = on ? 'on' : 'off'; excludeAn.setAttribute('aria-checked', String(on)); };
  showExcludeAn(store.get('uno-editor-exclude-an') === true);
  excludeAn.onclick = () => { const on = !excludeAnOn(); showExcludeAn(on); store.set('uno-editor-exclude-an', on); };
  function randomiseElement(e) {
    const sound = e.analog && excludeAnOn() ? 2 + randInt(SOUND_COUNT - 1) : 1 + randInt(SOUND_COUNT);
    userSet(e.sound, sound, true);
    for (const p of P.paramsFor(e, sound)) {
      if (p.id === 'level') continue;
      userSet(p.cc, p.kind === 'select' ? P.selectValue(p, randInt(p.options.length)) : p.min + randInt(p.max - p.min + 1), true);
    }
  }
  $('btnRandomKit').onclick = () => {
    if (!kitButtonsOk()) return;
    for (const e of P.ELEMENTS) randomiseElement(e);
    kitInfo('Kit randomised at ' + clockTime(new Date()) + ': sounds' + (excludeAnOn() ? ' (PCM only, no An)' : '') + ' and knobs (not the Levels), sent to the unit. Press STORE to keep it.');
  };

  // The mixer and the pads run in one row of twelve: Kick 1 to Clap (the unit's bottom row), then Tom 1 to Cymbal (its top row).
  // Colours stay with the element (COLORS is indexed by the element's place in P.ELEMENTS), so they are not a rainbow along this row.
  const ROW_ORDER = ['kick1', 'kick2', 'snare', 'chh', 'ohh', 'clap', 'tom1', 'tom2', 'rim', 'cowbell', 'ride', 'cymbal'];
  const rowOrder = ROW_ORDER.map(id => P.ELEMENTS.findIndex(e => e.id === id)); // element indexes in the order shown
  if (rowOrder.length !== P.ELEMENTS.length || rowOrder.includes(-1)) throw new Error('ROW_ORDER does not match the elements');

  // The level slider of element i (the mixer): it sits beside the element's pad (the user's design, 2026-11-15), so the pad names it.
  function makeStrip(i) {
    const e = P.ELEMENTS[i];
    const cc = e.params[0].cc; // Level
    const strip = el('div', 'strip unknown'); strip.id = 'strip-' + e.id; strip.style.setProperty('--c', COLORS[i]);
    strip.title = e.name + ' level (CC ' + cc + ')';
    const sl = el('input'); sl.type = 'range'; sl.min = 0; sl.max = 127; sl.value = 0; sl.setAttribute('aria-label', e.name + ' level');
    const val = el('div', 'val', '—');
    strip.append(sl, val);
    const level = v => strip.style.setProperty('--p', String(v / 127)); // how far the coloured part of the slider track reaches (see css/app.css)
    level(0);
    sl.oninput = () => { level(+sl.value); userSet(cc, +sl.value); };
    bind(cc, { update(en) { setClasses(strip, en); sl.value = en ? en.value : 0; level(en ? en.value : 0); val.textContent = en ? String(en.value) : '—'; } });
    return strip;
  }

  // ------------------------------------------------------------ pads
  // A click on a pad plays its element: Note On at velocity 127, and Note Off when it is let go. When "Pad double velocity" is
  // on (the switch above the pads) each pad is split in two, like the unit's pads: the upper half sends 127 and the lower half 80
  // (P.PAD_VELOCITY, from a real unit). When it is off, or not known yet (the manual says off is the default), a click anywhere
  // sends 127. There is no velocity slider.
  const DOUBLE_VELOCITY_CC = P.GLOBAL.find(g => g.id === 'padDoubleVelocity').cc;
  let splitPads = false;
  const pads = []; // by element index: { button, hi, lo }
  /**
   * Light up a pad when the unit reports a hit on it (notes it sends on its OUT channel): the pad fills from the bottom to its
   * velocity (127 = all of it, 80 = about two thirds), as the steps of the pattern grid do (the user's request, 2026-11-20), with
   * Pad double velocity on or off.
   */
  function flashPad(note, velocity) {
    const e = P.elementForNote(note); if (!e) return;
    const f = pads[P.ELEMENTS.indexOf(e)].flash;
    f.style.setProperty('--vel', String(Math.max(0, Math.min(127, velocity)) / 127));
    f.classList.add('hit'); clearTimeout(f._hit); f._hit = setTimeout(() => f.classList.remove('hit'), PAD_FLASH_MS);
  }
  // How long a reported hit stays lit: a fixed 50 ms, as the unit's pad LEDs seem to do (the user, 2026-11-20: the flash is the same
  // short one at any tempo; a pad with a trigger on every step still pulses at 100 BPM and looks lit all the time from about 250 BPM,
  // where a 16th is 60 ms, so the flash is a little under that).
  const PAD_FLASH_MS = 50;
  function showPadMode(en) {
    splitPads = !!en && en.value >= 64; // CC 75: 64 and above is on
    for (const p of pads) p.button.classList.toggle('split', splitPads);
    const hi = P.PAD_VELOCITY.high, lo = P.PAD_VELOCITY.low;
    const sw = $('padVelocitySwitch');
    if (sw) {
      sw.dataset.state = !en ? 'unknown' : splitPads ? 'on' : 'off'; sw.setAttribute('aria-checked', String(splitPads));
      sw.classList.toggle('busy', padVelocityBusy); sw.setAttribute('aria-busy', String(padVelocityBusy)); sw.disabled = padVelocityBusy;
      sw.title = 'Pad double velocity (CC 75): ' + (!en ? 'not known yet; press to turn it on.' : (splitPads ? 'on' : 'off') + (en.stale ? ' (last known)' : '') + '; press to turn it ' + (splitPads ? 'off' : 'on') + '.')
        + ' Connect reads it from the unit (setup parameter 0E, as uno-drum-utils lists it), and after a change the editor asks the unit again.';
    }
    $('padMode').textContent = padVelocityBusy ? 'Sending…'
      : (!en ? 'Not known yet, so a click anywhere on a pad sends velocity ' + hi + '.'
        : (splitPads ? 'On: the upper half of a pad sends velocity ' + hi + ', the lower half ' + lo + '.' : 'Off: a click anywhere on a pad sends velocity ' + hi + '.') + (en.stale ? ' (last known value)' : ''))
        + (padVelocityReport ? ' ' + padVelocityReport : '');
  }
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  function renderPads() {
    const box = $('pads'); box.innerHTML = ''; pads.length = 0;
    for (const i of rowOrder) {
      const e = P.ELEMENTS[i];
      const b = el('button', 'pad'); b.type = 'button'; b.id = 'pad-' + e.id; b.style.setProperty('--c', COLORS[i]);
      b.title = e.name + ' (note ' + e.note + '). Click to play it at velocity ' + P.PAD_VELOCITY.high + '. With Pad double velocity on, the lower half plays at ' + P.PAD_VELOCITY.low + '. Keyboard: Space or Enter, and hold Shift for the lower half.';
      const hi = el('span', 'zone hi'), lo = el('span', 'zone lo');
      hi.append(el('span', 'pad-name', e.name), el('small', '', 'note ' + e.note + ' ' + P.noteName(e.note)), el('small', 'vel', 'vel ' + P.PAD_VELOCITY.high));
      lo.append(el('small', 'vel', 'vel ' + P.PAD_VELOCITY.low));
      const flash = el('span', 'flash'); flash.setAttribute('aria-hidden', 'true'); // a hit the unit reports, filled to its velocity
      b.append(flash, hi, lo);
      pads[i] = { button: b, hi, lo, flash };
      let down = false, lit = null;
      const on = lower => {
        if (down) return; down = true;
        const low = splitPads && lower; // the lower half only means something while the pads are split
        lit = low ? lo : hi; lit.classList.add('on');
        try { L.noteOn(e.note, low ? P.PAD_VELOCITY.low : P.PAD_VELOCITY.high); } catch (err) { notConnected(err); }
      };
      const off = () => { if (!down) return; down = false; lit.classList.remove('on'); try { L.noteOff(e.note); } catch (err) { notConnected(err); } };
      releasers.add(off);
      const inLowerHalf = ev => splitPads && ev.clientY >= lo.getBoundingClientRect().top; // the dividing line is the boundary; a click on the line itself counts as the lower half
      b.addEventListener('pointerdown', ev => { b.setPointerCapture(ev.pointerId); ev.preventDefault(); on(inLowerHalf(ev)); });
      b.addEventListener('pointerup', off); b.addEventListener('pointercancel', off); b.addEventListener('lostpointercapture', off);
      b.addEventListener('keydown', ev => { if ((ev.key === ' ' || ev.key === 'Enter') && !ev.repeat) { ev.preventDefault(); on(ev.shiftKey); } });
      b.addEventListener('keyup', ev => { if (ev.key === ' ' || ev.key === 'Enter') off(); });
      const cell = el('div', 'pad-cell'); cell.append(b, makeStrip(i));
      box.appendChild(cell);
    }
    renderPadVelocity();
    bind(DOUBLE_VELOCITY_CC, { update: showPadMode });
  }
  // The Pad double velocity switch above the pads (it was a button on the Performance panel). It sends CC 75 (127 = on, 0 = off),
  // as the chart says, then asks the unit for its setup parameter 0E (the unit reports a change made on it with 27 00 0E vv, seen
  // 2026-11-15; uno-drum-utils lists 0E as "Pad Velocity"), so the switch shows what the unit has. Connect reads it too.
  const PAD_SETTING = P.SETTINGS.find(s => s.cc === DOUBLE_VELOCITY_CC);
  let padVelocityBusy = false;
  function renderPadVelocity() {
    const box = $('padVelocity'); box.textContent = '';
    const b = el('button', 'toggle'); b.type = 'button'; b.id = 'padVelocitySwitch'; b.setAttribute('role', 'switch'); b.setAttribute('aria-label', 'Pad double velocity');
    b.appendChild(el('span', 'knob'));
    const lab = el('label', 'lab', 'Pad double velocity'); lab.htmlFor = b.id;
    box.append(b, lab);
    const bd = badge(P.GLOBAL.find(g => g.cc === DOUBLE_VELOCITY_CC)); if (bd) box.appendChild(bd); // its CC values (127 / 0) are not documented
    b.onclick = () => writePadVelocity(!(values.get(DOUBLE_VELOCITY_CC) && values.get(DOUBLE_VELOCITY_CC).value >= 64)); // not known: on
  }
  async function writePadVelocity(on) {
    if (padVelocityBusy) return;
    padVelocityReport = null;
    userSet(DOUBLE_VELOCITY_CC, on ? 127 : 0, true);
    if (!L.output || !PAD_SETTING || kitReadWorks === false) return; // a unit that does not answer the kit request is not asked either
    padVelocityBusy = true; showPadMode(values.get(DOUBLE_VELOCITY_CC) || null);
    const port = L.output;
    await sleep(100); // give the unit a moment to act on the CC
    try {
      const v = await L.readSetting(PAD_SETTING.id); if (L.output !== port) return;
      padVelocityReport = v === (on ? 1 : 0) ? null : 'CC 75 = ' + (on ? 127 : 0) + ' was sent, but the unit reports Pad double velocity ' + (v ? 'on' : 'off') + '.';
      setFromUnit(PAD_SETTING, v);
    } catch (e) { padVelocityReport = 'CC 75 = ' + (on ? 127 : 0) + ' was sent; the unit did not report the setting back (' + e.message + ').'; }
    finally { padVelocityBusy = false; showPadMode(values.get(DOUBLE_VELOCITY_CC) || null); }
  }
  let padVelocityReport = null; // what the last read-back said, when it was not what was sent

  // ------------------------------------------------------------ performance panel
  function renderPerform() {
    // the Master knobs and the performance effects are on the Patterns tab's top row (the user's design, 2026-11-17); the sequencer's
    // controls are there too (renderSeqCtls); the Pads group's controls are all with the unit settings (MIDI panel)
    // The effects in the order Stutter, Stutter type, Stutter amount, Roll, Roll type: each button names the controls after it (the
    // user's design, 2026-11-17), so the menus have no label above them.
    const ORDER = ['stutterOn', 'stutterType', 'stutterAmount', 'rollOn', 'rollType'], rank = p => ORDER.includes(p.id) ? ORDER.indexOf(p.id) : -1;
    for (const group of ['master', 'performance']) {
      // the controls read as unit settings (Pad double velocity, Metronome) are shown with those, not here
      const box = $('grp-' + group); box.innerHTML = '';
      // a setting moved elsewhere is not shown here; Division (keepControl) keeps its control
      for (const p of P.GLOBAL.filter(g => g.group === group && !P.SETTINGS.some(s => s.cc === g.cc && !s.keepControl)).sort((a, b) => rank(a) - rank(b))) { const c = makeControl(p); box.appendChild(c.root); bind(p.cc, c); if (p.rangeBy) followRange(p, c); }
    }
  }
  // The Patterns tab's Division, Length and Swing (the user's design, 2026-11-17), between the Pattern list and STORE. Division:
  // four buttons, one lit, labelled as in IK's editor's manual (3/4 = 8th-note triplets, 6/8 = 16th-note triplets; 4/4 and 4/8
  // for 16th and 32nd notes are the user's labels, mapping confirmed on a unit 2026-11-17: the unit shows 16 and 32). Length: a list of 1 to 64 steps (CC 0-63). Swing: a
  // slider, 50-70, its value on the handle.
  const DIVISION_BUTTONS = [['3/4', 0, '8th-note triplets: 3 steps a beat (the unit shows 3 4)'], ['4/4', 2, '16th notes: 4 steps a beat (the unit shows 16)'],
    ['6/8', 1, '16th-note triplets: 6 steps a beat (the unit shows 6 8)'], ['4/8', 3, '32nd notes: 8 steps a beat (the unit shows 32)']];
  const divisionLabel = i => (DIVISION_BUTTONS.find(d => d[1] === i) || [])[0];
  function renderSeqCtls() {
    const box = $('seqCtls'); box.innerHTML = ''; $('seqDivisionBox').innerHTML = '';
    const gp = id => P.GLOBAL.find(g => g.id === id);
    const tip = (p, more) => p.label + ' (CC ' + p.cc + ')' + (more ? ': ' + more : '') + '. ' + (p.note ? 'Chart: ' + p.note.replace(/^chart: /, '') + '.' : '');
    { // Division
      const p = gp('division'), root = el('div', 'seq-ctl unknown'), grp = el('div', 'seg-group');
      grp.setAttribute('role', 'group'); grp.setAttribute('aria-label', 'Division');
      root.append(el('span', 'name', 'Division'), grp); root.id = 'seqDivision';
      root.title = tip(p, 'global on the unit, not stored in a pattern');
      const btns = DIVISION_BUTTONS.map(([label, i, what]) => { const b = el('button', '', label); b.type = 'button'; b.dataset.index = i; b.title = label + ': ' + what + ', CC 12 = ' + P.selectValue(p, i); b.setAttribute('aria-pressed', 'false'); b.onclick = () => userSet(p.cc, P.selectValue(p, i), true); grp.appendChild(b); return b; });
      $('seqDivisionBox').appendChild(root);
      bind(p.cc, { update(e) { setClasses(root, e); const i = e ? P.selectIndex(p, e.value) : -1; for (const b of btns) b.setAttribute('aria-pressed', String(+b.dataset.index === i)); } });
    }
    { // Length
      const p = gp('length'), root = el('label', 'seq-ctl unknown'), sel = el('select'); root.id = 'seqLength';
      for (let v = p.min; v <= p.max; v++) sel.appendChild(new Option(String(v + 1), String(v)));
      sel.selectedIndex = -1; sel.setAttribute('aria-label', 'Pattern length');
      root.append(el('span', 'name', 'Length'), sel); root.title = tip(p, '1 to 64 steps');
      sel.onchange = () => userSet(p.cc, +sel.value, true);
      box.appendChild(root);
      bind(p.cc, { update(e) { setClasses(root, e); sel.value = e ? String(e.value) : ''; if (!e || sel.value !== String(e.value)) sel.selectedIndex = -1; } });
    }
    { // Swing
      const p = gp('swing'), root = el('div', 'seq-ctl unknown'), wrap = el('div', 'swing'), sl = el('input'), val = el('span', 'swing-val', '—'); root.id = 'seqSwing';
      sl.type = 'range'; sl.min = p.min; sl.max = p.max; sl.value = p.min; sl.setAttribute('aria-label', 'Swing');
      wrap.append(sl, val); root.append(el('span', 'name', 'Swing'), wrap); root.title = tip(p, p.min + ' to ' + p.max);
      const pos = v => wrap.style.setProperty('--p', String((v - p.min) / (p.max - p.min)));
      pos(p.min);
      sl.oninput = () => { pos(+sl.value); val.textContent = sl.value; userSet(p.cc, +sl.value); };
      box.appendChild(root);
      bind(p.cc, { update(e) { setClasses(root, e); const v = e ? clamp(e.value, p.min, p.max) : p.min; sl.value = v; pos(v); val.textContent = e ? String(e.value) : '—'; sl.setAttribute('aria-valuetext', e ? String(e.value) : 'not known'); } });
    }
  }
  // A knob whose range depends on another control (the stutter amount: 1-12 with stutter types 1-8, 50-100 with types 9 and 10).
  // When the editor knows a value for it that does not fit the current range, the value is shown greyed, as "may be out of
  // date": what the unit does with the amount when the type changes is not known, and nothing is sent on its behalf.
  function followRange(p, c) {
    const base = c.root.title;
    const follow = () => {
      const by = values.get(p.rangeBy.cc), own = values.get(p.cc);
      const r = P.rangeOf(p, by ? by.value : null, own ? own.value : null);
      c.setRange(r.min, r.max);
      const outside = !!own && (own.value < r.min || own.value > r.max);
      c.root.classList.toggle('stale', !!(own && own.stale) || outside);
      c.root.title = base + '. Range now ' + r.min + ' to ' + r.max + (by ? ' (' + r.label + (r.means ? ': ' + r.means : '') + ')' : ' (the stutter type is not known yet)') + (outside ? '; the last value, ' + own.value + ', does not fit it' : '') + '.';
    };
    bind(p.rangeBy.cc, { update: follow });
    bind(p.cc, { update: follow }); // after the knob's own update, which resets its classes
  }
  const clockUi = () => transportUi();
  const bpm = () => clamp(Math.round(+$('bpm').value) || 120, 20, 300);
  function transport(kind) {
    try {
      if (kind === 'start') L.startClock(bpm());
      else if (kind === 'continue') L.continueClock(bpm());
      else L.stopClock();
    } catch (e) { notConnected(e); }
    clockUi();
  }
  // The header's tempo field (BPM): the editor's MIDI clock. With Sync mode INTERNAL or EXTERNAL the unit does not follow that clock,
  // so the field is off and shows the tempo of the clock the unit sends (worked out from its ticks, 24 a beat), while it sends one.
  let editorBpm = 120;
  $('bpm').onchange = () => { editorBpm = bpm(); $('bpm').value = editorBpm; L.setTempo(editorBpm); clockUi(); };
  const unitClock = { times: [], bpm: null, shownAt: 0 };
  function onUnitClockTick(at) {
    const t = unitClock.times; t.push(at); if (t.length > 25) t.shift();
    if (t.length >= 13 && t[t.length - 1] - t[0] < 2500) unitClock.bpm = Math.round(60000 / ((t[t.length - 1] - t[0]) / (t.length - 1) * TICKS_PER_BEAT));
    if (at - unitClock.shownAt > 400) { unitClock.shownAt = at; tempoUi(); }
  }
  setInterval(() => { const t = unitClock.times; if (t.length && performance.now() - t[t.length - 1] > 1500) { t.length = 0; unitClock.bpm = null; tempoUi(); } }, 1000);
  function tempoUi(syncOff, syncName) {
    if (syncOff === undefined) { const s = syncNow(); syncOff = s.off; syncName = s.name; }
    const f = $('bpm');
    if (f.disabled !== syncOff) { f.disabled = syncOff; if (!syncOff) f.value = editorBpm; }
    if (syncOff) { f.value = unitClock.bpm == null ? '' : unitClock.bpm; f.placeholder = '—';
      f.title = 'The unit\'s Sync mode is ' + syncName + ', so it does not follow the editor\'s clock. ' + (unitClock.bpm == null ? 'The unit is not sending a MIDI clock just now.' : 'The unit\'s MIDI clock runs at about ' + unitClock.bpm + ' BPM (worked out from its ticks).'); }
    else f.title = 'Tempo of the editor\'s MIDI clock (20 to 300 BPM), which ▶ starts.';
  }
  function syncNow() { const sync = unitSettings.syncMode, name = sync.raw != null && P.settingValueText(P.SETTINGS.find(x => x.id === 'syncMode'), sync.raw); return { name, off: name === 'INTERNAL' || name === 'EXTERNAL' }; }
  // The header's Play / Stop button: like the unit's ▶ button, one press starts, the next stops. It sends Start (with the editor's
  // MIDI clock at the BPM beside it) or Stop, never Continue. All Notes Off sends CC 123 only.
  function transportUi() {
    const on = link.state === 'ok', playing = L.clock.running || unitPlaying, p = $('btnPlay'), n = $('btnNotesOff');
    if (!playing) { stopSteps(); songPlayStop(); } // the running step (and the song's cell) goes out when nothing plays
    // As in IK's editor: with Sync mode INTERNAL the unit plays from its own ▶ button only, and with EXTERNAL its clock comes from
    // MIDI IN (the DIN socket), so Play is disabled for both. Still shown as ▶ / ■, dimmed, and pulsing if the editor's clock runs.
    const { name: syncName, off: syncOff } = syncNow();
    tempoUi(syncOff, syncName);
    // (the unit ignores a MIDI Stop sent to it while it plays with Sync INTERNAL: the user's test, 2026-11-25; so ■ stays off then)
    p.disabled = !on || (syncOff && !L.clock.running); n.disabled = !on; // the editor's own clock can always be stopped
    p.classList.toggle('playing', playing); p.setAttribute('aria-pressed', String(playing));
    p.textContent = playing ? '■\uFE0E' : '▶\uFE0E'; p.setAttribute('aria-label', playing ? 'Stop' : 'Play');
    p.title = !on ? 'Play / Stop (Space): connect to the unit first.'
      : syncOff ? (L.clock.running ? 'Stop (Space): ' : 'Play / Stop is off: ') + 'the unit\'s Sync mode is ' + syncName + ' (MIDI panel), ' + (syncName === 'INTERNAL' ? 'so it plays from its own ▶ button only' : 'so its clock comes from MIDI IN (the DIN socket), and Start and Stop from here do nothing') + ', as in IK\'s editor. Set it to USB to play from here.'
        + (unitPlaying ? ' The unit is playing: the button shows it and pulses with the unit\'s clock.' : '')
        + (L.clock.running ? ' The editor\'s clock is still running: press to stop it (MIDI Stop).' : '')
      : (playing ? 'Stop (Space): sends MIDI Stop and stops the editor\'s MIDI clock.' : 'Play (Space): sends MIDI Start and the editor\'s MIDI clock at ' + bpm() + ' BPM (the BPM field beside it). Press again to stop. It never sends Continue.')
        + ' While playing it pulses on every beat (24 MIDI clock ticks, of the editor\'s clock or of the unit\'s; a beat is the same whatever the Division: 3, 6, 4 or 8 steps).';
    n.title = 'All Notes Off: sends CC 123 on channel ' + L.outChannel + ' (the channel the unit listens on), to stop any note that is still sounding.' + (on ? '' : ' Connect to the unit first.');
  }
  $('btnPlay').onclick = () => {
    if (L.clock.running) transport('stop');
    else if (unitPlaying) { try { L.send(P.msg.stop()); } catch (e) { notConnected(e); } unitPlaying = false; transportUi(); } // the unit plays on its own: Stop
    else transport('start');
  };
  // The unit's own transport. With Sync mode INTERNAL it sends Start (FA) and Stop (FC) when its ▶ button is used, and a steady clock
  // (F8) all the time (seen by the user, 2026-11-14). The Play button follows it: ■ from Start (or Continue) to Stop, and a pulse
  // every 24 ticks counted from Start (the first tick after Start is beat 1, as MIDI has it).
  let unitPlaying = false, unitTicks = 0;
  function onUnitTransport(type) {
    if (type === 'start') { unitPlaying = true; unitTicks = 0; transportUi(); }
    else if (type === 'continue') { unitPlaying = true; transportUi(); }
    else if (type === 'stop') { unitPlaying = false; transportUi(); }
    else if (type === 'clock' && unitPlaying) { if (unitTicks % TICKS_PER_BEAT === 0) beat(); if (unitTicks % ticksPerStep() === 0) playTick(unitTicks, 'unit'); unitTicks++; }
  }
  $('btnPlay').addEventListener('pointerenter', transportUi);
  $('btnNotesOff').onclick = () => { try { L.allNotesOff(); } catch (e) { notConnected(e); } document.querySelectorAll('.pad .zone.on').forEach(z => z.classList.remove('on')); };
  // The pulse: on every beat of the editor's own clock, 24 ticks. IK's editor manual (4.2, DIVISION) has 3 steps a beat with 8th
  // triplets, 6 with 16th triplets, 4 with 16ths and 8 with 32nds: 24 ticks each time, so the Division does not change the beat.
  const TICKS_PER_BEAT = 24;
  L.ontick = (n, at) => {
    const wait = Math.max(0, at - performance.now());
    if (n % TICKS_PER_BEAT === 0) setTimeout(beat, wait);
    if (n % ticksPerStep() === 0) setTimeout(() => playTick(n, 'editor'), wait);
  };
  // The running step (the user's request, 2026-11-20), like the LEDs above the unit's step buttons: the step number above the grid
  // lights while the pattern is on that step. The steps are counted from Start in clock ticks, 24 a beat, so 24 / (steps a beat)
  // a step: 8 for 3/4, 4 for 6/8, 6 for 4/4 and 3 for 4/8 (16ths when the Division is not known), and wrap at the pattern's
  // length. The clock is the editor's while it runs, otherwise the unit's (from its Start). Swing is not shown. The unit always
  // starts from step 1: its ▶ is a start-from-step-1 / stop toggle, with no continue (the user, 2026-11-20).
  let playStep = 0;
  const ticksPerStep = () => TICKS_PER_BEAT / stepsPerBeat().steps;
  function playTick(ticks, from) {
    if (from === 'editor' ? !L.clock.running : !unitPlaying || L.clock.running) return;
    const s = patEdit ? Math.floor(ticks / ticksPerStep()) % patEdit.length + 1 : 0;
    if (s !== playStep) { playStep = s; stepUi(true); }
  }
  function stopSteps() { if (playStep) { playStep = 0; stepUi(); } }
  function stepUi(moved) {
    for (const n of document.querySelectorAll('#patEditGrid thead .stepnum')) {
      const now = +n.textContent === playStep;
      if (now && moved && n.animate && !matchMedia('(prefers-reduced-motion: reduce)').matches) n.animate([{ filter: 'brightness(1.6)', transform: 'scale(1.25)' }, { filter: 'none', transform: 'none' }], { duration: 140, easing: 'ease-out' });
      n.classList.toggle('now', now);
    }
  }
  function beat() {
    const b = $('btnPlay');
    if (!L.clock.running && !unitPlaying) return;
    b.dataset.beats = String((+b.dataset.beats || 0) + 1); transportUi(); // the tooltip names the Tempo, which may have changed
    if (b.animate && !matchMedia('(prefers-reduced-motion: reduce)').matches)
      b.animate([{ filter: 'brightness(1.45)', boxShadow: '0 0 0 3px ' + getComputedStyle(b).backgroundColor }, { filter: 'none', boxShadow: '0 0 0 0 transparent' }], { duration: 170, easing: 'ease-out' });
  }
  // Space starts and stops, as the unit's ▶ button does; not while typing in a field or choosing from a menu, nor in Help. The pads
  // and switches that use Space themselves keep it (they stop it first).
  let spaceDown = false;
  document.addEventListener('keydown', e => {
    if (e.key !== ' ' || e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.target.closest && e.target.closest('input, select, textarea, [contenteditable], dialog')) return;
    e.preventDefault(); // and a focused button is not pressed by it
    if (e.repeat) return;
    spaceDown = true;
    if (!$('btnPlay').disabled) $('btnPlay').click(); else if (link.state !== 'ok') nudgeConnect('Not connected'); // off because of the Sync mode: nothing
  });
  document.addEventListener('keyup', e => { if (e.key === ' ' && spaceDown) { spaceDown = false; e.preventDefault(); } });

  // ------------------------------------------------------------ the unit's kit and pattern slots (this session only)
  // What the editor has read about the unit's 100 kit slots and 100 pattern slots. So far that is their names: all 100 of each,
  // read when connecting, and the current kit's from every kit read. There is one record per slot, so that storing a kit or a
  // pattern (not done yet) can update the record of the slot it wrote to. Nothing is saved between visits: next
  // time it may be another unit, or the slots may have been changed on the unit (or by another editor) in the meantime. For the
  // same reason the records are dropped when the unit's MIDI port goes away or another port is chosen.
  //   unitKits.get(n), unitPatterns.get(n) = { number: n, name, nameAt, nameReply }
  //     name:      null = not read yet; '' = read, the slot has no name; otherwise the name exactly as the unit sent it
  //     nameAt:    when it was read (a Date), or null
  //     nameReply: the bytes of the unit's reply it came from, or null
  //
  // Reading the names (SysEx, read-only; not in the manual, but IK's editor does it this way): when connecting, after the current
  // kit, the editor reads the names of all 100 kits and then of all 100 patterns, with the name request (29 01 kk 00 for kits,
  // 29 02 pp 00 for patterns) for slots 1 to 100 in turn, as IK's editor does when it starts (USB captures, firmware 1.0.3). Like
  // it, it waits for each reply and asks for the next about 10 ms later: about 4 seconds per list. (IK's editor then asks for a
  // slot 101 as well, which the unit refuses; this editor does not.) IK's editor reads no names on a kit or pattern change, and
  // neither does this one, apart from the current kit's with every kit read. The names fill the lists as they arrive. If a request
  // is refused or not answered, that list stops there and keeps what it has read. See startUp().
  let slotsPort = null, slotsGen = 0; // the output port the records belong to, and a count of the times they were dropped
  function slotList(o) { // o: { what: 'kit', What: 'Kit', select, request(n), reply(n) }
    const slots = new Map();
    const list = {
      get: n => slots.get(n),
      // "4: AWESOME KIT" once the name is known, "4:" for a slot without a name, and just "4" until the editor has read it
      label(n) { const r = slots.get(n); return r.name === null ? String(n) : n + ':' + (r.name ? ' ' + r.name : ''); },
      clear() { for (let n = 1; n <= 100; n++) slots.set(n, { number: n, name: null, nameAt: null, nameReply: null }); list.render(); },
      setName(n, name, reply) {
        slots.set(n, { number: n, name, nameAt: new Date(), nameReply: reply ? Array.from(reply) : null });
        $(o.select).options[n - 1].textContent = list.label(n);
        if (o.what === 'pattern') songNameChanged(n);
      },
      render() { // relabels the options; the choice stays as it is
        const sel = $(o.select);
        if (sel.options.length !== 100) { sel.innerHTML = ''; for (let n = 1; n <= 100; n++) sel.appendChild(new Option(String(n), String(n))); }
        for (let n = 1; n <= 100; n++) sel.options[n - 1].textContent = list.label(n);
      },
      /**
       * Reads the names of slots 1 to 100 in turn, waiting for each reply. step(n) is called before slot n is asked for, keepGoing()
       * before each slot (false: stop quietly). Returns { n: the slot it stopped at (101 when all were read), named:
       * how many have a name, stop: why it stopped (a refusal, no reply, or a reply that is not a name), lost: the unit's port
       * changed meanwhile (so the records were dropped), cancelled: keepGoing() said stop }.
       */
      async readNames(step, keepGoing) {
        const port = L.output, gen = slotsGen, r = { n: 1, named: 0, stop: null, lost: false, cancelled: false };
        const gone = () => L.output !== port || slotsGen !== gen;
        for (; r.n <= 100; r.n++) {
          await new Promise(res => setTimeout(res, 10)); // as IK's editor: about 10 ms after the previous reply
          if (gone()) { r.lost = true; break; }
          if (!keepGoing()) { r.cancelled = true; break; }
          step(r.n);
          try {
            const reply = await L.request(o.request(r.n), o.reply(r.n));
            if (gone()) { r.lost = true; break; }
            const nm = P.parseName(reply);
            if (!nm) { r.stop = 'its reply is not a name (' + P.hex(reply) + ')'; break; }
            list.setName(r.n, nm.name, reply); if (nm.name) r.named++;
          } catch (e) { if (gone()) r.lost = true; else r.stop = e.message; break; }
        }
        return r;
      },
      /** What readNames() did, for the line beside the list. */
      report(r) {
        const whats = o.what + 's';
        if (r.lost) return 'Reading the ' + o.what + ' names stopped: the unit\'s MIDI port changed, so the names were dropped.';
        if (r.stop) {
          let older = false; for (let k = r.n; k <= 100 && !older; k++) older = slots.get(k).name !== null; // not reached this time, but read before
          return 'Reading the ' + o.what + ' names stopped at ' + o.what + ' ' + r.n + ': ' + r.stop + '. ' + (r.n === 1 ? 'The request is not in IK\'s manual (see Help).'
            : 'The names of ' + whats + ' 1 to ' + (r.n - 1) + (older ? ' were read; the ' + o.What + ' list keeps what was read before for the others.' : ' are in the ' + o.What + ' list.'));
        }
        return 'Names of all 100 ' + whats + ' read from the unit at ' + clockTime(new Date()) + ': ' + (r.named === 1 ? '1 ' + o.what + ' has a name' : r.named + ' ' + whats + ' have a name') + '. They are in the ' + o.What + ' list.';
      },
    };
    return list;
  }
  const unitKits = slotList({ what: 'kit', What: 'Kit', select: 'kitNum', request: P.sysex.readKitName, reply: P.REPLY.kitName });
  const unitPatterns = slotList({ what: 'pattern', What: 'Pattern', select: 'patternNum', request: P.sysex.readPatternName, reply: P.REPLY.patternName });
  /** Called whenever the ports are looked at: the records belong to the unit on this output port. */
  function slotsFor(portId) {
    if (slotsPort !== portId) { slotsPort = portId; slotsGen++; unitKits.clear(); unitPatterns.clear(); setKitUi(); setPatternUi(); }
  }

  // ------------------------------------------------------------ the Kit list
  // Choosing a kit selects it on the unit with 33 kk: not in the manual, but how IK's own editor does it (USB captures of
  // 2026-11-11 and 2026-11-12); IK's editor sends no Program Change. Unlike a Program Change it has no MIDI channel, and the unit
  // answers it: 00 33 at once, with the kit notice 32 kk kk in the same USB transfer. Then the editor reads the new kit, as IK's
  // does. The list also follows kit notices the unit sends by itself (it does for a kit change made on the unit, with Program
  // Change send on or off), and a Program Change from the unit (Program Change send).
  const KIT_READ_AFTER_SELECT = 50; // ms. IK's editor reads 10 ms after the notice; a little longer here, so that stepping through the list quickly (arrow keys) leads to one reading at the end
  function setKitUi() { $('kitNum').value = String(kit); }
  const kitTitle = n => { const r = unitKits.get(n); return 'Kit ' + n + (r && r.name ? ' “' + r.name + '”' : ''); };
  async function selectKit(n) {
    n = clamp(Math.round(+n) || 1, 1, 100);
    kit = n; setKitUi();
    markAllStale(); // the unit is getting other values: they are "last known" until the new kit has been read (if the unit answers that)
    try {
      await L.request(P.sysex.selectKit(n), P.REPLY.selectKit);
      if (kit !== n) return; // another kit was chosen (or reported) meanwhile
      kitInfo(kitTitle(n) + ' chosen: the unit acknowledged it.');
      readKitSoon(KIT_READ_AFTER_SELECT, true);
    } catch (e) {
      if (!L.output) notConnected(e);
      if (kit === n) kitInfo('Could not select kit ' + n + ': ' + e.message + '.');
    }
  }
  // ◀ and ▶ either side of the Kit and Pattern lists (the user's design, 2026-11-24): one slot down or up, as choosing it in the list
  // does, wrapping round from 100 to 1 and from 1 to 100 as the unit's DATA knob does (the user, 2026-11-24).
  for (const b of document.querySelectorAll('button.nudge')) b.onclick = () => {
    const sel = $(b.dataset.for), v = clamp(+sel.value || 1, 1, 100);
    sel.value = String((v - 1 + +b.dataset.step + 100) % 100 + 1); sel.dispatchEvent(new Event('change'));
  };
  $('kitNum').onchange = () => selectKit($('kitNum').value);
  /** The unit's kit notice (32 aa bb). When both numbers are the same, that is the kit the unit is now on. */
  function onKitNotice(kn) {
    if (kn.second !== kn.kit || bulk.active) return; // not seen so far: left alone (ARCHIVE and RESTORE switch kits themselves)
    if (kn.kit !== kit) { // the kit changed without this editor choosing it (on the unit, or by another program on the same port)
      markAllStale();
      kitInfo('The unit is on ' + kitTitle(kn.kit).replace(/^K/, 'k') + ' (it said so at ' + clockTime(new Date()) + ').');
    }
    kit = kn.kit; setKitUi();
    readKitSoon(KIT_READ_AFTER_SELECT, true);
  }

  // ------------------------------------------------------------ the Pattern list
  // It shows the pattern the unit has selected: from the reply to 14 (read with every kit read), and from the pattern notice the
  // unit sends by itself when its pattern changes (34 00 pp pp). Choosing one selects it on the unit with 35 00 pp: not in the
  // manual, but how IK's own editor does it (USB capture of three pattern changes, 2026-11-12). That changes which pattern is
  // selected, not what is stored in it. The unit acknowledges at once (00 35), and reports the new pattern about 220 ms later.
  let pattern = 1;
  function setPatternUi() { $('patternNum').value = String(pattern); }
  const patternInfo = t => { $('patternInfo').textContent = t; };
  const patternTitle = n => { const r = unitPatterns.get(n); return 'Pattern ' + n + (r && r.name ? ' “' + r.name + '”' : ''); };
  async function selectPattern(n) {
    n = clamp(Math.round(+n) || 1, 1, 100);
    pattern = n; setPatternUi();
    try {
      await L.request(P.sysex.selectPattern(n), P.REPLY.selectPattern);
      if (pattern === n) patternInfo(patternTitle(n) + ' chosen: the unit acknowledged it.');
    } catch (e) {
      if (!L.output) notConnected(e);
      if (pattern === n) patternInfo('Could not select pattern ' + n + ': ' + e.message + '.' + (song.mode === 1 ? ' The unit is in song mode, in which it does not change pattern: leave the SONG tab (or press SONG on the unit) to switch it off.' : ''));
    }
  }
  $('patternNum').onchange = () => selectPattern($('patternNum').value);
  /** The unit's pattern notice (34 00 aa bb). When both numbers are the same, that is the pattern the unit is now on. */
  let justStored = null; // { p, text, at }: the line after STORE, kept when the pattern notice for the stored pattern follows
  function onPatternNotice(pn) {
    if (bulk.active) return; // ARCHIVE and RESTORE switch patterns themselves
    if (pn.second !== pn.pattern) return; // seen in song mode (the second byte stayed at the pattern selected before): left alone
    pattern = pn.pattern; setPatternUi();
    readPatternSoon(); // like IK's editor: read the pattern the unit is now on
    if (justStored && justStored.p === pn.pattern && Date.now() - justStored.at < 2000) { patternInfo(justStored.text); return; }
    patternInfo('The unit is on ' + patternTitle(pn.pattern).replace(/^P/, 'p') + ' (it said so at ' + clockTime(new Date()) + ').');
  }
  unitKits.clear(); unitPatterns.clear(); setKitUi(); setPatternUi();

  // ------------------------------------------------------------ reading the current kit (SysEx, read-only; not in the manual, but IK's editor does it this way)
  // IK's manuals document no way to read a kit. The three requests used here are the ones IK's own editor makes (USB captures of
  // it); the community project uno-drum-utils described them first (see protocol.js). They only read. The editor reads the kit when connecting, again shortly after a kit change if the
  // unit answered before, and whenever "Read the kit again" (MIDI panel) is pressed. Where the editor already had a current value for a control (sent
  // by the unit or by the editor), the two are compared, and the comparison is shown on the MIDI panel: that is how the layout
  // gets confirmed on a real unit, one control at a time.
  let kitReadWorks = null; // null: not tried on this port yet; then whether the unit answered
  let lastKit = null;      // the last reading: { at, reply, dump, where, kit, name, checks }
  let kitBusy = null, kitAgain = false, kitTimer = null;
  const clockTime = d => d.toLocaleTimeString('en-GB');
  // kitJustStored: { k, text, at }: the line after a kit STORE, kept when the readings of the stored kit that follow it say only that it was read
  let kitJustStored = null;
  const kitInfo = t => {
    if (kitJustStored && Date.now() - kitJustStored.at < 3000 && t.startsWith(kitTitle(kitJustStored.k) + ', read from the unit at ')) t = kitJustStored.text;
    $('kitInfo').textContent = t; $('kitSummary').textContent = t;
  };
  function readKit() {
    clearTimeout(kitTimer);
    if (kitBusy) { kitAgain = true; return kitBusy; } // asked again while reading: read once more afterwards
    kitBusy = (async () => { do { kitAgain = false; await readKitOnce(); } while (kitAgain); })().finally(() => { kitBusy = null; });
    return kitBusy;
  }
  /**
   * After a kit change. Only when the unit has answered before, so a unit that does not know these requests is not asked again and
   * again; `answered`: the unit has just answered a kit selection or sent a kit notice, so it knows IK's requests: try again even
   * after a failed reading.
   */
  function readKitSoon(ms = 300, answered = false) { if (bulk.active) return; if (kitReadWorks || (answered && L.output)) { clearTimeout(kitTimer); kitTimer = setTimeout(readKit, ms); } }
  async function readKitOnce() {
    if (!L.output) { kitInfo('Not connected: press Connect first.'); return; }
    kitInfo('Reading the kit from the unit…');
    let where, reply;
    try {
      where = P.parseCurrent(await L.request(P.sysex.readCurrent(), P.REPLY.current));
      reply = await L.request(P.sysex.readKit(), P.REPLY.kit);
    } catch (e) {
      kitReadWorks = false;
      kitInfo('Could not read the kit: ' + e.message + '. The requests for it are not in IK\'s manual (see Help). Until it works the controls show only what the editor has sent or the unit has reported.');
      return;
    }
    kitReadWorks = true;
    const dump = P.decodeKit(reply);
    const n = where && where.kit >= 1 && where.kit <= 100 ? where.kit : null;
    if (n) { kit = n; setKitUi(); }
    if (where && where.pattern >= 1 && where.pattern <= 100) { pattern = where.pattern; setPatternUi(); } // the pattern the unit has selected
    const r = { at: new Date(), reply, dump, where, kit: n, name: null, checks: [] };
    if (dump.ok) {
      for (const f of dump.fields) {
        const before = f.cc == null ? null : values.get(f.cc);
        if (before && !before.stale && (before.from === 'unit' || before.from === 'editor')) r.checks.push({ byte: f.offset, cc: f.cc, label: f.label, was: before.value, from: before.from, read: f.ccValue });
      }
      for (const f of dump.fields) if (f.cc != null) applyValue(f.cc, f.ccValue, 'kit');
    }
    if (n) {
      try {
        const port = L.output, gen = slotsGen, reply = await L.request(P.sysex.readKitName(n), P.REPLY.kitName(n)), nm = P.parseName(reply);
        r.name = nm ? nm.name : null;
        if (nm && L.output === port && slotsGen === gen) unitKits.setName(n, nm.name, reply); // the Kit list shows it too
      } catch (e) { r.name = null; }
    }
    lastKit = r;
    renderKitPanel();
    if (!dump.ok) { kitInfo('The unit\'s kit reply does not have the layout this editor knows (' + dump.problems.join('; ') + '), so none of it was used. Its bytes are on the MIDI panel.'); return; }
    const differ = r.checks.filter(c => c.was !== c.read).length;
    kitInfo((n ? 'Kit ' + n + (r.name ? ' “' + r.name + '”' : r.name === '' ? ' (no name)' : '') : 'The current kit') + ', read from the unit at ' + clockTime(r.at) + '.' +
      (r.checks.length ? ' Compared with the values the editor already had: ' + (r.checks.length - differ) + ' agree' + (differ ? ', ' + differ + ' differ (see the MIDI panel)' : '') + '.' : ''));
  }
  // Credit: wherever the editor shows the name of the community project that first described the kit read, it links to it.
  const UNO_DRUM_UTILS = 'https://github.com/mungewell/uno-drum-utils';
  function withLinks(text) {
    const frag = document.createDocumentFragment();
    for (const part of String(text).split(/(uno-drum-utils)/)) {
      if (part !== 'uno-drum-utils') { if (part) frag.appendChild(document.createTextNode(part)); continue; }
      const a = el('a', 'ext', part); a.href = UNO_DRUM_UTILS; a.target = '_blank'; a.rel = 'noopener'; a.title = 'uno-drum-utils on GitHub (opens in a new tab)';
      frag.appendChild(a);
    }
    return frag;
  }
  /** MIDI panel: every byte of the last kit reply, what uno-drum-utils says it is, how the editor used it, and the comparisons. */
  function renderKitPanel() {
    const r = lastKit, body = $('kitBody'); body.innerHTML = '';
    $('kitRaw').textContent = r ? P.hex(r.reply) : '';
    $('kitRaw').hidden = !r;
    if (!r) return;
    const checkAt = new Map(r.checks.map(c => [c.byte, c]));
    for (const f of r.dump.fields) {
      const c = checkAt.get(f.offset);
      const check = f.kind === 'fixed' ? (f.value === f.expect ? '✓' : '✗ should be 00')
        : f.kind === 'unknown' && f.expect != null ? (f.value === f.expect ? '✓ as in uno-drum-utils' : 'uno-drum-utils has ' + P.hex([f.expect]))
          : c ? (c.was === c.read ? '✓ the same as ' : '✗ not what ') + (c.from === 'unit' ? 'the unit' : 'the editor') + ' sent (' + c.was + ')' : '';
      const tr = el('tr', check.startsWith('✗') ? 'bad' : check.startsWith('✓') ? 'seen' : '');
      const meaning = f.label + (f.confirmed ? ' (confirmed on a unit)' : '');
      for (const t of [String(f.offset), P.hex([f.value]), String(f.value), meaning, f.cc != null && r.dump.ok ? 'CC ' + f.cc + ' = ' + f.ccValue : '', check]) { const td = el('td'); td.appendChild(withLinks(t)); tr.appendChild(td); }
      body.appendChild(tr);
    }
  }
  $('btnReadKit2').onclick = () => readKit();
  $('kitCopy').onclick = () => {
    const r = lastKit; if (!r) return;
    const out = {
      note: 'Kit read from the UNO Drum with the SysEx requests IK\'s own editor uses (UNO Drum Editor; not in IK\'s manual; byte meanings from uno-drum-utils)', read: r.at.toISOString(),
      kit: r.kit, pattern: r.where ? r.where.pattern : null, name: r.name, layoutOk: r.dump.ok, problems: r.dump.problems, notes: r.dump.notes,
      reply: P.hex(r.reply), bytes: r.dump.fields.map(f => ({ byte: f.offset, hex: P.hex([f.value]), meaning: f.label, confirmed: !!f.confirmed, cc: f.cc, ccValue: f.ccValue })), checks: r.checks,
    };
    if (navigator.clipboard) navigator.clipboard.writeText(JSON.stringify(out, null, 1)).catch(() => {});
  };

  // ------------------------------------------------------------ reading the selected pattern (SysEx, read-only; as IK's editor does it)
  // Not in IK's manual. IK's editor reads the pattern after each pattern change: 37 03 00 (length, swing, and the list of
  // instruments with steps), then 37 03 ii for each instrument in that list (USB captures, 2026-11-11 and 2026-11-12). The editor
  // does the same after a pattern notice, when connecting, and when "Read the pattern again" is pressed. Parts the unit sends
  // without being asked (seen in this editor's monitor, 2026-11-15; perhaps the replies to IK's editor open on the same port)
  // are shown too. For now it is only shown on the MIDI panel.
  let lastPattern = null; // { at, pattern, how: 'read' | 'unit', parts: Map(part -> decodePatternPart result), reply: Map(part -> bytes), noReply: [] }
  let patternBusy = null, patternAgain = false, patternTimer = null, patternShowTimer = null, patternReadWorks = null;
  const PATTERN_READ_AFTER_NOTICE = 50; // ms; IK's editor asks about 8 ms after the notice
  const patternSummary = t => { $('patternSummary').textContent = t; };
  const partName = n => n === 0 ? 'Length and swing' : (P.ELEMENTS[n - 1] ? P.ELEMENTS[n - 1].name : 'Part ' + n);
  function readPattern() {
    clearTimeout(patternTimer);
    if (patternBusy) { patternAgain = true; return patternBusy; }
    patternBusy = (async () => { do { patternAgain = false; await readPatternOnce(); } while (patternAgain); })().finally(() => { patternBusy = null; });
    return patternBusy;
  }
  function readPatternSoon(ms = PATTERN_READ_AFTER_NOTICE) { if (bulk.active) return; if (L.output && patternReadWorks !== false) { clearTimeout(patternTimer); patternTimer = setTimeout(readPattern, ms); } }
  async function readPatternOnce() {
    if (!L.output) { patternSummary('Not connected: press Connect first.'); return; }
    patternSummary('Reading the pattern from the unit…');
    const r = { at: new Date(), pattern, how: 'read', parts: new Map(), reply: new Map(), noReply: [] };
    const port = L.output;
    const ask = async n => {
      const reply = await L.request(P.sysex.readPattern(n), P.REPLY.patternPart(n));
      r.reply.set(n, reply); r.parts.set(n, P.decodePatternPart(reply));
    };
    try { await ask(0); } catch (e) {
      patternReadWorks = false;
      patternSummary('Could not read the pattern: ' + e.message + '. The request is not in IK\'s manual (see Help). Press "Read the pattern again" to try again.');
      return;
    }
    patternReadWorks = true;
    const head = r.parts.get(0);
    for (const n of head.instruments) {
      if (L.output !== port) return;
      try { await ask(n); } catch (e) { r.noReply.push(n + ' (' + e.message + ')'); }
    }
    r.pattern = pattern;
    lastPattern = r; renderPatternPanel();
  }
  $('btnReadPattern').onclick = () => { patternReadWorks = null; readPattern(); };
  /** A pattern part that arrived while the editor was not reading one: the unit sent it by itself. */
  function onPatternPart(bytes) {
    if (patternBusy || bulk.active) return; // the editor's own reading takes it
    const d = P.decodePatternPart(bytes);
    if (d.part == null) return;
    if (d.part === 0 || !lastPattern || lastPattern.how !== 'unit' || Date.now() - lastPattern.at > 2000) lastPattern = { at: new Date(), pattern, how: 'unit', parts: new Map(), reply: new Map(), noReply: [] };
    lastPattern.parts.set(d.part, d); lastPattern.reply.set(d.part, bytes); lastPattern.at = new Date();
    clearTimeout(patternShowTimer); patternShowTimer = setTimeout(renderPatternPanel, 100); // the parts come about 20 ms apart: shown once they have arrived
  }
  function renderPatternPanel() {
    const r = lastPattern, body = $('patternBody'), grid = $('patternGrid');
    body.innerHTML = ''; grid.innerHTML = '';
    $('patternGridWrap').hidden = !r;
    if (!r) return;
    patEdit = patEditFrom(r); renderPatEdit();
    learnPatternLength(patEdit.pattern, patEdit.length, 'read');
    applyValue(13, patEdit.length - 1, 'unit'); applyValue(9, patEdit.swing, 'unit'); // the pattern's own length and swing, as read // the Patterns tab's grid: a new reading replaces it, and any changes made in it
    const head = r.parts.get(0), parts = [...r.parts.keys()].sort((a, b) => a - b), problems = [], notes = [];
    for (const n of parts) { const d = r.parts.get(n); for (const p of d.problems) problems.push(partName(n) + ': ' + p); for (const p of d.notes) notes.push(partName(n) + ': ' + p); }
    const listed = head ? head.instruments : [];
    for (const n of listed) if (!r.parts.has(n)) notes.push(partName(n) + ': in the instrument list, but not received');
    for (const n of parts) if (n && !listed.includes(n) && head) notes.push(partName(n) + ': received, but not in the instrument list');
    const rec = unitPatterns.get(r.pattern), name = rec && rec.name ? ' “' + rec.name + '”' : '';
    patternSummary('Pattern ' + r.pattern + name + (r.how === 'unit' ? ', sent by the unit at ' : ', read from the unit at ') + clockTime(r.at) + ': ' +
      (head ? head.length + ' steps, swing ' + head.swing + ', ' + listed.length + ' instrument' + (listed.length === 1 ? '' : 's') + ' with steps' + (listed.length ? ' (' + listed.map(partName).join(', ') + ')' : '') : 'no length and swing part') + '.' +
      (r.noReply.length ? ' No reply for ' + r.noReply.join(', ') + '.' : '') + (problems.length ? ' Does not fit the layout: ' + problems.join('; ') + '.' : '') + (notes.length ? ' Notes: ' + notes.join('; ') + '.' : ''));
    // the grid: one row per block with steps, one column per step
    let steps = head && head.ok ? head.length : 0;
    for (const n of parts) for (const b of r.parts.get(n).blocks || []) steps = Math.max(steps, b.last || 0);
    const hr = el('tr'); hr.appendChild(el('th', '', ''));
    for (let s = 1; s <= steps; s++) hr.appendChild(el('th', (s - 1) % 4 ? '' : 'beat', String(s)));
    grid.appendChild(hr);
    for (const n of parts) for (const b of r.parts.get(n).blocks || []) {
      if (!b.steps.length) continue;
      const tr = el('tr'), at = new Map(b.steps.map(s => [s.step, s.value]));
      tr.appendChild(el('th', '', partName(n) + ' · ' + b.label));
      for (let s = 1; s <= steps; s++) {
        const v = at.get(s), td = el('td', (v != null ? 'on' : '') + (head && s > head.length ? ' beyond' : '') + ((s - 1) % 4 ? '' : ' beat'), v != null ? String(v) : '');
        td.title = 'Step ' + s + (v != null ? ': ' + v : '');
        tr.appendChild(td);
      }
      grid.appendChild(tr);
    }
    $('patternGridWrap').hidden = steps === 0;
    // the parts, block by block
    for (const n of parts) {
      const d = r.parts.get(n), raw = r.reply.get(n);
      const tr = el('tr', d.ok ? 'part' : 'part bad'), td = el('td');
      td.colSpan = 6;
      td.appendChild(el('b', '', P.hex([n]) + ' ' + partName(n)));
      td.appendChild(document.createTextNode('  instrument list ' + P.hex(d.mask) + (d.instruments.length ? ' = ' + d.instruments.map(partName).join(', ') : ' = none') +
        (n === 0 && d.ok ? ', length ' + d.length + ', swing ' + d.swing : '') + (d.ok ? '' : ' — does not fit: ' + d.problems.join('; '))));
      td.appendChild(el('div', 'mono', P.hex(raw)));
      tr.appendChild(td); body.appendChild(tr);
      for (const b of d.blocks || []) {
        const row = el('tr', b.steps.length ? 'seen' : 'empty');
        const meaning = (b.index + 1) + ' ' + b.label + (b.confirmed ? ' (seen on a unit)' : ' (uno-drum-utils\' order)');
        const vals = b.steps.map(s => s.step + ' = ' + s.value + (s.late != null ? ', later ' + P.hex([s.late]) + (s.main ? '' : ' only') : '') + (s.second ? ', second bitfield' + (s.main ? '' : ' only') : '')).join('; ');
        for (const t of [P.hex([n]), meaning, b.last ? P.hex([b.last]) + ' = ' + b.last : '00 (no steps)', P.hex(b.bitfield), P.hex(b.lateBits), vals]) { const c = el('td'); c.appendChild(withLinks(t)); row.appendChild(c); }
        if (b.confirmed) row.children[1].title = 'Seen on a UNO Drum with firmware 1.0.3: ' + b.confirmed;
        body.appendChild(row);
      }
    }
  }
  // ------------------------------------------------------------ the pattern grid (Patterns tab)
  // The grid's rows, top to bottom: P.PATTERN_ROWS reversed, so Cymbal is at the top and Kick 1 at the bottom (the user's choice,
  // 2026-11-26; the wizard's preview too). Only the drawing: files, archives and mute/solo keep P.PATTERN_ROWS.
  const GRID_ROWS = [...P.PATTERN_ROWS].reverse();
  // One row per instrument (GRID_ROWS), one column per step of the pattern's length, from the last reading. Each cell is the
  // step's trigger, block 1 of the instrument's part: HIGH (127), LOW (80) or none. A click cycles none -> HIGH -> LOW -> none.
  // Each click is sent at once as IK's editor does it: 36 03 (10 + ii) with every block of that instrument (the user's decision,
  // 2026-11-17). That changes the pattern being edited, not the stored one (changing pattern loses it unless it is stored on the unit).
  // Automation (the other blocks) is kept as read, written back unchanged, and not shown here yet. A new reading replaces it all.
  // An instrument that the pattern lists but whose part was not received is not written, so that unknown data is not wiped.
  let hitsAt = null; // the step whose hits panel is open: { e, ii, s, b }
  // A step can have two hits (the second bitfield, see protocol.js): on the step and later in it. hits keeps, for each block, the steps
  // that are not just a hit on the step: { main: hit on the step (true/false), late: the later hit, 0-10 = (late + 1) / 12 of a step
  // after it, or null }. A step with a value and no entry in hits is a hit on the step only.
  let patEdit = null; // { pattern, length, swing, at, how, rows: Map(instrument -> [Map(step -> value) per block]), hits: Map(instrument -> [Map(step -> { main, late }) per block]), missing: [], edited, sent, failed }
  function patEditFrom(r) {
    const head = r.parts.get(0);
    if (!head || !head.ok) return null;
    const rows = new Map(), hits = new Map(), missing = [];
    for (const ii of P.PATTERN_ROWS) {
      const d = r.parts.get(ii), count = (P.PATTERN_BLOCKS[P.ELEMENTS[ii - 1].id] || P.PATTERN_BLOCKS.default).length;
      const got = k => d && d.ok && d.blocks[k] ? d.blocks[k].steps : [];
      rows.set(ii, Array.from({ length: count }, (_, k) => new Map(got(k).map(s => [s.step, s.value]))));
      hits.set(ii, Array.from({ length: count }, (_, k) => new Map(got(k).filter(s => !s.main || s.late != null || s.second).map(s => [s.step, s.second ? { main: s.main, late: null, second: true } : { main: s.main, late: s.late }]))));
      if (!(d && d.ok) && head.instruments.includes(ii)) missing.push(ii);
    }
    const unitLate = new Map([...hits].map(([ii, bl]) => [ii, lateKeys(bl.map(m => [...m].map(([step, h]) => Object.assign({ step }, h))))]));
    return { pattern: r.pattern, length: head.length, swing: head.swing, at: r.at, how: r.how, rows, hits, unitLate, missing, edited: 0, sent: 0, failed: null };
  }
  const hitOf = (e, ii, s, k = 0) => e.hits.get(ii)[k].get(s) || { main: true, late: null };
  function setHit(e, ii, s, h, k = 0) { if (h.main && h.late == null) e.hits.get(ii)[k].delete(s); else e.hits.get(ii)[k].set(s, { main: h.main, late: h.late }); }
  // an instrument's blocks as P.encodePatternBlocks takes them: each step with its value and its hits
  // The later hits an instrument's blocks have, as 'block:step' keys. The unit adds the later hits of a write to the ones it has and
  // never takes one away (pattern 37, 2026-11-23: a write without step 10's later hit left it, read back and heard; the row written
  // empty, 36 03 19 00 00 00 00 00, cleared it). unitLate keeps what the unit has, so a write that takes one away goes after an empty one.
  const lateKeys = blocks => new Set(blocks.flatMap((steps, k) => steps.filter(x => x.late != null).map(x => k + ':' + x.step)));
  const partBlocks = (e, ii) => e.rows.get(ii).map((m, k) => [...m].map(([step, value]) => Object.assign({ step, value }, e.hits.get(ii)[k].get(step) || {})));
  const twelfths = v => (v + 1) + '/12';
  // Steps per beat for each Division (CC 12: 0 = 3 4, 8th triplets; 1 = 6 8, 16th triplets; 2 = 16th; 3 = 32nd), as IK's editor
  // manual gives them. The Division is not in the pattern data the unit sends, so the editor knows it only from CC 12 (sent by the
  // unit when its knob turns, or by the editor); until then the grid assumes 16ths.
  // CC 12 (Division) moves the beat lines; CC 13 (Length) and CC 9 (Swing), from the unit or from the controls beside the Pattern
  // list, change the pattern being edited, so the grid follows them (and STORE stores them).
  function patFollowCc(cc, v) {
    mixFollowCc(cc, v);
    if (cc === 12) renderPatEdit();
    else if (patEdit && cc === 13 && v >= 0 && v <= 63 && v + 1 !== patEdit.length) { patEdit.length = v + 1; renderPatEdit(); }
    else if (patEdit && cc === 9 && v >= 50 && v <= 70 && v !== patEdit.swing) { patEdit.swing = v; patEditInfo(); }
  }
  function stepsPerBeat() {
    const v = values.get(12), i = v ? P.selectIndex(P.paramFor(12), v.value) : -1;
    return i >= 0 && i <= 3 ? { steps: [3, 6, 4, 8][i], known: true, name: divisionLabel(i) } : { steps: 4, known: false };
  }
  // The cell is the step from left to right: a later hit is a line where it falls (late + 1 twelfths in), and a step with the later
  // hit only is filled from there on.
  function setTrigUi(b, v, h) {
    const lv = P.trigLevel(v), odd = v != null && v !== P.TRIG[lv], late = v != null && h && h.late != null, only = late && !h.main;
    const mute = late && !P.LATE_PLAYED.includes(h.late); // a later hit the unit keeps but does not play (or plays oddly: 0A)
    b.className = 'trig' + (lv ? ' ' + lv : '') + (odd ? ' odd' : '') + (late ? ' has-late' : '') + (only ? ' late-only' : '') + (mute ? ' late-silent' : '');
    if (v != null) b.style.setProperty('--vel', String(Math.max(0, Math.min(127, v)) / 127)); else b.style.removeProperty('--vel'); // the fill shows the velocity
    if (late) b.style.setProperty('--late', String((h.late + 1) / 12)); else b.style.removeProperty('--late');
    const t = P.ELEMENTS[+b.dataset.inst - 1].name + ', step ' + b.dataset.step + ': ' + (lv ? lv.toUpperCase() + ' (velocity ' + v + ')' + (only ? ', one hit ' + twelfths(h.late) + ' of a step after the step' : late ? ', and a second hit ' + twelfths(h.late) + ' of a step later' : '') + (mute ? ' (' + (P.LATE_ODD[h.late] ? 'the unit ' + P.LATE_ODD[h.late] : 'the unit does not play it') + ')' : '') : 'no trigger');
    b.title = t; b.setAttribute('aria-label', t);
  }
  const trigUi = (b, e = patEdit) => setTrigUi(b, e.rows.get(+b.dataset.inst)[0].get(+b.dataset.step), hitOf(e, +b.dataset.inst, +b.dataset.step));
  function patEditInfo() {
    const e = patEdit;
    patToolsUi();
    if (!e) { $('patEditInfo').textContent = L.output ? 'The pattern has not been read yet.' : 'Not read yet: press Connect.'; return; }
    const rec = unitPatterns.get(e.pattern), name = rec && rec.name ? ' “' + rec.name + '”' : '';
    $('patEditInfo').textContent = 'Pattern ' + e.pattern + name + ': ' + e.length + ' step' + (e.length === 1 ? '' : 's') + ', swing ' + e.swing + (e.how === 'unit' ? ', sent by the unit at ' : e.how === 'file' ? ', loaded from “' + e.file + '” at ' : e.how === 'wizard' ? ', made by the wizard (' + e.wizard + ') at ' : ', read from the unit at ') + clockTime(e.at) + '.' +
      (e.missing.length ? ' Not received: ' + e.missing.map(partName).join(', ') + ' (shown empty; see the MIDI panel).' : '') +
      (e.edited ? ' Changed here: ' + e.edited + ' click' + (e.edited === 1 ? '' : 's') + (patSend.queue.size || patSend.busy ? ', sending…' : e.failed ? '' : e.stored && e.stored.clicks === e.edited ? ', all sent to the unit.' : ', all sent to the unit (the pattern being edited: press STORE to keep it).') : '') +
      (e.stored ? ' The unit said at ' + clockTime(e.stored.at) + ' that a pattern was stored (34 03 ' + e.stored.bytes + ')' + (e.edited > e.stored.clicks ? ', ' + (e.edited - e.stored.clicks) + ' click' + (e.edited - e.stored.clicks === 1 ? '' : 's') + ' ago' : '') + '.' : '') +
      (e.failed ? ' Not sent: ' + e.failed + '.' : '') + (e.note ? ' ' + e.note : '') +
      (d => d.known ? ' Lines every ' + d.steps + ' steps: Division ' + d.name + '.' : ' Lines every 4 steps: the Division is not known yet (turn DIVISION on the unit, or set it beside the Pattern list).')(stepsPerBeat());
  }
  function renderPatEdit() {
    const t = $('patEditGrid'), e = patEdit;
    t.innerHTML = '';
    $('patEditWrap').hidden = !e;
    patEditInfo();
    if (!e) return;
    t.style.setProperty('--steps', e.length);
    const per = stepsPerBeat().steps;
    const head = el('tr'); head.appendChild(el('th', 'inst', ''));
    for (let s = 1; s <= e.length; s++) { const th = el('th', (s - 1) % per ? '' : 'beat'); th.dataset.step = s; th.appendChild(el('span', 'stepnum', String(s))); head.appendChild(th); }
    head.appendChild(el('td', 'endcol'));
    const thead = el('thead'); thead.appendChild(head); t.appendChild(thead);
    const body = el('tbody');
    if (autoInst != null && !P.PATTERN_ROWS.includes(autoInst)) autoInst = null;
    t.classList.toggle('auto-open', autoInst != null);
    for (const ii of GRID_ROWS) {
      if (autoInst != null && ii !== autoInst) continue; // an instrument's automation is open: only its row
      const tr = el('tr'); tr.style.setProperty('--c', COLORS[ii - 1]); tr.dataset.inst = ii;
      const th = el('th', 'inst'), box = el('div', 'inst-box'), btns = el('div', 'rowbtns');
      const nb = el('button', 'inst-name' + (autoInst === ii ? ' on' : ''), P.ELEMENTS[ii - 1].name);
      nb.type = 'button'; nb.dataset.inst = ii; nb.setAttribute('aria-pressed', String(autoInst === ii));
      nb.classList.toggle('has', hasAuto(e, ii));
      nb.title = P.ELEMENTS[ii - 1].name + ': ' + (autoInst === ii ? 'close its automation (show every instrument again)' : 'show its automation (the other parameters, step by step)');
      box.appendChild(nb);
      const rowBtn = ([act, label, what]) => {
        const b = el('button', 'rowbtn', label); b.type = 'button'; b.dataset.act = act; b.dataset.inst = ii;
        b.title = P.ELEMENTS[ii - 1].name + ': ' + what; b.setAttribute('aria-label', b.title);
        return b;
      };
      for (const a of ROW_ACTS) if (a[0] !== 'clear') btns.appendChild(rowBtn(a));
      box.appendChild(btns); th.appendChild(box); tr.appendChild(th);
      for (let s = 1; s <= e.length; s++) {
        const td = el('td', (s - 1) % per ? '' : 'beat'), b = el('button', 'trig'); td.dataset.step = s;
        b.type = 'button'; b.dataset.inst = ii; b.dataset.step = s;
        trigUi(b, e);
        td.appendChild(b); tr.appendChild(td);
      }
      const end = el('td', 'endcol'); end.appendChild(rowBtn(ROW_ACTS.find(a => a[0] === 'clear'))); tr.appendChild(end); // ✕: after the last step
      body.appendChild(tr);
      if (autoInst === ii) autoRows(body, e, ii, per);
    }
    t.appendChild(body);
    for (const ii of P.PATTERN_ROWS) rowStateUi(ii, e); // once the rows are in the table
    mixUi(); stepUi(); selUi(); rowCopyUi();
    if (hitsAt) { const nb = t.querySelector('button.trig[data-inst="' + hitsAt.ii + '"][data-step="' + hitsAt.s + '"]'); if (nb && hitsAt.e === e) { hitsAt.b = nb; hitsUi(); } else closeHits(); }
  }
  // The six buttons of each instrument row (the user's design, 2026-11-17): M S R ◀ ▶ after its name, ✕ after its last step. M and S change the instrument's Level (its first
  // knob's CC, as the Level slider on the Kits panel), not the pattern; R, X, < and > change the instrument's part of the pattern
  // being edited and send it as a click on a step does (36 03 (10 + ii), every block).
  const ROW_ACTS = [
    ['mute', 'M', 'mute (Level to 0, and back)'], ['solo', 'S', 'solo (the other instruments’ Levels to 0, and back)'],
    ['random', 'R', 'random: clear its steps (not its automation), then 1 to 16 random steps at HIGH'], ['clear', '✕', 'clear every step'],
    ['left', '◀︎', 'shift every step left (step 1 goes to the last step)'], ['right', '▶︎', 'shift every step right (the last step goes to step 1)'],
    ['copy', '', 'copy this row: then press the paste button of the row it goes to'],
  ];
  // Mute and Solo. An instrument is heard when it is soloed, or, when nothing is soloed, when it is not muted (so Solo wins over Mute
  // on the same instrument). An instrument that goes quiet has its Level set to 0 and the value it had kept; it gets that back when it
  // is heard again. A kit change forgets it all (the unit loads the new kit's levels). A Level changed on the unit or with the Level
  // control while an instrument is quiet makes it heard (the knob wins): its M goes off and, if others are soloed, its S goes on.
  const mix = { mutes: new Set(), solos: new Set(), saved: new Map(), setting: false };
  const levelCc = ii => P.ELEMENTS[ii - 1].params[0].cc;
  const heard = ii => (mix.solos.size ? mix.solos.has(ii) : !mix.mutes.has(ii));
  function mixUi() {
    for (const b of document.querySelectorAll('button.rowbtn')) { // the pattern grid's and the Kits sections'
      const ii = +b.dataset.inst, on = b.dataset.act === 'mute' ? mix.mutes.has(ii) : b.dataset.act === 'solo' ? mix.solos.has(ii) : null;
      if (on == null) continue;
      b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on));
    }
  }
  function mixReset() { mix.mutes.clear(); mix.solos.clear(); mix.saved.clear(); mixUi(); }
  function toggleMix(act, ii, where) {
    const was = new Map(P.PATTERN_ROWS.map(i => [i, heard(i)])), set = act === 'mute' ? mix.mutes : mix.solos;
    if (set.has(ii)) set.delete(ii); else set.add(ii);
    const quiet = P.PATTERN_ROWS.filter(i => was.get(i) && !heard(i)), unknown = quiet.filter(i => { const v = values.get(levelCc(i)); return !v || v.stale; });
    if (unknown.length) { // the Level to come back to is not known: nothing is changed
      if (set.has(ii)) set.delete(ii); else set.add(ii);
      const why = (act === 'mute' ? 'Mute' : 'Solo') + ' not done: the Level of ' + unknown.map(partName).join(', ') + ' is not known yet (read the kit)';
      if (where === 'kits') kitInfo(why + '.');
      else if (patEdit) { patEdit.failed = why; patEditInfo(); }
      return;
    }
    mix.setting = true;
    try {
      for (const i of P.PATTERN_ROWS) {
        if (was.get(i) === heard(i)) continue;
        const cc = levelCc(i);
        if (!heard(i)) { mix.saved.set(i, values.get(cc).value); userSet(cc, 0, true); }
        else { const v = mix.saved.get(i); mix.saved.delete(i); if (v != null) userSet(cc, v, true); }
      }
    } finally { mix.setting = false; }
    if (patEdit && patEdit.failed && /^(Mute|Solo) not done/.test(patEdit.failed)) { patEdit.failed = null; patEditInfo(); }
    mixUi();
  }
  function mixFollowCc(cc, v) {
    if (mix.setting || !v) return;
    const ii = P.PATTERN_ROWS.find(i => levelCc(i) === cc);
    if (ii == null || heard(ii)) return;
    mix.saved.delete(ii); mix.mutes.delete(ii); if (mix.solos.size) mix.solos.add(ii);
    mixUi();
  }
  // R, X, < and >: every block moves with its step (so automation stays on the step it belongs to); the shifts wrap at the pattern's
  // length. Steps beyond the length (kept from a longer length) are left as they are.
  function rowEdit(act, ii) {
    const e = patEdit, blocks = e.rows.get(ii), n = e.length;
    keepUndo({ random: 'R', clear: '✕', left: '◀', right: '▶' }[act] + ' on ' + partName(ii));
    if (act === 'clear') for (const m of [...blocks, ...e.hits.get(ii)]) m.clear();
    if (act === 'random') { blocks[0].clear(); e.hits.get(ii)[0].clear(); } // the trigs only: the automation stays on its steps (the user, 2026-11-24)
    if (act === 'random') {
      const steps = Array.from({ length: n }, (_, k) => k + 1);
      for (let k = steps.length - 1; k > 0; k--) { const j = Math.floor(Math.random() * (k + 1)); [steps[k], steps[j]] = [steps[j], steps[k]]; }
      const count = 1 + Math.floor(Math.random() * Math.min(16, n));
      for (const s of steps.slice(0, count)) blocks[0].set(s, P.TRIG.high);
    }
    if (act === 'left' || act === 'right') {
      const d = act === 'left' ? -1 : 1;
      for (const m of [...blocks, ...e.hits.get(ii)]) {
        const inside = [...m].filter(([s]) => s >= 1 && s <= n);
        for (const [s] of inside) m.delete(s);
        for (const [s, v] of inside) m.set(((s - 1 + d + n) % n) + 1, v);
      }
    }
    e.edited++;
    for (const b of document.querySelectorAll('#patEditGrid button.trig[data-inst="' + ii + '"]')) trigUi(b);
    if (autoInst === ii) renderPatEdit(); else autoHasUi(ii, e); // the automation moved or went with the steps
    hitsUi(); undoDone(); queuePatternWrite(ii);
  }
  // Dragging a step up or down sets its velocity, as dragging a knob turns it (0.8 a pixel, 0.2 with Shift), so the drag can go well
  // beyond the cell; an empty step starts at 0, and 0 empties it. The value shows in a box above the step while dragging; it is sent
  // once, when the drag ends (the user's choice, 2026-11-17), as a click is. A press that moves less than 4 pixels is a click (cycles the step).
  let velDrag = null, skipClick = false;
  const velTip = el('div', 'vel-tip'); velTip.id = 'velTip'; velTip.hidden = true; velTip.setAttribute('role', 'status'); document.body.appendChild(velTip);
  function showVelTip(b, v) {
    velTip.textContent = String(v); // the value only (the user, 2026-11-17); 0 = empty
    velTip.hidden = false;
    const r = b.getBoundingClientRect();
    velTip.style.left = Math.round(r.left + r.width / 2) + 'px'; velTip.style.top = Math.round(r.top - 6) + 'px';
  }
  $('patEditGrid').addEventListener('pointerdown', ev => {
    const b = ev.target.closest('button.trig');
    if (!b || !patEdit || ev.button !== 0) return;
    const ii = +b.dataset.inst, s = +b.dataset.step, v = patEdit.rows.get(ii)[0].get(s);
    velDrag = { b, ii, s, y: ev.clientY, v0: v == null ? 0 : v, moved: false, e: patEdit, hit: v == null ? null : hitOf(patEdit, ii, s) }; // the hits come back if the drag goes to 0 and up again
    ev.preventDefault();
  });
  window.addEventListener('pointermove', ev => {
    const d = velDrag;
    if (!d) return;
    if (!d.moved && Math.abs(ev.clientY - d.y) < 4) return;
    if (!d.moved) {
      d.moved = true;
      if (d.e.missing.includes(d.ii)) { d.e.failed = partName(d.ii) + ' was not received from the unit, so it is not changed (read the pattern again)'; patEditInfo(); velDrag = null; skipClick = true; return; }
      d.e.edited++;
      document.body.classList.add('vel-dragging'); // no hover borders in the grid, and the up-down cursor (css)
    }
    if (d.e !== patEdit || !d.b.isConnected) { velDrag = null; velTip.hidden = true; document.body.classList.remove('vel-dragging'); return; }
    const row = d.e.rows.get(d.ii)[0], v = clamp(Math.round(d.v0 + (d.y - ev.clientY) * (ev.shiftKey ? 0.2 : 0.8)), 0, 127);
    if (v === 0) row.delete(d.s); else row.set(d.s, v);
    if (v === 0) d.e.hits.get(d.ii)[0].delete(d.s); else if (d.hit) setHit(d.e, d.ii, d.s, d.hit);
    trigUi(d.b, d.e); showVelTip(d.b, v);
  });
  const endVelDrag = () => {
    const d = velDrag;
    if (d && d.moved) { skipClick = true; if (d.e === patEdit && (d.e.rows.get(d.ii)[0].get(d.s) || 0) !== d.v0) queuePatternWrite(d.ii); if (d.e === patEdit) hitsUi(); }
    velDrag = null; velTip.hidden = true; document.body.classList.remove('vel-dragging'); setTimeout(() => { skipClick = false; }, 0); };
  window.addEventListener('pointerup', endVelDrag); window.addEventListener('pointercancel', endVelDrag);
  $('patEditGrid').onclick = ev => {
    if (skipClick) { skipClick = false; return; } // the end of a drag, not a click
    const nb = ev.target.closest('button.inst-name');
    if (nb && patEdit) { const ii = +nb.dataset.inst; autoInst = autoInst === ii ? null : ii; closeHits(); renderPatEdit(); const f = $('patEditGrid').querySelector('button.inst-name[data-inst="' + ii + '"]'); if (f) f.focus(); return; }
    const pb = ev.target.closest('button.auto-param');
    if (pb && patEdit) { autoParam.set(+pb.dataset.inst, +pb.dataset.k); renderPatEdit(); const f = $('patEditGrid').querySelector('button.auto-param.on'); if (f) f.focus(); return; }
    const rb = ev.target.closest('button.rowbtn');
    if (rb && patEdit) {
      const ii = +rb.dataset.inst, act = rb.dataset.act;
      if (act === 'mute' || act === 'solo') { toggleMix(act, ii); return; }
      if (act === 'copy') { rowCopyClick(ii); return; }
      if (patEdit.missing.includes(ii)) { patEdit.failed = partName(ii) + ' was not received from the unit, so it is not changed (read the pattern again)'; patEditInfo(); return; }
      if (act === 'autoclear') { autoClear(ii, +rb.dataset.k); return; }
      rowEdit(act, ii); return;
    }
    const b = ev.target.closest('button.trig');
    if (!b || !patEdit) return;
    const ii = +b.dataset.inst;
    if (patEdit.missing.includes(ii)) { patEdit.failed = partName(ii) + ' was not received from the unit, so it is not changed (read the pattern again)'; patEditInfo(); return; }
    const row = patEdit.rows.get(ii)[0], s = +b.dataset.step, v = P.nextTrig(row.get(s));
    if (v == null) { row.delete(s); patEdit.hits.get(ii)[0].delete(s); } else row.set(s, v);
    patEdit.edited++;
    trigUi(b); hitsUi(); queuePatternWrite(ii);
  };
  // ------------------------------------------------------------ automation (the user's design, 2026-11-24; the manual, 5.2 Automate a trig)
  // A click on an instrument's name shows its automation: the other parameters it has a value for, step by step (blocks 2 and on of
  // its part; the Velocity, block 1, is the trig row and its drag). Only that instrument's row stays, and under it its parameters
  // (Level by default, or the last one chosen) and a column for each step: 0 at the bottom to 127 at the top, its value under the top
  // of the bar. Pressing in a column sets the value where it is pressed, and an empty column gets a value; dragging changes it, staying
  // across the columns, drawing (the user's change, 2026-11-24; IK's editor keeps a drag in its column). The X under a column takes the step's value away, and dragging across the Xs takes
  // several. A value of 0 is a value (IK's editor dragged to the bottom: the step stayed, at 0; only its X took it away). The unit
  // works out what a value means for a control with steps, as with its knobs. Each change is sent as IK's editor sends it, the
  // instrument's whole part (36 03 1i; USB capture, Kick 2 Tune, 2026-11-24), a write at a time, the latest one after each answer.
  // An automation block's second bitfield (see protocol.js) is kept for the steps not changed here; a step changed here loses it, as
  // IK's editor writes that bitfield as 00 (same capture).
  let autoInst = null; // the instrument whose automation is shown (1-12), or null: every instrument
  const autoParam = new Map(); // instrument -> the block shown (1 = Level, ...), the last one chosen
  const hasAuto = (e, ii) => e.rows.get(ii).some((m, k) => k > 0 && m.size); // any value in blocks 2 and on
  // the name's and the parameters' look follows the values: orange-edged with automation, the parameter's text bright with values
  function autoHasUi(ii, e = patEdit) {
    const g = $('patEditGrid'), nb = g.querySelector('button.inst-name[data-inst="' + ii + '"]');
    if (nb) nb.classList.toggle('has', hasAuto(e, ii));
    for (const b of g.querySelectorAll('button.auto-param[data-inst="' + ii + '"]')) {
      const n = e.rows.get(ii)[+b.dataset.k].size;
      b.classList.toggle('has', n > 0);
      b.title = P.ELEMENTS[ii - 1].name + ' ' + autoLabel(ii, +b.dataset.k) + ': ' + (n ? n + ' step' + (n === 1 ? '' : 's') + ' with a value' : 'no values');
    }
  }
  const autoBlockOf = (e, ii) => clamp(autoParam.get(ii) || 1, 1, e.rows.get(ii).length - 1);
  const autoLabel = (ii, k) => P.patternBlockLabel(P.ELEMENTS[ii - 1], (P.PATTERN_BLOCKS[P.ELEMENTS[ii - 1].id] || P.PATTERN_BLOCKS.default)[k]);
  function autoRows(body, e, ii, per) {
    const k = autoBlockOf(e, ii), count = e.rows.get(ii).length;
    const tr = el('tr', 'auto'); tr.style.setProperty('--c', COLORS[ii - 1]); tr.dataset.inst = ii;
    const th = el('th', 'inst auto-params');
    const list = el('div', 'auto-list'); list.setAttribute('role', 'group'); list.setAttribute('aria-label', P.ELEMENTS[ii - 1].name + ' automation');
    for (let j = 1; j < count; j++) {
      const b = el('button', 'auto-param' + (j === k ? ' on' : ''), autoLabel(ii, j));
      b.type = 'button'; b.dataset.inst = ii; b.dataset.k = j; b.setAttribute('aria-pressed', String(j === k));
      const n = e.rows.get(ii)[j].size; b.title = P.ELEMENTS[ii - 1].name + ' ' + autoLabel(ii, j) + ': ' + (n ? n + ' step' + (n === 1 ? '' : 's') + ' with a value' : 'no values');
      if (n) b.classList.add('has');
      list.appendChild(b);
    }
    th.appendChild(list); tr.appendChild(th);
    for (let s = 1; s <= e.length; s++) {
      const td = el('td', (s - 1) % per ? '' : 'beat'), col = el('div', 'auto-col');
      col.dataset.inst = ii; col.dataset.k = k; col.dataset.step = s; col.tabIndex = 0; col.setAttribute('role', 'slider');
      col.setAttribute('aria-valuemin', '0'); col.setAttribute('aria-valuemax', '127');
      col.appendChild(el('div', 'auto-fill')); col.appendChild(el('span', 'auto-val', ''));
      autoColUi(col, e); td.appendChild(col); tr.appendChild(td);
    }
    tr.appendChild(el('td', 'endcol')); body.appendChild(tr);
    const xr = el('tr', 'auto-x'); xr.dataset.inst = ii;
    xr.appendChild(el('th', 'inst'));
    for (let s = 1; s <= e.length; s++) {
      const td = el('td', (s - 1) % per ? '' : 'beat'), x = el('button', 'ax', '✕');
      x.type = 'button'; x.dataset.inst = ii; x.dataset.k = k; x.dataset.step = s;
      autoXUi(x, e); td.appendChild(x); xr.appendChild(td);
    }
    const xe = el('td', 'endcol'), all = el('button', 'rowbtn', '✕'); // under the row's ✕: every value of this parameter
    all.type = 'button'; all.dataset.act = 'autoclear'; all.dataset.inst = ii; all.dataset.k = k;
    all.title = P.ELEMENTS[ii - 1].name + ' ' + autoLabel(ii, k) + ': take every value away'; all.setAttribute('aria-label', all.title);
    xe.appendChild(all); xr.appendChild(xe); body.appendChild(xr);
  }
  // the row's ✕ is there to press only with steps to clear, and the ✕ under it only with values to take away (the user, 2026-11-24)
  function rowStateUi(ii, e = patEdit) {
    if (!e) return;
    for (const b of $('patEditGrid').querySelectorAll('button.rowbtn[data-inst="' + ii + '"]')) {
      if (b.dataset.act === 'clear') b.disabled = !e.rows.get(ii)[0].size;
      else if (b.dataset.act === 'autoclear') b.disabled = !e.rows.get(ii)[+b.dataset.k].size;
    }
  }
  /** Take away every value of block k (one parameter's automation), sent as one write of the instrument's part. */
  function autoClear(ii, k) {
    const e = patEdit, m = e.rows.get(ii)[k];
    if (!m.size) return;
    m.clear(); e.hits.get(ii)[k].clear(); e.edited++;
    renderPatEdit(); queuePatternWrite(ii);
  }
  function autoColUi(col, e = patEdit) {
    const ii = +col.dataset.inst, k = +col.dataset.k, s = +col.dataset.step, v = e.rows.get(ii)[k].get(s);
    col.classList.toggle('set', v != null); col.classList.toggle('low', v != null && v < 16);
    col.style.setProperty('--v', String(v == null ? 0 : v / 127));
    col.lastChild.textContent = v == null ? '' : String(v);
    col.setAttribute('aria-valuenow', String(v == null ? 0 : v));
    const t = P.ELEMENTS[ii - 1].name + ' ' + autoLabel(ii, k) + ', step ' + s + ': ' + (v == null ? 'no value (press to set one)' : v);
    col.setAttribute('aria-valuetext', v == null ? 'no value' : String(v)); col.title = t; col.setAttribute('aria-label', P.ELEMENTS[ii - 1].name + ' ' + autoLabel(ii, k) + ', step ' + s);
  }
  function autoXUi(x, e = patEdit) {
    const ii = +x.dataset.inst, k = +x.dataset.k, s = +x.dataset.step, has = e.rows.get(ii)[k].has(s);
    x.classList.toggle('empty', !has);
    x.title = P.ELEMENTS[ii - 1].name + ' ' + autoLabel(ii, k) + ', step ' + s + ': ' + (has ? 'take its value away' : 'no value'); x.setAttribute('aria-label', x.title);
  }
  const autoCells = (ii, s) => $('patEditGrid').querySelectorAll('[data-inst="' + ii + '"][data-step="' + s + '"]');
  function autoCellsUi(ii, s) { for (const c of autoCells(ii, s)) if (c.classList.contains('auto-col')) autoColUi(c); else if (c.classList.contains('ax')) autoXUi(c); }
  function autoRefused(e, ii) {
    if (!e.missing.includes(ii)) return false;
    e.failed = partName(ii) + ' was not received from the unit, so it is not changed (read the pattern again)'; patEditInfo(); return true;
  }
  /** Set (v 0-127) or take away (v null) the value of step s in block k; true if it changed. */
  function setAuto(e, ii, k, s, v) {
    const m = e.rows.get(ii)[k];
    if (v == null ? !m.has(s) : m.get(s) === v && !e.hits.get(ii)[k].has(s)) return false;
    if (v == null) m.delete(s); else m.set(s, v);
    e.hits.get(ii)[k].delete(s); // changed here: the second bitfield goes (as IK's editor writes it)
    autoCellsUi(ii, s); autoHasUi(ii, e); queuePatternWrite(ii);
    return true;
  }
  // autoDrag: { e, ii, k, s, v, a, snap, snapHits, touched } while values are drawn (s, v: the last step set and its value; a: the
  // press, where a Shift line starts; snap, snapHits: the block before the stroke; touched: the steps the stroke set); { e, ii, k, del: true } while the Xs are
  let autoDrag = null;
  const autoValueAt = (col, y) => { const r = col.getBoundingClientRect(); return clamp(Math.round((r.bottom - y) / r.height * 127), 0, 127); };
  $('patEditGrid').addEventListener('pointerdown', ev => {
    if (ev.button !== 0 || !patEdit) return;
    const col = ev.target.closest('.auto-col'), x = ev.target.closest('button.ax');
    if (!col && !x) return;
    const c = col || x, ii = +c.dataset.inst, k = +c.dataset.k, s = +c.dataset.step;
    ev.preventDefault();
    if (autoRefused(patEdit, ii)) return;
    const v = x ? null : autoValueAt(col, ev.clientY);
    autoDrag = { e: patEdit, ii, k, s, v, del: !!x, changed: false, a: { s, v }, snap: new Map(patEdit.rows.get(ii)[k]), snapHits: new Map(patEdit.hits.get(ii)[k]), touched: new Set([s]) };
    if (col) col.focus({ preventScroll: true });
    autoDrag.changed = setAuto(patEdit, ii, k, s, v);
    if (autoDrag.changed) patEdit.edited++;
    document.body.classList.add(x ? 'auto-deleting' : 'auto-dragging');
  });
  window.addEventListener('pointermove', ev => {
    const d = autoDrag;
    if (!d) return;
    if (d.e !== patEdit) { autoDrag = null; document.body.classList.remove('auto-dragging', 'auto-deleting'); return; }
    let changed = false;
    if (!d.del) {
      // drawing (the user, 2026-11-24): the column nearest the pointer gets the value at its height, and the steps passed over since
      // the last one get values on the straight line between, so a fast stroke leaves no gaps
      let near = null, best = Infinity;
      for (const c of $('patEditGrid').querySelectorAll('.auto-col[data-inst="' + d.ii + '"][data-k="' + d.k + '"]')) {
        const r = c.getBoundingClientRect(), dx = Math.abs(ev.clientX - (r.left + r.width / 2));
        if (dx < best) { best = dx; near = c; }
      }
      // with Shift (the user's idea, 2026-11-24): a straight line from the press to the pointer, redrawn as it moves; the steps the
      // stroke set that the line no longer covers get back what they had before the stroke
      const line = (s0, v0, s, v) => { const n = Math.abs(s - s0), dir = Math.sign(s - s0), out = new Map([[s0, n ? v0 : v]]);
        for (let j = 1; j <= n; j++) out.set(s0 + dir * j, j === n ? v : Math.round(v0 + (v - v0) * j / n)); return out; };
      if (near) {
        const s = +near.dataset.step, v = autoValueAt(near, ev.clientY);
        const want = ev.shiftKey ? line(d.a.s, d.a.v, s, v) : line(d.s, d.v == null ? v : d.v, s, v);
        if (ev.shiftKey) {
          const m = d.e.rows.get(d.ii)[d.k], hits = d.e.hits.get(d.ii)[d.k];
          let back = false;
          for (const t of d.touched) {
            if (want.has(t)) continue;
            const was = d.snap.get(t), h = d.snapHits.get(t);
            if (m.get(t) === was && hits.get(t) === h) continue;
            if (was == null) m.delete(t); else m.set(t, was);
            if (h) hits.set(t, h); else hits.delete(t);
            autoCellsUi(d.ii, t); back = true;
          }
          if (back) { autoHasUi(d.ii, d.e); queuePatternWrite(d.ii); changed = true; }
        }
        for (const [t, tv] of want) { d.touched.add(t); if (setAuto(d.e, d.ii, d.k, t, tv)) changed = true; }
        d.s = s; d.v = v;
      }
    } else {
      const x = document.elementFromPoint(ev.clientX, ev.clientY), b = x && x.closest('button.ax');
      if (b && +b.dataset.inst === d.ii && +b.dataset.k === d.k) changed = setAuto(d.e, d.ii, d.k, +b.dataset.step, null);
    }
    if (changed && !d.changed) { d.changed = true; d.e.edited++; }
  });
  const endAutoDrag = () => { if (autoDrag) { autoDrag = null; document.body.classList.remove('auto-dragging', 'auto-deleting'); if (patEdit) patEditInfo(); } };
  window.addEventListener('pointerup', endAutoDrag); window.addEventListener('pointercancel', endAutoDrag);
  // the keyboard on a column: up and down 1 (with Shift 10), Page Up and Page Down 10, Home 127, End 0, Delete or Backspace takes it away
  $('patEditGrid').addEventListener('keydown', ev => {
    const col = ev.target.closest && ev.target.closest('.auto-col');
    if (!col || !patEdit) return;
    const ii = +col.dataset.inst, k = +col.dataset.k, s = +col.dataset.step, v = patEdit.rows.get(ii)[k].get(s), big = ev.shiftKey ? 10 : 1;
    const to = { ArrowUp: (v ?? -1) + big, ArrowDown: (v ?? 1) - big, PageUp: (v ?? 0) + 10, PageDown: (v ?? 10) - 10, Home: 127, End: 0, Delete: null, Backspace: null }[ev.key];
    if (to === undefined) return;
    ev.preventDefault();
    if (autoRefused(patEdit, ii)) return;
    if (setAuto(patEdit, ii, k, s, to == null ? null : clamp(to, 0, 127))) { patEdit.edited++; patEditInfo(); }
  });
  // The hits in a step (right-click on a step; the user's request, 2026-11-23: neither the unit nor IK's editor can do it step by step):
  // a ruler of the step's 12 twelfths. The first is the hit on the step itself (where swing puts it), the others where a later hit
  // can be, (late + 1) / 12 of a step after it. The unit keeps one later hit a step (the second bitfield), so choosing another twelfth
  // moves it. Both hits play at the step's velocity. Each change is sent at once, as a click on a step is. A ROLL recorded on the unit
  // makes these: Roll type 32 puts a later hit at 6/12, 3 4 at 4/12 and 8/12 (heard, 2026-11-23).
  const hitsDlg = $('hitsPanel');
  function hitsUi() {
    const a = hitsAt;
    if (!a) return;
    if (a.e !== patEdit || !a.b.isConnected) { closeHits(); return; }
    const v = a.e.rows.get(a.ii)[0].get(a.s), h = v == null ? { main: false, late: null } : hitOf(a.e, a.ii, a.s);
    $('hitsTitle').textContent = partName(a.ii) + ', step ' + a.s;
    for (const c of hitsDlg.querySelectorAll('button.tw')) {
      const k = +c.dataset.k, on = k === 0 ? h.main : h.late === k - 1;
      c.classList.toggle('on', on); c.setAttribute('aria-pressed', String(on));
      if (c.classList.contains('silent')) c.setAttribute('aria-disabled', String(!on));
    }
    $('hitsInfo').textContent = v == null ? 'No trigger on this step: choose where it plays.'
      : (h.main ? 'A hit on the step' + (h.late != null ? ' and one ' + twelfths(h.late) + ' of a step later' : '') : 'One hit, ' + twelfths(h.late) + ' of a step after the step') + ', velocity ' + v + '.' +
        (h.late != null && !P.LATE_PLAYED.includes(h.late) ? (P.LATE_ODD[h.late] ? ' With ' + twelfths(h.late) + ' the unit ' + P.LATE_ODD[h.late] + '.' : ' The unit does not play a hit ' + twelfths(h.late) + ' of a step later.') : '');
  }
  function openHits(b) {
    const ii = +b.dataset.inst, s = +b.dataset.step;
    if (patEdit.missing.includes(ii)) { patEdit.failed = partName(ii) + ' was not received from the unit, so it is not changed (read the pattern again)'; patEditInfo(); return; }
    hitsAt = { e: patEdit, ii, s, b };
    hitsDlg.style.setProperty('--c', COLORS[ii - 1]); // the instrument's colour, as its row in the grid
    hitsDlg.hidden = false;
    hitsUi();
    const r = b.getBoundingClientRect(), w = hitsDlg.offsetWidth, h = hitsDlg.offsetHeight;
    let x = r.left + r.width / 2 - w / 2, y = r.bottom + 6;
    if (y + h > window.innerHeight - 4) y = r.top - h - 6;
    hitsDlg.style.left = Math.round(clamp(x, 4, window.innerWidth - w - 4)) + 'px'; hitsDlg.style.top = Math.round(Math.max(4, y)) + 'px';
    const first = hitsDlg.querySelector('button.tw.on') || hitsDlg.querySelector('button.tw'); first.focus();
  }
  function closeHits() { const a = hitsAt; hitsAt = null; hitsDlg.hidden = true; if (a && a.b.isConnected && hitsDlg.contains(document.activeElement)) a.b.focus(); }
  (() => { // the ruler: 12 buttons, every third with its fraction under it
    const ruler = $('hitsRuler'), marks = { 0: 'on', 3: '¼', 4: '⅓', 6: '½', 8: '⅔', 9: '¾' };
    for (let k = 0; k < 12; k++) {
      const c = el('button', 'tw' + (k === 0 ? ' main' : ''));
      c.type = 'button'; c.dataset.k = k;
      const silent = k > 0 && !P.LATE_PLAYED.includes(k - 1);
      if (silent) c.classList.add('silent');
      c.title = k === 0 ? 'The hit on the step itself' : 'A later hit, ' + k + '/12 of a step after the step' + (silent ? (P.LATE_ODD[k - 1] ? ': the unit ' + P.LATE_ODD[k - 1] : ': the unit keeps it but does not play it') + ' (heard, 2026-11-23)' : '');
      c.setAttribute('aria-label', c.title);
      const cell = el('div', 'tw-cell'); cell.appendChild(c); cell.appendChild(el('span', 'tw-mark', marks[k] || '')); ruler.appendChild(cell);
    }
  })();
  $('hitsRuler').onclick = ev => {
    const c = ev.target.closest('button.tw'), a = hitsAt;
    if (!c || !a || a.e !== patEdit) return;
    const k = +c.dataset.k, row = a.e.rows.get(a.ii)[0], had = row.get(a.s);
    const h = had == null ? { main: false, late: null } : Object.assign({}, hitOf(a.e, a.ii, a.s));
    if (c.classList.contains('silent') && h.late !== k - 1) { $('hitsInfo').textContent = 'Not set: ' + (P.LATE_ODD[k - 1] ? 'with ' + k + '/12 the unit ' + P.LATE_ODD[k - 1] + '.' : 'the unit keeps a later hit ' + k + '/12 of a step later but does not play it.'); return; } // one read from the unit can still be taken away
    if (k === 0) h.main = !h.main; else h.late = h.late === k - 1 ? null : k - 1;
    if (!h.main && h.late == null) { row.delete(a.s); a.e.hits.get(a.ii)[0].delete(a.s); } // no hit left: the step is empty
    else { if (had == null) row.set(a.s, P.TRIG.high); setHit(a.e, a.ii, a.s, h); }
    a.e.edited++;
    trigUi(a.b, a.e); hitsUi(); queuePatternWrite(a.ii);
  };
  $('hitsClose').onclick = closeHits;
  $('patEditGrid').addEventListener('contextmenu', ev => {
    const b = ev.target.closest('button.trig');
    if (!b || !patEdit) return;
    ev.preventDefault();
    velDrag = null;
    openHits(b);
  });
  document.addEventListener('pointerdown', ev => { if (hitsAt && !hitsDlg.contains(ev.target) && ev.target.closest('#patEditGrid button.trig') !== hitsAt.b) closeHits(); }, true);
  document.addEventListener('keydown', ev => { if (hitsAt && ev.key === 'Escape') { ev.preventDefault(); closeHits(); } });
  // The writes go out one at a time, each after the unit's 00 36 03 for the one before; quick clicks on one row are sent as one write
  // of its latest state. A write for a pattern that has been replaced by a new reading meanwhile is dropped.
  const patSend = { queue: new Map(), busy: false };
  function queuePatternWrite(ii) { patSend.queue.set(ii, patEdit); rowStateUi(ii); patEditInfo(); if (!patSend.busy) pumpPatternWrites(); }
  async function pumpPatternWrites() {
    patSend.busy = true;
    try {
      while (patSend.queue.size) {
        const [ii, e] = patSend.queue.entries().next().value; patSend.queue.delete(ii);
        if (e !== patEdit) continue;
        const msg = ii === 0 ? P.sysex.writePatternLengthSwing({ length: e.length, swing: e.swing }) // part 0: the length and swing (CLEAR PATTERN)
          : P.sysex.writePatternPart(ii, partBlocks(e, ii));
        try {
          if (ii) { // first the row empty, when the unit has a later hit that this write does not (see lateKeys)
            const blocks = partBlocks(e, ii), want = lateKeys(blocks), had = e.unitLate.get(ii) || new Set();
            e.unitLate.set(ii, new Set([...had, ...want])); // until the unit has answered, it may have either
            if (blocks.some(b => b.length) && [...had].some(x => !want.has(x))) await L.request(P.sysex.writePatternPart(ii, []), P.REPLY.patternWritten);
            await L.request(msg, P.REPLY.patternWritten);
            e.unitLate.set(ii, want);
          } else await L.request(msg, P.REPLY.patternWritten);
          e.sent++; e.failed = null;
        }
        catch (err) { e.failed = partName(ii) + ' (' + err.message + ')'; if (!L.output) notConnected(err); }
        if (e === patEdit) patEditInfo();
      }
    } finally { patSend.busy = false; if (patEdit) patEditInfo(); }
  }
  // CLEAR PATTERN (above the X buttons): as IK's editor's CLEAR PATTERN does it (USB capture, 2026-11-19; the user's request,
  // 2026-11-19): the length and swing back to 16 and 50 (36 03 10 10 32), then every instrument empty (36 03 11 to 1C), one at a
  // time after the unit's 00 36 03. The pattern being edited, not the stored one. Instruments that were not received are cleared too:
  // after this they are known (empty).
  function clearPattern() {
    const e = patEdit;
    if (!e) { patEditInfo(); return; }
    keepUndo('CLEAR PATTERN');
    for (const blocks of [...e.rows.values(), ...e.hits.values()]) for (const m of blocks) m.clear();
    e.missing = []; e.edited++; e.failed = null;
    e.length = 16; e.swing = 50;
    applyValue(13, 15, 'editor'); applyValue(9, 50, 'editor'); // Length and Swing beside the Pattern list (sent in 36 03 10, not as CCs)
    undoDone(); renderPatEdit();
    queuePatternWrite(0);
    for (let ii = 1; ii <= 12; ii++) queuePatternWrite(ii);
  }
  $('btnClearPattern').onclick = clearPattern;
  var patToolsReady = false; // (var: the grid can be drawn before this part has run)
  // ------------------------------------------------------------ REPEAT, COPY / PASTE, the row copy, UNDO (the user's design, 2026-12-11)
  // Steps are copied with every block of the instrument (the velocity and the automation) and their later hits. A paste replaces
  // what the steps had, empty steps too (Replace only). Each is sent as CLEAR PATTERN is: the rows (and the length, part 0), at once.
  const cloneBlocks = bl => bl.map(m => new Map([...m].map(([k, v]) => [k, v && typeof v === 'object' ? Object.assign({}, v) : v])));
  const blockIds = ii => P.PATTERN_BLOCKS[P.ELEMENTS[ii - 1].id] || P.PATTERN_BLOCKS.default;
  const missingNote = e => e.missing.length ? partName(e.missing[0]) + (e.missing.length > 1 ? ' and ' + (e.missing.length - 1) + ' more' : '') + ' were not received from the unit (read the pattern again)' : '';
  /** steps from..from+n-1 of every instrument, as offsets 0..n-1: { n, rows: Map(ii -> [Map]), hits: Map(ii -> [Map]) } */
  function copySteps(e, from, n) {
    const take = bl => bl.map(m => new Map([...m].filter(([s]) => s >= from && s < from + n).map(([s, v]) => [s - from, v && typeof v === 'object' ? Object.assign({}, v) : v])));
    return { n, rows: new Map(P.PATTERN_ROWS.map(ii => [ii, take(e.rows.get(ii))])), hits: new Map(P.PATTERN_ROWS.map(ii => [ii, take(e.hits.get(ii))])) };
  }
  /** a copy into steps at.. (not past limit), replacing what they had; returns how many steps went in */
  function pasteSteps(e, clip, at, limit) {
    const n = Math.max(0, Math.min(clip.n, limit - at + 1));
    for (const ii of P.PATTERN_ROWS) for (const [map, from] of [[e.rows.get(ii), clip.rows.get(ii)], [e.hits.get(ii), clip.hits.get(ii)]]) {
      map.forEach((m, k) => {
        for (let s = at; s < at + n; s++) m.delete(s);
        for (const [o, v] of from[k]) if (o < n) m.set(at + o, v && typeof v === 'object' ? Object.assign({}, v) : v);
      });
    }
    return n;
  }
  const sendAll = (withLength) => { if (withLength) queuePatternWrite(0); for (const ii of P.PATTERN_ROWS) queuePatternWrite(ii); };

  // UNDO: one level. The state before the last block operation; it can be undone only while the pattern is as that operation left it
  // (no click, drag or length change since, and no new reading).
  let patUndo = null;
  function keepUndo(what) {
    const e = patEdit;
    patUndo = { e, what, length: e.length, swing: e.swing, rows: new Map([...e.rows].map(([ii, bl]) => [ii, cloneBlocks(bl)])), hits: new Map([...e.hits].map(([ii, bl]) => [ii, cloneBlocks(bl)])), after: null };
  }
  const undoDone = () => { const e = patEdit; if (patUndo && patUndo.e === e) patUndo.after = { edited: e.edited, length: e.length, swing: e.swing }; patToolsUi(); };
  const canUndo = () => { const u = patUndo, e = patEdit; return !!(u && e && u.e === e && u.after && u.after.edited === e.edited && u.after.length === e.length && u.after.swing === e.swing); };
  function undoPattern() {
    if (!canUndo()) return;
    const u = patUndo, e = patEdit, same = (x, y) => JSON.stringify(x.map(m => [...m])) === JSON.stringify(y.map(m => [...m]));
    const rows = P.PATTERN_ROWS.filter(ii => !same(e.rows.get(ii), u.rows.get(ii)) || !same(e.hits.get(ii), u.hits.get(ii)));
    const lenSw = e.length !== u.length || e.swing !== u.swing;
    for (const ii of P.PATTERN_ROWS) { e.rows.set(ii, u.rows.get(ii)); e.hits.set(ii, u.hits.get(ii)); }
    e.length = u.length; e.swing = u.swing; e.edited++; e.failed = null; e.note = 'Undone: ' + u.what + '.';
    patUndo = null;
    if (lenSw) { applyValue(13, e.length - 1, 'editor'); applyValue(9, e.swing, 'editor'); }
    if (patSel && Math.max(patSel.a, patSel.b) > e.length) patSel = null;
    renderPatEdit();
    if (lenSw) queuePatternWrite(0);
    for (const ii of rows) queuePatternWrite(ii);
  }
  $('btnUndoPattern').onclick = undoPattern;

  // REPEAT: steps 1 to the length, again and again to n steps (the last copy cut short when n is not a multiple). Steps past the
  // old length that the unit kept from a longer one are replaced, up to n.
  const barSteps = () => 4 * stepsPerBeat().steps; // a bar: 4 beats (12 steps in 3/4, 16 in 4/4, 24 in 6/8, 32 in 4/8)
  function lengthWords(n) {
    const bar = barSteps(), per = stepsPerBeat().steps;
    return n % bar === 0 ? n / bar + ' bar' + (n === bar ? '' : 's') : n % per === 0 ? n / per + ' beats' : '';
  }
  function repeatPattern(n) {
    const e = patEdit, L = e ? e.length : 0;
    if (!e || n <= L || n > 64) return;
    if (e.missing.length) { e.failed = 'REPEAT not done: ' + missingNote(e); patEditInfo(); return; }
    const times = n / L, kept = P.PATTERN_ROWS.some(ii => e.rows.get(ii).some(m => [...m.keys()].some(s => s > L && s <= n)));
    keepUndo('REPEAT to ' + n + ' steps');
    const clip = copySteps(e, 1, L);
    for (let at = L + 1; at <= n; at += L) pasteSteps(e, clip, at, n);
    e.length = n; e.edited++; e.failed = null;
    e.note = 'Repeated steps 1-' + L + ' ' + (Number.isInteger(times) ? '×' + times : 'to step ' + n) + ': ' + n + ' steps' + (lengthWords(n) ? ' (' + lengthWords(n) + ')' : '') + (kept ? ', replacing the steps kept past ' + L : '') + '.';
    if (patSel && Math.max(patSel.a, patSel.b) > e.length) patSel = null;
    applyValue(13, n - 1, 'editor'); // Length beside the Pattern list (sent in 36 03 10, as CLEAR PATTERN does)
    undoDone(); renderPatEdit(); sendAll(true);
  }
  // REPEAT (the user, 2026-12-11), in the grid's toolbar: the pattern's steps copied round to a longer length (×2, ×3 … or to 64)
  $('patRepeat').onchange = () => { const s = $('patRepeat'), n = +s.value; s.value = ''; if (n) repeatPattern(n); };
  function repeatUi() {
    const s = $('patRepeat'); if (!s) return;
    const e = patEdit, L = e ? e.length : 0, opts = [['', 'REPEAT']];
    if (e && L < 64) {
      for (let k = 2; k <= 8 && L * k <= 64; k++) opts.push([String(L * k), '×' + k + ' → ' + (L * k) + (lengthWords(L * k) ? ' (' + lengthWords(L * k) + ')' : '')]);
      if (64 % L) opts.push(['64', 'to 64' + (lengthWords(64) ? ' (' + lengthWords(64) + ')' : '')]);
    }
    const key = opts.map(o => o.join('=')).join('|');
    if (s.dataset.key !== key) { s.innerHTML = ''; for (const [v, t] of opts) s.appendChild(new Option(t, v)); s.dataset.key = key; }
    s.value = ''; s.disabled = !e || L >= 64;
  }

  // COPY / PASTE: steps chosen by their numbers above the grid (a click, a drag across them, Shift-click to extend), for all 12
  // instruments. The copy is kept when the pattern changes. PASTE puts it from the first step selected on.
  let patSel = null, patClip = null, selDrag = false;
  const selRange = () => patSel ? [Math.min(patSel.a, patSel.b), Math.max(patSel.a, patSel.b)] : null;
  function selUi() {
    if (!patToolsReady) return;
    const r = selRange(), t = $('patEditGrid');
    for (const c of t.querySelectorAll('th[data-step], td[data-step]')) c.classList.toggle('sel', !!r && +c.dataset.step >= r[0] && +c.dataset.step <= r[1]);
    patToolsUi();
  }
  const headStep = ev => { const th = ev.target.closest && ev.target.closest('#patEditGrid thead th[data-step]'); return th ? +th.dataset.step : null; };
  $('patEditGrid').addEventListener('pointerdown', ev => {
    const s = headStep(ev); if (s == null || !patEdit || ev.button !== 0) return;
    ev.preventDefault();
    if (ev.shiftKey && patSel) patSel.b = s;
    else if (patSel && patSel.a === s && patSel.b === s) { patSel = null; selUi(); return; } // a click on the one step selected: none
    else patSel = { a: s, b: s };
    selDrag = true; selUi();
  });
  window.addEventListener('pointermove', ev => {
    if (!selDrag || !patSel) return;
    const t = document.elementFromPoint(ev.clientX, ev.clientY), th = t && t.closest('#patEditGrid thead th[data-step]');
    if (th && +th.dataset.step !== patSel.b) { patSel.b = +th.dataset.step; selUi(); }
  });
  window.addEventListener('pointerup', () => { selDrag = false; });
  function copySel() {
    const e = patEdit, r = selRange(); if (!e || !r) return;
    if (e.missing.length) { e.failed = 'COPY not done: ' + missingNote(e); patEditInfo(); return; }
    patClip = copySteps(e, r[0], r[1] - r[0] + 1); patClip.from = 'pattern ' + e.pattern + ', step' + (r[0] === r[1] ? ' ' + r[0] : 's ' + r[0] + '-' + r[1]);
    e.note = 'Copied ' + patClip.from + ' (' + patClip.n + ' step' + (patClip.n === 1 ? '' : 's') + ', all 12 instruments).';
    patEditInfo();
  }
  function pasteSel() {
    const e = patEdit, r = selRange(); if (!e || !r || !patClip) return;
    if (e.missing.length) { e.failed = 'PASTE not done: ' + missingNote(e); patEditInfo(); return; }
    keepUndo('PASTE at step ' + r[0]);
    const n = pasteSteps(e, patClip, r[0], e.length);
    e.edited++; e.failed = null;
    e.note = 'Pasted ' + patClip.from + ' at step ' + r[0] + (n < patClip.n ? ' (' + n + ' of its ' + patClip.n + ' steps: the rest would go past the length, ' + e.length + ')' : '') + '.';
    patSel = { a: r[0], b: r[0] + n - 1 };
    undoDone(); renderPatEdit(); sendAll(false);
  }
  $('btnCopySteps').onclick = copySel;
  $('btnPasteSteps').onclick = pasteSel;

  // The row copy button (after ▶): press it to copy that row; the other rows' buttons then paste it (all its steps, with the
  // automation of the parameters both instruments have; the others are cleared). Pressing the lit copy button again, or Esc, cancels.
  let rowCopy = null; // { e, ii }
  const ICON_COPY = '<svg viewBox="0 0 12 12" aria-hidden="true"><rect x="3.5" y="3.5" width="7" height="7" rx="1"/><path d="M8.5 1.5h-6a1 1 0 0 0-1 1v6"/></svg>';
  const ICON_PASTE = '<svg viewBox="0 0 12 12" aria-hidden="true"><rect x="2" y="2.5" width="8" height="8.5" rx="1"/><path d="M4.5 1.5h3v2h-3z"/></svg>';
  function rowCopyUi() {
    if (!patToolsReady) return;
    if (rowCopy && rowCopy.e !== patEdit) rowCopy = null;
    for (const b of $('patEditGrid').querySelectorAll('button.rowbtn[data-act="copy"]')) {
      const ii = +b.dataset.inst, name = P.ELEMENTS[ii - 1].name, src = rowCopy && rowCopy.ii, mode = src == null ? 'copy' : src === ii ? 'on' : 'paste';
      b.innerHTML = mode === 'paste' ? ICON_PASTE : ICON_COPY;
      b.classList.toggle('on', mode === 'on'); b.classList.toggle('paste', mode === 'paste'); b.setAttribute('aria-pressed', String(mode === 'on'));
      b.title = mode === 'copy' ? name + ': copy this row (then press the paste button of the row it goes to)' : mode === 'on' ? name + ' is copied: press again to cancel (or Esc)' : name + ': paste ' + P.ELEMENTS[src - 1].name + '’s row here (all its steps; replaces this row)';
      b.setAttribute('aria-label', b.title);
    }
  }
  function rowCopyClick(ii) {
    const e = patEdit;
    if (rowCopy && rowCopy.e === e && rowCopy.ii === ii) { rowCopy = null; rowCopyUi(); return; }
    if (!rowCopy || rowCopy.e !== e) {
      if (e.missing.includes(ii)) { e.failed = partName(ii) + ' was not received from the unit, so it is not copied (read the pattern again)'; patEditInfo(); return; }
      rowCopy = { e, ii }; rowCopyUi(); return;
    }
    const src = rowCopy.ii; rowCopy = null;
    if (e.missing.includes(ii)) { e.failed = partName(ii) + ' was not received from the unit, so it is not changed (read the pattern again)'; patEditInfo(); rowCopyUi(); return; }
    keepUndo(partName(src) + ' pasted onto ' + partName(ii));
    const sIds = blockIds(src), dIds = blockIds(ii), sr = e.rows.get(src), sh = e.hits.get(src);
    e.rows.set(ii, dIds.map(id => sIds.includes(id) ? cloneBlocks([sr[sIds.indexOf(id)]])[0] : new Map()));
    e.hits.set(ii, dIds.map(id => sIds.includes(id) ? cloneBlocks([sh[sIds.indexOf(id)]])[0] : new Map()));
    const lost = sIds.filter(id => !dIds.includes(id) && sr[sIds.indexOf(id)].size);
    e.edited++; e.failed = null;
    e.note = partName(src) + '’s row pasted onto ' + partName(ii) + (lost.length ? ' (' + partName(ii) + ' has no ' + lost.join(', ') + ' automation: left out)' : '') + '.';
    undoDone(); renderPatEdit(); queuePatternWrite(ii);
  }

  function patToolsUi() {
    if (!patToolsReady) return;
    const e = patEdit, r = selRange();
    $('btnCopySteps').disabled = !e || !r;
    $('btnPasteSteps').disabled = !e || !r || !patClip;
    $('btnPasteSteps').title = patClip ? 'Paste ' + patClip.from + ' (' + patClip.n + ' step' + (patClip.n === 1 ? '' : 's') + ', all 12 instruments) from the first step selected on (Ctrl+V). It replaces what those steps had, empty steps too; what would go past the pattern\'s length is left out. Sent to the unit at once; UNDO takes it back.' : 'Nothing copied yet: select steps by their numbers above the grid and press COPY (Ctrl+C).';
    const u = canUndo();
    $('btnUndoPattern').disabled = !u;
    $('btnUndoPattern').title = u ? 'Undo ' + patUndo.what + ' (Ctrl+Z): the pattern as it was, sent to the unit.' : 'Takes back the last REPEAT, PASTE, row paste, CLEAR PATTERN, R, ✕, ◀ or ▶ (Ctrl+Z), until the pattern is changed in another way.';
    repeatUi();
  }
  // Ctrl+C, Ctrl+V and Ctrl+Z (⌘ on a Mac) on the Patterns tab, when not typing; Esc drops the selection and a row copy
  document.addEventListener('keydown', ev => {
    if (!patEdit || $('patEditWrap').hidden || !$('patEditWrap').offsetParent) return;
    const t = ev.target, typing = t && (t.isContentEditable || /^(INPUT|SELECT|TEXTAREA)$/.test(t.tagName)) && !(t.tagName === 'INPUT' && /^(button|checkbox|radio|range)$/.test(t.type));
    if (typing || document.querySelector('dialog[open]')) return;
    if (ev.key === 'Escape' && (patSel || rowCopy) && !hitsAt) { patSel = null; rowCopy = null; selUi(); rowCopyUi(); return; }
    if (!(ev.ctrlKey || ev.metaKey) || ev.altKey) return;
    const k = ev.key.toLowerCase();
    if (k === 'c' && selRange() && !String(getSelection())) { ev.preventDefault(); copySel(); }
    else if (k === 'v' && selRange() && patClip) { ev.preventDefault(); pasteSel(); }
    else if (k === 'z' && !ev.shiftKey && canUndo()) { ev.preventDefault(); undoPattern(); }
  });
  patToolsReady = true;

  const patWritesDone = async () => { for (let i = 0; i < 200 && (patSend.busy || patSend.queue.size); i++) await new Promise(r => setTimeout(r, 20)); };

  // ------------------------------------------------------------ STORE (Patterns tab)
  // Stores the pattern in the grid into a slot (1-100) with a name, as IK's editor's STORE button does (USB capture, 2026-11-17;
  // built on the user's decision, 2026-11-17; not in IK's manual): 11 01 0A, then 28 03 pp xx for each part (Clap first, down to
  // part 00) and 28 02 pp 00 + the name, two messages at a time, waiting for the unit's 00 28 03 pp 01 after each pair (00 28 02
  // pp 01 after the last). Then, as IK's editor does, it selects that pattern (35 00 pp) and reads it; it also reads the name back.
  // What is stored is the grid's model, so the whole pattern must have been read: an instrument the unit listed but did not send
  // would otherwise be stored empty.
  const storeDlg = $('storeDialog');
  let storeBusy = false;
  const storeInfo = (t, bad) => { $('storeInfo').textContent = t; $('storeInfo').classList.toggle('bad', !!bad); };
  let storeMode = 'pattern'; // the dialog stores a pattern (Patterns tab) or a kit (Kits tab)
  function storeBlocker() {
    if (!L.output) return 'Not connected: press Connect first.';
    if (storeMode === 'kit') return kitReadWorks === false ? 'The unit did not answer the request for the current kit, so the kit cannot be read to store it. Press Connect to try again.' : null;
    if (!patEdit) return 'The pattern has not been read yet, so there is nothing to store.';
    if (patEdit.missing.length) return 'Not stored: ' + patEdit.missing.map(partName).join(', ') + ' was not received from the unit, so it would be stored empty. Read the pattern again first (MIDI panel).';
    return null;
  }
  function openStore(mode) {
    storeMode = mode;
    const forKit = mode === 'kit', list = forKit ? unitKits : unitPatterns;
    const from = forKit ? kit : patEdit ? patEdit.pattern : pattern, rec = list.get(from);
    $('storeTitle').textContent = forKit ? 'Store kit' : 'Store pattern';
    $('storeNameLabel').textContent = forKit ? 'Kit name' : 'Pattern name';
    $('storeSlotLabel').textContent = forKit ? 'Kit' : 'Pattern';
    $('storeName').maxLength = P.PATTERN_NAME_MAX;
    const sel = $('storeSlot'); sel.innerHTML = '';
    for (let n = 1; n <= 100; n++) sel.appendChild(new Option(list.label(n), String(n)));
    sel.value = String(from);
    const fromFile = forKit ? (kitFromFile && kitFromFile.kit === kit ? kitFromFile.name : null) : patEdit && patEdit.fileName;
    $('storeName').value = fromFile || (rec && rec.name ? rec.name.slice(0, P.PATTERN_NAME_MAX) : '');
    const block = storeBlocker();
    // a kit is stored as the unit has it, so Levels set to 0 by M or S in the pattern grid would be stored as 0
    const quiet = forKit ? P.PATTERN_ROWS.filter(i => !heard(i)) : [];
    // shown first, on its own, in the warning colour: a side effect of this editor's M and S (IK's editor has neither)
    $('storeWarn').hidden = !quiet.length;
    $('storeWarnText').textContent = quiet.length ? 'Muted or soloed (M and S, on the Kits and Patterns tabs): ' + quiet.map(partName).join(', ') + ' ' + (quiet.length === 1 ? 'is' : 'are') + ' at Level 0 now, so 0 would be stored as ' + (quiet.length === 1 ? 'its' : 'their') + ' Level. Turn M and S off first to store the Levels ' + (quiet.length === 1 ? 'it' : 'they') + ' had.' : '';
    storeInfo(block || (forKit
      ? 'Stores the kit the unit is playing now (read from the unit again first, so changes made on the unit are included) into the kit chosen here, replacing what is stored there; the unit then switches to that kit, as with IK\'s editor.'
      : 'Stores the pattern in the grid (' + patEdit.length + ' steps, swing ' + patEdit.swing + ') into the pattern chosen here, replacing what is stored there; the unit then switches to that pattern, as with IK\'s editor.'), !!block);
    storeDlg.showModal(); $('storeName').focus(); $('storeName').select();
  }
  $('btnStore').onclick = () => openStore('pattern');
  $('btnStoreKit').onclick = () => openStore('kit');
  $('storeCancel').onclick = () => { if (!storeBusy) storeDlg.close(); };
  storeDlg.addEventListener('cancel', e => { if (storeBusy) e.preventDefault(); });
  $('storeForm').onsubmit = e => { e.preventDefault(); (storeMode === 'kit' ? storeKitInto : storePattern)(+$('storeSlot').value, $('storeName').value); };
  // Storing a kit, as IK's editor's STORE on its kit page does (USB capture, 2026-11-19; the user's request, 2026-11-19; not in IK's
  // manual): read the current kit (37 00 00), 11 01 0A, 28 00 kk 00 + the kit's data as read (00 28 00 kk 01), 28 01 kk 00 + the name
  // (00 28 01 kk 01); then it reads the name back, selects that kit (33 kk) and reads it.
  async function storeKitInto(k, name) {
    if (storeBusy) return;
    const block = storeBlocker(); if (block) { storeInfo(block, true); return; }
    let nameMsg;
    try { nameMsg = P.sysex.storeKitName(k, name); } catch (err) { storeInfo(err.message + '.', true); return; }
    storeBusy = true; $('storeGo').disabled = $('storeCancel').disabled = true;
    try {
      storeInfo('Reading the kit from the unit…');
      const kd = P.decodeKit(await L.request(P.sysex.readKit(), P.REPLY.kit));
      if (!kd.ok) throw new Error('the kit read from the unit was not as expected (' + kd.problems.join('; ') + '), so nothing was stored');
      const ok = r => { if (r[10] !== 0x01) throw new Error('the unit answered ' + P.hex(r)); };
      storeInfo('Storing into kit ' + k + '…');
      await L.request(P.sysex.startStore(), P.REPLY.storeStarted);
      ok(await L.request(P.sysex.storeKit(k, kd.data), P.REPLY.kitStored(k)));
      ok(await L.request(nameMsg, P.REPLY.kitNameStored(k)));
      let back = '';
      try { const nm = P.parseName(await L.request(P.sysex.readKitName(k), P.REPLY.kitName(k))); if (nm) { unitKits.setName(k, nm.name, null); back = nm.name === name ? ', name read back' : ', but the name read back is “' + nm.name + '”'; } }
      catch (err) { back = ', but the name could not be read back (' + err.message + ')'; }
      storeDlg.close();
      const done = kitTitle(k) + ' stored on the unit at ' + clockTime(new Date()) + ': the kit and its name acknowledged' + back + '.';
      kitInfo(done);
      kitJustStored = { k, text: done, at: Date.now() };
      await selectKit(k); // as IK's editor does after storing; then it reads the kit
      await readKit();
      kitInfo(done);
    } catch (err) {
      if (!L.output) notConnected(err);
      storeInfo('Storing stopped: ' + err.message + '. What is stored in kit ' + k + ' may be partly changed; press STORE to try again.', true);
      kitInfo('Storing into kit ' + k + ' stopped: ' + err.message + '.');
    } finally { storeBusy = false; $('storeGo').disabled = $('storeCancel').disabled = false; }
  }
  const storedOk = r => { if (r[10] !== 0x01) throw new Error('the unit answered ' + P.hex(r)); };
  /** 11 01 0A, then storePatternMessages() two at a time, waiting for the unit's answer after each pair; done(fraction) after each. */
  async function sendPatternStore(p, msgs, done) {
    const port = L.output;
    await L.request(P.sysex.startStore(), P.REPLY.storeStarted);
    for (let k = 0; k < msgs.length; k += 2) {
      if (L.output !== port) throw new Error('the unit\'s MIDI port changed');
      const last = k + 2 >= msgs.length;
      L.send(msgs[k]);
      storedOk(await L.request(msgs[k + 1], last ? P.REPLY.patternNameStored(p) : P.REPLY.patternStored(p)));
      if (done) done((k + 2) / msgs.length);
    }
  }
  async function storePattern(p, name) {
    if (storeBusy) return;
    let msgs;
    const block = storeBlocker(); if (block) { storeInfo(block, true); return; }
    storeBusy = true; $('storeGo').disabled = $('storeCancel').disabled = true;
    try {
      await patWritesDone(); // the clicks still being sent go first
      const e = patEdit, block2 = storeBlocker(); if (block2) { storeInfo(block2, true); return; }
      try { msgs = P.storePatternMessages(p, { length: e.length, swing: e.swing, name, parts: new Map([...e.rows.keys()].map(ii => [ii, partBlocks(e, ii)])) }); }
      catch (err) { storeInfo(err.message + '.', true); return; }
      storeInfo('Storing into pattern ' + p + '…');
      await sendPatternStore(p, msgs, f => storeInfo('Storing into pattern ' + p + '… ' + Math.round(f * 100) + '%'));
      let back = '';
      try { const nm = P.parseName(await L.request(P.sysex.readPatternName(p), P.REPLY.patternName(p))); if (nm) { unitPatterns.setName(p, nm.name, null); back = nm.name === name ? ', name read back' : ', but the name read back is “' + nm.name + '”'; } }
      catch (err) { back = ', but the name could not be read back (' + err.message + ')'; }
      storeDlg.close();
      let done = patternTitle(p) + ' stored on the unit at ' + clockTime(new Date()) + ': every part acknowledged' + back + '.';
      patternInfo(done);
      learnPatternLength(p, e.length, 'stored');
      justStored = { p, text: done, at: Date.now() };
      await selectPattern(p); // as IK's editor does after storing, then it reads the pattern
      // the unit's STORE bug (IK's order loses them): what Length and Swing it has now; if not the ones stored, send them again (36 03 10)
      try {
        const r0 = P.decodePatternPart(await L.request(P.sysex.readPattern(0), P.REPLY.patternPart(0)));
        if (!r0.ok) done += ' Part 00 read back was not as expected (' + r0.problems.join('; ') + ').';
        else if (r0.length === e.length && r0.swing === e.swing) done += ' Length ' + r0.length + ' and swing ' + r0.swing + ' read back.';
        else {
          await L.request(P.sysex.writePatternLengthSwing(e), P.REPLY.patternWritten);
          done += ' The unit read back Length ' + r0.length + ' and swing ' + r0.swing + ' (its STORE bug, IK\'s editor too), so Length ' + e.length + ' and swing ' + e.swing + ' were sent again: to keep them, store on the unit now (hold PATTERN until the number flashes, then tap PATTERN).';
        }
      } catch (err) { done += ' Length and swing could not be read back (' + err.message + ').'; }
      justStored.text = done;
      patternInfo(done);
      readPatternSoon(300); // the pattern notice (when the pattern changed) reads it sooner
    } catch (err) {
      if (!L.output) notConnected(err);
      storeInfo('Storing stopped: ' + err.message + '. What is stored in pattern ' + p + ' may be partly changed; press STORE to try again.', true);
      patternInfo('Storing into pattern ' + p + ' stopped: ' + err.message + '.');
    } finally { storeBusy = false; $('storeGo').disabled = $('storeCancel').disabled = false; }
  }
  // ------------------------------------------------------------ IK SAVE and IK LOAD (Kits and Patterns tabs)
  // Files in IK's editor's formats, .unodrp (kit) and .unodrpt (pattern) (see protocol.js; the user's design, 2026-11-24). The files
  // have no name; IK SAVE names the file as IK's editor does ("042 MY BEAT.unodrpt", or "042.unodrpt" without a name), and IK LOAD
  // takes a name from a file name of that form and offers it in the STORE dialog. IK LOAD changes what the unit plays, as the
  // controls do (a kit: its CCs, sounds first, as RESET; a pattern: 36 03 10 and 36 03 1i, as CLEAR PATTERN), not what is stored.
  let kitFromFile = null; // { kit, name }: the name taken from the file name of the last kit loaded, for that kit's STORE
  function downloadFile(bytes, name) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(typeof bytes === 'string' ? new Blob([bytes], { type: 'application/json' }) : new Blob([Uint8Array.from(bytes)], { type: 'application/octet-stream' }));
    a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }
  const nameOk = n => n && n.length <= P.PATTERN_NAME_MAX && /^[ -~]+$/.test(n);
  // the name in a loaded file's name, and what the line says about it
  function fileNameName(f, kind) {
    const n = P.ikFileNameName(f.name, kind);
    if (!n) return { name: null, text: '' };
    if (!nameOk(n)) return { name: null, text: ' The name in the file name, “' + n + '”, is not used: a name is up to ' + P.PATTERN_NAME_MAX + ' plain ASCII characters.' };
    return { name: n, text: ' STORE offers “' + n + '”, the name in the file name.' };
  }
  const readFile = f => f.arrayBuffer().then(b => new Uint8Array(b));
  $('btnIkSaveKit').onclick = async () => {
    if (!kitButtonsOk()) return;
    try {
      kitInfo('Reading the kit from the unit…');
      const kd = P.decodeKit(await L.request(P.sysex.readKit(), P.REPLY.kit));
      if (!kd.ok) throw new Error('the kit read from the unit was not as expected (' + kd.problems.join('; ') + ')');
      const rec = unitKits.get(kit), fileName = P.ikFileName(kit, (kitFromFile && kitFromFile.kit === kit && kitFromFile.name) || (rec && rec.name), 'kit');
      downloadFile(P.encodeKitFile(kd.data), fileName);
      kitInfo(kitTitle(kit) + ' saved at ' + clockTime(new Date()) + ' as “' + fileName + '”: the kit the unit is playing, read from it just now.');
    } catch (err) { if (!L.output) notConnected(err); kitInfo('IK SAVE stopped: ' + err.message + '.'); }
  };
  $('btnIkLoadKit').onclick = () => { if (!kitButtonsOk()) return; $('ikKitFile').value = ''; $('ikKitFile').click(); };
  $('ikKitFile').onchange = async () => {
    const f = $('ikKitFile').files[0];
    if (!f || !kitButtonsOk()) return;
    const kd = P.decodeKitFile(await readFile(f));
    if (!kd.ok) { kitInfo('Not loaded: “' + f.name + '” is not a kit file as IK\'s editor saves them (' + kd.problems.join('; ') + '). Nothing was sent.'); return; }
    const sent = kd.fields.filter(x => x.cc != null);
    for (const x of sent.filter(x => x.kind === 'sound')) userSet(x.cc, x.ccValue, true); // sounds first, so the knobs that go with a sound follow it
    for (const x of sent.filter(x => x.kind !== 'sound')) userSet(x.cc, x.ccValue, true);
    const nm = fileNameName(f, 'kit');
    kitFromFile = nm.name ? { kit, name: nm.name } : null;
    kitInfo('“' + f.name + '” loaded at ' + clockTime(new Date()) + ': its sounds, levels and knobs (' + sent.length + ' values) sent to the unit, which plays them as kit ' + kit + '. Press STORE to keep it.' + nm.text);
  };
  $('btnIkSavePattern').onclick = async () => {
    await patWritesDone(); // the clicks still being sent go first
    const e = patEdit;
    if (!e) { patternInfo('IK SAVE: the pattern has not been read yet, so there is nothing to save.'); return; }
    if (e.missing.length) { patternInfo('Not saved: ' + e.missing.map(partName).join(', ') + ' was not received from the unit, so it would be saved empty. Read the pattern again first (MIDI panel).'); return; }
    const rec = unitPatterns.get(e.pattern), fileName = P.ikFileName(e.pattern, e.fileName || (rec && rec.name), 'pattern');
    let bytes;
    try { bytes = P.encodePatternFile({ length: e.length, swing: e.swing, parts: new Map(P.PATTERN_ROWS.map(ii => [ii, partBlocks(e, ii)])) }); }
    catch (err) { patternInfo('Not saved: ' + err.message + '.'); return; }
    downloadFile(bytes, fileName);
    patternInfo(patternTitle(e.pattern) + ' saved at ' + clockTime(new Date()) + ' as “' + fileName + '”: the pattern in the grid, ' + e.length + ' steps, swing ' + e.swing + '.');
  };
  $('btnIkLoadPattern').onclick = () => {
    if (!L.output) { notConnected(new Error('Not connected: press Connect first')); return; }
    if (!patEdit) { patternInfo('IK LOAD: read the pattern first (press Connect), so the editor knows what the unit has.'); return; }
    $('ikPatternFile').value = ''; $('ikPatternFile').click();
  };
  $('ikPatternFile').onchange = async () => {
    const f = $('ikPatternFile').files[0];
    if (!f || !patEdit) return;
    const d = P.decodePatternFile(await readFile(f));
    if (!d.ok) { patternInfo('Not loaded: “' + f.name + '” is not a pattern file as IK\'s editor saves them (' + d.problems.join('; ') + '). Nothing was sent.'); return; }
    await patWritesDone();
    const old = patEdit, e = patEditFrom({ pattern: old.pattern, at: new Date(), how: 'file', parts: d.parts });
    e.unitLate = old.unitLate; // the later hits the unit has, so a write that takes one away goes after the row written empty
    const nm = fileNameName(f, 'pattern');
    e.file = f.name; e.fileName = nm.name;
    closeHits();
    patEdit = e;
    applyValue(13, e.length - 1, 'editor'); applyValue(9, e.swing, 'editor'); // Length and Swing beside the Pattern list (sent in 36 03 10)
    renderPatEdit();
    queuePatternWrite(0);
    for (let ii = 1; ii <= 12; ii++) queuePatternWrite(ii);
    patternInfo('“' + f.name + '” loaded at ' + clockTime(e.at) + ': ' + e.length + ' steps, swing ' + e.swing + ', sent to the unit, which plays it as pattern ' + e.pattern + '. Press STORE to keep it.' + nm.text);
  };
  // ------------------------------------------------------------ ARCHIVE and RESTORE (Kits and Patterns tabs; the user's design, 2026-11-25)
  // ARCHIVE reads all 100 kits (or patterns) and saves them in one file (see protocol.js: each one an IK file, with its slot and
  // name). The unit can only be read on the kit or pattern it is on, so ARCHIVE selects each slot in turn (33 kk / 35 00 pp, as the
  // lists do), checks with 14 that the unit is on it, then reads it (37 00 00 / 37 03 ii) and its name. RESTORE stores each item into
  // its slot with the STORE messages (11 01 0A, then 28 00 + 28 01, or 28 03 + 28 02, as STORE does), which carry the data, so the
  // unit does not have to be on that slot; then, if Check is on, it reads all 100 back and compares them with the file.
  // The unit must not play meanwhile: a pattern selected while it plays is changed only at the end of the pattern playing, so a
  // read would get the wrong one; and with Sync INTERNAL it does not obey a MIDI Stop (the user's tests, 2026-11-25). So the run
  // first sets its Sync mode to USB (it pauses, and its ▶ only lights up: there is no clock) and sends Stop (FC, which it obeys
  // on USB); at the end it sends Stop again, so a ▶ pressed meanwhile does not start it, and puts the Sync mode back (the user's
  // choice, plan B, 2026-11-25). The Sync mode it had is kept in the browser until it is put back, so if the page is closed or the
  // unit goes away meanwhile, the next Connect offers to put it back. At the end the unit is selected on the kit or pattern it was on.
  const bulkDlg = $('bulkDialog');
  const SYNC = P.SETTINGS.find(s => s.id === 'syncMode'), SYNC_USB = 1, BULK_SYNC_NOTE = 'uno-editor-bulk-sync';
  const bulkWhat = () => bulk.kind === 'kit' ? 'kit' : 'pattern';
  const setToggle = (b, on) => { b.dataset.state = on ? 'on' : 'off'; b.setAttribute('aria-checked', String(on)); };
  const toggleOn = b => b.dataset.state === 'on';
  const bulkInfo = (t, bad) => { $('bulkInfo').textContent = t; $('bulkInfo').classList.toggle('bad', !!bad); };
  const bulkUnload = e => { e.preventDefault(); e.returnValue = ''; };
  function bulkOk(kind) {
    if (!L.output) { notConnected(new Error('Not connected: press Connect first')); return false; }
    if (starting) { (kind === 'kit' ? kitInfo : patternInfo)('Wait for Connect to finish reading the unit.'); return false; }
    if (storeBusy || bulk.active) return false;
    return true;
  }
  function openBulk(kind, mode, extra = {}) {
    Object.assign(bulk, { kind, mode, phase: 'ready', archive: extra.archive || null, fileName: extra.fileName || null, note: extra.note || null, resumeAt: null, cancel: false, lines: [] });
    setToggle($('bulkConfirm'), false); setToggle($('bulkVerify'), true);
    bulkInfo('');
    bulkView();
    if (!bulkDlg.open) bulkDlg.showModal();
    (mode === 'restore' ? $('bulkConfirm') : $('bulkGo')).focus();
  }
  function bulkView() {
    const w = bulkWhat(), ws = w + 's', W = w === 'kit' ? 'Kit' : 'Pattern', running = bulk.phase === 'running', restore = bulk.mode === 'restore', sync = bulk.mode === 'sync';
    const go = $('bulkGo'), list = $('bulkList');
    $('bulkTitle').textContent = sync ? 'Sync mode' : (restore ? 'Restore all ' : 'Archive all ') + ws;
    const stopNote = 'While it runs the unit is stopped and its Sync mode is set to USB (if it is not already), so it cannot play: its ▶ only lights up. Afterwards the Sync mode is put back and the unit is left stopped, on the ' + w + ' it was on.';
    if (sync) {
      $('bulkText').textContent = 'An ARCHIVE or RESTORE ' + (bulk.note.at ? 'of ' + new Date(bulk.note.at).toLocaleString('en-GB') + ' ' : '') + 'set the unit\'s Sync mode from ' + bulk.note.name + ' to USB and could not put it back (the page was closed, or the unit went away). The unit is still on USB, so its ▶ only lights up.';
      $('bulkWarnText').textContent = '';
    } else if (restore) {
      const a = bulk.archive;
      $('bulkText').textContent = '“' + bulk.fileName + '”: 100 ' + ws + (a.created ? ', archived ' + new Date(a.created).toLocaleString('en-GB') : '') + (a.firmware ? ' (firmware ' + a.firmware + ')' : '') + '. Each is stored into its own slot with its name, as STORE does. The names in the archive:';
      const sk = a.items.filter(it => it.skip);
      $('bulkWarnText').textContent = (sk.length ? 'Every ' + w + ' on the unit (1 to 100) except ' + sk.map(it => it.slot).join(', ') + ' (marked when archived: ' + (sk.length > 1 ? 'they were' : 'it was') + ' not read as the editor expects, so ' + (sk.length > 1 ? 'those slots are' : 'that slot is') + ' left as ' + (sk.length > 1 ? 'they are' : 'it is') + ') is replaced, and there is no undo:' : 'Every ' + w + ' on the unit (1 to 100) is replaced, and there is no undo:')
        + ' press ARCHIVE THE UNIT FIRST to keep what it has now. Changes to the current ' + w + ' that are not stored are lost. ' + stopNote;
    } else {
      $('bulkText').textContent = 'Reads all 100 ' + ws + ' from the unit, one at a time, with their names, and saves them in one file named with the date and time (“' + P.archiveFileName(new Date(), bulk.kind) + '”). Each is kept as IK SAVE saves it, so RESTORE can put them all back.';
      $('bulkWarnText').textContent = 'To read a ' + w + ' the unit has to switch to it, so changes to the current ' + w + ' that are not stored are lost: press STORE first to keep them. ' + stopNote;
    }
    $('bulkWarn').hidden = sync;
    $('bulkIkWarn').hidden = sync; // IK's editor open at the same time costs retries (bulkAsk); the user's wording, 2026-11-25
    list.hidden = !restore;
    if (restore && bulk.phase === 'ready') {
      list.innerHTML = '';
      for (const it of bulk.archive.items) { const li = el('li', it.name && !it.skip ? '' : 'muted', it.slot + ': ' + (it.name || '(no name)') + (it.skip ? ' (left as it is)' : '')); if (it.skip) li.title = 'Not read as the editor expects when archived: ' + it.skip.join('; '); list.appendChild(li); }
    }
    $('bulkVerifyRow').hidden = !restore; $('bulkConfirmRow').hidden = !restore;
    const nRep = restore ? bulk.archive.items.filter(it => !it.skip).length : 100;
    $('bulkConfirmText').textContent = nRep === 100 ? 'Replace all 100 ' + ws + ' on the unit' : 'Replace ' + nRep + ' of the 100 ' + ws + ' on the unit';
    $('bulkVerify').disabled = $('bulkConfirm').disabled = running;
    $('bulkProgress').hidden = !running && bulk.phase !== 'done';
    $('bulkFirst').hidden = !restore || running;
    $('bulkFirst').disabled = running;
    const resume = restore && bulk.phase === 'done' && bulk.resumeAt;
    go.hidden = running || (bulk.phase === 'done' && !resume);
    go.textContent = sync ? 'PUT IT BACK TO ' + bulk.note.name : resume ? 'RESUME FROM ' + W.toUpperCase() + ' ' + bulk.resumeAt : restore ? 'CONFIRM' : 'ARCHIVE';
    go.className = restore ? 'store-btn' : 'primary';
    go.disabled = restore && !toggleOn($('bulkConfirm'));
    const cancel = $('bulkCancel');
    cancel.textContent = running ? 'STOP' : sync ? 'LEAVE IT ON USB' : bulk.phase === 'done' ? 'CLOSE' : 'CANCEL';
    cancel.disabled = running && bulk.cancel;
    cancel.title = running ? 'Stop once the ' + w + ' being done now is finished (never half-way through one).' : '';
  }
  const bulkStep = (value, text) => { $('bulkProgress').value = value; bulkInfo(text); };
  $('btnArchiveKits').onclick = () => { if (bulkOk('kit')) openBulk('kit', 'archive'); };
  $('btnArchivePatterns').onclick = () => { if (bulkOk('pattern')) openBulk('pattern', 'archive'); };
  $('btnRestoreKits').onclick = () => { if (bulkOk('kit')) { $('restoreKitsFile').value = ''; $('restoreKitsFile').click(); } };
  $('btnRestorePatterns').onclick = () => { if (bulkOk('pattern')) { $('restorePatternsFile').value = ''; $('restorePatternsFile').click(); } };
  for (const [id, kind] of [['restoreKitsFile', 'kit'], ['restorePatternsFile', 'pattern']]) $(id).onchange = async () => {
    const f = $(id).files[0];
    if (!f || !bulkOk(kind)) return;
    const a = P.decodeArchive(await f.text(), kind), say = kind === 'kit' ? kitInfo : patternInfo;
    if (!a.ok) { say('Not restored: “' + f.name + '” is not an archive of all 100 ' + kind + 's as ARCHIVE saves them (' + a.problems.slice(0, 6).join('; ') + (a.problems.length > 6 ? '; and ' + (a.problems.length - 6) + ' more' : '') + '). Nothing was sent.'); return; }
    // only onto a unit with the same firmware as the one archived (the user, 2026-11-25): the layouts were worked out on 01.03 only,
    // and whether 1.0.0 to 1.0.2 keep kits and patterns the same way is not known. Compared: the version, the first word of the reply.
    const fw = t => String(t || '').trim().split(/\s+/)[0] || null, had = fw(a.firmware), has = fw(unitFirmware);
    if (!had || !has || had !== has) { say('Not restored: “' + f.name + '” ' + (had ? 'was archived from a unit with firmware ' + had : 'does not say which firmware it was archived from') + (has ? ', and this unit has ' + has : ', and this unit\'s firmware is not known (press Connect)') + '. A RESTORE is only done onto the same firmware, as kits and patterns may be kept differently by other versions. Nothing was sent.'); return; }
    openBulk(kind, 'restore', { archive: a, fileName: f.name });
  };
  $('bulkConfirm').onclick = () => { setToggle($('bulkConfirm'), !toggleOn($('bulkConfirm'))); bulkView(); };
  $('bulkVerify').onclick = () => setToggle($('bulkVerify'), !toggleOn($('bulkVerify')));
  $('bulkCancel').onclick = () => {
    if (bulk.phase === 'running') { bulk.cancel = true; bulkInfo($('bulkInfo').textContent + ' Stopping once this ' + bulkWhat() + ' is done…'); bulkView(); return; }
    if (bulk.mode === 'sync') store.set(BULK_SYNC_NOTE, null);
    bulkDlg.close();
  };
  bulkDlg.addEventListener('cancel', e => { if (bulk.phase === 'running') e.preventDefault(); else if (bulk.mode === 'sync') store.set(BULK_SYNC_NOTE, null); });
  $('bulkForm').onsubmit = e => { e.preventDefault(); if (bulk.mode === 'sync') bulkSyncBack(); else bulkStart(bulk.mode === 'restore' ? 'restore' : 'archive'); };
  $('bulkFirst').onclick = () => bulkStart('first');
  /**
   * Reads the Sync mode until the unit reports `want`, for up to about 2 seconds. After 21 00 0C 00 (USB back to INTERNAL) the unit
   * acknowledged it and switched, but answered 22 00 0C 3 ms later with the old value, USB (the user's monitor, 2026-11-25; it
   * reported INTERNAL at the next Connect). Returns the last value read.
   */
  async function readSyncUntil(want) {
    let v;
    for (let i = 0; i < 20; i++) { v = await L.readSetting(SYNC.id); if (v === want) break; await sleep(100); }
    return v;
  }
  /** The unit's Sync mode to USB and the unit stopped; sync gets what to put back. */
  async function bulkPrepare(sync) {
    if (L.clock.running) L.stopClock(); // the editor's own clock: Stop (FC)
    try { sync.was = await L.readSetting(SYNC.id); setFromUnit(SYNC, sync.was); settingsUi(); }
    catch (e) { throw new Error('the unit\'s Sync mode could not be read (' + e.message + '), so it was not changed and nothing was done'); }
    if (sync.was !== SYNC_USB) {
      store.set(BULK_SYNC_NOTE, { raw: sync.was, name: settingText(SYNC, sync.was), at: new Date().toISOString(), port: L.output.name });
      sync.attempted = true;
      await L.writeSetting(SYNC.id, SYNC_USB);
      const v = await readSyncUntil(SYNC_USB); setFromUnit(SYNC, v); settingsUi();
      if (v !== SYNC_USB) throw new Error('Sync mode USB was sent, but the unit reports ' + settingText(SYNC, v) + ', so nothing was done');
    }
    L.send(P.msg.stop());
  }
  /** Stop again, and the Sync mode back; returns what it says about that. */
  async function bulkFinish(sync) {
    try { L.send(P.msg.stop()); } catch (e) { /* the port went away: said below */ }
    if (!sync || !sync.attempted) return '';
    const name = settingText(SYNC, sync.was);
    try {
      await L.writeSetting(SYNC.id, sync.was);
      const v = await readSyncUntil(sync.was); setFromUnit(SYNC, v); settingsUi(); transportUi();
      if (v !== sync.was) throw new Error('the unit reports ' + settingText(SYNC, v));
      store.set(BULK_SYNC_NOTE, null);
      return ' Sync mode is back to ' + name + ' and the unit is stopped.';
    } catch (e) {
      return ' The Sync mode could not be put back to ' + name + ' (' + e.message + '): set it on the MIDI tab, or on the unit (hold ALT, press the CYMBAL pad, turn the DATA knob). The next Connect offers to put it back.';
    }
  }
  /** Select slot n and wait until the unit says (14) that it is on it. */
  /**
   * A read (or a select) during ARCHIVE and its check, asked again when the unit does not answer. Seen 2026-11-25 (kits 11, 18 and
   * 34 in three runs): IK's editor was open on the same unit, its own kit requests got replies in between ours, and a request now and
   * then went unanswered. Up to 3 tries, 400 ms each; bulk.retries counts the second and third.
   */
  async function bulkAsk(bytes, reply) {
    for (let t = 1; ; t++) {
      try { return await L.request(bytes, reply, 400); }
      catch (e) { if (t >= 3 || !L.output || !/^No reply/.test(e.message)) throw e; bulk.retries++; }
    }
  }
  async function bulkSelect(kind, n) {
    await bulkAsk(kind === 'kit' ? P.sysex.selectKit(n) : P.sysex.selectPattern(n), kind === 'kit' ? P.REPLY.selectKit : P.REPLY.selectPattern);
    for (let i = 0; i < 20; i++) {
      const cur = P.parseCurrent(await bulkAsk(P.sysex.readCurrent(), P.REPLY.current));
      if (cur && (kind === 'kit' ? cur.kit : cur.pattern) === n) return;
      await sleep(25);
    }
    throw new Error('the unit did not switch to ' + kind + ' ' + n);
  }
  /** Slot n as the unit has it: { bytes (its IK file), name }. */
  async function bulkReadSlot(kind, n) {
    await bulkSelect(kind, n);
    let bytes, problems = null;
    if (kind === 'kit') {
      const kd = P.decodeKit(await bulkAsk(P.sysex.readKit(), P.REPLY.kit));
      if (!kd.ok) throw new Error('kit ' + n + ' as read is not as expected (' + kd.problems.join('; ') + ')');
      bytes = P.encodeKitFile(kd.data);
    } else {
      const replies = new Map([[0, await bulkAsk(P.sysex.readPattern(0), P.REPLY.patternPart(0))]]), head = P.decodePatternPart(replies.get(0));
      if (!head.ok) throw new Error('pattern ' + n + ': its length and swing as read are not as expected (' + head.problems.join('; ') + ')');
      learnPatternLength(n, head.length, 'read');
      for (const ii of head.instruments) replies.set(ii, await bulkAsk(P.sysex.readPattern(ii), P.REPLY.patternPart(ii)));
      bytes = P.patternFileFromReplies(replies); // the unit's bytes as it sent them
      const chk = P.decodePatternFile(bytes);
      if (!chk.ok) problems = chk.problems; // kept as sent, with what did not fit (pattern 78 on a second-hand unit, 2026-11-25)
    }
    const nm = P.parseName(await bulkAsk(kind === 'kit' ? P.sysex.readKitName(n) : P.sysex.readPatternName(n), kind === 'kit' ? P.REPLY.kitName(n) : P.REPLY.patternName(n)));
    if (!nm) throw new Error('the name of ' + kind + ' ' + n + ' could not be read');
    (kind === 'kit' ? unitKits : unitPatterns).setName(n, nm.name, null);
    return { bytes, name: nm.name, problems };
  }
  const oddList = (kind, items) => items.map(it => kind + ' ' + it.slot + (it.name ? ' “' + it.name + '”' : '') + ' (' + it.problems.join('; ') + ')').join('; ');
  async function bulkArchive(kind) {
    const items = [];
    for (let n = 1; n <= 100; n++) {
      if (bulk.cancel) return 'Stopped before ' + kind + ' ' + n + ': nothing was saved.';
      bulk.at = n; bulk.stage = 'read'; bulkStep(n - 1, 'Reading ' + kind + ' ' + n + ' of 100…');
      const r = await bulkReadSlot(kind, n);
      items.push({ slot: n, name: r.name, bytes: r.bytes, problems: r.problems });
    }
    const at = new Date(), name = P.archiveFileName(at, kind), odd = items.filter(it => it.problems);
    downloadFile(P.encodeArchive(kind, items, { created: at.toISOString(), firmware: unitFirmware }), name);
    bulkStep(100, '');
    return 'All 100 ' + kind + 's read and saved as “' + name + '” at ' + clockTime(at) + '.'
      + (odd.length ? ' ' + odd.length + (odd.length > 1 ? ' of them do' : ' of them does') + ' not read as the editor expects, and ' + (odd.length > 1 ? 'are' : 'is') + ' kept exactly as the unit sent ' + (odd.length > 1 ? 'them' : 'it') + ', marked so that RESTORE leaves ' + (odd.length > 1 ? 'those slots' : 'that slot') + ' alone: ' + oddList(kind, odd) + '.' : '');
  }
  async function bulkRestore(kind, a, from) {
    for (let n = from; n <= 100; n++) {
      if (bulk.cancel) { bulk.resumeAt = n; return 'Stopped before ' + kind + ' ' + n + ': ' + (n > from ? kind + 's ' + from + ' to ' + (n - 1) + ' were stored; ' : '') + kind + 's ' + n + ' to 100 are as they were.'; }
      bulk.at = n; bulk.stage = 'store'; bulkStep(n - 1, 'Storing ' + kind + ' ' + n + ' of 100…');
      const it = a.items[n - 1];
      if (it.skip) continue; // marked when it was archived: not stored, the unit's slot is left as it is
      if (kind === 'kit') {
        await L.request(P.sysex.startStore(), P.REPLY.storeStarted);
        storedOk(await L.request(P.sysex.storeKit(n, it.decoded.data), P.REPLY.kitStored(n)));
        storedOk(await L.request(P.sysex.storeKitName(n, it.name), P.REPLY.kitNameStored(n)));
        unitKits.setName(n, it.name, null);
      } else {
        const d = it.decoded, parts = new Map(P.PATTERN_ROWS.map(ii => [ii, d.parts.get(ii).blocks.map(b => b.steps)]));
        await sendPatternStore(n, P.storePatternMessages(n, { length: d.length, swing: d.swing, name: it.name, parts }));
        unitPatterns.setName(n, it.name, null); learnPatternLength(n, d.length, 'stored');
      }
    }
    bulkStep(100, '');
    const skipped = a.items.filter(it => it.skip && it.slot >= from);
    return (skipped.length ? (100 - skipped.length) + ' ' + kind + 's stored' : 'All 100 ' + kind + 's stored') + (from > 1 ? ' (' + from + ' to 100 this time)' : '') + '.'
      + (skipped.length ? ' Left as ' + (skipped.length > 1 ? 'they are' : 'it is') + ' on the unit, as ' + (skipped.length > 1 ? 'they were' : 'it was') + ' marked when archived: ' + oddList(kind, skipped.map(it => ({ slot: it.slot, name: it.name, problems: it.skip }))) + '.' : '');
  }
  // what differs between two IK files of a slot: for a pattern the parts (an instrument with no steps is the same whether or not it has bytes)
  function bulkDiffers(kind, got, want) {
    if (kind === 'kit') { const n = want.filter((b, i) => got[i] !== b).length; return n ? n + ' of the 74 bytes differ' : null; }
    const g = P.decodePatternFile(got), w = P.decodePatternFile(want), bad = [];
    const none = (d, ii) => d.parts.get(ii).blocks.every(b => !b.steps.length);
    for (let ii = 0; ii <= 12; ii++) {
      const a = g.raw.get(String(ii)), b = w.raw.get(String(ii));
      if (a.length === b.length && a.every((x, i) => x === b[i])) continue;
      if (ii && none(g, ii) && none(w, ii)) continue;
      bad.push(ii ? P.ELEMENTS[ii - 1].name : 'length ' + g.length + ' and swing ' + g.swing + ' (not ' + w.length + ', ' + w.swing + ')');
    }
    return bad.length ? bad.join(', ') : null;
  }
  async function bulkCheck(kind, a) {
    const bad = [];
    for (let n = 1; n <= 100; n++) {
      if (bulk.cancel) return 'Checking stopped before ' + kind + ' ' + n + (bad.length ? '; differ so far: ' + bad.join('; ') : ': ' + kind + 's 1 to ' + (n - 1) + ' read back as in the archive') + '.';
      bulk.at = n; bulk.stage = 'check'; bulkStep(n - 1, 'Checking ' + kind + ' ' + n + ' of 100…');
      const it = a.items[n - 1];
      if (it.skip) continue; // not stored, so not checked
      const r = await bulkReadSlot(kind, n);
      const why = [bulkDiffers(kind, r.bytes, it.bytes), r.name !== it.name ? 'the name is “' + r.name + '”' : null].filter(Boolean);
      if (why.length) bad.push(kind + ' ' + n + ': ' + why.join(', '));
    }
    bulkStep(100, '');
    const nn = a.items.filter(it => !it.skip).length, all = nn === 100 ? 'all 100' : 'all ' + nn + ' stored';
    return bad.length ? 'Checked: ' + bad.length + ' of the ' + nn + ' differ from the archive: ' + bad.join('; ') + '.' : 'Checked: ' + all + ' read back exactly as in the archive.';
  }
  async function bulkStart(how) {
    if (bulk.active || !L.output) return;
    const kind = bulk.kind, restore = how === 'restore';
    bulk.active = true; bulk.cancel = false; bulk.phase = 'running'; bulk.at = 0; bulk.stage = null; bulk.retries = 0; bulkView(); bulkStep(0, 'Getting the unit ready…');
    window.addEventListener('beforeunload', bulkUnload);
    clearTimeout(kitTimer); clearTimeout(patternTimer);
    const lines = [];
    const sync = { was: null, attempted: false };
    let bad = false;
    const from = restore && bulk.resumeAt ? bulk.resumeAt : 1, orig = kind === 'kit' ? kit : pattern;
    try {
      await patWritesDone(); // the clicks still being sent go first
      if (kitBusy) await kitBusy; if (patternBusy) await patternBusy;
      await bulkPrepare(sync);
      bulk.resumeAt = null;
      if (!restore) lines.push(await bulkArchive(kind));
      else {
        lines.push(await bulkRestore(kind, bulk.archive, from));
        if (!bulk.resumeAt && toggleOn($('bulkVerify'))) lines.push(await bulkCheck(kind, bulk.archive));
      }
    } catch (e) {
      bad = true;
      if (!L.output) notConnected(e);
      const w = kind, n = bulk.at;
      if (!n) lines.push('Nothing was done: ' + e.message + '.');
      else if (bulk.stage === 'store') { bulk.resumeAt = n; lines.push('Stopped at ' + w + ' ' + n + ': ' + e.message + '. ' + (n > from ? w + 's ' + from + ' to ' + (n - 1) + ' were stored; ' : '') + w + ' ' + n + ' may be partly changed; ' + (n < 100 ? w + 's ' + (n + 1) + ' to 100 are as they were.' : '')); }
      else lines.push((bulk.stage === 'check' ? 'Checking stopped at ' : 'Stopped at ') + w + ' ' + n + ': ' + e.message + (restore ? '.' : '; nothing was saved.'));
    } finally {
      if (bulk.retries) lines.push(bulk.retries + (bulk.retries > 1 ? ' reads were' : ' read was') + ' asked again, as the unit did not answer the first time.');
      lines.push((await bulkFinish(sync)).trim());
      bulk.active = false;
      if (L.output) {
        try { if (kind === 'kit') await selectKit(orig); else { await selectPattern(orig); readPatternSoon(300); } lines.push('The unit is on ' + kind + ' ' + orig + ' again.'); }
        catch (e) { lines.push('Could not select ' + kind + ' ' + orig + ' again (' + e.message + ').'); }
      }
      window.removeEventListener('beforeunload', bulkUnload);
      const text = lines.filter(Boolean).join(' ');
      if (how === 'first') { bulk.phase = 'ready'; bulk.cancel = false; bulkView(); bulkInfo(text + (bad ? '' : ' The archive chosen can be restored now.'), bad || /Stopped/.test(text)); }
      else { bulk.phase = 'done'; bulkView(); bulkInfo(text, bad || /differ|could not|Stopped/.test(text)); }
      (kind === 'kit' ? kitInfo : patternInfo)((restore ? 'RESTORE: ' : 'ARCHIVE: ') + text);
    }
  }
  // Connect: an ARCHIVE or RESTORE that could not put the Sync mode back
  function bulkSyncOffer() {
    const note = store.get(BULK_SYNC_NOTE);
    if (!note || bulk.active || bulkDlg.open) return;
    if (unitSettings.syncMode.raw !== SYNC_USB || note.raw === SYNC_USB) { store.set(BULK_SYNC_NOTE, null); return; } // put back meanwhile
    openBulk(bulk.kind, 'sync', { note });
  }
  async function bulkSyncBack() {
    const note = bulk.note;
    $('bulkGo').disabled = true;
    try {
      await L.writeSetting(SYNC.id, note.raw);
      const v = await readSyncUntil(note.raw); setFromUnit(SYNC, v); settingsUi(); transportUi();
      if (v !== note.raw) throw new Error('the unit reports ' + settingText(SYNC, v));
      store.set(BULK_SYNC_NOTE, null); bulkDlg.close();
      settingsInfo('Sync mode is back to ' + note.name + ' (' + clockTime(new Date()) + ').');
    } catch (e) { if (!L.output) notConnected(e); bulkInfo('Not put back: ' + e.message + '.', true); $('bulkGo').disabled = false; }
  }

  // ------------------------------------------------------------ the pattern WIZARD (Patterns tab; wizard.js)
  // Starter patterns in a style (the user's idea, 2026-11-26): the styles are templates of likelihoods written from common drumming
  // knowledge (wizard.js). The dice give new seeds; changing the options keeps them, so a tweak changes only what it is about. LOAD
  // INTO GRID replaces the pattern being edited and sends it as CLEAR PATTERN does (36 03 10 LL SS, then 36 03 11 to 1C), and, if
  // chosen, the Division as its buttons do (CC 12). Nothing is stored: STORE does that.
  const W = window.UnoWizard, wizDlg = $('wizDialog');
  const WIZ_OPTS = [
    ['form', 'Form', [['repeat', 'A A A A'], ['ab', 'A B A B']]],
    ['variation', 'Variation', [['none', 'None'], ['little', 'A little'], ['lot', 'A lot']]],
    ['density', 'Density', [['sparse', 'Sparse'], ['normal', 'Normal'], ['busy', 'Busy']]],
    ['fill', 'Fill', [['none', 'None'], ['end', 'Last bar'], ['every2', 'Every 2nd bar']]],
    ['fillLength', 'Fill length', [['short', 'Short'], ['long', 'Long']]],
  ];
  const wiz = { style: 'rock', bars: 4, form: 'repeat', variation: 'little', density: 'normal', fill: 'end', fillLength: 'short', seeds: { lanes: {}, fill: null, perc: null }, locks: new Set(), result: null };
  const wizInfo = (t, bad) => { $('wizInfo').textContent = t; $('wizInfo').classList.toggle('bad', !!bad); };
  const laneName = lane => P.ELEMENTS[W.INST[lane] - 1].name;
  for (const s of W.STYLES) $('wizStyle').appendChild(new Option(s.name + ' (' + s.steps + ' steps a bar)', s.id));
  for (const [key, label, choices] of WIZ_OPTS) {
    const g = el('div', 'seg-group'); g.setAttribute('role', 'group'); g.setAttribute('aria-label', label); g.dataset.opt = key;
    for (const [v, text] of choices) { const b = el('button', '', text); b.type = 'button'; b.dataset.value = v; b.onclick = () => { wiz[key] = v; wizMake(); }; g.appendChild(b); }
    $('wizOpts').append(el('span', 'wiz-name', label), g);
  }
  function wizRoll() {
    const st = W.styleById(wiz.style);
    for (const lane of Object.keys(st.lanes)) if (!wiz.locks.has(lane)) wiz.seeds.lanes[lane] = W.newSeed();
    if (!wiz.locks.size) wiz.seeds.fill = W.newSeed(); // a fill rewrites the end of a bar in every instrument, so a lock keeps it too
    wiz.seeds.perc = W.newSeed();
  }
  function wizMake() {
    const st = W.styleById(wiz.style), max = W.maxBars(st);
    if (wiz.bars > max) wiz.bars = max;
    wiz.result = W.generate({ style: wiz.style, bars: wiz.bars, form: wiz.form, variation: wiz.variation, density: wiz.density, fill: wiz.fill, fillLength: wiz.fillLength, crash: toggleOn($('wizCrash')), perc: toggleOn($('wizPerc')), seeds: wiz.seeds });
    wiz.seeds = wiz.result.seeds;
    wizView();
  }
  function wizView() {
    const st = W.styleById(wiz.style), g = wiz.result, per = W.DIVISION[st.division] === W.DIVISION.eighthTriplet ? 3 : 4, divName = divisionLabel(W.DIVISION[st.division]);
    $('wizStyle').value = st.id;
    const bars = $('wizBars'); bars.innerHTML = '';
    for (let n = 1; n <= W.maxBars(st); n++) bars.appendChild(new Option(n + ' (' + n * st.steps + ' steps)', String(n)));
    bars.value = String(wiz.bars);
    $('wizAbout').textContent = st.about[0].toUpperCase() + st.about.slice(1) + '. ' + st.steps + ' steps a bar, Division ' + divName + ' (' + per + ' steps a beat), swing ' + st.swing + ', usually ' + st.bpm + ' BPM.';
    for (const grp of $('wizOpts').querySelectorAll('.seg-group')) for (const b of grp.children) b.setAttribute('aria-pressed', String(wiz[grp.dataset.opt] === b.dataset.value));
    const noFill = wiz.fill === 'none';
    for (const b of $('wizOpts').querySelector('[data-opt="fillLength"]').children) b.disabled = noFill;
    $('wizCrash').disabled = noFill;
    $('wizPercText').textContent = 'Percussion layer' + (g.percLayer ? ': ' + laneName(g.percLayer.inst) + ', ' + g.percLayer.k + ' hits spread over ' + g.percLayer.n + ' steps' : st.perc.length ? '' : ' (none for this style)');
    $('wizPerc').disabled = !st.perc.length;
    $('wizDivText').textContent = 'Set the unit\'s Division to ' + divName + ' (' + per + ' steps a beat; it is global on the unit, not part of the pattern)';
    const locks = $('wizLocks'); locks.innerHTML = ''; locks.appendChild(el('span', 'wiz-name', 'Keep when rolling:'));
    for (const lane of Object.keys(st.lanes).sort((x, y) => GRID_ROWS.indexOf(W.INST[x]) - GRID_ROWS.indexOf(W.INST[y]))) { // as the preview, top to bottom
      const on = wiz.locks.has(lane), b = el('button', '', (on ? '🔒 ' : '') + laneName(lane)); b.type = 'button';
      b.style.setProperty('--c', COLORS[W.INST[lane] - 1]); b.setAttribute('aria-pressed', String(on));
      b.title = laneName(lane) + ': ' + (on ? 'kept as it is when rolling the dice (click to let it change). While an instrument is kept, so is the fill' : 'changes when rolling the dice (click to keep it)');
      b.onclick = () => { if (wiz.locks.has(lane)) wiz.locks.delete(lane); else wiz.locks.add(lane); wizView(); };
      locks.appendChild(b);
    }
    const t = $('wizPreview'); t.innerHTML = '';
    for (const ii of GRID_ROWS) {
      const m = g.rows.get(ii); if (!m.size) continue;
      const tr = el('tr'); tr.style.setProperty('--c', COLORS[ii - 1]);
      tr.appendChild(el('th', '', P.ELEMENTS[ii - 1].name));
      for (let s = 1; s <= g.length; s++) {
        const td = el('td', s > 1 && (s - 1) % g.steps === 0 ? 'bar' : s > 1 && (s - 1) % per === 0 ? 'beat' : ''), i = el('i'), v = m.get(s);
        if (v != null) { i.className = 'on'; i.style.setProperty('--vel', String(v / 127)); i.title = P.ELEMENTS[ii - 1].name + ', step ' + s + ': velocity ' + v; }
        td.appendChild(i); tr.appendChild(td);
      }
      t.appendChild(tr);
    }
    const block = !L.output ? 'Not connected: press Connect to load it into the grid (the preview works without the unit).' : !patEdit ? 'The pattern has not been read yet, so there is no grid to load it into.' : null;
    $('wizGo').disabled = !!block;
    wizInfo(block || g.length + ' steps (' + g.bars + ' bar' + (g.bars > 1 ? 's' : '') + ')' + (g.fillType ? ', fill: ' + W.FILL_NAMES[g.fillType] : '') + '. LOAD INTO GRID replaces the pattern being edited (every step and its automation, as CLEAR PATTERN does) and sends it to pattern ' + (patEdit ? patEdit.pattern : '') + ' on the unit; press STORE afterwards to keep it.', !!block && !!L.output);
  }
  function wizLoad() {
    const e = patEdit, g = wiz.result;
    if (!e || !L.output || !g) { wizView(); return; }
    for (const blocks of [...e.rows.values(), ...e.hits.values()]) for (const m of blocks) m.clear();
    for (const [ii, m] of g.rows) for (const [s, v] of m) e.rows.get(ii)[0].set(s, v);
    e.missing = []; e.edited++; e.failed = null; e.length = g.length; e.swing = g.swing;
    e.how = 'wizard'; e.at = new Date(); e.wizard = g.style.name; e.fileName = g.style.name.slice(0, P.PATTERN_NAME_MAX); // offered as the name by STORE
    applyValue(13, g.length - 1, 'editor'); applyValue(9, g.swing, 'editor'); // Length and Swing beside the Pattern list (sent in 36 03 10, not as CCs)
    if (toggleOn($('wizDiv'))) userSet(12, P.selectValue(P.GLOBAL.find(x => x.id === 'division'), g.division), true);
    renderPatEdit();
    queuePatternWrite(0);
    for (let ii = 1; ii <= 12; ii++) queuePatternWrite(ii);
    wizDlg.close();
    patternInfo('Wizard: ' + g.style.name + ', ' + g.length + ' steps, loaded into the grid at ' + clockTime(e.at) + ' and sent to the unit. Press STORE to keep it.');
  }
  $('btnWizard').onclick = () => { if (!wiz.result) wizRoll(); wizMake(); wizDlg.showModal(); };
  $('wizStyle').onchange = () => { wiz.style = $('wizStyle').value; const st = W.styleById(wiz.style); wiz.bars = Math.min(W.maxBars(st), wiz.bars); for (const l of wiz.locks) if (!st.lanes[l]) wiz.locks.delete(l); wizMake(); };
  $('wizBars').onchange = () => { wiz.bars = +$('wizBars').value; wizMake(); };
  for (const id of ['wizCrash', 'wizPerc', 'wizDiv']) $(id).onclick = () => { setToggle($(id), !toggleOn($(id))); if (id !== 'wizDiv') wizMake(); else wizView(); };
  $('wizRoll').onclick = () => { wizRoll(); wizMake(); };
  $('wizCancel').onclick = () => wizDlg.close();
  $('wizFormEl').onsubmit = ev => { ev.preventDefault(); wizLoad(); };

  // ------------------------------------------------------------ the SONG tab
  // The unit's song (the user's request, 2026-11-26): up to 64 cells, each a pattern or empty, played in order and then again from the
  // start; an empty cell is skipped (protocol.js songBytes). As IK's editor: read with 37 04 00 and song mode with 22 00 15; every change
  // sends the whole song (36 04 00 ...); SONG MODE is 11 04 01 / 11 04 00. Unlike IK's editor, the song is on its own tab, and the
  // Length moves in ones (IK's dial moves it in twos). Read when the tab is opened, when the unit says the song was changed there
  // (34 02), and after the changes sent from here, to check what the unit kept: whether it takes a song with song mode OFF is not
  // known yet (the user will test it), and that read shows it.
  var songSectionReady = false; // eslint-disable-line no-var
  const song = { length: null, cells: Array(P.SONG_MAX).fill(null), mode: null, modeAt: null, readAt: null, odd: [], reading: false, again: false,
    busy: false, dirty: false, sent: 0, failed: null, check: null, pickAt: null };
  const songKnown = () => song.length != null;
  // The lengths of the unit's patterns, as far as the editor has learned them (the unit tells a pattern's length only when it is selected
  // and read): Map(pattern -> { length, from: 'read' | 'stored' | 'measured', at }), kept in the browser for the next visit. 'measured':
  // the time from the start of a pattern to the start of the next while the song played, in steps at the tempo and Division in use; it
  // never replaces a length read or stored.
  const PATTERN_LENGTHS_KEY = 'uno-editor-pattern-lengths';
  const patternLengths = new Map(Object.entries(store.get(PATTERN_LENGTHS_KEY) || {}).map(([p, v]) => [+p, v]).filter(([p, v]) => p >= 1 && p <= 100 && v && v.length >= 1 && v.length <= 64));
  function learnPatternLength(p, length, from) {
    if (!(p >= 1 && p <= 100) || !(length >= 1 && length <= 64)) return;
    const had = patternLengths.get(p);
    if (from === 'measured' && had && had.from !== 'measured') return;
    if (had && had.length === length && had.from === from) return;
    patternLengths.set(p, { length, from, at: new Date().toISOString() });
    store.set(PATTERN_LENGTHS_KEY, Object.fromEntries(patternLengths));
    if (songSectionReady && songKnown() && song.cells.slice(0, song.length).includes(p)) songUi();
  }
  const lengthText = p => { const l = patternLengths.get(p); return !l ? '? steps' : (l.from === 'measured' ? '≈' : '') + l.length + (l.length === 1 ? ' step' : ' steps'); };
  // the tempo the song plays at: the unit's clock while it sends one; with Sync mode USB the editor's; otherwise the unit's own tempo
  function songTempo() {
    if (unitClock.bpm) return { bpm: unitClock.bpm, from: 'the unit\'s clock' };
    const s = syncNow();
    if (s.name === 'USB') return { bpm: editorBpm, from: 'the editor\'s tempo (Sync mode USB)' };
    const t = unitSettings.tempo && unitSettings.tempo.raw;
    return t ? { bpm: t, from: 'the unit\'s tempo' } : { bpm: editorBpm, from: 'the editor\'s tempo (the unit\'s is not known)' };
  }
  const stepSeconds = () => 60 / (songTempo().bpm * stepsPerBeat().steps);
  const mmss = t => { const s = Math.round(t); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };
  // the cell playing: the unit sends 34 00 pp bb at the start of each pattern of the song (pp = that pattern; USB capture, 2026-11-11).
  // It names the pattern, not the cell: the next set cell with that pattern, after the one playing (from cell 1 at first).
  const songPlay = { cell: null, at: 0, timer: null };
  function onSongPlayNotice(pn) {
    if (song.mode !== 1 || !songKnown()) return;
    const n = song.length, from = songPlay.cell || 0, now = performance.now();
    let next = null;
    for (let k = 1; k <= n; k++) { const i = (from - 1 + k + n) % n + 1; if (song.cells[i - 1] === pn.pattern) { next = i; break; } }
    if (songPlay.cell && next) { // how long the pattern before took, in steps
      const was = song.cells[songPlay.cell - 1], steps = (now - songPlay.at) / 1000 / stepSeconds(), r = Math.round(steps);
      if (was && r >= 1 && r <= 64 && Math.abs(steps - r) < 0.15 * Math.max(1, r / 8)) learnPatternLength(was, r, 'measured');
    }
    songPlay.cell = next; songPlay.at = now;
    if (!songPlay.timer) songPlay.timer = setInterval(songPlayheadUi, 100);
    songUi();
  }
  function songPlayStop() {
    if (!songSectionReady || !songPlay.cell) return;
    songPlay.cell = null; clearInterval(songPlay.timer); songPlay.timer = null; songUi();
  }
  // the timeline: the song's set cells in order, as long as their steps
  function songTimeline() {
    const items = [];
    let at = 0;
    for (let i = 1; i <= (song.length || 0); i++) {
      const p = song.cells[i - 1]; if (p == null) continue;
      const l = patternLengths.get(p), steps = l ? l.length : 16;
      items.push({ i, p, steps, known: !!l, measured: !!l && l.from === 'measured', start: at }); at += steps;
    }
    return { items, steps: at };
  }
  function songTimeUi() {
    const box = $('songTime'), tl = songTimeline();
    box.hidden = !songKnown() || !tl.items.length;
    if (box.hidden) return;
    const sec = stepSeconds(), total = tl.steps * sec, t = songTempo(), spb = stepsPerBeat(), unknown = [...new Set(tl.items.filter(x => !x.known).map(x => x.p))], rough = unknown.length || tl.items.some(x => x.measured);
    const blocks = $('songBlocks'); blocks.innerHTML = '';
    for (const x of tl.items) {
      const b = el('div', 'song-block' + (x.known ? '' : ' unknown') + (songPlay.cell === x.i ? ' playing' : ''));
      if (x.steps / tl.steps > 0.025) b.appendChild(el('span', '', String(x.p)));
      b.style.flex = x.steps + ' 1 0'; b.style.setProperty('--c', COLORS[(x.p * 5) % 12]); // 5 steps round the 12 colours: neighbouring patterns look different
      b.title = 'Cell ' + x.i + ': pattern ' + unitPatterns.label(x.p) + ', ' + (x.known ? lengthText(x.p) : 'length not known (drawn as 16 steps)') + ', from ' + mmss(x.start * sec) + ' to ' + mmss((x.start + x.steps) * sec);
      blocks.appendChild(b);
    }
    blocks.setAttribute('aria-label', 'Timeline: ' + tl.items.length + ' patterns, ' + tl.steps + ' steps, about ' + mmss(total));
    const ticks = $('songTicks'); ticks.innerHTML = '';
    const every = [1, 2, 5, 10, 15, 20, 30, 60, 120, 300, 600].find(s => total / s <= 10) || 1200;
    const marks = []; for (let s = 0; s < total - every * 0.4; s += every) marks.push(s); marks.push(total);
    marks.forEach((s, k) => { const m = el('div', 'song-tick' + (k === 0 ? ' first' : k === marks.length - 1 ? ' last' : '')); m.style.left = (s / total * 100) + '%'; m.appendChild(el('span', '', (k === marks.length - 1 && rough ? '≈' : '') + mmss(s))); ticks.appendChild(m); });
    $('songTimeInfo').textContent = 'One loop of the song: ' + (rough ? 'about ' : '') + mmss(total) + ' (' + tl.steps + ' steps) at ' + t.bpm + ' BPM (' + t.from + '), ' + (spb.known ? spb.steps + ' steps a beat (Division ' + spb.name + ')' : '4 steps a beat (the Division is not known)') + '.'
      + (unknown.length ? ' Not known yet: the length of pattern' + (unknown.length > 1 ? 's ' : ' ') + unknown.join(', ') + ' (drawn as 16 steps; select ' + (unknown.length > 1 ? 'them' : 'it') + ' on the Patterns tab, or ARCHIVE the patterns, or let the song play, for the editor to learn it).' : '');
    songPlayheadUi();
  }
  function songPlayheadUi() {
    const h = $('songPlayhead'), tl = songTimeline(), x = songPlay.cell && tl.items.find(y => y.i === songPlay.cell);
    h.hidden = !x || $('songTime').hidden;
    if (h.hidden) return;
    const into = Math.min(x.steps, (performance.now() - songPlay.at) / 1000 / stepSeconds());
    h.style.left = ((x.start + into) / tl.steps * 100) + '%';
  }
  const songCan = () => !!L.output && !L.blocked && !starting && !bulk.active;
  function forgetSong() { song.length = null; song.cells.fill(null); song.mode = null; song.readAt = null; song.check = null; song.failed = null; song.sent = 0; song.odd = []; closeSongPick(); songUi(); }
  const songName = p => { const r = unitPatterns.get(p); return r && r.name ? r.name : ''; };
  const songSame = s => s.length === song.length && s.cells.every((p, i) => p === song.cells[i]);
  function adoptSong(s) { song.length = s.length; song.cells.fill(null); s.cells.forEach((p, i) => { song.cells[i] = p; }); song.odd = s.odd; song.readAt = new Date(); }
  async function readSongBytes() {
    const s = P.decodeSong(await L.request(P.sysex.readSong(), P.REPLY.song));
    if (!s.ok) throw new Error('the unit\'s reply was not a song the editor understands (' + s.problem + ')');
    return s;
  }
  async function songRead() {
    if (!songCan()) { songUi(); return; }
    if (song.reading || song.busy || song.dirty) { song.again = true; return; } // a change is on its way: its check reads the song
    song.reading = true; songUi();
    try {
      try { const r = P.parseSetting(await L.request(P.sysex.readSongMode(), P.REPLY.setting(0x15))); if (r) { song.mode = r.value; song.modeAt = new Date(); } }
      catch (e) { song.mode = null; }
      adoptSong(await readSongBytes()); song.failed = null; song.check = null;
    } catch (e) { song.failed = 'Not read: ' + e.message + '.'; if (!L.output) notConnected(e); }
    finally { song.reading = false; songUi(); if (song.again) { song.again = false; songRead(); } }
  }
  function onSongNotice() { if (songKnown() || !$('tab-song').hidden) songRead(); }
  // a change made here: the model first, then the whole song to the unit, one message at a time (the latest wins), then a check
  function songChange(fn) {
    if (!songCan() || !songKnown()) { songUi(); return; }
    fn(); song.dirty = true; song.check = null; songUi();
    if (!song.busy) pumpSong();
  }
  async function pumpSong() {
    song.busy = true;
    try {
      while (song.dirty) {
        song.dirty = false;
        try { await L.request(P.sysex.writeSong({ length: song.length, cells: song.cells.slice(0, song.length) }), P.REPLY.songWritten); song.sent++; song.failed = null; }
        catch (e) { song.failed = 'Not sent: ' + e.message + '.'; if (!L.output) notConnected(e); }
        songUi();
      }
      if (!song.failed && L.output) { // read it back: what the unit kept
        try {
          const s = await readSongBytes();
          if (!song.dirty) { const same = songSame(s); song.check = { ok: same, at: new Date() }; if (!same) adoptSong(s); }
        } catch (e) { song.check = { ok: null, at: new Date(), error: e.message }; }
      }
    } finally { song.busy = false; songUi(); if (song.dirty) pumpSong(); else if (song.again) { song.again = false; songRead(); } }
  }
  // Song mode follows the SONG tab (the user's design, 2026-11-26): opening it sends 11 04 01, leaving it 11 04 00. In song mode the unit
  // refuses a pattern change (01 35 06, seen 2026-11-26), and it keeps playing either way: it changes at the end of the pattern playing.
  // The unit's notice 27 00 15 vv follows each; a notice the editor did not cause (SONG pressed on the unit) moves the tab instead.
  const songSent = []; // the song mode values sent whose notice has not come yet: { v, at }
  async function setSongMode(on) {
    if (!songCan()) { songUi(); return; }
    songSent.push({ v: on ? 1 : 0, at: performance.now() });
    try { await L.request(P.sysex.songMode(on), P.REPLY.setupMode); song.mode = on ? 1 : 0; song.modeAt = new Date(); }
    catch (e) { songSent.pop(); song.failed = 'Song mode not switched ' + (on ? 'on' : 'off') + ': ' + e.message + '.'; if (!L.output) notConnected(e); }
    finally { songUi(); }
  }
  async function songEnter(fromUnit) {
    if (!songCan()) { songUi(); return; }
    if (!fromUnit) await setSongMode(true);
    songRead();
  }
  function songLeave() { if (songCan() && song.mode !== 0) setSongMode(false); }
  function onSongModeNotice(v) {
    while (songSent.length && performance.now() - songSent[0].at > 2000) songSent.shift(); // a notice that never came
    const ours = songSent.length && songSent[0].v === v; if (ours) songSent.shift();
    song.mode = v; song.modeAt = new Date();
    if (v === 0) songPlayStop();
    if (!ours && !songSent.length) { // switched on the unit
      if (v === 1 && tabNow !== 'song') showTab('song', true);
      else if (v === 0 && tabNow === 'song') showTab(tabBefore, true);
    }
    songUi();
  }
  // the 64 cells, made once
  const songGrid = $('songGrid'), songPick = $('songPick');
  for (let i = 1; i <= P.SONG_MAX; i++) {
    const c = el('div', 'song-cell'); c.dataset.cell = i;
    const idx = el('span', 'song-idx'), set = el('button', 'song-set'), x = el('button', 'song-x', '✕'), steps = el('span', 'song-steps');
    set.type = 'button'; x.type = 'button';
    set.append(el('b', 'song-pat'), el('span', 'song-name'));
    set.onclick = () => openSongPick(i);
    set.onkeydown = ev => { if ((ev.key === 'Delete' || ev.key === 'Backspace') && song.cells[i - 1] != null) { ev.preventDefault(); songChange(() => { song.cells[i - 1] = null; }); } };
    x.onclick = () => songChange(() => { song.cells[i - 1] = null; });
    c.append(idx, set, x, steps); songGrid.appendChild(c);
  }
  for (let n = 1; n <= 64; n++) $('songLength').appendChild(new Option(String(n), String(n)));
  for (let p = 1; p <= 100; p++) { const b = el('button', '', String(p)); b.type = 'button'; b.dataset.p = p; b.onclick = () => pickSongPattern(p); $('songPickGrid').appendChild(b); }
  function songCellUi(i) {
    const c = songGrid.children[i - 1], on = songKnown() && i <= song.length, p = on ? song.cells[i - 1] : null, can = on && songCan();
    c.classList.toggle('off', !on); c.classList.toggle('empty', on && p == null); c.classList.toggle('playing', on && songPlay.cell === i);
    c.querySelector('.song-steps').textContent = p != null ? lengthText(p) : '';
    c.querySelector('.song-idx').textContent = on ? String(i) : '';
    const set = c.querySelector('.song-set'), x = c.querySelector('.song-x');
    set.querySelector('.song-pat').textContent = p != null ? String(p) : '';
    set.querySelector('.song-name').textContent = !on ? '' : p != null ? songName(p) : (song.odd.includes(i) ? '?' : '---');
    set.disabled = !can; x.hidden = p == null; x.disabled = !can;
    set.title = !on ? '' : 'Cell ' + i + (songPlay.cell === i ? ' (playing)' : '') + ': ' + (p != null ? 'pattern ' + unitPatterns.label(p) + ', ' + lengthText(p) : song.odd.includes(i) ? 'set to a pattern above 100 by the unit (shown empty)' : 'empty (skipped)') + (can ? '. Click to choose its pattern' + (p != null ? '; Delete empties it' : '') + '.' : '');
    set.setAttribute('aria-label', on ? set.title : 'Cell ' + i + ': past the end of the song');
    x.title = 'Empty cell ' + i; x.setAttribute('aria-label', x.title);
  }
  function songNameChanged(p) { if (songKnown()) for (let i = 1; i <= song.length; i++) if (song.cells[i - 1] === p) songCellUi(i); }
  function songUi() {
    for (let i = 1; i <= P.SONG_MAX; i++) songCellUi(i);
    const can = songCan(), sel = $('songLength');
    sel.disabled = !can || !songKnown(); sel.value = songKnown() ? String(song.length) : '';
    $('btnClearSong').disabled = !can || !songKnown() || !song.cells.slice(0, song.length).some(p => p != null);
    const set = songKnown() ? song.cells.slice(0, song.length).filter(p => p != null).length : 0;
    const mode = song.mode == null ? '' : ' Song mode is ' + (song.mode ? 'ON' : 'OFF') + ' on the unit.';
    const t = !L.output ? 'Not connected: press Connect, and the song is read from the unit.'
      : L.blocked ? 'Not read: ' + L.blocked + '.'
      : !songKnown() ? (song.reading || starting ? 'Reading the song from the unit…' : song.failed || 'Not read yet.')
      : 'The song: ' + song.length + (song.length === 1 ? ' cell, ' : ' cells, ') + set + ' set (read from the unit at ' + clockTime(song.readAt) + ').' + mode
        + (song.busy || song.dirty ? ' Sending…' : song.check && song.check.ok ? ' ' + song.sent + (song.sent === 1 ? ' change' : ' changes') + ' sent; read back at ' + clockTime(song.check.at) + ': the unit has it.'
          : song.check && song.check.ok === false ? ' The song read back at ' + clockTime(song.check.at) + ' is not the one sent: the unit kept its own, shown here.'
          : song.check ? ' Sent, but not read back (' + song.check.error + ').' : '')
        + (song.odd.length ? ' Cells ' + song.odd.join(', ') + ' are set to a pattern above 100, which the editor does not know: shown empty.' : '')
        + (song.failed ? ' ' + song.failed : '');
    $('songInfo').textContent = t;
    songTimeUi();
    if (song.pickAt != null) songPickUi();
  }
  // the pattern picker: 10 x 10 numbers, beside the cell (as the hits panel beside a step)
  function openSongPick(i) {
    if (!songCan() || !songKnown() || i > song.length) return;
    song.pickAt = i; songPick.hidden = false; songPickUi();
    const r = songGrid.children[i - 1].getBoundingClientRect(), w = songPick.offsetWidth, h = songPick.offsetHeight;
    let y = r.bottom + 6; if (y + h > window.innerHeight - 4) y = r.top - h - 6;
    songPick.style.left = Math.round(clamp(r.left + r.width / 2 - w / 2, 4, window.innerWidth - w - 4)) + 'px'; songPick.style.top = Math.round(Math.max(4, y)) + 'px';
    (songPick.querySelector('button[aria-pressed="true"]') || $('songPickGrid').firstChild).focus();
  }
  function songPickUi() {
    const i = song.pickAt, cur = song.cells[i - 1];
    $('songPickTitle').textContent = 'Cell ' + i + ': choose a pattern';
    for (const b of $('songPickGrid').children) { const p = +b.dataset.p; b.setAttribute('aria-pressed', String(p === cur)); b.title = 'Pattern ' + unitPatterns.label(p); }
  }
  function closeSongPick() { const i = song.pickAt; song.pickAt = null; songPick.hidden = true; if (i && songPick.contains(document.activeElement)) songGrid.children[i - 1].querySelector('.song-set').focus(); }
  function pickSongPattern(p) { const i = song.pickAt; closeSongPick(); if (i) songChange(() => { song.cells[i - 1] = p; }); }
  $('songPickClose').onclick = closeSongPick;
  $('songPickGrid').onkeydown = ev => {
    const d = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -10, ArrowDown: 10 }[ev.key], b = ev.target.closest('button');
    if (!d || !b) return;
    const p = +b.dataset.p + d; if (p >= 1 && p <= 100) { ev.preventDefault(); $('songPickGrid').children[p - 1].focus(); }
  };
  document.addEventListener('pointerdown', ev => { if (song.pickAt != null && !songPick.contains(ev.target) && !ev.target.closest('#songGrid .song-cell')) closeSongPick(); }, true);
  document.addEventListener('keydown', ev => { if (song.pickAt != null && ev.key === 'Escape') { ev.preventDefault(); closeSongPick(); } });
  $('songLength').onchange = () => { const n = +$('songLength').value; songChange(() => { for (let i = n; i < P.SONG_MAX; i++) song.cells[i] = null; song.length = n; }); };
  $('btnClearSong').onclick = () => {
    const n = song.cells.slice(0, song.length || 0).filter(p => p != null).length;
    if (!n || !window.confirm('Empty all ' + n + ' set cells of the song on the unit? The length stays ' + song.length + '.')) return;
    songChange(() => song.cells.fill(null));
  };
  songSectionReady = true; // songPlayStop() and learnPatternLength() may run from here on
  songUi();

  renderPatEdit(); patGridReady = true;
  $('patternCopy').onclick = () => {
    const r = lastPattern; if (!r) return;
    const out = {
      note: 'Pattern read from the UNO Drum with the SysEx requests IK\'s own editor uses (UNO Drum Editor; not in IK\'s manual; layout from uno-drum-utils)', read: r.at.toISOString(), how: r.how, pattern: r.pattern,
      parts: [...r.parts.keys()].sort((a, b) => a - b).map(n => { const d = r.parts.get(n); return {
        part: n, name: partName(n), reply: P.hex(r.reply.get(n)), ok: d.ok, problems: d.problems, notes: d.notes, instrumentList: P.hex(d.mask), instruments: d.instruments,
        length: d.length, swing: d.swing,
        blocks: (d.blocks || []).map(b => ({ block: b.index + 1, meaning: b.label, seenOnUnit: !!b.confirmed, lastStep: b.last, bitfield: P.hex(b.bitfield), lateBits: P.hex(b.lateBits), steps: b.steps })),
      }; }),
      noReply: r.noReply,
    };
    if (navigator.clipboard) navigator.clipboard.writeText(JSON.stringify(out, null, 1)).catch(() => {});
  };

  // ------------------------------------------------------------ monitor
  const mon = []; let monTimer = null;
  const stamp = () => { const d = new Date(); return d.toLocaleTimeString('en-GB') + '.' + String(d.getMilliseconds()).padStart(3, '0'); };
  function logMidi(dir, bytes) {
    const m = P.parse(bytes);
    if ((m.type === 'clock' || m.type === 'activeSensing') && !$('monClock').checked) return;
    mon.push({ dir, text: stamp() + (dir === 'out' ? '  →  ' : '  ←  ') + P.hex(bytes).padEnd(26) + '  ' + P.describe(bytes) });
    if (mon.length > 500) mon.shift();
    if (!monTimer) monTimer = setTimeout(renderMonitor, 80);
  }
  // The monitor follows the newest line unless you have scrolled up. The flag is kept (not measured on every redraw)
  // because the box has no size while its panel is hidden.
  let monFollow = true;
  const stickMonitor = () => { if (monFollow) { const box = $('monitor'); box.scrollTop = box.scrollHeight; } };
  $('monitor').addEventListener('scroll', () => { const box = $('monitor'); if (box.clientHeight) monFollow = box.scrollTop + box.clientHeight >= box.scrollHeight - 8; });
  function renderMonitor() {
    monTimer = null;
    const box = $('monitor');
    box.textContent = '';
    for (const m of mon) { const s = el('span', m.dir, m.text + '\n'); box.appendChild(s); }
    stickMonitor();
  }
  $('monClear').onclick = () => { mon.length = 0; renderMonitor(); };
  $('monCopy').onclick = () => { const t = mon.map(m => m.text).join('\n'); if (navigator.clipboard) navigator.clipboard.writeText(t).catch(() => {}); };
  L.onsent = bytes => logMidi('out', bytes);

  // ------------------------------------------------------------ what the unit has sent
  const observed = store.get('uno-editor-observed') || {};
  let obsTimer = null;
  const ccRows = () => Array.from({ length: 128 }, (_, cc) => cc).filter(cc => P.paramFor(cc));
  function renderObsRow(tr, cc) {
    const o = observed[cc], p = P.paramFor(cc);
    tr.className = o ? 'seen' : '';
    tr.children[2].textContent = o ? String(o.n) : '0';
    tr.children[3].textContent = o ? String(o.min) : '';
    tr.children[4].textContent = o ? String(o.max) : '';
    tr.children[5].textContent = o ? o.vals.slice().sort((a, b) => a - b).join(' ') + (o.n > o.vals.length && o.vals.length >= 64 ? ' …' : '') : '';
    tr.children[1].textContent = p.label + (p.encoding === 'unconfirmed' ? '  (?)' : '');
  }
  function renderObs() {
    const body = $('obsBody'); body.innerHTML = '';
    for (const cc of ccRows()) { const tr = el('tr'); tr.dataset.cc = cc; for (let i = 0; i < 6; i++) tr.appendChild(el('td')); tr.children[0].textContent = String(cc); renderObsRow(tr, cc); body.appendChild(tr); }
  }
  function observe(cc, value) {
    if (!P.paramFor(cc)) return;
    const o = observed[cc] || (observed[cc] = { n: 0, min: 127, max: 0, vals: [] });
    o.n++; o.min = Math.min(o.min, value); o.max = Math.max(o.max, value);
    if (!o.vals.includes(value) && o.vals.length < 64) o.vals.push(value);
    if (!obsTimer) obsTimer = setTimeout(() => {
      obsTimer = null; store.set('uno-editor-observed', observed);
      document.querySelectorAll('#obsBody tr').forEach(tr => renderObsRow(tr, +tr.dataset.cc));
    }, 300);
  }
  $('obsClear').onclick = () => { for (const k of Object.keys(observed)) delete observed[k]; store.set('uno-editor-observed', observed); renderObs(); };
  $('obsCopy').onclick = () => {
    const out = { note: 'Control changes received from the UNO Drum (UNO Drum Editor, unofficial)', channelIn: L.inChannel, controls: {} };
    for (const cc of ccRows()) if (observed[cc]) out.controls[cc] = { label: P.paramFor(cc).label, received: observed[cc].n, min: observed[cc].min, max: observed[cc].max, values: observed[cc].vals.slice().sort((a, b) => a - b) };
    if (navigator.clipboard) navigator.clipboard.writeText(JSON.stringify(out, null, 1)).catch(() => {});
  };

  // ------------------------------------------------------------ incoming MIDI
  L.onmessage = (bytes, ts) => {
    logMidi('in', bytes);
    if (bytes[0] === 0xF0) {
      const pn = P.parsePatternNotice(bytes); if (pn) { onSongPlayNotice(pn); if (!(song.mode === 1)) onPatternNotice(pn); } // in song mode the notices follow the song, not the selected pattern
      const st = P.parseStoreNotice(bytes); if (st && patEdit) { patEdit.stored = { at: new Date(), clicks: patEdit.edited, bytes: P.hex([st.a, st.b]) }; patEditInfo(); }
      const kn = P.parseKitNotice(bytes); if (kn) onKitNotice(kn);
      if (bytes[6] === 0x00 && bytes[7] === 0x37 && bytes[8] === 0x03) onPatternPart(bytes);
      const sgn = P.parseSongNotice(bytes); if (sgn) onSongNotice();
      const sn = P.parseSettingNotice(bytes), sk = sn && P.SETTINGS.find(x => x.code === sn.code);
      if (sn && sn.code === 0x15) onSongModeNotice(sn.value);
      if (sk && !unitSettings[sk.id].busy) { setFromUnit(sk, sn.value); settingsUi(); settingsInfo(sk.label + ' is ' + settingText(sk, sn.value) + ' (the unit said so at ' + clockTime(new Date()) + ').'); }
    }
    const m = P.parse(bytes);
    if (m.type === 'clock') onUnitClockTick(ts == null ? performance.now() : ts);
    if (m.type === 'clock' || m.type === 'start' || m.type === 'continue' || m.type === 'stop') onUnitTransport(m.type);
    if (m.type === 'cc' && m.channel === L.inChannel) {
      observe(m.cc, m.value);
      // Do not let an echo of our own message (if the unit sends one) pull a control back while it is being moved.
      if (P.paramFor(m.cc) && performance.now() - (lastSent.get(m.cc) || -1e9) > 150) { applyValue(m.cc, m.value, 'unit'); if (m.cc === 70) readStutterAmountSoon(); } // a type changed on the unit: its amount is read too
    } else if (m.type === 'programChange' && m.channel === L.inChannel) {
      kit = m.kit; setKitUi(); markAllStale(); readKitSoon(); // the unit changed kit by itself (Program Change send); no reply tells when the kit is ready, so a little later
    } else if (m.type === 'noteOn' && m.channel === L.inChannel) {
      flashPad(m.note, m.velocity);
    }
  };
  L.onclockstop = () => clockUi();

  // ------------------------------------------------------------ connection / ports
  const settings = Object.assign({ inId: null, outId: null, inCh: P.DEFAULT_CHANNEL, outCh: P.DEFAULT_CHANNEL }, store.get('uno-editor-settings') || {});
  const saveSettings = () => store.set('uno-editor-settings', settings);
  const portOptions = (sel, ports, chosen) => {
    sel.innerHTML = '';
    for (const p of ports) sel.appendChild(new Option(p.name || p.id, p.id));
    if (!ports.length) sel.appendChild(new Option('(none found)', ''));
    if (chosen) sel.value = chosen.id;
  };
  // Connecting. Like IK's editor when it starts (USB captures, firmware 1.0.3), the editor asks for the firmware version, reads the
  // current kit, and then reads the names of all 100 kits and all 100 patterns (see "the unit's kit and pattern slots"). IK's editor
  // reads no names after that unless it stores something, so this is when the lists get their names: press Connect again to read
  // everything again. It also runs by itself when the unit's port comes back. If the unit does not answer the version query or the
  // request for the current kit, no names are asked for.
  // The Connect button shows the connection by itself (there is no status line): "Connect" with an orange outline when no unit is
  // connected; solid orange while it connects and reads, as a progress bar ("Connecting…" until the unit has answered the version
  // query, then "Loading n%" through the 200 names; a click then does nothing); and "Connected" with a green outline once the unit
  // has answered. When something is wrong it gives a short reason instead of "Connect" ("No unit found", "No reply", "No MIDI
  // access", "No Web MIDI", "Needs https"); its tooltip has the details. The firmware version is on the MIDI panel.
  let versionAskedFor = null;
  let unitFirmware = null; // the firmware version the unit reported (for ARCHIVE)
  let starting = null;    // the start-up running now: { output, done: null until the unit has answered, then how many names were read (0-200) }
  let connecting = false; // waiting for the browser's MIDI permission
  const CONNECT_TITLE = $('btnConnect').title;
  const NO_WEB_MIDI = 'This browser has no Web MIDI. Use Chrome or Edge on a computer.';
  let link = { state: 'none', label: 'Connect', detail: null }; // state: 'none' or 'ok' (the unit answered); detail: the tooltip (null: the button's own)
  function setStatus(state, label, detail) { link = { state, label, detail }; connectUi(); }
  const READ_SETTINGS = P.SETTINGS.filter(s => s.readable !== false); // read on Connect
  const LOAD_STEPS = READ_SETTINGS.length + 200; // the unit settings, then the names of 100 kits and 100 patterns
  function connectUi() {
    const b = $('btnConnect'), busy = connecting || !!starting, done = starting ? starting.done : null;
    b.classList.toggle('busy', busy); b.classList.toggle('waiting', busy && done == null);
    b.classList.toggle('connected', !busy && link.state === 'ok');
    b.setAttribute('aria-busy', busy ? 'true' : 'false');
    b.style.setProperty('--fill', done == null ? '0' : String(done / LOAD_STEPS));
    b.textContent = !busy ? link.label : done == null ? 'Connecting…' : 'Loading ' + Math.floor(done * 100 / LOAD_STEPS) + '%';
    transportUi();
    b.title = !busy ? link.detail || CONNECT_TITLE : done == null ? 'Looking for the UNO Drum and asking for its firmware version…'
      : 'Reading the current kit, the unit settings (MIDI panel), then the names of all 100 kits and all 100 patterns, as IK\'s own editor does when it starts (about 8 seconds). It only reads: nothing on the unit is changed.';
  }
  /**
   * Something could not be sent: no unit is connected, or its port failed. The Connect button pulses briefly; if it said "Connected",
   * it goes back to "Connect", with the reason in its tooltip.
   */
  function nudgeConnect(why) {
    if (link.state === 'ok' && !connecting && !starting) setStatus('none', 'Connect', why + '. Press to connect again.');
    const b = $('btnConnect');
    if (b.animate && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      const ring = getComputedStyle(b).borderTopColor;
      b.animate([{ boxShadow: '0 0 0 0 transparent' }, { boxShadow: '0 0 0 4px ' + ring }, { boxShadow: '0 0 0 0 transparent' }], { duration: 450, iterations: 2 });
    }
  }
  // The firmware this editor works with: 1.0.3, the version reply's "01.03" (the user's decision, 2026-11-25). It is the only one it
  // has been tested on; 1.0.2 added support for IK's editor (whose SysEx this editor uses), and 1.0.3 is the latest (IK's release
  // notes). With any other firmware nothing but the version query is sent (UnoLink.blocked), until a unit with 1.0.3 is connected.
  const FIRMWARE = '01.03';
  const firmwareOf = text => String(text || '').trim().split(/\s+/)[0] || '';
  async function startUp(output, input) {
    L.blocked = null; // asked again: the version decides
    const me = starting = { output, done: null }; connectUi(); settingsUi();
    const current = () => starting === me && L.output === output; // not overtaken by another start-up, and still the same port
    try {
      try {
        const { text, raw } = await L.firmwareInfo();
        if (!current()) return;
        if (firmwareOf(text) !== FIRMWARE) {
          L.blocked = 'The UNO Drum has firmware ' + (firmwareOf(text) || '(none given)') + ': this editor works only with firmware 1.0.3 (' + FIRMWARE + '), so nothing is sent to it';
          setStatus('none', 'Firmware ' + (firmwareOf(text) || '?'), output.name + ' answered with firmware ' + (text || '(none)') + ' (raw reply: ' + P.hex(raw) + '). This editor works only with firmware 1.0.3 (' + FIRMWARE + '), the version it was made and tested with, so it sends nothing else to the unit: no reads, no settings, no CCs. Update the unit to firmware 1.0.3, then press to connect again.');
          $('fwLine').textContent = 'Firmware version: ' + text + '   (raw reply: ' + P.hex(raw) + '): not 1.0.3, so the editor sends nothing to the unit.';
          kitInfo('Not read: the unit has firmware ' + (firmwareOf(text) || '?') + '; this editor works only with firmware 1.0.3.'); patternInfo('Not read: the unit has firmware ' + (firmwareOf(text) || '?') + '; this editor works only with firmware 1.0.3.');
          return;
        }
        setStatus('ok', 'Connected', 'Connected: ' + output.name + ', firmware ' + text + ' (the raw reply is on the MIDI panel). Press to read the current kit and the names of all kits and patterns again.');
        $('fwLine').textContent = 'Firmware version: ' + text + '   (raw reply: ' + P.hex(raw) + ')'; unitFirmware = text;
      } catch (e) {
        if (!current()) return;
        setStatus('none', 'No reply', output.name + ': the port is there, but the unit did not answer the version query (' + e.message + ')' + (input ? '' : '; there is no input port for it, so the editor cannot hear the unit') + '. Press to try again.');
        $('fwLine').textContent = 'Firmware version: no reply (' + e.message + ').';
        return;
      }
      me.done = 0; connectUi();
      await readKit(); // like IK's editor: the kit the unit has now
      if (!current()) return;
      if (!kitReadWorks) { settingsInfo('Not read: the unit did not answer the request for the current kit (see the Kits panel), so the editor did not ask it for the settings either. Press Connect to try again.'); patternInfo('Names not read: the unit did not answer the request for the current kit (see the Kits panel), so the editor did not ask it for names. Press Connect to try again.'); return; }
      // the four settings, as IK's editor reads them when it starts (22 00 pp, without Enter Setup Mode)
      const failed = [];
      for (const [i, s] of READ_SETTINGS.entries()) {
        try { const v = await L.readSetting(s.id); if (!current()) return; setFromUnit(s, v); }
        catch (e) { if (!current()) return; unitSettings[s.id] = blankSetting(); failed.push(s.label + ' (' + e.message + ')'); }
        me.done = i + 1; connectUi(); settingsUi();
      }
      try { const r = P.parseSetting(await L.request(P.sysex.readSongMode(), P.REPLY.setting(0x15))); if (!current()) return; if (r) { song.mode = r.value; song.modeAt = new Date(); } } // song mode, as IK's editor reads it when it starts
      catch (e) { if (!current()) return; song.mode = null; }
      settingsInfo(failed.length === READ_SETTINGS.length ? 'Not read: ' + failed.join('; ') + '. Press Connect to try again.'
        : (failed.length ? 'Not read: ' + failed.join('; ') + '. The others were read' : 'Read') + ' from the unit at ' + clockTime(new Date()) + '.');
      await readPattern(); // the pattern the unit has now, before the long lists of names, so the Patterns tab shows it early (the user, 2026-11-16)
      if (!current()) return;
      const step = base => n => { me.done = base + n - 1; if (starting === me) connectUi(); };
      const shown = () => !starting || starting === me; // a report of lost names, unless another start-up has begun meanwhile
      const kits = await unitKits.readNames(step(READ_SETTINGS.length), current);
      if (kits.lost) { if (shown()) kitInfo(unitKits.report(kits)); return; }
      if (kits.cancelled) return;
      if (kits.stop) kitInfo(unitKits.report(kits)); // on success the line keeps naming the kit that was read
      const patterns = await unitPatterns.readNames(step(READ_SETTINGS.length + 100), current);
      if (patterns.lost) { if (shown()) patternInfo(unitPatterns.report(patterns)); return; }
      if (!patterns.cancelled) patternInfo(unitPatterns.report(patterns));
      if (!patterns.cancelled) patEditInfo(); // the grid line can name the pattern now (a redraw would drop changes made meanwhile)
    } finally {
      if (starting === me) { starting = null; connectUi(); settingsUi(); if (L.output === output) bulkSyncOffer(); if (L.output === output) { if (tabNow === 'song') songEnter(); else if (song.mode === 1) showTab('song', true); } }
    }
  }
  function refreshPorts(deliberate) {
    const { inputs, outputs } = L.ports();
    const { input, output } = L.select(settings.inId, settings.outId);
    portOptions($('selIn'), inputs, input); portOptions($('selOut'), outputs, output);
    // the kit names read so far belong to this port's unit: drop them when it goes away or another port is chosen
    slotsFor(output ? output.id : null);
    if ((output ? output.id : null) !== settingsPort) {
      settingsPort = output ? output.id : null; forgetSettings(); settingsUi(); forgetSong();
      settingsInfo(output ? 'Not read yet.' : 'Not connected: Connect reads them from the unit.');
    }
    if (!output) {
      versionAskedFor = null; kitReadWorks = null; patternReadWorks = null; starting = null; unitPlaying = false;
      // pressed (or a port chosen): "No unit found"; by itself (the port went away): back to "Connect", unless it already said that
      setStatus('none', deliberate || link.label === 'No unit found' ? 'No unit found' : 'Connect',
        'No UNO Drum MIDI port found (ports: ' + (outputs.map(o => o.name).join(', ') || 'none') + '). Check the USB cable (it must carry data) and the power, then press to look again.');
      return;
    }
    if (versionAskedFor === output.id && !deliberate) return;
    versionAskedFor = output.id; kitReadWorks = null; patternReadWorks = null;
    startUp(output, input);
  }
  $('btnConnect').onclick = async () => {
    if (!window.UnoLink.supported()) { nudgeConnect(); return; } // it already says "No Web MIDI" (or "Needs https")
    if (connecting || starting) return; // still connecting or reading: a click does nothing until it has finished
    try {
      if (!L.access) {
        connecting = true; connectUi();
        try { await L.init(); } finally { connecting = false; connectUi(); }
        L.onchange = () => refreshPorts(false);
      }
      refreshPorts(true);
    } catch (e) { setStatus('none', 'No MIDI access', 'MIDI access failed: ' + e.message + '. Allow MIDI, including SysEx, for this page in the browser\'s site settings, then press again.'); }
  };
  $('selIn').onchange = () => { settings.inId = $('selIn').value || null; saveSettings(); refreshPorts(true); };
  $('selOut').onchange = () => { settings.outId = $('selOut').value || null; saveSettings(); versionAskedFor = null; refreshPorts(true); };
  for (const [id, key, prop] of [['chIn', 'inCh', 'inChannel'], ['chOut', 'outCh', 'outChannel']]) {
    const sel = $(id);
    for (let c = 1; c <= 16; c++) sel.appendChild(new Option(String(c), String(c)));
    sel.value = String(settings[key]); L[prop] = settings[key];
    sel.onchange = () => { settings[key] = +sel.value; L[prop] = +sel.value; saveSettings(); settingsUi(); transportUi(); };
  }

  // ------------------------------------------------------------ unit settings (SysEx)
  // What the editor knows of each setting: raw = its value (00 OFF / 01 ON, or the Sync mode option), null when not known;
  // from = 'unit' (the unit reported it) or 'sent' (the editor sent it and the unit did not report it back); busy while it is written.
  const unitSettings = {};
  let settingsPort = null; // the output port the settings were read from
  const pendingSetting = new Map(); // the tempo: the latest value typed while another was being sent, sent next
  const blankSetting = () => ({ raw: null, from: null, busy: false });
  function forgetSettings() { for (const s of P.SETTINGS) unitSettings[s.id] = blankSetting(); pendingSetting.clear(); }
  forgetSettings();
  const settingText = (s, v) => { const t = P.settingValueText(s, v); return t != null ? t : P.hex([v]) + ' (not a value the editor knows for it)'; };
  const settingKnown = s => unitSettings[s.id].raw != null && P.settingValueText(s, unitSettings[s.id].raw) != null;
  // The CC value that means setting value raw, for a setting written with a CC (Pad double velocity: 127 / 0; Metronome: the editor's values for CC 76)
  const settingCc = (s, raw) => s.options ? P.selectValue(P.GLOBAL.find(g => g.cc === s.cc), raw) : s.range ? raw : raw ? 127 : 0; // a number (Pad note length) is sent as it is
  function setFromUnit(s, raw) {
    unitSettings[s.id] = { raw, from: 'unit', busy: false }; if (s.id === 'syncMode') transportUi();
    if (s.amountFor) { showStutterAmount(); return; } // the stutter amounts: the knob shows the one for the current type
    if (s.cc != null && P.settingValueText(s, raw) != null) applyValue(s.cc, settingCc(s, raw), 'unit'); // its CC control follows (Pad double velocity: the switch above the pads)
    if (s.cc === 70) showStutterAmount();
  }
  // The unit keeps one stutter amount for types 1 to 8 (setup parameter 11) and one for types 9 and 10 (12); the knob (CC 71) shows
  // the one read for the group the current type is in (types 1 to 8 when the type is not known).
  function showStutterAmount() {
    const t = values.get(70), group = t && t.value >= 8 ? 'high' : 'low';
    const s = P.SETTINGS.find(x => x.amountFor === group), raw = unitSettings[s.id].raw;
    if (raw != null && P.settingValueText(s, raw) != null) applyValue(71, raw, 'unit');
  }
  function settingsInfo(t) { $('settingsInfo').textContent = t; }
  function renderSettings() {
    const box = $('settings'); box.innerHTML = '';
    for (const s of P.SETTINGS) {
      if (s.panel) continue; // shown elsewhere (Pad double velocity: above the pads)
      const row = el('div', 'setting'); row.dataset.setting = s.id;
      row.appendChild(el('span', 'lab', s.label));
      if (s.options) {
        const sel = el('select', 'setting-menu'); sel.setAttribute('aria-label', s.label);
        const none = new Option('–', ''); none.disabled = true; none.hidden = true; sel.appendChild(none);
        s.options.forEach((o, v) => sel.appendChild(new Option(o, String(v))));
        sel.onchange = () => writeSetting(s, +sel.value);
        row.appendChild(sel);
      } else if (s.range) { // the tempo: a number; each change is sent (while one is being sent, only the latest waits)
        const inp = el('input', 'setting-number'); inp.type = 'number'; inp.min = s.range[0]; inp.max = s.range[1]; inp.step = 1; inp.setAttribute('aria-label', s.label + ' (' + s.range[0] + '–' + s.range[1] + ')');
        inp.onchange = () => {
          const v = Math.round(+inp.value);
          if (inp.value === '' || !(v >= s.range[0] && v <= s.range[1])) { settingsInfo(s.label + ': ' + s.range[0] + ' to ' + s.range[1] + ' ' + (s.unit || '') + '; nothing sent.'); inp.value = settingKnown(s) ? unitSettings[s.id].raw : ''; return; }
          inp.value = v; writeSetting(s, v);
        };
        inp.onblur = () => settingsUi();
        row.appendChild(inp);
      } else {
        const b = el('button', 'toggle'); b.type = 'button'; b.setAttribute('role', 'switch'); b.setAttribute('aria-label', s.label);
        b.appendChild(el('span', 'knob')); b.onclick = () => writeSetting(s, unitSettings[s.id].raw === 1 ? 0 : 1); // not known: ON
        row.appendChild(b);
      }
      row.appendChild(el('span', 'state'));
      box.appendChild(row);
    }
    settingsUi();
  }
  // beside a number field: its unit, or what 0 means (Pad note length: held until the next note)
  const rangeUnit = (s, v) => v === 0 && s.zeroText ? s.zeroText : s.unit;
  function settingsUi() {
    for (const s of P.SETTINGS) {
      const st = unitSettings[s.id], row = document.querySelector('#settings .setting[data-setting="' + s.id + '"]');
      if (!row) continue;
      const known = settingKnown(s), c = row.querySelector('.toggle, select, input'), lab = row.querySelector('.state');
      const state = !known ? 'unknown' : s.options || s.range ? 'known' : st.raw ? 'on' : 'off';
      c.dataset.state = state; c.classList.toggle('busy', st.busy); c.setAttribute('aria-busy', String(st.busy));
      c.disabled = s.range ? !!starting : st.busy || !!starting; // the tempo field stays usable while a value is sent
      if (s.options) { if (!st.busy) c.value = known ? String(st.raw) : ''; }
      else if (s.range) { if (document.activeElement !== c && !st.busy && !pendingSetting.has(s.id)) c.value = known ? String(st.raw) : ''; }
      else c.setAttribute('aria-checked', String(state === 'on'));
      const own = s.channel === 'in' ? L.outChannel : s.channel === 'out' ? L.inChannel : null, clash = known && own != null && st.raw + 1 !== own && !st.busy;
      lab.className = 'state ' + state + (clash ? ' warn' : '');
      lab.textContent = clash ? 'the editor ' + (s.channel === 'in' ? 'sends' : 'listens') + ' on ' + own : st.busy ? 'Sending…' : st.from === 'sent' ? (s.options ? '(sent)' : s.range ? rangeUnit(s, st.raw) + ' (sent)' : settingText(s, st.raw) + ' (sent)')
        : known ? (s.options ? '' : s.range ? rangeUnit(s, st.raw) : settingText(s, st.raw)) : st.raw != null ? '? ' + (s.wide ? st.raw : P.hex([st.raw])) : s.options ? '' : '–';
      const now = st.busy ? 'being written to the unit.' : st.from === 'unit' ? 'the unit reported ' + settingText(s, st.raw) + '.'
        : st.from === 'sent' ? settingText(s, st.raw) + ' was sent; the unit did not report it back.'
        : s.readable === false ? 'not known: the unit cannot be asked for it; it shows once the unit reports a change made on it, or after you choose one here.' : 'not known: not read from the unit (see the line under the settings).';
      row.title = s.label + ': ' + now + (starting ? ' Wait for Connect to finish loading.' : s.options ? ' Choose another to send it.'
          : s.range ? ' Type ' + s.range[0] + ' to ' + s.range[1] + ' and press Enter, or use the arrows, to send it.' : ' Press the switch to turn it ' + (st.raw === 1 ? 'OFF' : 'ON') + '.')
        + ' Setting ' + P.hex([s.code]) + (s.note ? ': ' + s.note : ', as in the manual (IK\'s editor uses the same one)') + '.' + (s.default ? ' It is ON when the unit is shipped.' : '') + ' ' + (s.keeps ? s.keeps + '.' : 'The unit keeps it when switched off.');
    }
  }
  /**
   * Sends one setting (Enter Setup Mode, then the setting), then reads it back, so what is shown is what the unit reports.
   * Only that one setting is sent, and only when it is changed on the page.
   */
  async function writeSetting(s, raw) {
    if (unitSettings[s.id].busy && s.range && !starting) { pendingSetting.set(s.id, raw); return; } // sent when this one is done
    await writeSettingOnce(s, raw);
    while (pendingSetting.has(s.id) && L.output && !unitSettings[s.id].busy) { const next = pendingSetting.get(s.id); pendingSetting.delete(s.id); await writeSettingOnce(s, next); }
    pendingSetting.delete(s.id); settingsUi();
  }
  async function writeSettingOnce(s, raw) {
    const st = unitSettings[s.id];
    if (st.busy || starting) return;
    if (!L.output) { settingsUi(); notConnected(new Error('Not connected')); return; }
    const what = s.label + ' ' + settingText(s, raw);
    const port = L.output, gone = () => L.output !== port;
    unitSettings[s.id].busy = true; settingsUi();
    let acked = true;
    if (s.cc != null) { // written with its CC (as the chart says), then read back below; a CC is not acknowledged
      try { L.send(P.msg.cc(L.outChannel, s.cc, settingCc(s, raw))); applyValue(s.cc, settingCc(s, raw), 'editor'); } catch (e) { unitSettings[s.id].busy = false; settingsUi(); notConnected(e); return; }
      acked = null; await sleep(100); // give the unit a moment to act on it
    } else try { await L.writeSetting(s.id, raw); }
    catch (e) {
      if (gone() || !e.settingSent) {
        if (!gone()) { unitSettings[s.id].busy = false; settingsUi(); }
        if (!L.output) notConnected(e);
        settingsInfo(s.label + ': nothing sent, ' + (gone() ? 'the unit\'s MIDI port changed' : 'Enter Setup Mode was not acknowledged (' + e.message + ')') + '.');
        return;
      }
      acked = false;
    }
    if (s.readable === false) { // the unit cannot be asked for it
      unitSettings[s.id] = { raw, from: 'sent', busy: false };
      settingsInfo(what + (acked ? ' sent and acknowledged' : ' sent, not acknowledged') + '. The unit cannot be asked for this setting, so the page shows what was sent (on the unit: hold ALT and press RIDE).');
      settingsUi(); return;
    }
    try {
      const v = s.id === 'syncMode' ? await readSyncUntil(raw) : await L.readSetting(s.id); if (gone()) return; // the Sync mode: the unit may report the old one at first
      setFromUnit(s, v);
      const how = acked === null ? ' (CC ' + s.cc + ' = ' + settingCc(s, raw) + ')' : '';
      settingsInfo(v === raw ? s.label + ' is ' + settingText(s, raw) + ': the unit ' + (acked ? 'acknowledged it and ' : acked === null ? '' : 'did not acknowledge it, but ') + 'reported it back at ' + clockTime(new Date()) + how + '.'
        : what + ' sent' + how + (acked ? ' and acknowledged' : '') + ', but the unit reports ' + settingText(s, v) + ' (' + clockTime(new Date()) + ').');
    } catch (e) {
      if (gone()) return;
      unitSettings[s.id] = { raw, from: 'sent', busy: false };
      settingsInfo(what + ' sent' + (acked ? ' and acknowledged' : acked === null ? ' (CC ' + s.cc + ')' : ', not acknowledged') + '; the unit did not report it back (' + e.message + '), so the page shows what was sent.');
    }
    settingsUi(); if (s.id === 'syncMode') transportUi();
  }

  // ------------------------------------------------------------ snapshot
  function snapshot() {
    const v = {}; for (const [cc, e] of values) v[cc] = e.value;
    return { format: 'uno-drum-editor-snapshot', version: 1, created: new Date().toISOString(), note: 'Control change values known to the editor: sent by it, reported by the unit, or read from the unit\'s current kit.', values: v };
  }
  const known = () => values.size;
  const snapInfo = t => { $('snapInfo').textContent = t; };
  $('btnSnapSave').onclick = () => {
    if (!known()) { snapInfo('Nothing to save yet: the editor knows no values.'); return; }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(snapshot(), null, 1)], { type: 'application/json' }));
    a.download = 'uno-drum-snapshot.json'; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    snapInfo('Saved ' + known() + ' values.');
  };
  $('btnSnapLoad').onclick = () => { $('fileSnap').value = ''; $('fileSnap').click(); };
  $('fileSnap').onchange = async () => {
    const f = $('fileSnap').files[0]; if (!f) return;
    try {
      const s = JSON.parse(await f.text());
      if (!s || s.format !== 'uno-drum-editor-snapshot' || typeof s.values !== 'object') throw new Error('not a UNO Drum Editor snapshot');
      let n = 0;
      for (const [k, v] of Object.entries(s.values)) {
        const cc = +k, p = P.paramFor(cc);
        const lo = p && p.min != null ? p.min : 0, hi = p && p.max != null ? p.max : 127; // e.g. sounds 1-5, pattern length 0-63
        if (!p || !Number.isInteger(v) || v < lo || v > hi) throw new Error('invalid entry CC ' + k + ' = ' + v);
      }
      for (const [k, v] of Object.entries(s.values)) { applyValue(+k, v, 'file'); n++; }
      snapInfo('Loaded ' + n + ' values into the editor (not sent yet).');
    } catch (e) { snapInfo('Could not load: ' + e.message); }
  };
  $('btnSnapSend').onclick = async () => {
    if (!known()) { snapInfo('Nothing to send: the editor knows no values.'); return; }
    if (!L.output) { snapInfo('Not connected.'); return; }
    if (!confirm('Send all ' + known() + ' known values to the unit?\n\nThis changes the sound the unit is playing now. It is stored in a kit only if you store it on the unit.')) return;
    // sound selections first, because the controls that follow depend on the chosen sound
    const ccs = [...values.keys()].sort((a, b) => (P.paramFor(b).kind === 'sound') - (P.paramFor(a).kind === 'sound') || a - b);
    for (const cc of ccs) { doSend(cc, values.get(cc).value); await new Promise(r => setTimeout(r, 6)); }
    snapInfo('Sent ' + ccs.length + ' values.');
  };

  // ------------------------------------------------------------ tabs, theme, help
  let tabNow = 'drum', tabBefore = 'patterns';
  // fromUnit: the unit switched song mode itself (its notice), so nothing is sent for it
  function showTab(name, fromUnit) {
    const was = tabNow; tabNow = name; if (was !== name && was !== 'song') tabBefore = was;
    document.querySelectorAll('.tab').forEach(s => { s.hidden = s.id !== 'tab-' + name; });
    document.querySelectorAll('.tab-btn').forEach(b => { b.classList.toggle('active', b.dataset.tab === name); b.setAttribute('aria-selected', b.dataset.tab === name); });
    if (name === 'midi') stickMonitor();
    if (name === 'song' && was !== 'song') songEnter(fromUnit);
    if (was === 'song' && name !== 'song' && !fromUnit) songLeave();
  }
  document.querySelectorAll('.tab-btn').forEach(b => { b.onclick = () => showTab(b.dataset.tab); });

  function applyTheme(theme, save) {
    document.documentElement.setAttribute('data-theme', theme);
    if (save) try { localStorage.setItem('uno-theme', theme); } catch (e) { /* keep for this visit only */ }
    const b = $('btnTheme');
    b.textContent = theme === 'dark' ? '☀' : '☾';
    b.title = theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme';
    b.setAttribute('aria-label', b.title);
  }
  $('btnTheme').onclick = () => applyTheme(document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark', true);

  const helpDlg = $('helpDialog');
  // Screenshots exist in a light and a dark version; only the visible one is fetched, and only when Help is opened.
  const loadHelpImages = () => helpDlg.querySelectorAll('img[data-src]').forEach(img => { if (img.offsetParent !== null && !img.getAttribute('src')) img.src = img.dataset.src; });
  const openHelp = () => { helpDlg.showModal(); loadHelpImages(); $('helpBody').scrollTop = 0; window.UnoChanges.load($('changesBody')); }; // CHANGES.md, once
  $('btnHelp').onclick = openHelp;
  $('bannerHelp').onclick = e => { e.preventDefault(); openHelp(); };
  $('helpClose').onclick = () => helpDlg.close();
  helpDlg.addEventListener('click', e => { if (e.target === helpDlg) helpDlg.close(); });
  helpDlg.querySelectorAll('.help-toc a').forEach(a => { a.onclick = e => { e.preventDefault(); $(a.dataset.target).scrollIntoView({ block: 'start' }); }; });

  // ------------------------------------------------------------ boot
  applyTheme(document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark', false);
  renderSections(); renderPads(); renderPerform(); renderSeqCtls(); renderSettings(); renderObs(); setKitUi(); clockUi();
  if (!window.UnoLink.supported()) setStatus('none', 'No Web MIDI', NO_WEB_MIDI); else connectUi();
  if (!window.isSecureContext) setStatus('none', 'Needs https', 'Web MIDI needs an https:// address or http://localhost.');
})();
