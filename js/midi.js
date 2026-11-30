/*
 * Web MIDI link to the UNO Drum. It sends only what protocol.js builds: the documented messages, and the SysEx requests that
 * are not in the manual but that IK's own editor makes (reading the kit and the names, selecting a kit or a pattern; see there).
 */
(function (root) {
  'use strict';
  const P = root.UnoProtocol;
  const isUno = port => /uno\s*drum/i.test((port && port.name) || '');

  class UnoLink {
    constructor() {
      this.access = null; this.input = null; this.output = null;
      this.inChannel = P.DEFAULT_CHANNEL;   // channel the unit sends on (its MIDI OUT channel)
      this.outChannel = P.DEFAULT_CHANNEL;  // channel the unit listens on (its MIDI IN channel)
      this.onmessage = null;                // (bytes:number[], timeStamp) for every message from the input port
      this.onsent = null;                   // (bytes:number[]) for every message we send (not clock ticks)
      this.onchange = null;                 // port list changed
      this.onclockstop = null;              // the clock stopped by itself (output went away)
      this._waiters = new Set();
      this.clock = { running: false, bpm: 120, timer: null, next: 0 };
      this.blocked = null;                  // why nothing but the firmware version query may be sent (a unit without firmware 1.0.3), or null
    }

    static supported() { return !!(root.navigator && root.navigator.requestMIDIAccess); }

    async init() {
      this.access = await root.navigator.requestMIDIAccess({ sysex: true });
      this.access.onstatechange = e => { if (this.onchange) this.onchange(e); };
      return this;
    }
    ports() { return { inputs: [...this.access.inputs.values()], outputs: [...this.access.outputs.values()] }; }

    /** Choose ports. Explicit ids win; otherwise the first port whose name contains "UNO Drum". */
    select(inputId, outputId) {
      const { inputs, outputs } = this.ports();
      this.output = outputs.find(p => p.id === outputId) || outputs.find(isUno) || null;
      const want = this.output ? (this.output.name || '').replace(/\s*\d+$/, '') : null;
      const input = inputs.find(p => p.id === inputId) || inputs.find(p => isUno(p) && (!want || (p.name || '').startsWith(want))) || inputs.find(isUno) || null;
      if (this.input && this.input !== input) this.input.onmidimessage = null;
      this.input = input;
      if (this.input) {
        this.input.onmidimessage = e => {
          const bytes = Array.from(e.data);
          for (const w of this._waiters) w(bytes);
          if (this.onmessage) this.onmessage(bytes, e.timeStamp);
        };
      }
      return { input: this.input, output: this.output };
    }

    // ---- sending
    send(bytes, timestamp) {
      if (!this.output) throw new Error('No MIDI output selected');
      if (this.blocked && !(bytes[0] === 0xF0 && P.hex(bytes) === P.hex(P.sysex.getVersion()))) throw new Error(this.blocked);
      if (timestamp === undefined) this.output.send(bytes); else this.output.send(bytes, timestamp);
      if (this.onsent && bytes[0] !== 0xF8) this.onsent(bytes);
    }
    cc(cc, value) { this.send(P.msg.cc(this.outChannel, cc, value)); }
    noteOn(note, velocity) { this.send(P.msg.noteOn(this.outChannel, note, velocity)); }
    noteOff(note) { this.send(P.msg.noteOff(this.outChannel, note)); }
    allNotesOff() { this.send(P.msg.allNotesOff(this.outChannel)); }
    /**
     * Documented SysEx settings: Enter Setup Mode first, then the setting itself (manual, chart page 4). Each is acknowledged by a
     * real unit (00 11, then 00 21); the setting is only sent once Enter Setup Mode has been acknowledged.
     */
    async writeSetting(id, on) {
      const s = P.SETTINGS.find(x => x.id === id); // the tempo: 11 01 05, as IK's editor sends it
      try { await this.request(P.sysex.enterSetupMode(s && s.setupMode), P.REPLY.setupMode); } catch (e) { e.settingSent = false; throw e; }
      try { await this.request(P.sysex.setting(id, on), P.REPLY.settingWritten); } catch (e) { e.settingSent = true; throw e; }
    }
    /** Reads one of the four settings (22 00 pp, as IK's editor does). Resolves with the value the unit reports (0 = OFF, 1 = ON). */
    async readSetting(id) {
      const s = P.SETTINGS.find(x => x.id === id);
      return P.parseSetting(await this.request(P.sysex.readSetting(id), P.REPLY.setting(s.code))).value;
    }

    // ---- SysEx request / reply
    /**
     * Send a SysEx request and wait for its reply. `reply` is what the reply starts with after the header: a list of bytes
     * (P.REPLY), or just the command byte (then the reply must start 00 <command>). A reply with status 01 instead of 00 for
     * the same command (the unit sent one in a capture) ends the wait at once, as an error that shows the bytes.
     */
    request(bytes, reply, timeoutMs = 1500) {
      const want = Array.isArray(reply) ? reply : [0x00, reply];
      return new Promise((resolve, reject) => {
        const done = fn => { clearTimeout(t); this._waiters.delete(fn); };
        const fn = data => {
          if (data[0] !== 0xF0 || !P.SYSEX_HEADER.every((b, i) => data[i] === b)) return;
          if (want.every((b, i) => data[6 + i] === b)) { done(fn); resolve(data); }
          else if (data[6] === 0x01 && data[7] === want[1]) { done(fn); reject(new Error('the unit answered ' + P.hex(data))); }
        };
        const t = setTimeout(() => { this._waiters.delete(fn); reject(new Error('No reply from the UNO Drum')); }, timeoutMs);
        this._waiters.add(fn);
        try { this.send(bytes); } catch (e) { done(fn); reject(e); }
      });
    }
    /** Returns { text, raw }: text = ASCII after the 3 reply bytes (shown exactly as received), raw = every byte. */
    async firmwareInfo() {
      const r = await this.request(P.sysex.getVersion(), P.REPLY.version);
      let s = '';
      for (let i = 9; i < r.length && r[i] !== 0x00 && r[i] !== 0xF7; i++) s += String.fromCharCode(r[i]);
      return { text: s.trim(), raw: Uint8Array.from(r) };
    }

    // ---- MIDI clock (the unit follows it when its SYNC setting is EXT or USB). Ticks are scheduled slightly ahead with
    // timestamps so that timer jitter in the page does not reach the unit.
    startClock(bpm, resume) {
      this.stopClock(true);
      const c = this.clock; c.bpm = bpm; c.running = true;
      c.next = performance.now() + 60; c.ticks = 0;
      this.send(resume ? P.msg.continue() : P.msg.start(), c.next);
      c.timer = setInterval(() => this._pumpClock(), 20);
      this._pumpClock();
    }
    continueClock(bpm) { this.startClock(bpm, true); }
    _pumpClock() {
      const c = this.clock, horizon = performance.now() + 120, step = 60000 / (c.bpm * 24);
      try {
        if (!this.output) throw new Error('No MIDI output selected');
        while (c.next < horizon) { this.output.send(P.msg.clock(), c.next); if (this.ontick) this.ontick(c.ticks, c.next); c.ticks++; c.next += step; } // ontick(n, when): tick n (0 = with Start) is due at `when`
      } catch (e) { // the port went away: stop quietly and tell the UI, instead of failing every 20 ms
        this.stopClock(true);
        if (this.onclockstop) this.onclockstop(e);
      }
    }
    setTempo(bpm) { this.clock.bpm = bpm; }
    /** Stop is timestamped just after the last tick that was already scheduled, so no clock follows it. */
    stopClock(quiet) {
      const c = this.clock;
      if (c.timer) clearInterval(c.timer);
      c.timer = null;
      if (c.running && !quiet && this.output) this.send(P.msg.stop(), Math.max(performance.now(), c.next - 60000 / (c.bpm * 24) + 1));
      c.running = false;
    }
  }

  root.UnoLink = UnoLink;
})(typeof self !== 'undefined' ? self : this);
