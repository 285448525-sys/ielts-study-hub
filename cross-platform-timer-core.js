/**
 * cross-platform-timer-core.js
 * Cross-platform loss-proof timer core (works in browsers / Node)
 *
 * Design points (see cross-platform-timer-design.md):
 *  1. Timing basis = monotonic clock (performance.now / hrtime.bigint), completely isolated from wall-clock.
 *  2. Elapsed = current monotonic − start monotonic − accumulated pause time, all integer-nanosecond subtraction, never summed tick by tick.
 *  3. State lives on globalThis to avoid loss on soft navigation/re-entry.
 *  4. Dual-anchor persistence (mono + wall), recoverable after process/device restart; when monotonic resets, degrade to wall without losing elapsed time.
 *  5. SyncClient multi-device sync: only transmit events + wall anchor, never elapsed time.
 */

'use strict';

/* ───────────────────────────────────────────────────────────
 * 1. Monotonic clock wrapper (integer nanoseconds)
 * ─────────────────────────────────────────────────────────── */
function monoNowNs() {
  if (typeof performance !== 'undefined' && typeof performance.now === 'function') {
    // Browser: performance.now() returns floating-point milliseconds, converted to integer nanoseconds
    return BigInt(Math.round(performance.now() * 1e6));
  }
  if (typeof process !== 'undefined' && typeof process.hrtime === 'object' && process.hrtime.bigint) {
    // Node: native BigInt nanoseconds
    return process.hrtime.bigint();
  }
  // Extreme fallback: use wall-clock (affected by time changes, last resort only)
  return BigInt(Date.now()) * 1000000n;
}

const wallNowMs = () => Date.now();

// Monotonic rollback clamp: on the rare platforms where hrtime abnormally goes backwards, do not update lastMono
let _lastMono = monoNowNs();
function safeMonoNowNs() {
  const m = monoNowNs();
  if (m < _lastMono) return _lastMono; // Clamp to avoid negative elapsed
  _lastMono = m;
  return m;
}

/* ───────────────────────────────────────────────────────────
 * 2. Active timer state (facts only; elapsed computed on demand)
 * ─────────────────────────────────────────────────────────── */
function newTimerId() {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
  return 't_' + Math.random().toString(36).slice(2) + Date.now().toString(36);
}
function deviceId() {
  // Simplification: a real project uses a stable device fingerprint
  return (typeof globalThis !== 'undefined' && globalThis.__deviceId) ||
    (globalThis.__deviceId = newTimerId());
}

/**
 * @typedef {Object} ActiveTimer
 * @property {string}   timerId
 * @property {string}   ownerDevice
 * @property {string}   moduleId
 * @property {bigint}   startMonoNs      // local monotonic start (integer nanoseconds)
 * @property {number}   startWallMs      // wall-clock anchor (display only)
 * @property {boolean}  paused
 * @property {bigint|null} pauseStartMonoNs
 * @property {bigint}   pauseAccumNs     // cumulative paused time (integer nanoseconds)
 * @property {number|null} targetSec
 * @property {number}   updatedAtWallMs
 * @property {number}   wallAtWrite      // wall-clock time at persist
 * @property {bigint}   monoAtWrite      // monotonic value at persist (for dual-anchor recovery)
 */

/* ───────────────────────────────────────────────────────────
 * 3. Timer core
 * ─────────────────────────────────────────────────────────── */
class TimerCore {
  constructor(opts = {}) {
    this.storageKey = opts.storageKey || 'xpt_active_timer';
    this.onChange = opts.onChange || (() => {});
    this.sync = opts.sync || null; // SyncClient instance (optional)
    this._tickHandle = null;
    this._tickMs = opts.tickMs || 250;

    // Global handle: survives soft navigation and re-entry
    globalThis.__activeTimer = globalThis.__activeTimer || null;
  }

  get active() { return globalThis.__activeTimer; }
  set active(v) { globalThis.__activeTimer = v; }

  /** Elapsed nanoseconds (single source of truth: subtraction, never accumulation) */
  elapsedNs(t = this.active) {
    if (!t) return 0n;
    const end = t.paused ? (t.pauseStartMonoNs || safeMonoNowNs()) : safeMonoNowNs();
    return end - t.startMonoNs - t.pauseAccumNs;
  }

