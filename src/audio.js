// Background music: the original soundtrack of the reference Bilibili cut (BV11tCRz9EF2), trimmed to 0–105 s,
// loudness-normalised and looped gaplessly through Web Audio. No synthesis here any more — only playback + unlock logic.
const BGM_URL = './assets/bgm.mp3';
const FADE_IN = 1.8;       // seconds
const FADE_OUT = 0.25;

export class MusicEngine {
  constructor(button) {
    this.button = button;
    this.enabled = (() => { try { return localStorage.getItem('howl-music') !== '0'; } catch (e) { return true; } })();
    this.volume = 0.62;
    this.ctx = null; this.master = null; this.buffer = null; this.source = null;
    this.running = false; this.unlocked = false; this.waiting = false; this.loaded = false; this.failed = false;
    this.startedAt = 0; this.duration = 0; this._unlockAt = 0;
    this._onFirst = this._onFirst.bind(this);
    this._bindUI();
    this._setUI();
    this._initCtx();
    this._load();
  }

  // ---------- UI ----------
  _setUI() {
    const b = this.button; if (!b) return;
    b.classList.toggle('on', this.running && this.enabled);
    b.classList.toggle('waiting', this.waiting && this.enabled);
    const lbl = b.querySelector('.lbl');
    if (lbl) lbl.textContent = this.enabled ? '音乐' : '静音';
    b.title = this.failed ? '音乐加载失败' : this.enabled ? (this.waiting ? '点击开始播放音乐' : '关闭原版音乐 (M)') : '开启原版音乐 (M)';
  }
  _bindUI() {
    if (this.button) {
      this.button.addEventListener('click', (e) => {
        e.stopPropagation();
        if (this.waiting) { this.unlock(); return; } // first tap starts the music instead of muting it
        // the pointerdown of this very tap may have just unlocked & started playback — do not mute in the same tap
        if (performance.now() - this._unlockAt < 600) return;
        this.setEnabled(!this.enabled);
      });
    }
    const evs = ['pointerdown', 'pointerup', 'touchend', 'click', 'wheel', 'keydown'];
    for (const ev of evs) window.addEventListener(ev, this._onFirst, { passive: true, capture: true });
    document.addEventListener('WeixinJSBridgeReady', () => this.unlock(), false);
    try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch (e) { /* ignore */ }
  }
  _onFirst() {
    if (!this.enabled) return;
    if (this.waiting || (!this.running && !this.unlocked)) this.unlock();
  }

