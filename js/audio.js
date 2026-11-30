/**
 * Snake Ultra — Sound Engine
 * --------------------------
 * Tiny dependency-free WebAudio synth. No audio files, no downloads.
 * Every effect is generated with oscillators + gain envelopes, so the
 * whole game stays a handful of kilobytes and loads instantly.
 *
 * Public API (window.SnakeAudio):
 *   play(name)    — 'eat' | 'golden' | 'powerup' | 'levelup' | 'death'
 *                   | 'click' | 'start' | 'shield'
 *   setMuted(bool) / isMuted()
 */
(function () {
  "use strict";

  var MUTE_KEY = "snake-ultra-muted";

  var ctx = null;        // lazily created AudioContext (needs a user gesture)
  var master = null;     // master gain node
  var muted = false;

  try { muted = localStorage.getItem(MUTE_KEY) === "1"; } catch (e) { muted = false; }

  function ensureCtx() {
    if (ctx) {
      if (ctx.state === "suspended") { ctx.resume(); }
      return true;
    }
    try {
      var AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) { return false; }
      ctx = new AC();
      master = ctx.createGain();
      master.gain.value = 0.5;
      master.connect(ctx.destination);
      return true;
    } catch (e) {
      return false; // audio unavailable — game keeps working silently
    }
  }

  /**
   * Play one note.
   * @param {number} freq   frequency in Hz
   * @param {number} dur    seconds
   * @param {string} type   oscillator type
   * @param {number} vol    0..1 peak volume
   * @param {number} delay  seconds to wait before starting
   * @param {number} slideTo optional end frequency (glide)
   */
  function tone(freq, dur, type, vol, delay, slideTo) {
    if (muted || !ensureCtx()) { return; }
    try {
      var t0 = ctx.currentTime + (delay || 0);
      var osc = ctx.createOscillator();
      var gain = ctx.createGain();
      osc.type = type || "sine";
      osc.frequency.setValueAtTime(freq, t0);
      if (slideTo) { osc.frequency.exponentialRampToValueAtTime(slideTo, t0 + dur); }
      gain.gain.setValueAtTime(0.0001, t0);
      gain.gain.exponentialRampToValueAtTime(vol || 0.12, t0 + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      osc.connect(gain);
      gain.connect(master);
      osc.start(t0);
      osc.stop(t0 + dur + 0.05);
    } catch (e) { /* ignore — audio must never break the game */ }
  }

  var EFFECTS = {
    eat:     function () { tone(520, 0.10, "square", 0.06); tone(780, 0.12, "square", 0.05, 0.06); },
    golden:  function () { tone(660, 0.10, "sine", 0.12); tone(880, 0.10, "sine", 0.12, 0.07); tone(1320, 0.18, "sine", 0.12, 0.14); },
    powerup: function () { tone(440, 0.09, "triangle", 0.12); tone(660, 0.09, "triangle", 0.12, 0.07); tone(990, 0.16, "triangle", 0.12, 0.14); },
    levelup: function () { tone(523, 0.10, "triangle", 0.12); tone(659, 0.10, "triangle", 0.12, 0.08); tone(784, 0.10, "triangle", 0.12, 0.16); tone(1046, 0.22, "triangle", 0.12, 0.24); },
    death:   function () { tone(220, 0.45, "sawtooth", 0.10, 0, 55); tone(110, 0.5, "square", 0.06, 0.05, 40); },
    shield:  function () { tone(300, 0.25, "sine", 0.12, 0, 900); tone(180, 0.2, "sine", 0.08, 0.05, 320); },
    click:   function () { tone(900, 0.05, "sine", 0.07); },
    start:   function () { tone(392, 0.09, "triangle", 0.10); tone(523, 0.09, "triangle", 0.10, 0.08); tone(659, 0.14, "triangle", 0.10, 0.16); }
  };

  window.SnakeAudio = {
    play: function (name) {
      var fn = EFFECTS[name];
      if (fn) { fn(); }
    },
    setMuted: function (m) {
      muted = !!m;
      try { localStorage.setItem(MUTE_KEY, muted ? "1" : "0"); } catch (e) {}
    },
    isMuted: function () { return muted; },
    unlock: function () { ensureCtx(); } // call from a user gesture
  };
})();