  elapsedMs(t = this.active) { return Number(this.elapsedNs(t) / 1000000n); }

  isRunning() { return !!this.active && !this.active.paused; }

  /** Start the timer */
  start(moduleId, targetSec = null) {
    if (this.active && !this.active.paused) {
      // Already running: reject a double start (multi-device conflicts are resolved by the sync layer)
      return { ok: false, reason: 'already-running', active: this.active };
    }
    const mono = safeMonoNowNs();
    const wall = wallNowMs();
    /** @type {ActiveTimer} */
    const t = {
      timerId: newTimerId(),
      ownerDevice: deviceId(),
      moduleId,
      startMonoNs: mono,
      startWallMs: wall,
      paused: false,
      pauseStartMonoNs: null,
      pauseAccumNs: 0n,
      targetSec,
      updatedAtWallMs: wall,
      wallAtWrite: wall,
      monoAtWrite: mono,
    };
    this.active = t;
    this.persistLocal();
    if (this.sync) this.sync.publishStart(t);
    this._startTick();
    this.onChange({ type: 'start', timer: t, elapsedMs: this.elapsedMs() });
    return { ok: true, active: t };
  }

  pause() {
    const t = this.active;
    if (!t || t.paused) return { ok: false };
    const mono = safeMonoNowNs();
    t.pauseStartMonoNs = mono;
    t.paused = true;
    t.updatedAtWallMs = wallNowMs();
    this.persistLocal();
    if (this.sync) this.sync.publishPause(t);
    this.onChange({ type: 'pause', timer: t, elapsedMs: this.elapsedMs() });
    return { ok: true };
  }

  resume() {
    const t = this.active;
    if (!t || !t.paused) return { ok: false };
    const mono = safeMonoNowNs();
    if (t.pauseStartMonoNs != null) {
      t.pauseAccumNs += mono - t.pauseStartMonoNs; // Settle once; tick never accumulates
    }
    t.pauseStartMonoNs = null;
    t.paused = false;
    t.updatedAtWallMs = wallNowMs();
    this.persistLocal();
    if (this.sync) this.sync.publishResume(t);
    this.onChange({ type: 'resume', timer: t, elapsedMs: this.elapsedMs() });
    return { ok: true };
  }

  stop() {
    const t = this.active;
    if (!t) return { ok: false };
    this.active = null;
    this.clearLocal();
    this._stopTick();
    if (this.sync) this.sync.publishStop(t);
    this.onChange({ type: 'stop', timer: t, elapsedMs: this.elapsedMs(t) });
    return { ok: true };
  }

  /** Restore from an external mirror (multi-device: device B receives device A's state) */
  applyRemote(timerLike) {
    // wall anchor comes from remote; locally we derive the display from Date.now()
    const t = {
      ...timerLike,
      startMonoNs: 0n,            // remote mono is not comparable, so it is never used for local computation
      pauseStartMonoNs: timerLike.paused ? null : null,
      pauseAccumNs: BigInt(timerLike.pauseAccumNs || 0),
      // local display derived from wall:
      _remoteStartWallMs: timerLike.startWallMs,
      _remotePauseAccumMs: Number(BigInt(timerLike.pauseAccumNs || 0) / 1000000n),
    };
    this.active = t;
    this.onChange({ type: 'remote', timer: t, elapsedMs: this.remoteElapsedMs(t) });
  }

  /** Local approximation of a remote timer (consistent to the second) */
  remoteElapsedMs(t) {
    if (!t || !t._remoteStartWallMs) return 0;
    const now = wallNowMs();
    const end = t.paused ? (t._remotePauseStartWallMs || now) : now;
    return Math.max(0, end - t._remoteStartWallMs - (t._remotePauseAccumMs || 0));
  }

