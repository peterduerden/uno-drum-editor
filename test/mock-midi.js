// A mock Web MIDI "UNO Drum" for headless-browser tools (test/browser.e2e.js and tools/make-help-screenshots.js).
// mockSource(mode, opts) returns JavaScript to inject before the page's own scripts run
// (CDP: Page.addScriptToEvaluateOnNewDocument). mode: 'normal' | 'none' (a browser without Web MIDI).
//
// In the page it provides:
//   window.__sent                  every message the page sent to the unit: { data:number[], ts:number|null, at:number }
//   window.__fromUnit(bytes)       deliver a message from the unit to the page
//   window.__access/__input/__output, window.__fire(port)   the fake MIDIAccess, its ports, and a state-change event
//   window.__midiRequests          options passed to requestMIDIAccess; window.__rejectMidi = true makes it fail
//   window.__confirms/__confirmAnswer, window.__dl   recorded confirm() texts (and the answer given), recorded downloads
//   window.__unofficial            whether it answers the unofficial kit requests (opts.unofficial, default true)
//   window.__kitData, window.__current, window.__kitNames, window.__patternNames   what it answers with (can be changed at run
//                                  time); a kit or pattern it is told to select (33 kk, 35 00 pp, or a Program Change) becomes
//                                  the current one, as on the unit
//   window.__settings              the unit's setup parameters by number ({ 2: 1, 3: 9, 4: 9, 6: 1, 8: 0, 11: 1, 12: 1, 13: 0, 14: 0, 15: 10, 20: 0, 24: 123 }, or opts.settings): read with
//                                  22 00 pp (reply 00 22 00 pp vv, unless unofficial is off), written with 21 00 pp vv (ack 00 21,
//                                  as a real unit answered; Enter Setup Mode 11 01 7F is acknowledged with 00 11). The tempo (24 = 0x18)
//                                  is two-byte: 22 00 18 -> 00 22 20 18 hi lo, written with 11 01 05 then 21 20 18 hi lo (as IK's editor)
//   window.__syncLag               after a Sync mode write (21 00 0C vv), the next n reads of it (22 00 0C) answer the old value
//   window.__kitBank               kits by number with their own data (a stored kit goes here too); the others answer window.__kitData
//   window.__patterns              the unit's patterns: { pattern: { ii: bytes after 00 37 03 ii } } (test/pattern-samples.js: 98, 3, 5),
//                                  answered to 37 03 ii for the selected pattern (others as an empty 16-step pattern);
//                                  window.__pushPattern = true: after a pattern change it also sends the parts without being asked
//   window.__reply                 optional function(bytes) -> reply bytes or null, asked before the normal answers
// The replies are ones a real UNO Drum (firmware 1.0.3) sent: the version reply F0 00 21 1A 02 02 00 12 01 "01.03 ##.## ##.##" 00 F7,
// and, unless opts say otherwise, the kit replies from a capture of 2026-11-09 (made while IK's editor started up): current kit 29,
// pattern 8, the 74 bytes of that kit, and the names of kits 1 to 3 (the other kits have none); and, from a USB capture of
// 2026-11-11, the names of patterns 1 to 3 (the other patterns have none).
const CAPTURED_KIT = '04 04 01 04 03 04 03 00 00 00 00 00 00 00 62 52 7F 00 62 41 7F 00 7F 0A 7F 00 7F 25 7F 00 7F 41 7F 00 7F 77 43 00 78 40 50 7E 14 55 45 00 7F 1E 3C 17 00 7F 28 3C 4D 7F 00 78 38 42 00 7F 00 7F 00 68 7F 7F 28 0F 00 00 64 5F'
  .split(' ').map(x => parseInt(x, 16));
const CAPTURED_CURRENT = { kit: 29, pattern: 8 };
const CAPTURED_NAMES = { 1: 'My First Kit', 2: 'BLUE MONDAY', 3: '4-BAR HRDFLR' };
// the unit's patterns (pattern number -> the replies to 37 03 ii, by ii); a pattern not here answers as an empty one (16 steps, swing 50)
const CAPTURED_PATTERNS = (() => { const out = {}; for (const [p, list] of Object.entries(require('./pattern-samples'))) { out[p] = {}; for (const m of list) out[p][m[9]] = m.slice(10, -1); } return out; })();
const CAPTURED_PATTERN_NAMES = { 1: 'My First Pattern', 2: 'BLUE MONDAY', 3: '4-BAR HRDFLR' };