  // ---------- Web Audio graph ----------
  _initCtx() {
    if (this.ctx) return;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) { this.failed = true; return; }
    try {
      this.ctx = new AC();
      const comp = this.ctx.createDynamicsCompressor();
      comp.threshold.value = -10; comp.knee.value = 14; comp.ratio.value = 2.2; comp.attack.value = 0.01; comp.release.value = 0.25;
      this.master = this.ctx.createGain(); this.master.gain.value = 0.0001;
      this.master.connect(comp); comp.connect(this.ctx.destination);
    } catch (e) { console.warn('audio init failed', e); this.ctx = null; this.failed = true; }
  }

  async _load() {
    if (!this.ctx) return;
    try {
      let ab;
      if (window.__BGM_BASE64__) {
        const bin = atob(window.__BGM_BASE64__); const u8 = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
        window.__BGM_BASE64__ = null;
        ab = u8.buffer;
      } else {
        const res = await fetch(BGM_URL);
        if (!res.ok) throw new Error('HTTP ' + res.status);
        ab = await res.arrayBuffer();
      }
      const buf = await new Promise((resolve, reject) => this.ctx.decodeAudioData(ab, resolve, reject));
      this.buffer = buf; this.duration = buf.duration; this.loaded = true; this.failed = false;
      this._afterLoad();
    } catch (e) {
      console.warn('bgm load failed', e);
      this.failed = true; this.waiting = false; this._setUI();
    }
  }

  _afterLoad() {
    if (!this.enabled) { this.waiting = false; this._setUI(); return; }
    if (this.ctx.state === 'running') { this.unlocked = true; this._begin(); return; }
    this.waiting = true; this._setUI();
    // some browsers / embedded webviews allow playback without a gesture
    try { this.ctx.resume().then(() => { if (this.ctx.state === 'running' && !this.unlocked) this.unlock(); }).catch(() => {}); } catch (e) { /* ignore */ }
  }

  unlock() {
    if (!this.enabled) return;
    this._initCtx(); if (!this.ctx) return;
    this._unlockAt = performance.now();
    this.unlocked = true;
    const go = () => {
      if (this.ctx && this.ctx.state === 'running') {
        if (this.enabled) {
          if (this.loaded) { this.waiting = false; this._begin(); }
          else { this.waiting = true; this._setUI(); }
        }
      }
    };
    try {
      const p = this.ctx.resume();
      if (p && p.then) p.then(go).catch(() => {});
      else setTimeout(go, 50);
    } catch (e) { /* ignore */ }
  }

  _begin() {
    if (this.running || !this.ctx || !this.buffer) { this._setUI(); return; }
    const ctx = this.ctx, t0 = ctx.currentTime + 0.08;
    const src = ctx.createBufferSource();
    src.buffer = this.buffer; src.loop = true; src.loopStart = 0; src.loopEnd = this.buffer.duration;
    src.connect(this.master);
    this.master.gain.cancelScheduledValues(t0);
    this.master.gain.setValueAtTime(0.0001, t0);
    this.master.gain.exponentialRampToValueAtTime(this.volume, t0 + FADE_IN);
    src.start(t0);
    this.source = src; this.startedAt = t0;
    this.running = true; this.waiting = false;
    this._setUI();
  }

  _stop() {
    this.waiting = false; this.running = false;
    const ctx = this.ctx;
    if (ctx && this.master) {
      const now = ctx.currentTime;
      try {
        this.master.gain.cancelScheduledValues(now);
        this.master.gain.setValueAtTime(Math.max(0.0001, this.master.gain.value), now);
        this.master.gain.exponentialRampToValueAtTime(0.0001, now + FADE_OUT);
      } catch (e) { /* ignore */ }
      const src = this.source; this.source = null;
      setTimeout(() => {
        if (src) { try { src.stop(); } catch (e) { /* already stopped */ } }
        if (!this.enabled && this.ctx && !this.running) { try { this.ctx.suspend().catch(() => {}); } catch (e) { /* ignore */ } }
      }, 330);
    }
    this._setUI();
  }

  setEnabled(on) {
    this.enabled = on;
    try { localStorage.setItem('howl-music', on ? '1' : '0'); } catch (e) { /* ignore */ }
    if (!on) { this._stop(); return; }
    this._initCtx(); if (!this.ctx) return;
    if (this.loaded && this.ctx.state === 'running') { this.waiting = false; this._begin(); return; }
    // enabling with M / button is a user gesture: ask the context to resume right away
    this.unlocked = true;
    try {
      const p = this.ctx.resume();
      const go = () => {
        if (this.ctx && this.ctx.state === 'running' && this.enabled) {
          if (this.loaded) { this.waiting = false; this._begin(); }
          else { this.waiting = false; this._setUI(); }
        }
      };
      if (p && p.then) p.then(go).catch(() => {}); else setTimeout(go, 50);
    } catch (e) { /* ignore */ }
    this.waiting = true; this.running = false; this._setUI();
  }

  toggle() {
    if (this.waiting) { this.unlock(); return; }
    this.setEnabled(!this.enabled);
  }

  /** current playback position inside the loop, in seconds (for debugging / tests) */
  get position() {
    if (!this.running || !this.ctx || !this.buffer) return 0;
    return (this.ctx.currentTime - this.startedAt) % this.buffer.duration;
  }
}
