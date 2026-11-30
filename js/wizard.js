/*
 * Pattern wizard: starter patterns in a chosen style (the user's idea, 2026-11-26). The styles are written here from common drumming
 * knowledge (the backbeat, four-on-the-floor, the bossa clave, the shuffle, the one-drop ...), not taken from any book or product.
 *
 * A style is a template of likelihoods per instrument and step, one character a step:
 *   X  always, accented (velocity 127)     x  always (100)     o  often (60 %, 100)     .  sometimes (20 %, 90)
 *   g  ghost: sometimes (40 %), quiet (56)  -  never
 * Each roll of the dice realises the template again, so the groove stays recognisable while the optional notes change. Spaces in a
 * template are only for reading. Percussion layers are Euclidean rhythms (k hits spread as evenly as possible over n steps,
 * Toussaint 2005), tiled over the bar. Fills are made by rule over the last quarter or half of a bar.
 *
 * Works in the browser (window.UnoWizard) and in Node (require('./wizard.js')). Pure: no MIDI, no page.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.UnoWizard = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  // the UNO Drum's instruments by the numbers its pattern data uses (protocol.js ELEMENTS order)
  const INST = { tom1: 1, tom2: 2, rim: 3, cowbell: 4, ride: 5, cymbal: 6, kick1: 7, kick2: 8, snare: 9, chh: 10, ohh: 11, clap: 12 };
  const CHANCE = { X: 1, x: 1, o: 0.6, '.': 0.2, g: 0.4, '-': 0 };
  const VELOCITY = { X: 127, x: 100, o: 100, '.': 90, g: 56 };
  const DENSITY = { sparse: 0.5, normal: 1, busy: 1.7 };
  const VARIATION = { none: 0, little: 0.25, lot: 0.6 };
  // Division (CC 12 index, as the editor's Division buttons): 2 = 16th notes, 4 steps a beat; 0 = 8th-note triplets, 3 steps a beat
  const DIVISION = { sixteenth: 2, eighthTriplet: 0 };

  const STYLES = [
    { id: 'rock', name: 'Rock', steps: 16, division: 'sixteenth', swing: 50, bpm: '100–140', about: 'backbeat on 2 and 4, kick on 1 and 3',
      lanes: { chh: 'x.x. x.x. x.x. x.x.', ohh: '---- ---- ---- --.-', snare: '---- X--g ---- X--g', kick1: 'X-.- --o- x-o- --.-' },
      perc: [{ inst: 'cowbell', k: 4, n: 16, rot: 0 }, { inst: 'ride', k: 8, n: 16, rot: 0 }], fills: ['snare', 'toms', 'unison', 'paradiddle', 'linear', 'stop'] },
    { id: 'pop', name: 'Pop', steps: 16, division: 'sixteenth', swing: 50, bpm: '90–125', about: 'steady eighths, snare and clap on 2 and 4',
      lanes: { chh: 'x-x- x-x- x-x- x-x-', ohh: '---- ---- ---- --o-', snare: '---- X--- ---- X---', clap: '---- .--- ---- .---', kick1: 'X--- ---o x-.- --.-' },
      perc: [{ inst: 'rim', k: 3, n: 8, rot: 0 }, { inst: 'cowbell', k: 4, n: 16, rot: 2 }], fills: ['snare', 'toms', 'paradiddle', 'build'] },
    { id: 'funk', name: 'Funk', steps: 16, division: 'sixteenth', swing: 54, bpm: '95–115', about: 'sixteenth hats, syncopated kick, ghost notes',
      lanes: { chh: 'Xoxo Xoxo Xoxo Xoxo', ohh: '---- ---. ---- ---.', snare: '--g- X-g- -g-g X-g-', kick1: 'X-o- --o- .-x- -o--' },
      perc: [{ inst: 'cowbell', k: 5, n: 16, rot: 0 }, { inst: 'rim', k: 3, n: 8, rot: 2 }], fills: ['snare', 'toms', 'unison', 'linear', 'stop'] },
    { id: 'disco', name: 'Disco', steps: 16, division: 'sixteenth', swing: 50, bpm: '110–125', about: 'four-on-the-floor, open hat on the off-beats',
      lanes: { chh: 'x-.- x-.- x-.- x-.-', ohh: '--x- --x- --x- --x-', snare: '---- X--- ---- X---', clap: '---- o--- ---- o---', kick1: 'X--- x--- x--- x---' },
      perc: [{ inst: 'cowbell', k: 4, n: 16, rot: 2 }, { inst: 'rim', k: 5, n: 16, rot: 3 }], fills: ['snare', 'toms', 'build'] },
    { id: 'house', name: 'House', steps: 16, division: 'sixteenth', swing: 50, bpm: '120–128', about: 'four-on-the-floor, clap on 2 and 4, open hat off-beats',
      lanes: { chh: '-.-. -.-. -.-. -.-.', ohh: '--x- --x- --x- --x-', clap: '---- X--- ---- X---', snare: '---- ---- ---- ---g', kick1: 'X--- x--- x--- x---' },
      perc: [{ inst: 'rim', k: 3, n: 8, rot: 1 }, { inst: 'cowbell', k: 5, n: 16, rot: 3 }], fills: ['snare', 'unison', 'build'], fillVoice: 'clap' },
    // the user's style (2026-11-26): a 2-beat (8-step) loop, written twice to make the 16-step bar the other styles have
    { id: 'techno', name: 'Techno', steps: 16, division: 'sixteenth', swing: 50, bpm: '130–160', about: 'boom cha boom cha beat',
      lanes: { chh: '-.X- -.X- -.X- -.X-', ohh: 'g--g g--g g--g g--g', clap: '---- o--- ---- o---', kick1: 'X--- X--- X--- X---', kick2: '--x- --x- --x- --x-' },
      perc: [{ inst: 'tom1', k: 3, n: 16, rot: 0 }, { inst: 'tom2', k: 5, n: 16, rot: 3 }], fills: ['snare', 'unison', 'build'], fillVoice: 'clap' },
    { id: 'onedrop', name: 'Reggae (one drop)', steps: 16, division: 'sixteenth', swing: 58, bpm: '70–90', about: 'kick and cross-stick together on beat 3, nothing on 1',
      lanes: { chh: 'x-x- x-x- x-x- x-x-', ohh: '---- --.- ---- --.-', rim: '---- ---- X--- ----', snare: '---- ---- ---- ---g', kick1: '---- ---- X--- ----' },
      perc: [{ inst: 'cowbell', k: 2, n: 16, rot: 4 }], fills: ['snare', 'toms', 'stop'] },
    { id: 'bossa', name: 'Bossa nova', steps: 16, division: 'sixteenth', swing: 50, bpm: '120–140', about: 'the bossa clave on the cross-stick, a steady kick',
      lanes: { chh: 'x.x. x.x. x.x. x.x.', rim: 'x--x --x- --x- -x--', kick1: 'X--x X--x X--x X--x' },
      perc: [{ inst: 'cowbell', k: 5, n: 16, rot: 0 }, { inst: 'ride', k: 8, n: 16, rot: 0 }], fills: ['toms', 'snare', 'linear'] },
    { id: 'shuffle', name: 'Shuffle', steps: 12, division: 'eighthTriplet', swing: 50, bpm: '90–130', about: 'triplet feel: the first and last of each three',
      lanes: { chh: 'X-x X-x X-x X-x', snare: '--- X-g --- X-g', kick1: 'X-. --. X-. --.' },
      perc: [{ inst: 'ride', k: 4, n: 12, rot: 0 }], fills: ['snare', 'toms', 'paradiddle', 'stop'] },
    { id: 'blues', name: 'Blues (12/8)', steps: 12, division: 'eighthTriplet', swing: 50, bpm: '60–80', about: 'slow 12/8: every eighth on the hat, backbeat on 2 and 4',
      lanes: { chh: 'Xxx Xxx Xxx Xxx', snare: '--- X-- --- X-g', kick1: 'X-. --. X-. -.-' },
      perc: [{ inst: 'ride', k: 4, n: 12, rot: 0 }], fills: ['snare', 'toms', 'linear', 'stop'] },
    { id: 'waltz', name: 'Waltz (3/4)', steps: 12, division: 'sixteenth', swing: 50, bpm: '90–180', about: 'three beats: kick on 1, snare on 2 and 3',
      lanes: { chh: 'x-.- x-.- x-.-', snare: '---- x--- x---', kick1: 'X--- ---- --.-' },
      perc: [{ inst: 'rim', k: 3, n: 12, rot: 2 }], fills: ['snare', 'paradiddle'] },
  ];
  for (const s of STYLES) for (const [lane, t] of Object.entries(s.lanes)) {
    s.lanes[lane] = t.replace(/ /g, '');
    if (s.lanes[lane].length !== s.steps) throw new Error(s.id + ' ' + lane + ': ' + s.lanes[lane].length + ' steps, not ' + s.steps);
    if (!INST[lane] || /[^Xxo.g-]/.test(s.lanes[lane])) throw new Error(s.id + ' ' + lane + ': not a template');
  }
  const styleById = id => STYLES.find(s => s.id === id) || null;
  const maxBars = style => Math.floor(64 / style.steps);

  // a small seeded random number generator (mulberry32), so the same seeds give the same pattern (preview = what is loaded)
  function rng(seed) {
    let a = seed >>> 0;
    return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  }
  const newSeed = () => Math.floor(Math.random() * 4294967296);
  /** k hits over n steps, evenly, rotated by rot: E(3, 8) = x--x--x- (the tresillo). An array of booleans. */
  function euclid(k, n, rot = 0) {
    const out = Array.from({ length: n }, (_, i) => (i * k) % n < k);
    return out.map((_, i) => out[((i - rot) % n + n) % n]);
  }
  // one bar of a template: Map(step 1-n -> velocity)
  function realise(t, r, density) {
    const bar = new Map();
    for (let i = 0; i < t.length; i++) { const c = t[i], p = c === 'X' || c === 'x' ? 1 : Math.min(0.95, CHANCE[c] * density); if (p && r() < p) bar.set(i + 1, VELOCITY[c]); }
    return bar;
  }
  // a repeat of a bar: each optional step rolled again with the chance v
  function vary(bar, t, r, density, v) {
    const out = new Map(bar);
    for (let i = 0; i < t.length; i++) {
      const c = t[i]; if (!'o.g'.includes(c) || !(r() < v)) continue;
      out.delete(i + 1); if (r() < Math.min(0.95, CHANCE[c] * density)) out.set(i + 1, VELOCITY[c]);
    }
    return out;
  }
  const FILL_NAMES = { snare: 'snare run', toms: 'toms, high to low', unison: 'kick and snare together', build: 'build-up (8ths, then every step)',
    paradiddle: 'paradiddle around the kit', stop: 'stop (one hit, silence, a kick pick-up)', linear: 'linear (kick, snare and toms, never two at once)' };
  // the steps of the last part of a bar that a fill replaces
  const fillSteps = (steps, len) => { const n = len === 'long' ? steps / 2 : steps / 4; return Array.from({ length: n }, (_, i) => steps - n + 1 + i); };
  // the bar b of a lane, made when the lane has none yet
  const laneBar = (bars, lane, b) => { const list = bars[lane] = bars[lane] || []; return list[b] = list[b] || new Map(); };
  // per: steps a beat (3 for the triplet styles, so the fills group in threes); voice: the instrument of the snare-like fills (the clap
  // in House and Techno)
  function writeFill(bars, b, type, region, r, per = 4, voice = 'snare') {
    for (const lane of Object.keys(bars)) for (const s of region) laneBar(bars, lane, b).delete(s);
    const put = (lane, s, v) => laneBar(bars, lane, b).set(s, v);
    const n = region.length, ramp = i => Math.round(70 + (127 - 70) * (n > 1 ? i / (n - 1) : 1));
    const toms = r() < 0.5 ? ['tom1', 'tom2'] : ['tom2', 'tom1']; // which tom comes first: rolled
    // build-up ("doubling"): every other step, then every step, getting louder, over the kick on the beats (a dance-music riser)
    if (type === 'build') region.forEach((s, i) => {
      if (i < Math.floor(n / 2) ? i % 2 === 0 : true) put(voice, s, Math.round(60 + (127 - 60) * (n > 1 ? i / (n - 1) : 1)));
      if ((s - 1) % per === 0) put('kick1', s, 110);
    });
    // the single paradiddle, RLRR LRLL (in threes: the paradiddle-diddle, RLRRLL): right hand on the snare, left on the toms (one tom a
    // group), the first note of each group accented
    if (type === 'paradiddle') {
      const sticking = per === 3 ? 'RLRRLL' : 'RLRRLRLL', g = per === 3 ? 6 : 4;
      region.forEach((s, i) => { const hand = sticking[i % sticking.length], accent = i % g === 0; put(hand === 'R' ? 'snare' : toms[Math.floor(i / g) % 2], s, accent ? 120 : 85); });
    }
    // stop-time: everything together on the first step of the fill, silence, then a kick pick-up on the last step
    if (type === 'stop') { put('kick1', region[0], 127); put('snare', region[0], 127); put('cymbal', region[0], 127); if (n > 2) put('kick1', region[n - 1], 100); }
    // linear: kick, snare, toms in turn, never two on one step (funk and gospel); in fours it ends on an accented snare
    if (type === 'linear') {
      const seq = ['kick1', 'snare', toms[0], 'kick1', 'snare', toms[1]];
      region.forEach((s, i) => { const last = i === n - 1, lane = last && per !== 3 ? 'snare' : seq[i % seq.length]; put(lane, s, last ? 127 : lane === 'snare' ? 110 : 100); });
    }
    if (type === 'snare') region.forEach((s, i) => { if (i === n - 2 && n > 3 && r() < 0.3) return; put('snare', s, ramp(i)); });
    if (type === 'toms') {
      const order = ['tom1', 'tom2', 'snare'];
      region.forEach((s, i) => put(order[Math.min(2, Math.floor(i * 3 / n))], s, i === n - 1 ? 127 : 100));
      put('kick1', region[n - 1], 110);
    }
    if (type === 'unison') region.forEach((s, i) => { if (i % 2 === 0 || i === n - 1) { put('snare', s, i === n - 1 ? 127 : 110); put('kick1', s, 110); } });
  }
  /**
   * A starter pattern. o: { style (id), bars (1-maxBars), form ('repeat' A A A A | 'ab' A B A B), variation ('none' | 'little' | 'lot'),
   * density ('sparse' | 'normal' | 'busy'), fill ('none' | 'end' (the last bar) | 'every2' (every second bar)), fillLength ('short' |
   * 'long'), crash (a cymbal on step 1 when there are fills: it lands after the fill when the pattern loops), perc (add the style's
   * percussion layer), seeds: { lanes: { lane: seed }, fill, perc } (missing ones are made; give the same to get the same) }.
   * Returns { style, length, swing, division (CC 12 index), steps (a bar), bars, seeds, rows: Map(instrument 1-12 -> Map(step -> velocity)),
   * lanes: the instruments it uses, by name, fillType, percLayer }.
   */
  function generate(o) {
    const st = styleById(o.style); if (!st) throw new Error('Unknown style: ' + o.style);
    const nb = Math.max(1, Math.min(maxBars(st), o.bars | 0 || 1)), steps = st.steps;
    const density = DENSITY[o.density] || 1, variation = VARIATION[o.variation] != null ? VARIATION[o.variation] : 0.25;
    const seeds = { lanes: Object.assign({}, (o.seeds && o.seeds.lanes) || {}), fill: o.seeds && o.seeds.fill != null ? o.seeds.fill : newSeed(), perc: o.seeds && o.seeds.perc != null ? o.seeds.perc : newSeed() };
    const bars = {}; // lane -> [Map per bar]
    for (const [lane, t] of Object.entries(st.lanes)) {
      if (seeds.lanes[lane] == null) seeds.lanes[lane] = newSeed();
      const r = rng(seeds.lanes[lane]), A = realise(t, r, density), B = realise(t, r, density), used = new Set();
      bars[lane] = Array.from({ length: nb }, (_, b) => { const k = o.form === 'ab' && b % 2 ? 'B' : 'A', base = k === 'B' ? B : A; if (!used.has(k)) { used.add(k); return new Map(base); } return vary(base, t, r, density, variation); });
    }
    let percLayer = null;
    if (o.perc && st.perc && st.perc.length) {
      const r = rng(seeds.perc); percLayer = st.perc[Math.floor(r() * st.perc.length)];
      const e = euclid(percLayer.k, percLayer.n, percLayer.rot);
      for (let b = 0; b < nb; b++) { const m = laneBar(bars, percLayer.inst, b); for (let s = 1; s <= steps; s++) if (e[(s - 1) % percLayer.n]) m.set(s, Math.max(m.get(s) || 0, s === 1 ? 110 : 90)); }
    }
    let fillType = null;
    const fillBars = o.fill === 'end' ? [nb - 1] : o.fill === 'every2' ? Array.from({ length: nb }, (_, b) => b).filter(b => b % 2 === 1 || nb === 1) : [];
    if (fillBars.length && st.fills.length) {
      const r = rng(seeds.fill);
      fillType = st.fills[Math.floor(r() * st.fills.length)];
      for (const b of fillBars) writeFill(bars, b, fillType, fillSteps(steps, o.fillLength), r, st.division === 'eighthTriplet' ? 3 : 4, st.fillVoice || 'snare');
      if (o.crash) laneBar(bars, 'cymbal', 0).set(1, 127);
    }
    // the open hi-hat chokes the closed one: never both on a step
    if (bars.ohh && bars.chh) for (let b = 0; b < nb; b++) for (const s of laneBar(bars, 'ohh', b).keys()) laneBar(bars, 'chh', b).delete(s);
    const rows = new Map(Object.values(INST).map(ii => [ii, new Map()]));
    for (const [lane, list] of Object.entries(bars)) list.forEach((m, b) => { if (m) for (const [s, v] of m) rows.get(INST[lane]).set(b * steps + s, v); });
    const lanes = Object.keys(INST).filter(l => rows.get(INST[l]).size || st.lanes[l]);
    return { style: st, length: nb * steps, swing: st.swing, division: DIVISION[st.division], steps, bars: nb, seeds, rows, lanes, fillType, percLayer };
  }

  return { INST, STYLES, DENSITY, VARIATION, DIVISION, FILL_NAMES, styleById, maxBars, euclid, rng, newSeed, generate };
});