function mockSource(mode, opts = {}) {
  const config = {
    unofficial: opts.unofficial !== false,
    kit: opts.kit || CAPTURED_KIT,
    current: opts.current || CAPTURED_CURRENT,
    names: opts.names || CAPTURED_NAMES,
    patternNames: opts.patternNames || CAPTURED_PATTERN_NAMES,
    patterns: opts.patterns || CAPTURED_PATTERNS,
    firmware: opts.firmware || '01.03 ##.## ##.##', // what a real unit with firmware 1.0.3 answered
    song: opts.song || [0x08, 0x0F, 0x00, 0x00, 0x00, 0x01, 0x02, 0x00, 0x00, 0x00, 0x00], // the user's unit (2026-11-26): 8 cells, 1 1 2 3 and four empty
    settings: opts.settings || { 2: 1, 3: 9, 4: 9, 6: 1, 8: 0, 11: 1, 12: 1, 13: 0, 14: 0, 15: 10, 16: 1, 17: 7, 18: 50, 19: 2, 20: 0, 21: 0, 23: 2, 24: 123 }, // what a real unit reported to IK's editor (2026-11-11): Program Change send OFF, the others ON, Sync mode USB; channels 10 in and out (03, 04 = 09: not read by IK's editor)
  };
  return `(() => {
  window.__confirmAnswer = true; window.__confirms = [];
  window.confirm = m => { window.__confirms.push(m); return window.__confirmAnswer; };
  window.alert = m => console.log('ALERT: ' + m);
  window.__dl = [];
  const origAnchorClick = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () { if (this.download) { window.__dl.push({ name: this.download, href: this.href }); return; } return origAnchorClick.call(this); };
  if (${JSON.stringify(mode)} === 'none') { Object.defineProperty(Navigator.prototype, 'requestMIDIAccess', { value: undefined, configurable: true, writable: true }); return; }
  const config = ${JSON.stringify(config)};
  window.__song = config.song.slice(); window.__unofficial = config.unofficial; window.__kitData = config.kit.slice(); window.__current = Object.assign({}, config.current); window.__kitNames = Object.assign({}, config.names); window.__settings = Object.assign({}, config.settings); window.__patternNames = Object.assign({}, config.patternNames); window.__patterns = JSON.parse(JSON.stringify(config.patterns)); window.__kitBank = {};
  const HDR = [0xF0, 0x00, 0x21, 0x1A, 0x02, 0x02];
  const version = [...HDR, 0x00, 0x12, 0x01, ...Array.from(config.firmware, c => c.charCodeAt(0)), 0x00, 0xF7];
  const nameBytes = s => { const b = Array.from(s || '', c => c.charCodeAt(0) & 0x7F).slice(0, 32); while (b.length < 32) b.push(0); return b; };
  const input = { id: 'in1', name: 'UNO Drum', type: 'input', state: 'connected', connection: 'open', onmidimessage: null };
  const sent = window.__sent = [];
  const deliver = bytes => setTimeout(() => input.onmidimessage && input.onmidimessage({ data: Uint8Array.from(bytes), timeStamp: performance.now() }), 5);
  const answer = b => {
    if (b[0] === 0xF0 && b[6] === 0x12) return version;
    if (b[0] !== 0xF0) return null;
    const d = b.slice(6, -1), is = (...x) => d.length === x.length && x.every((v, i) => d[i] === v);
    if (is(0x11, 0x01, 0x7F) || is(0x11, 0x01, 0x05) || is(0x11, 0x01, 0x0A)) return [...HDR, 0x00, 0x11, 0xF7];
    // the song, as a real unit answered IK's editor (USB capture, 2026-11-11) and the user's monitor showed (2026-11-26): song mode
    // 11 04 vv -> 00 11, then the notice 27 00 15 vv; 37 04 00 -> 00 37 04 00 + the song; 36 04 00 + a song -> 00 36 04 (kept, unless
    // window.__songIgnored)
    if (is(0x11, 0x04, 0x00) || is(0x11, 0x04, 0x01)) { window.__settings[21] = d[2]; setTimeout(() => deliver([...HDR, 0x27, 0x00, 0x15, d[2], 0xF7]), 8); return [...HDR, 0x00, 0x11, 0xF7]; }
    if (is(0x37, 0x04, 0x00)) return [...HDR, 0x00, 0x37, 0x04, 0x00, ...window.__song, 0xF7];
    if (d.length >= 4 && d[0] === 0x36 && d[1] === 0x04 && d[2] === 0x00) { if (!window.__songIgnored) window.__song = d.slice(3); return [...HDR, 0x00, 0x36, 0x04, 0xF7]; }
    // storing a pattern, as a real unit answered IK's editor (USB capture, 2026-11-17): 00 28 03 pp 01 after every second 28 03, and
    // 00 28 02 pp 01 after the name; the parts and the name are kept in window.__stored[pp] and become pattern pp when the name comes
    // storing a kit (IK's editor, 2026-11-19): 28 00 kk 00 + the kit data -> 00 28 00 kk 01; 28 01 kk 00 + name -> 00 28 01 kk 01.
    // The kit is kept in window.__storedKits[kk] (the mock's current kit data is not changed); the name becomes kit kk's name.
    if (d.length >= 4 && d[0] === 0x28 && d[1] === 0x00 && d[2] >= 1 && d[2] <= 100 && d[3] === 0x00) { (window.__storedKits = window.__storedKits || {})[d[2]] = d.slice(4); window.__kitBank[d[2]] = d.slice(4); return [...HDR, 0x00, 0x28, 0x00, d[2], 0x01, 0xF7]; }
    if (d.length >= 4 && d[0] === 0x28 && d[1] === 0x01 && d[2] >= 1 && d[2] <= 100 && d[3] === 0x00) { window.__kitNames[d[2]] = String.fromCharCode(...d.slice(4)); return [...HDR, 0x00, 0x28, 0x01, d[2], 0x01, 0xF7]; }
    if (d.length >= 4 && d[0] === 0x28 && d[1] === 0x03 && d[2] >= 1 && d[2] <= 100) {
      const st = (window.__stored = window.__stored || {})[d[2]] = (d[3] & 0x20) ? { parts: {} } : (window.__stored[d[2]] || { parts: {} });
      st.parts[d[3] & 0x1F] = d.slice(4); st.count = (st.count || 0) + 1;
      return st.count % 2 === 0 ? [...HDR, 0x00, 0x28, 0x03, d[2], 0x01, 0xF7] : null;
    }
    if (d.length >= 4 && d[0] === 0x28 && d[1] === 0x02 && d[2] >= 1 && d[2] <= 100) {
      const st = window.__stored && window.__stored[d[2]]; if (!st) return null;
      st.name = String.fromCharCode(...d.slice(4)); window.__patternNames[d[2]] = st.name;
      let m1 = 0, m2 = 0; for (let i = 1; i <= 12; i++) if (st.parts[i] && st.parts[i].some(x => x)) { if (i >= 7) m1 |= 1 << (i - 7); else m2 |= 1 << i; }
      const pt = window.__patterns[d[2]] = { 0: [m1, m2, ...(window.__storeLosesLength ? [0x10, 0x32] : st.parts[0].slice(-2))] }; /* __storeLosesLength: as a real unit (2026-11-24) */ /* part 00 stored as LL SS or m1 m2 LL SS */ for (let i = 1; i <= 12; i++) if (st.parts[i]) pt[i] = [m1, m2, ...st.parts[i]];
      return [...HDR, 0x00, 0x28, 0x02, d[2], 0x01, 0xF7];
    }
    if (d.length === 5 && d[0] === 0x21 && d[1] === 0x20 && d[2] === 0x18 && d[3] * 128 + d[4] >= 30 && d[3] * 128 + d[4] <= 299) { window.__settings[0x18] = d[3] * 128 + d[4]; return [...HDR, 0x00, 0x21, 0xF7]; }
    if (d.length === 4 && d[0] === 0x21 && d[1] === 0x00 && d[3] <= ({ 3: 15, 4: 15, 12: 2 }[d[2]] ?? 1)) { if (d[2] === 12 && window.__syncLag) window.__syncOld = { v: window.__settings[12], reads: window.__syncLag }; window.__settings[d[2]] = d[3]; return [...HDR, 0x00, 0x21, 0xF7]; }
    // __syncLag = n: after a Sync mode write the next n reads of it answer the old value, as a real unit answered once (2026-11-25)
    if (is(0x22, 0x00, 0x0C) && window.__syncOld && window.__syncOld.reads > 0) { window.__syncOld.reads--; return [...HDR, 0x00, 0x22, 0x00, 0x0C, window.__syncOld.v, 0xF7]; }
    if (!window.__unofficial) return null;
    if (d.length === 3 && d[0] === 0x22 && d[1] === 0x00 && (d[2] === 0x03 || d[2] === 0x04)) return [...HDR, 0x00, 0x22, 0x00, d[2], d[2] === 0x03 ? 0x7B : 0x00, 0xF7]; // as a real unit on channels 10/10 answered (not the channels)
    if (window.__unofficial && is(0x22, 0x00, 0x18) && 0x18 in window.__settings) return [...HDR, 0x00, 0x22, 0x20, 0x18, window.__settings[0x18] >> 7, window.__settings[0x18] & 0x7F, 0xF7];
    if (d.length === 3 && d[0] === 0x22 && d[1] === 0x00) return d[2] in window.__settings ? [...HDR, 0x00, 0x22, 0x00, d[2], window.__settings[d[2]], 0xF7] : [...HDR, 0x00, 0x22, 0xF7];
    if (is(0x14)) return [...HDR, 0x00, 0x14, 0x02, 0x00, window.__current.pattern, 0x02, window.__current.kit, 0xF7];
    if (d.length === 5 && d[0] === 0x36 && d[1] === 0x03 && d[2] === 0x10) { // the length and swing of the pattern being edited (CLEAR PATTERN)
      const pt = window.__patterns[window.__current.pattern] = window.__patterns[window.__current.pattern] || {};
      pt[0] = [(pt[0] || [0, 0])[0], (pt[0] || [0, 0])[1], d[3], d[4]];
      window.__patternWrites = (window.__patternWrites || 0) + 1;
      return [...HDR, 0x00, 0x36, 0x03, 0xF7];
    }
    if (d.length >= 4 && d[0] === 0x36 && d[1] === 0x03 && d[2] >= 0x11 && d[2] <= 0x1C) { // changing an instrument of the pattern being edited, as IK's editor does: 00 36 03
      const ii = d[2] - 0x10, pt = window.__patterns[window.__current.pattern] = window.__patterns[window.__current.pattern] || {};
      pt[ii] = [0, 0, ...d.slice(3)];
      if (!pt[0]) pt[0] = [0, 0, 0x10, 0x32];
      let m1 = 0, m2 = 0; // the instrument list: which instruments have steps
      for (let i = 1; i <= 12; i++) if (pt[i] && pt[i].slice(2).some(x => x)) { if (i >= 7) m1 |= 1 << (i - 7); else m2 |= 1 << i; }
      for (const k of Object.keys(pt)) { pt[k][0] = m1; pt[k][1] = m2; }
      window.__patternWrites = (window.__patternWrites || 0) + 1;
      return [...HDR, 0x00, 0x36, 0x03, 0xF7];
    }
    if (d.length === 3 && d[0] === 0x37 && d[1] === 0x03 && d[2] <= 12) { // a part of the selected pattern, as a real unit answered IK's editor
      const pt = window.__patterns[window.__current.pattern] || {}, blocks = [0, 4, 4, 4, 4, 4, 4, 8, 5, 6, 4, 4, 4][d[2]];
      const mask = pt[0] ? pt[0].slice(0, 2) : [0, 0];
      return [...HDR, 0x00, 0x37, 0x03, d[2], ...(pt[d[2]] || (d[2] ? [...mask, ...Array(blocks).fill(0)] : [...mask, 0x10, 0x32])), 0xF7];
    }
    if (is(0x37, 0x00, 0x00)) return [...HDR, 0x00, 0x37, 0x00, 0x00, ...(window.__kitBank[window.__current.kit] || window.__kitData), 0xF7];
    if (d.length === 4 && d[0] === 0x29 && d[1] === 0x01 && d[3] === 0x00 && d[2] >= 1 && d[2] <= 100) return [...HDR, 0x00, 0x29, 0x01, d[2], 0x01, ...nameBytes(window.__kitNames[d[2]]), 0xF7];
    if (d.length === 4 && d[0] === 0x29 && d[1] === 0x02 && d[3] === 0x00 && d[2] >= 1 && d[2] <= 100) return [...HDR, 0x00, 0x29, 0x02, d[2], 0x01, ...nameBytes(window.__patternNames[d[2]]), 0xF7];
    if (d.length === 3 && d[0] === 0x35 && d[1] === 0x00 && d[2] >= 1 && d[2] <= 100) return [...HDR, 0x00, 0x35, 0xF7];
    if (d.length === 2 && d[0] === 0x33 && d[1] >= 1 && d[1] <= 100) return [...HDR, 0x00, 0x33, 0xF7];
    return null;
  };
  const output = { id: 'out1', name: 'UNO Drum', type: 'output', state: 'connected', connection: 'open',
    send(b, ts) {
      sent.push({ data: Array.from(b), ts: ts === undefined ? null : ts, at: performance.now() });
      if ((b[0] & 0xF0) === 0xC0) window.__current.kit = b[1] + 1; // Program Change recalls a kit
      if ((b[0] & 0xF0) === 0xB0 && b[1] === 75 && !window.__ignorePadCc) window.__settings[14] = b[2] >= 64 ? 1 : 0; // CC 75 sets Pad double velocity (setup parameter 0E)
      if ((b[0] & 0xF0) === 0xB0 && b[1] === 77) window.__settings[15] = b[2]; // CC 77 sets the pad note length (0F)
      // CC 70 / 71: the stutter type (10) and amount (11); the unit keeps one amount for types 1-8 and one for 9 and 10 (the user, 2026-11-17)
      if ((b[0] & 0xF0) === 0xB0 && (b[1] === 70 || b[1] === 71)) {
        // as a real unit (2026-11-17): setup parameter 11 (17 here) holds the amount for types 1 to 8, 12 (18) the one for 9 and 10
        if (b[1] === 70) window.__settings[16] = b[2]; else window.__settings[(window.__settings[16] || 0) >= 8 ? 18 : 17] = b[2];
      }
      if ((b[0] & 0xF0) === 0xB0 && b[1] === 76) window.__settings[13] = b[2] < 43 ? 0 : b[2] < 86 ? 1 : 2; // CC 76 sets the metronome (0D), in three zones (an assumption)
      const r = (window.__reply && window.__reply(Array.from(b))) || answer(Array.from(b));
      if (r && r.length) deliver(r); // [] from __reply: no answer
      // selecting a kit (33 kk), as a real unit answered IK's editor (USB captures, 2026-11-11 and 2026-11-12): 00 33, and in the
      // same USB transfer the kit notice 32 kk kk, also for the kit already selected
      if (r && b[0] === 0xF0 && b[6] === 0x33 && b.length === 9) { window.__current.kit = b[7]; deliver([...HDR, 0x32, b[7], b[7], 0xF7]); }
      // selecting a pattern (35 00 pp), as a real unit answered IK's editor (USB capture, 2026-11-12): 00 35 at once, then about
      // 220 ms later the pattern notice 34 00 pp pp, but only if the pattern changed (none for the pattern already selected, 2026-11-11)
      if (r && r[6] === 0x00 && b[0] === 0xF0 && b[6] === 0x35 && b.length === 10 && b[8] !== window.__current.pattern) { // not when it refused (01 35 06 in song mode)
        window.__current.pattern = b[8];
        setTimeout(() => input.onmidimessage && input.onmidimessage({ data: Uint8Array.from([...HDR, 0x34, 0x00, b[8], b[8], 0xF7]), timeStamp: performance.now() }), 220);
        // __pushPattern: then the pattern's parts without being asked, about 20 ms apart, as in this editor's monitor (2026-11-15)
        const pt = window.__pushPattern && window.__patterns[b[8]];
        if (pt) Object.keys(pt).map(Number).sort((x, y) => x - y).forEach((ii, i) => setTimeout(() => window.__fromUnit([...HDR, 0x00, 0x37, 0x03, ii, ...pt[ii], 0xF7]), 233 + 20 * i));
      }
    } };
  const access = { inputs: new Map([[input.id, input]]), outputs: new Map([[output.id, output]]), sysexEnabled: true, onstatechange: null };
  window.__access = access; window.__input = input; window.__output = output; window.__midiRequests = [];
  window.__fire = port => access.onstatechange && access.onstatechange({ port });
  window.__fromUnit = bytes => input.onmidimessage && input.onmidimessage({ data: Uint8Array.from(bytes), timeStamp: performance.now() });
  window.__rejectMidi = false;
  Object.defineProperty(Navigator.prototype, 'requestMIDIAccess', { configurable: true, writable: true, value: async function (opts) {
    window.__midiRequests.push(opts);
    if (window.__rejectMidi) throw new DOMException('Permission denied', 'SecurityError');
    setTimeout(() => { window.__fire(input); window.__fire(output); window.__fire(input); }, 20); // browsers report several port events
    return access;
  } });
})();`;
}
module.exports = { mockSource, CAPTURED_KIT, CAPTURED_CURRENT, CAPTURED_NAMES, CAPTURED_PATTERN_NAMES };