  /* ── Local persistence (dual anchor) ── */
  persistLocal() {
    const t = this.active;
    if (!t) return;
    try {
      const mono = safeMonoNowNs();
      t.wallAtWrite = wallNowMs();
      t.monoAtWrite = mono;
      const payload = {
        timerId: t.timerId,
        ownerDevice: t.ownerDevice,
        moduleId: t.moduleId,
        startMonoNs: t.startMonoNs.toString(),
        startWallMs: t.startWallMs,
        paused: t.paused,
        pauseStartMonoNs: t.pauseStartMonoNs == null ? null : t.pauseStartMonoNs.toString(),
        pauseAccumNs: t.pauseAccumNs.toString(),
        targetSec: t.targetSec,
        updatedAtWallMs: t.updatedAtWallMs,
        wallAtWrite: t.wallAtWrite,
        monoAtWrite: t.monoAtWrite.toString(),
      };
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(this.storageKey, JSON.stringify(payload));
      }
    } catch (e) {
      // Private mode / quota error: only cross-restart recovery is lost; this session is unaffected
      console.warn('[TimerCore] persist failed:', e.message);
    }
  }

  clearLocal() {
    try {
      if (typeof localStorage !== 'undefined') localStorage.removeItem(this.storageKey);
    } catch (e) { /* ignore */ }
  }

  /**
   * Dual-anchor recovery: call after a process/device restart.
   * The monotonic clock resets to zero, so cross-check (wallNow - wallAtWrite) against (monoNow - monoAtWrite).
   */
  recoverLocal() {
    let raw;
    try {
      if (typeof localStorage === 'undefined') return null;
      raw = localStorage.getItem(this.storageKey);
    } catch (e) { return null; }
    if (!raw) return null;
    let p;
    try { p = JSON.parse(raw); } catch (e) { return null; }

    const monoNow = safeMonoNowNs();
    const monoAtWrite = BigInt(p.monoAtWrite || '0');
    const wallAtWrite = p.wallAtWrite || 0;
    const wallNow = wallNowMs();

    // Monotonic clock was not reset (same process / quick restart): derive directly from mono
    if (monoNow >= monoAtWrite) {
      const drift = monoNow - monoAtWrite; // monotonic elapsed since the write
      const t = {
        timerId: p.timerId,
        ownerDevice: p.ownerDevice,
        moduleId: p.moduleId,
        startMonoNs: BigInt(p.startMonoNs) + drift, // derive the real start point
        startWallMs: p.startWallMs,
        paused: p.paused,
        pauseStartMonoNs: p.pauseStartMonoNs == null ? null : BigInt(p.pauseStartMonoNs) + (p.paused ? drift : 0n),
        pauseAccumNs: BigInt(p.pauseAccumNs),
        targetSec: p.targetSec,
        updatedAtWallMs: p.updatedAtWallMs,
        wallAtWrite,
        monoAtWrite,
      };
      this.active = t;
      this._startTick();
      this.onChange({ type: 'recover', timer: t, elapsedMs: this.elapsedMs() });
      return t;
    }

    // Monotonic clock reset to zero (device restart): degrade to the wall anchor, accept NTP error rather than lose the timer
    const wallDrift = Math.max(0, wallNow - wallAtWrite);
    const t = {
      timerId: p.timerId,
      ownerDevice: p.ownerDevice,
      moduleId: p.moduleId,
      startMonoNs: monoNow - BigInt(Math.round(wallDrift * 1e6)), // estimate the mono start point from wall
      startWallMs: p.startWallMs,
      paused: p.paused,
      pauseStartMonoNs: p.pauseStartMonoNs == null ? null : monoNow,
      pauseAccumNs: BigInt(p.pauseAccumNs),
      targetSec: p.targetSec,
      updatedAtWallMs: p.updatedAtWallMs,
      wallAtWrite,
      monoAtWrite,
    };
    this.active = t;
    this._startTick();
    this.onChange({ type: 'recover-wall-fallback', timer: t, elapsedMs: this.elapsedMs() });
    return t;
  }

  /* ── Tick engine: render by subtraction only, never accumulate ── */
  _startTick() {
    if (this._tickHandle) return;
    this._tickHandle = setInterval(() => {
      if (!this.active) { this._stopTick(); return; }
      this.onChange({ type: 'tick', timer: this.active, elapsedMs: this.elapsedMs() });
      // If sync is bound, periodic heartbeat (does not block local timing)
      if (this.sync && this.sync.heartbeat) this.sync.heartbeat(this.active);
    }, this._tickMs);
    // keep setInterval from preventing process exit under Node
    if (this._tickHandle && typeof this._tickHandle.unref === 'function') this._tickHandle.unref();
  }
  _stopTick() {
    if (this._tickHandle) { clearInterval(this._tickHandle); this._tickHandle = null; }
  }

  /** Format: days/hours/minutes/seconds */
  static format(ms) {
    const s = Math.floor(ms / 1000);
    const d = Math.floor(s / 86400);
    const h = Math.floor((s % 86400) / 3600);
    const m = Math.floor((s % 3600) / 60);
    const sec = s % 60;
    const pad = (n) => String(n).padStart(2, '0');
    if (d > 0) return `${d}d ${pad(h)}:${pad(m)}:${pad(sec)}`;
    return `${pad(h)}:${pad(m)}:${pad(sec)}`;
  }
}

/* ───────────────────────────────────────────────────────────
 * 4. Multi-device sync client (stub: wire up WebSocket / REST)
 * ─────────────────────────────────────────────────────────── */
class SyncClient {
  /**
   * @param {Object} opts
   *   opts.send(event)  // send an event to the server
   *   opts.onRemote(cb) // register a callback that receives remote events
   *   opts.heartbeatMs  // heartbeat interval
   */
  constructor(opts = {}) {
    this.send = opts.send || (() => {});
    this.heartbeatMs = opts.heartbeatMs || 5000;
    this._lastBeat = 0;
    this._handlers = { start: [], stop: [], pause: [], resume: [], tick: [] };
    if (opts.onRemote) opts.onRemote((evt) => this._dispatch(evt));
  }
  on(type, cb) { (this._handlers[type] || (this._handlers[type] = [])).push(cb); }
  _dispatch(evt) { (this._handlers[evt.type] || []).forEach((h) => h(evt)); }

  publishStart(t) { this.send({ type: 'start', timer: this._serialize(t) }); }
  publishStop(t)  { this.send({ type: 'stop',  timerId: t.timerId }); }
  publishPause(t) { this.send({ type: 'pause', timer: this._serialize(t) }); }
  publishResume(t){ this.send({ type: 'resume',timer: this._serialize(t) }); }

  // Heartbeat: throttled to heartbeatMs
  heartbeat(t) {
    const now = Date.now();
    if (now - this._lastBeat < this.heartbeatMs) return;
    this._lastBeat = now;
    this.send({ type: 'heartbeat', timer: this._serialize(t) });
  }

  // Serialization: BigInt -> string; do not send local mono (not comparable across devices), send the wall anchor
  _serialize(t) {
    return {
      timerId: t.timerId,
      ownerDevice: t.ownerDevice,
      moduleId: t.moduleId,
      startWallMs: t.startWallMs,
      paused: t.paused,
      pauseAccumNs: (t.pauseAccumNs || 0n).toString(),
      targetSec: t.targetSec,
      updatedAtWallMs: Date.now(),
    };
  }
}

/* ───────────────────────────────────────────────────────────
 * 5. Exports
 * ─────────────────────────────────────────────────────────── */
if (typeof module !== 'undefined' && module.exports) {
  module.exports = { TimerCore, SyncClient, monoNowNs, safeMonoNowNs };
} else {
  globalThis.TimerCore = TimerCore;
  globalThis.SyncClient = SyncClient;
}

/* ───────────────────────────────────────────────────────────
 * 6. Self-test (node cross-platform-timer-core.js)
 * ─────────────────────────────────────────────────────────── */
if (typeof require !== 'undefined' && require.main === module) {
  const core = new TimerCore({ tickMs: 100 });
  console.log('start →', core.start('listening').ok);
  setTimeout(() => {
    console.log('elapsed after 300ms ≈', core.elapsedMs(), 'ms (应≈300)');
    core.pause();
    const before = core.elapsedMs();
    setTimeout(() => {
      console.log('paused 200ms, elapsed unchanged?', core.elapsedMs() === before);
      core.resume();
      setTimeout(() => {
        console.log('after resume +100ms elapsed ≈', core.elapsedMs(), 'ms (应≈400)');
        console.log('format:', TimerCore.format(core.elapsedMs()));
        core.stop();
        console.log('after stop active =', core.active);
        console.log('SELF-CHECK DONE');
      }, 120);
    }, 220);
  }, 320);
}
