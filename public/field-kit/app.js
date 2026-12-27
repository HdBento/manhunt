/* ==========================================================================
   MANHUNT — Paris field kit
   Single-page, offline-first game clock, team draw, tag log and POV recorder.
   ========================================================================== */

(() => {
  'use strict';

  const KEY = 'manhunt-kit-v1';
  const TZ = 'Europe/Paris';

  const CHECKLIST = [
    'Boundaries agreed: no roads, metro tracks, building sites, catacombs or private property',
    'Safety buddy has your live location and your end time',
    'Phone charged, power bank packed, battery saver off',
    'Camera tested tonight: 20-second clip, sound and low-light quality checked',
    'Storage cleared for at least an hour of footage',
    'Meeting point and hard stop time set',
  ];

  const MARKERS = {
    chase: { label: 'Chase', toast: 'Chase marked.' },
    escape: { label: 'Clean escape', toast: 'Clean escape marked.' },
    close: { label: 'Close call', toast: 'Close call marked.' },
    reset: { label: 'Reset / respawn', toast: 'Reset marked.' },
    clue: { label: 'Clue found', toast: 'Clue marked.' },
  };

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

  // --------------------------------------------------------------------------
  // Small utilities
  // --------------------------------------------------------------------------

  const esc = (value) =>
    String(value).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));

  const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));

  const uid = () => {
    try {
      if (window.crypto && typeof window.crypto.randomUUID === 'function') return window.crypto.randomUUID();
    } catch (e) { /* ignore */ }
    return 'id-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 9);
  };

  const numOrNull = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

  const reducedMotion = () => window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  const timeFmt = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  const timeSecFmt = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
  const dateLongFmt = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' });
  const dateShortFmt = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, day: '2-digit', month: 'short', year: 'numeric' });

  const fmtParisTime = (ts, withSeconds = false) => (withSeconds ? timeSecFmt : timeFmt).format(ts);
  const fmtMMSS = (totalSeconds) => {
    const s = Math.max(0, Math.floor(totalSeconds));
    const m = Math.floor(s / 60);
    const r = s % 60;
    return String(m).padStart(2, '0') + ':' + String(r).padStart(2, '0');
  };
  const fmtClockMs = (ms) => fmtMMSS(Math.max(0, Math.ceil(ms / 1000)));
  const fmtOffset = (ms) => {
    const s = Math.max(0, Math.floor(ms / 1000));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const r = s % 60;
    return [h, m, r].map((v) => String(v).padStart(2, '0')).join(':');
  };
  // Numeric date stamp (en-CA reliably yields YYYY-MM-DD in Europe/Paris)
  const dateStampFmt = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' });
  const fileDate = (ts) => dateStampFmt.format(ts);
  const fileTime = (ts) => {
    const parts = {};
    for (const p of timeSecFmt.formatToParts(ts)) parts[p.type] = p.value;
    return (parts.hour || '00') + (parts.minute || '00') + (parts.second || '00');
  };

  let _dateKey = '';
  let _dateUpper = '';
  const dateUpper = (ts) => {
    const key = fileDate(ts);
    if (key !== _dateKey) {
      _dateKey = key;
      _dateUpper = dateShortFmt.format(ts).replace(/,/g, '').toUpperCase();
    }
    return _dateUpper;
  };

  // --------------------------------------------------------------------------
  // State
  // --------------------------------------------------------------------------

  function freshState() {
    return {
      v: 1,
      settings: {
        players: [],
        hunterCount: 1,
        hideMin: 5,
        roundMin: 45,
        sound: true,
        keepAwake: true,
        buddy: '',
        checklist: CHECKLIST.map(() => false),
        format: 'vertical',
        picks: { hunterId: null, runnerId: null },
      },
      game: {
        phase: 'idle',
        hideSec: 300,
        roundSec: 2700,
        phaseEndsAt: null,
        paused: false,
        pauseRemaining: null,
        roundStartedAt: null,
        huntStartedAt: null,
        endedAt: null,
      },
      cameraStartAt: null,
      events: [],
      tags: [],
    };
  }

  function normalizeState(s) {
    const st = s.settings;
    st.hideMin = clamp(Math.round(Number(st.hideMin) || 5), 1, 30);
    st.roundMin = clamp(Math.round((Number(st.roundMin) || 45) / 5) * 5, 5, 180);
    st.format = st.format === 'wide' ? 'wide' : 'vertical';
    st.sound = !!st.sound;
    st.keepAwake = st.keepAwake !== false;
    st.buddy = typeof st.buddy === 'string' ? st.buddy.slice(0, 40) : '';
    if (!Array.isArray(st.checklist)) st.checklist = CHECKLIST.map(() => false);
    st.checklist = CHECKLIST.map((_, i) => !!st.checklist[i]);

    if (!Array.isArray(st.players)) st.players = [];
    st.players = st.players
      .filter((p) => p && p.name != null)
      .map((p) => ({
        id: String(p.id || uid()),
        name: String(p.name).slice(0, 22),
        role: p.role === 'hunter' || p.role === 'runner' ? p.role : null,
        seen: !!p.seen,
      }));
    st.hunterCount = clamp(Math.round(Number(st.hunterCount) || 1), 1, Math.max(1, st.players.length - 1));

    const hunters = st.players.filter((p) => p.role === 'hunter').length;
    const runners = st.players.filter((p) => p.role === 'runner').length;
    const allDealt =
      st.players.length >= 2 &&
      st.players.every((p) => p.role === 'hunter' || p.role === 'runner') &&
      hunters >= 1 &&
      runners >= 1;

    if (!allDealt) {
      st.players.forEach((p) => {
        p.role = null;
        p.seen = false;
      });
    }
    if (!st.picks || typeof st.picks !== 'object') st.picks = { hunterId: null, runnerId: null };
    st.picks.hunterId = st.picks.hunterId || null;
    st.picks.runnerId = st.picks.runnerId || null;
    if (!allDealt) st.picks = { hunterId: null, runnerId: null };

    const g = s.game;
    g.phase = ['idle', 'hiding', 'hunt', 'ended'].includes(g.phase) ? g.phase : 'idle';
    g.hideSec = clamp(Math.round(Number(g.hideSec) || st.hideMin * 60), 60, 1800);
    g.roundSec = clamp(Math.round(Number(g.roundSec) || st.roundMin * 60), 300, 10800);
    g.roundStartedAt = numOrNull(g.roundStartedAt);
    g.huntStartedAt = numOrNull(g.huntStartedAt);
    g.endedAt = numOrNull(g.endedAt);
    g.phaseEndsAt = numOrNull(g.phaseEndsAt);
    g.pauseRemaining = numOrNull(g.pauseRemaining);
    g.paused = !!g.paused;

    if (g.phase === 'idle' || g.phase === 'ended') {
      g.paused = false;
      g.pauseRemaining = null;
      g.phaseEndsAt = null;
    }
    if (g.phase === 'hiding' || g.phase === 'hunt') {
      if (g.paused) {
        if (g.pauseRemaining == null) g.paused = false;
      } else if (g.phaseEndsAt == null) {
        g.phase = 'ended';
        g.endedAt = g.endedAt || Date.now();
      }
    }
    if (g.phase === 'ended') {
      g.paused = false;
      g.pauseRemaining = null;
      g.phaseEndsAt = null;
    }

    s.cameraStartAt = numOrNull(s.cameraStartAt);
    if (!Array.isArray(s.tags)) s.tags = [];
    if (!Array.isArray(s.events)) s.events = [];
    return s;
  }

  function loadState() {
    try {
      const raw = JSON.parse(localStorage.getItem(KEY) || 'null');
      if (raw && raw.v === 1) {
        const base = freshState();
        const merged = {
          ...base,
          ...raw,
          settings: { ...base.settings, ...(raw.settings || {}) },
          game: { ...base.game, ...(raw.game || {}) },
        };
        merged.settings.picks = { ...base.settings.picks, ...((raw.settings || {}).picks || {}) };
        return normalizeState(merged);
      }
    } catch (e) { /* corrupt storage — start clean */ }
    return freshState();
  }

  let state = loadState();

  function save() {
    try {
      localStorage.setItem(KEY, JSON.stringify(state));
    } catch (e) { /* storage full or blocked — keep going in memory */ }
  }

  // --------------------------------------------------------------------------
  // Audio & haptics
  // --------------------------------------------------------------------------

  let audioCtx = null;

  function ensureAudio() {
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      if (!audioCtx) audioCtx = new AC();
      if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
      return audioCtx;
    } catch (e) {
      return null;
    }
  }

  function tone(freq, dur = 0.08, when = 0, gain = 0.07, type = 'sine') {
    try {
      const c = ensureAudio();
      if (!c) return;
      const t = c.currentTime + Math.max(0, when);
      const o = c.createOscillator();
      const g = c.createGain();
      o.type = type;
      o.frequency.setValueAtTime(freq, t);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(Math.max(0.0002, gain), t + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.connect(g);
      g.connect(c.destination);
      o.start(t);
      o.stop(t + dur + 0.04);
    } catch (e) { /* audio is a nice-to-have */ }
  }

  function cue(name) {
    if (!state.settings.sound) return;
    switch (name) {
      case 'tap':
        tone(680, 0.05, 0, 0.035, 'sine');
        break;
      case 'mark':
        tone(440, 0.05, 0, 0.04, 'triangle');
        tone(660, 0.07, 0.05, 0.035, 'triangle');
        break;
      case 'tag':
        tone(560, 0.07, 0, 0.055, 'triangle');
        tone(860, 0.11, 0.07, 0.055, 'triangle');
        break;
      case 'draw':
        [480, 620, 780].forEach((f, i) => tone(f, 0.12, i * 0.11, 0.055, 'triangle'));
        break;
      case 'start':
        tone(520, 0.16, 0, 0.07, 'triangle');
        tone(700, 0.2, 0.15, 0.07, 'triangle');
        break;
      case 'hunt':
        [660, 825, 990].forEach((f, i) => tone(f, 0.3, i * 0.19, 0.095, 'triangle'));
        break;
      case 'end':
        [700, 590, 490, 390].forEach((f, i) => tone(f, 0.32, i * 0.24, 0.095, 'triangle'));
        break;
      case 'tick':
        tone(940, 0.06, 0, 0.07, 'triangle');
        break;
      case 'role':
        [523, 659, 784].forEach((f, i) => tone(f, 0.16, i * 0.07, 0.055, 'sine'));
        break;
      default:
        break;
    }
  }

  function vibrate(pattern) {
    try {
      // Chrome logs a console error if a page calls vibrate() before any user gesture (e.g. auto phase change after reload).
      if (navigator.userActivation && navigator.userActivation.hasBeenActive === false) return;
      if (navigator.vibrate) navigator.vibrate(pattern);
    } catch (e) { /* unsupported */ }
  }

  // --------------------------------------------------------------------------
  // Toasts
  // --------------------------------------------------------------------------

  const toastEl = $('#toast');
  let toastTimer = 0;

  function toast(message) {
    if (!toastEl) return;
    toastEl.textContent = message;
    toastEl.classList.add('is-visible');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove('is-visible'), 2800);
  }

  // --------------------------------------------------------------------------
  // Roles & picks
  // --------------------------------------------------------------------------

  const roles = () => {
    const players = state.settings.players;
    return {
      hunters: players.filter((p) => p.role === 'hunter'),
      runners: players.filter((p) => p.role === 'runner'),
    };
  };

  const isDealt = () => {
    const players = state.settings.players;
    return players.length >= 2 && players.every((p) => p.role === 'hunter' || p.role === 'runner');
  };

  const playerById = (id) => state.settings.players.find((p) => p.id === id) || null;

  function resetPicks() {
    state.settings.picks = { hunterId: null, runnerId: null };
  }

  function sanitizePicks() {
    const { hunters, runners } = roles();
    const picks = state.settings.picks;
    if (!hunters.some((p) => p.id === picks.hunterId)) {
      picks.hunterId = hunters.length === 1 ? hunters[0].id : null;
    }
    if (!runners.some((p) => p.id === picks.runnerId)) picks.runnerId = null;
  }

  function resetRoles(silent = true) {
    let had = false;
    for (const p of state.settings.players) {
      if (p.role || p.seen) had = true;
      p.role = null;
      p.seen = false;
    }
    resetPicks();
    if (had && !silent) toast('Roster changed — draw teams again.');
    return had;
  }

  // --------------------------------------------------------------------------
  // Game clock
  // --------------------------------------------------------------------------

  const isActive = () => state.game.phase === 'hiding' || state.game.phase === 'hunt';

  function clockSnapshot(now = Date.now()) {
    const g = state.game;
    const s = state.settings;
    const active = isActive();
    const paused = active && g.paused;

    if (g.phase === 'idle') {
      const h = roles().hunters.length;
      const r = roles().runners.length;
      let note = 'Set the clock below';
      if (h > 0 && r > 0) note = `${h} hunter${h === 1 ? '' : 's'} · ${r} runner${r === 1 ? '' : 's'}`;
      else if (s.players.length > 0) note = 'Teams not drawn yet';
      return {
        phase: 'idle',
        paused: false,
        badge: 'Standby',
        note,
        timerText: fmtMMSS(s.roundMin * 60),
        label: `hunt time, after ${fmtMMSS(s.hideMin * 60)} hiding`,
        hudPhase: 'STANDBY',
        hudSub: 'hunt time',
        accent: 'rgba(244,239,228,0.42)',
        remainingMs: 0,
        totalMs: 0,
        progress: 0,
        live: false,
      };
    }

    if (g.phase === 'ended') {
      return {
        phase: 'ended',
        paused: false,
        badge: 'Round over',
        note: 'Log anything you missed.',
        timerText: '00:00',
        label: 'round over — start a new round when ready',
        hudPhase: 'ROUND OVER',
        hudSub: 'round over',
        accent: 'rgba(244,239,228,0.55)',
        remainingMs: 0,
        totalMs: 0,
        progress: 0,
        live: false,
      };
    }

    const total = (g.phase === 'hiding' ? g.hideSec : g.roundSec) * 1000;
    const rem = paused ? Math.max(0, g.pauseRemaining || 0) : Math.max(0, (g.phaseEndsAt || now) - now);
    const progress = total > 0 ? clamp(1 - rem / total, 0, 1) : 0;
    const timerText = fmtClockMs(rem);

    if (g.phase === 'hiding') {
      return {
        phase: 'hiding',
        paused,
        badge: paused ? 'Paused' : 'Hiding',
        note: paused ? 'Timer on hold' : 'Hunters count. Runners scatter.',
        timerText,
        label: paused ? 'head start left, timer paused' : 'until the hunt starts',
        hudPhase: paused ? 'PAUSED' : 'HIDING',
        hudSub: paused ? 'head start paused' : 'until the hunt starts',
        accent: '#7cc0ff',
        remainingMs: rem,
        totalMs: total,
        progress,
        live: true,
      };
    }

    const tags = state.tags.length;
    return {
      phase: 'hunt',
      paused,
      badge: paused ? 'Paused' : 'Hunt',
      note: paused ? 'Timer on hold' : `${tags} tag${tags === 1 ? '' : 's'} so far`,
      timerText,
      label: paused ? 'hunt time left, timer paused' : 'left in the hunt',
      hudPhase: paused ? 'PAUSED' : 'HUNT',
      hudSub: paused ? 'hunt paused' : 'left in the hunt',
      accent: '#ff6a2b',
      remainingMs: rem,
      totalMs: total,
      progress,
      live: true,
    };
  }

  /** Advance hiding → hunt → ended, even if the page was asleep. Returns true if anything changed. */
  function checkPhase(now = Date.now()) {
    const g = state.game;
    if (!isActive() || g.paused || g.phaseEndsAt == null) return false;
    let changed = false;

    while (isActive() && !g.paused && now >= g.phaseEndsAt) {
      const boundary = g.phaseEndsAt;
      const fresh = now - boundary < 1500;

      if (g.phase === 'hiding') {
        g.phase = 'hunt';
        g.huntStartedAt = boundary;
        g.phaseEndsAt = boundary + g.roundSec * 1000;
        lastTickSec = null;
        addEvent('phase', 'Hunt begins', { ts: boundary });
        if (fresh) {
          cue('hunt');
          vibrate([160, 70, 160, 70, 300]);
        }
        changed = true;
      } else if (g.phase === 'hunt') {
        g.phase = 'ended';
        g.endedAt = boundary;
        g.phaseEndsAt = null;
        g.paused = false;
        g.pauseRemaining = null;
        lastTickSec = null;
        addEvent('phase', 'Round ends', { ts: boundary });
        if (fresh) {
          cue('end');
          vibrate([300, 90, 300, 90, 500]);
        }
        changed = true;
      } else {
        break;
      }
    }

    if (changed) {
      save();
      updateWakeLock();
      renderLog();
    }
    return changed;
  }

  let lastTickSec = null;

  function togglePause() {
    if (!isActive()) return;
    const g = state.game;
    const now = Date.now();
    if (!g.paused) {
      g.pauseRemaining = Math.max(0, (g.phaseEndsAt || now) - now);
      g.phaseEndsAt = null;
      g.paused = true;
      addEvent('phase', 'Timer paused', { ts: now });
    } else {
      g.phaseEndsAt = now + Math.max(0, g.pauseRemaining || 0);
      g.paused = false;
      g.pauseRemaining = null;
      lastTickSec = null;
      addEvent('phase', 'Timer resumed', { ts: now });
    }
    save();
    cue('tap');
    renderGame(now);
    renderLog();
    updateWakeLock();
    toast(g.paused ? 'Timer paused.' : 'Timer running.');
  }

  function startRound() {
    const now = Date.now();
    const g = state.game;
    const settings = state.settings;

    if (g.phase === 'ended') {
      if ((state.events.length > 0 || state.tags.length > 0) && !confirm('Start a new round? The timeline and tags will be cleared.')) return;
      state.events = [];
      state.tags = [];
      state.cameraStartAt = null;
      resetPicks();
    }

    if (settings.players.length >= 2 && !isDealt()) {
      if (!confirm('Teams are not drawn yet. Start the round anyway?')) return;
    }

    g.phase = 'hiding';
    g.hideSec = settings.hideMin * 60;
    g.roundSec = settings.roundMin * 60;
    g.phaseEndsAt = now + g.hideSec * 1000;
    g.paused = false;
    g.pauseRemaining = null;
    g.roundStartedAt = now;
    g.huntStartedAt = null;
    g.endedAt = null;
    lastTickSec = null;

    addEvent('phase', 'Hiding begins', { ts: now });
    save();
    cue('start');
    vibrate(60);
    updateWakeLock();
    renderAllGame();
    toast('Round live. Runners scatter.');
  }

  function endRoundEarly() {
    if (!isActive()) return;
    if (!confirm('End the round now?')) return;
    const now = Date.now();
    const g = state.game;
    g.phase = 'ended';
    g.endedAt = now;
    g.phaseEndsAt = null;
    g.paused = false;
    g.pauseRemaining = null;
    lastTickSec = null;
    addEvent('phase', 'Round ended early', { ts: now });
    save();
    cue('end');
    vibrate([300, 90, 300]);
    updateWakeLock();
    renderAllGame();
    toast('Round over. Log anything you missed.');
  }

  // --------------------------------------------------------------------------
  // Game rendering
  // --------------------------------------------------------------------------

  const hero = $('#hero');
  const phaseBadgeText = $('#phaseBadgeText');
  const heroNote = $('#heroNote');
  const timerDisplay = $('#timerDisplay');
  const timerLabel = $('#timerLabel');
  const phaseProgress = $('#phaseProgress');
  const startBtn = $('#startBtn');
  const pauseBtn = $('#pauseBtn');
  const endBtn = $('#endBtn');
  const setupPanel = $('#setupPanel');
  const setupHint = $('#setupHint');
  const hideVal = $('#hideVal');
  const roundVal = $('#roundVal');
  const hideMinus = $('#hideMinus');
  const hidePlus = $('#hidePlus');
  const roundMinus = $('#roundMinus');
  const roundPlus = $('#roundPlus');
  const statHunters = $('#statHunters');
  const statRunners = $('#statRunners');
  const statTags = $('#statTags');
  const statCam = $('#statCam');
  const statHint = $('#statHint');
  const statLive = statCam ? statCam.closest('.stat') : null;
  const parisClock = $('#parisClock');

  function renderStats() {
    const { hunters, runners } = roles();
    const dealt = isDealt();
    statHunters.textContent = dealt ? String(hunters.length) : '—';
    statRunners.textContent = dealt ? String(runners.length) : '—';
    statTags.textContent = String(state.tags.length);
    const camOn = state.cameraStartAt != null;
    statCam.textContent = camOn ? 'live' : 'off';
    if (statLive) statLive.classList.toggle('is-live', camOn);

    if (state.settings.players.length > 0 && !dealt) {
      statHint.textContent = 'Teams are not drawn yet — open Teams to deal the roles.';
      statHint.hidden = false;
    } else {
      statHint.hidden = true;
    }
  }

  function renderGame(now = Date.now()) {
    const g = state.game;
    const s = state.settings;
    const active = isActive();
    const snap = clockSnapshot(now);

    hero.dataset.phase = g.phase;
    hero.dataset.paused = snap.paused ? 'true' : 'false';
    phaseBadgeText.textContent = snap.badge;
    heroNote.textContent = snap.note;
    timerDisplay.textContent = snap.timerText;
    timerLabel.textContent = snap.label;
    phaseProgress.style.width = (snap.progress * 100).toFixed(1) + '%';

    startBtn.hidden = active;
    startBtn.textContent = g.phase === 'ended' ? 'Start new round' : 'Start round';
    pauseBtn.hidden = !active;
    pauseBtn.textContent = snap.paused ? 'Resume' : 'Pause';
    endBtn.hidden = !active;

    setupPanel.classList.toggle('is-locked', active);
    setupHint.textContent = active ? 'Locked while the round runs' : 'Editable until you start';
    hideVal.textContent = fmtMMSS(s.hideMin * 60);
    roundVal.textContent = fmtMMSS(s.roundMin * 60);
    hideMinus.disabled = active || s.hideMin <= 1;
    hidePlus.disabled = active || s.hideMin >= 30;
    roundMinus.disabled = active || s.roundMin <= 5;
    roundPlus.disabled = active || s.roundMin >= 180;

    renderStats();
  }

  function renderAllGame(now = Date.now()) {
    renderGame(now);
    renderLog();
    sanitizePicks();
  }

  function updateHeaderClock(now = Date.now()) {
    if (parisClock) parisClock.textContent = fmtParisTime(now, false);
  }

  function updateDocumentTitle(now = Date.now()) {
    if (isActive()) {
      const snap = clockSnapshot(now);
      const name = snap.paused ? 'Paused' : snap.phase === 'hiding' ? 'Hiding' : 'Hunt';
      document.title = `${snap.timerText} · ${name} — Manhunt`;
    } else {
      document.title = 'Manhunt — Paris field kit';
    }
  }

  // --------------------------------------------------------------------------
  // Teams rendering & actions
  // --------------------------------------------------------------------------

  const addPlayerForm = $('#addPlayerForm');
  const playerNameInput = $('#playerName');
  const playerList = $('#playerList');
  const playerEmpty = $('#playerEmpty');
  const playerCount = $('#playerCount');
  const huntersMinus = $('#huntersMinus');
  const huntersPlus = $('#huntersPlus');
  const huntersVal = $('#huntersVal');
  const drawBtn = $('#drawBtn');
  const drawNote = $('#drawNote');
  const dealtWrap = $('#dealtWrap');
  const roleCards = $('#roleCards');
  const redealBtn = $('#redealBtn');
  const teamSummary = $('#teamSummary');
  const teamSummaryHead = $('#teamSummaryHead');

  function renderTeams() {
    const s = state.settings;
    const players = s.players;
    const n = players.length;
    const dealt = isDealt();
    const maxHunters = Math.max(1, n - 1);
    s.hunterCount = clamp(s.hunterCount, 1, maxHunters);

    playerCount.textContent = String(n);
    playerEmpty.hidden = n > 0;

    playerList.innerHTML = players
      .map(
        (p, i) =>
          `<li class="player-row">` +
          `<span class="player-index">${String(i + 1).padStart(2, '0')}</span>` +
          `<span class="player-name">${esc(p.name)}</span>` +
          (p.seen && p.role ? `<span class="seen-tag"><svg class="icon"><use href="#i-check"/></svg>seen</span>` : '') +
          `<button type="button" class="remove-btn" data-remove="${p.id}" aria-label="Remove ${esc(p.name)}"><svg class="icon"><use href="#i-close"/></svg></button>` +
          `</li>`
      )
      .join('');

    huntersVal.textContent = String(s.hunterCount);
    huntersMinus.disabled = s.hunterCount <= 1;
    huntersPlus.disabled = s.hunterCount >= maxHunters || n < 2;

    drawBtn.disabled = n < 2;
    drawBtn.textContent = dealt ? 'Draw again' : 'Draw teams';
    if (n < 2) drawNote.textContent = 'Add at least two players to deal roles.';
    else if (dealt) drawNote.textContent = 'Roles are dealt. Tap a card to reveal it privately.';
    else drawNote.textContent = 'Roles are dealt face-down. Pass the phone around so nobody sees anyone else’s.';

    dealtWrap.hidden = !dealt;
    if (dealt) {
      roleCards.innerHTML = players
        .map(
          (p) =>
            `<button type="button" class="role-card${p.seen ? ' is-seen' : ''}" data-reveal="${p.id}" aria-label="Reveal ${esc(p.name)}'s role">` +
            `<span class="rc-name">${esc(p.name)}</span>` +
            `<span class="rc-cta"><svg class="icon"><use href="#i-eye"/></svg>${p.seen ? 'Seen · tap again' : 'Tap to reveal'}</span>` +
            `</button>`
        )
        .join('');
    } else {
      roleCards.innerHTML = '';
    }

    teamSummaryHead.hidden = !dealt;
    teamSummary.hidden = !dealt;
    if (dealt) {
      const { hunters, runners } = roles();
      teamSummary.innerHTML =
        `<span class="team-pill team-pill-hunter">${hunters.length} hunter${hunters.length === 1 ? '' : 's'}</span>` +
        `<span class="team-pill team-pill-runner">${runners.length} runner${runners.length === 1 ? '' : 's'}</span>`;
    } else {
      teamSummary.innerHTML = '';
    }
  }

  function addPlayer(rawName) {
    const name = String(rawName || '').replace(/\s+/g, ' ').trim().slice(0, 22);
    if (!name) {
      playerNameInput.focus();
      return;
    }
    const exists = state.settings.players.some((p) => p.name.toLowerCase() === name.toLowerCase());
    if (exists) {
      toast('That name is already on the list.');
      playerNameInput.select();
      return;
    }
    const hadRoles = resetRoles(true);
    state.settings.players.push({ id: uid(), name, role: null, seen: false });
    state.settings.hunterCount = clamp(state.settings.hunterCount, 1, Math.max(1, state.settings.players.length - 1));
    save();
    renderTeams();
    renderLog();
    renderGame();
    if (hadRoles) toast('Roster changed — draw teams again.');
    playerNameInput.value = '';
    playerNameInput.focus();
  }

  function removePlayer(id) {
    const p = playerById(id);
    if (!p) return;
    const hadRoles = resetRoles(true);
    state.settings.players = state.settings.players.filter((x) => x.id !== id);
    state.settings.hunterCount = clamp(state.settings.hunterCount, 1, Math.max(1, state.settings.players.length - 1));
    save();
    renderTeams();
    renderLog();
    renderGame();
    if (hadRoles) toast('Roster changed — draw teams again.');
  }

  function changeHunterCount(delta) {
    const n = state.settings.players.length;
    const maxHunters = Math.max(1, n - 1);
    const next = clamp(state.settings.hunterCount + delta, 1, maxHunters);
    if (next === state.settings.hunterCount) return;
    const hadRoles = resetRoles(true);
    state.settings.hunterCount = next;
    save();
    renderTeams();
    renderLog();
    renderGame();
    if (hadRoles) toast('Hunters changed — draw teams again.');
  }

  function drawTeams(announce = true) {
    const players = state.settings.players;
    const n = players.length;
    if (n < 2) {
      toast('Add at least two players first.');
      return;
    }
    const hCount = clamp(state.settings.hunterCount, 1, n - 1);
    state.settings.hunterCount = hCount;

    const pool = players.slice();
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    const hunterIds = new Set(pool.slice(0, hCount).map((p) => p.id));
    players.forEach((p) => {
      p.role = hunterIds.has(p.id) ? 'hunter' : 'runner';
      p.seen = false;
    });
    resetPicks();
    sanitizePicks();
    save();

    if (announce) {
      cue('draw');
      vibrate([40, 40, 70]);
    }
    renderTeams();
    renderGame();
    renderLog();

    if (announce) {
      const r = n - hCount;
      toast(`${hCount} hunter${hCount === 1 ? '' : 's'} · ${r} runner${r === 1 ? '' : 's'} dealt.`);
      setTimeout(() => {
        if (dealtWrap && !dealtWrap.hidden) dealtWrap.scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth', block: 'start' });
      }, 60);
    }
  }

  // --------------------------------------------------------------------------
  // Role reveal modal
  // --------------------------------------------------------------------------

  const roleModal = $('#roleModal');
  const roleStage = $('#roleStage');
  const rolePass = $('#rolePass');
  const roleReveal = $('#roleReveal');
  const roleModalTitle = $('#roleModalTitle');
  const roleKicker = $('#roleKicker');
  const roleWord = $('#roleWord');
  const roleBrief = $('#roleBrief');
  const roleCounts = $('#roleCounts');
  const roleRevealBtn = $('#roleRevealBtn');
  const roleCancelBtn = $('#roleCancelBtn');
  const roleHideBtn = $('#roleHideBtn');
  const roleCloseBtn = $('#roleCloseBtn');

  let modalPlayerId = null;
  let lastRevealedId = null;

  function showRoleStep(step) {
    const p = playerById(modalPlayerId);
    if (!p) return;
    roleStage.dataset.step = step;
    roleStage.dataset.role = p.role;
    rolePass.hidden = step !== 'pass';
    roleReveal.hidden = step !== 'reveal';

    if (step === 'reveal') {
      const { hunters, runners } = roles();
      roleKicker.textContent = `${p.name}, you are`;
      roleWord.textContent = p.role === 'hunter' ? 'HUNTER' : 'RUNNER';
      roleBrief.textContent =
        p.role === 'hunter'
          ? 'You’re hunting. Tag runners by tapping them or calling it out, then log the tag in the Log tab.'
          : 'You’re hiding. Stay out of sight, keep moving, and don’t get tagged.';
      roleCounts.textContent = `${hunters.length} hunter${hunters.length === 1 ? '' : 's'} · ${runners.length} runner${runners.length === 1 ? '' : 's'} tonight`;
      try { roleHideBtn.focus({ preventScroll: true }); } catch (e) { roleHideBtn.focus(); }
    } else {
      roleModalTitle.textContent = p.name;
      try { roleRevealBtn.focus({ preventScroll: true }); } catch (e) { roleRevealBtn.focus(); }
    }
  }

  function openRoleModal(id) {
    const p = playerById(id);
    if (!p || !p.role) return;
    modalPlayerId = id;
    lastRevealedId = id;
    toastEl.classList.remove('is-visible');
    roleModal.hidden = false;
    document.body.style.overflow = 'hidden';
    showRoleStep('pass');
  }

  function closeRoleModal() {
    if (roleModal.hidden) return;
    roleModal.hidden = true;
    document.body.style.overflow = '';
    modalPlayerId = null;
    renderTeams();
    if (lastRevealedId) {
      const card = roleCards.querySelector(`[data-reveal="${lastRevealedId}"]`);
      if (card) {
        try { card.focus({ preventScroll: true }); } catch (e) { card.focus(); }
      }
    }
  }

  function revealCurrentRole() {
    const p = playerById(modalPlayerId);
    if (!p) return;
    ensureAudio();
    cue('role');
    vibrate(25);
    p.seen = true;
    save();
    showRoleStep('reveal');
    renderTeams();
  }

  // --------------------------------------------------------------------------
  // Events, tags & timeline
  // --------------------------------------------------------------------------

  const timelineEl = $('#timeline');
  const timelineEmpty = $('#timelineEmpty');
  const eventCountHint = $('#eventCountHint');
  const tagCountHint = $('#tagCountHint');
  const copyNotesBtn = $('#copyNotesBtn');
  const downloadNotesBtn = $('#downloadNotesBtn');
  const pickHunterEl = $('#pickHunter');
  const pickRunnerEl = $('#pickRunner');
  const logTagBtn = $('#logTagBtn');
  const tagNote = $('#tagNote');
  const scoreboardEl = $('#scoreboard');
  const camSyncInfo = $('#camSyncInfo');
  const syncNowBtn = $('#syncNowBtn');
  const syncClearBtn = $('#syncClearBtn');

  function camMsFor(ts) {
    if (state.cameraStartAt == null) return null;
    return ts >= state.cameraStartAt ? ts - state.cameraStartAt : null;
  }

  function addEvent(type, label, extra = {}) {
    const ts = typeof extra.ts === 'number' ? extra.ts : Date.now();
    const ev = {
      id: uid(),
      type,
      label,
      ts,
      camMs: 'camMs' in extra ? extra.camMs : camMsFor(ts),
    };
    if (extra.tagId != null) ev.tagId = extra.tagId;
    if (extra.hunterId != null) ev.hunterId = extra.hunterId;
    if (extra.runnerId != null) ev.runnerId = extra.runnerId;
    state.events.push(ev);
    save();
    return ev;
  }

  function setCameraStart(ts) {
    state.cameraStartAt = typeof ts === 'number' ? ts : null;
    save();
    updateCamSyncUi();
    renderGame();
  }

  function renderPicks() {
    const { hunters, runners } = roles();
    const picks = state.settings.picks;

    if (hunters.length === 0 || runners.length === 0) {
      pickHunterEl.innerHTML = `<span class="chip-empty">No roles dealt. <button type="button" class="link-btn" data-goto="teams">Open Teams</button></span>`;
      pickRunnerEl.innerHTML = `<span class="chip-empty">Waiting on the draw</span>`;
      logTagBtn.disabled = true;
      logTagBtn.textContent = 'Log tag';
      tagNote.textContent = 'Draw teams in Teams first, then tap one hunter and one runner.';
      return;
    }

    pickHunterEl.innerHTML = hunters
      .map((p) => {
        const on = picks.hunterId === p.id;
        return `<button type="button" class="chip chip-hunter${on ? ' is-active' : ''}" data-pick="hunterId" data-id="${p.id}" aria-pressed="${on}">${esc(p.name)}</button>`;
      })
      .join('');

    pickRunnerEl.innerHTML = runners
      .map((p) => {
        const on = picks.runnerId === p.id;
        return `<button type="button" class="chip chip-runner${on ? ' is-active' : ''}" data-pick="runnerId" data-id="${p.id}" aria-pressed="${on}">${esc(p.name)}</button>`;
      })
      .join('');

    const h = playerById(picks.hunterId);
    const r = playerById(picks.runnerId);
    const ready = !!(h && r && h.role === 'hunter' && r.role === 'runner');
    logTagBtn.disabled = !ready;
    logTagBtn.textContent = 'Log tag';
    if (ready) tagNote.textContent = `Ready: ${h.name} tagged ${r.name}. Tap the button at the moment it happens.`;
    else if (!h && !r) tagNote.textContent = 'Pick one hunter and one runner.';
    else if (!h) tagNote.textContent = 'Pick the hunter who made the tag.';
    else tagNote.textContent = 'Now pick the runner who got caught.';
  }

  function renderScoreboard() {
    const { hunters, runners } = roles();
    if (hunters.length === 0 || runners.length === 0) {
      scoreboardEl.innerHTML = '';
      return;
    }
    const countBy = (field, id) => state.tags.reduce((n, t) => n + (t[field] === id ? 1 : 0), 0);
    const tagCount = state.tags.length;

    const hunterRows = hunters
      .map((p) => `<li><span>${esc(p.name)}</span><b>${countBy('hunterId', p.id)}</b></li>`)
      .join('');
    const runnerRows = runners
      .map((p) => `<li><span>${esc(p.name)}</span><b>${countBy('runnerId', p.id)}</b></li>`)
      .join('');

    scoreboardEl.innerHTML =
      `<div class="score-grid">` +
      `<div class="score-col score-hunters"><h3>Hunters <small>${tagCount} tag${tagCount === 1 ? '' : 's'}</small></h3><ul>${hunterRows}</ul></div>` +
      `<div class="score-col score-runners"><h3>Runners <small>${runners.length} runner${runners.length === 1 ? '' : 's'}</small></h3><ul>${runnerRows}</ul></div>` +
      `</div>` +
      (tagCount > 0 ? `<div class="score-foot"><button type="button" class="link-btn" data-action="undo-tag">Undo last tag</button></div>` : '');
  }

  function renderTimeline() {
    const events = state.events.slice().reverse();
    const roundStart = state.game.roundStartedAt;
    eventCountHint.textContent = `${events.length} event${events.length === 1 ? '' : 's'}`;
    tagCountHint.textContent = `${state.tags.length} logged`;
    timelineEmpty.hidden = events.length > 0;
    copyNotesBtn.disabled = events.length === 0;
    downloadNotesBtn.disabled = events.length === 0;

    timelineEl.innerHTML = events
      .map((ev) => {
        const clock = fmtParisTime(ev.ts, true);
        let primary = '';
        if (ev.camMs != null) {
          primary = `<span class="tl-cam">CAM +${fmtOffset(ev.camMs)}</span>`;
        } else if (roundStart != null && ev.ts >= roundStart) {
          primary = `<span>Round +${fmtOffset(ev.ts - roundStart)}</span>`;
        }
        return (
          `<li class="tl-item t-${esc(ev.type)}">` +
          `<span class="tl-dot" aria-hidden="true"></span>` +
          `<div class="tl-body">` +
          `<div class="tl-top"><span class="tl-label">${esc(ev.label)}</span>` +
          `<button type="button" class="tl-del" data-del="${ev.id}" aria-label="Remove ${esc(ev.label)}"><svg class="icon"><use href="#i-close"/></svg></button></div>` +
          `<div class="tl-times">${primary}<span>${clock}</span></div>` +
          `</div></li>`
        );
      })
      .join('');
  }

  function updateCamSyncUi(now = Date.now()) {
    if (!camSyncInfo) return;
    if (state.cameraStartAt == null) {
      camSyncInfo.classList.remove('is-live');
      camSyncInfo.innerHTML = `<span class="sync-big">Camera sync off</span><span class="sync-sub">New markers get no CAM offset</span>`;
      syncClearBtn.hidden = true;
      syncNowBtn.textContent = 'Sync camera now';
    } else {
      const offset = Math.max(0, now - state.cameraStartAt);
      camSyncInfo.classList.add('is-live');
      camSyncInfo.innerHTML = `<span class="sync-big">CAM +${fmtOffset(offset)}</span><span class="sync-sub">synced at ${fmtParisTime(state.cameraStartAt, true)}</span>`;
      syncClearBtn.hidden = false;
      syncNowBtn.textContent = 'Re-sync camera now';
    }
  }

  function renderLog() {
    sanitizePicks();
    renderPicks();
    renderScoreboard();
    renderTimeline();
    updateCamSyncUi();
  }

  function logTag() {
    sanitizePicks();
    const picks = state.settings.picks;
    const h = playerById(picks.hunterId);
    const r = playerById(picks.runnerId);
    if (!h || !r || h.role !== 'hunter' || r.role !== 'runner') return;

    const now = Date.now();
    const camMs = camMsFor(now);
    const tag = { id: uid(), ts: now, hunterId: h.id, runnerId: r.id, camMs };
    state.tags.push(tag);
    addEvent('tag', `Tag — ${h.name} → ${r.name}`, { ts: now, tagId: tag.id, hunterId: h.id, runnerId: r.id, camMs });
    picks.runnerId = null;
    save();

    cue('tag');
    vibrate([30, 40, 90]);
    renderLog();
    renderGame();
    toast(`Tag logged: ${h.name} → ${r.name}`);
  }

  function undoLastTag() {
    const last = state.tags[state.tags.length - 1];
    if (!last) return;
    state.tags = state.tags.filter((t) => t.id !== last.id);
    state.events = state.events.filter((ev) => ev.tagId !== last.id);
    save();
    cue('tap');
    renderLog();
    renderGame();
    toast('Last tag removed.');
  }

  function removeEvent(id) {
    const ev = state.events.find((e) => e.id === id);
    if (!ev) return;
    state.events = state.events.filter((e) => e.id !== id);
    if (ev.tagId) state.tags = state.tags.filter((t) => t.id !== ev.tagId);
    save();
    renderLog();
    renderGame();
    toast('Removed from timeline.');
  }

  function logMarker(kind) {
    const meta = MARKERS[kind];
    if (!meta) return;
    const now = Date.now();
    addEvent(kind, meta.label, { ts: now });
    save();
    cue('mark');
    vibrate(15);
    renderLog();
    renderGame();
    toast(meta.toast);
  }

  function addNote(raw) {
    const text = String(raw || '').replace(/\s+/g, ' ').trim().slice(0, 90);
    if (!text) {
      toast('Type a note first.');
      const input = $('#noteInput');
      if (input) input.focus();
      return false;
    }
    addEvent('note', `Note — ${text}`, { ts: Date.now() });
    save();
    cue('mark');
    vibrate(15);
    renderTimeline();
    renderLog();
    renderGame();
    toast('Note added.');
    return true;
  }

  // --------------------------------------------------------------------------
  // Edit notes export
  // --------------------------------------------------------------------------

  function buildNotes() {
    const now = Date.now();
    const g = state.game;
    const s = state.settings;
    const lines = [];
    const pad = (v, n) => String(v).padEnd(n, ' ');

    lines.push('MANHUNT — PARIS FIELD KIT');
    lines.push(`${dateLongFmt.format(now)} · exported ${fmtParisTime(now, false)} (Europe/Paris)`);
    const hideSec = g.roundStartedAt != null ? g.hideSec : s.hideMin * 60;
    const roundSec = g.roundStartedAt != null ? g.roundSec : s.roundMin * 60;
    lines.push(`Head start ${fmtMMSS(hideSec)} · Hunt ${fmtMMSS(roundSec)}`);
    lines.push(
      [
        `Round start ${g.roundStartedAt != null ? fmtParisTime(g.roundStartedAt, true) : '—'}`,
        `Hunt start ${g.huntStartedAt != null ? fmtParisTime(g.huntStartedAt, true) : '—'}`,
        `Round end ${g.endedAt != null ? fmtParisTime(g.endedAt, true) : '—'}`,
      ].join(' · ')
    );
    lines.push(`Camera sync ${state.cameraStartAt != null ? fmtParisTime(state.cameraStartAt, true) : '—'}`);
    lines.push('');

    if (state.events.length === 0) {
      lines.push('No events logged.');
      return lines.join('\n');
    }

    lines.push(`${pad('CAM', 10)} ${pad('ROUND', 10)} ${pad('CLOCK', 10)} EVENT`);
    const roundStart = g.roundStartedAt;
    for (const ev of state.events) {
      const cam = ev.camMs != null ? '+' + fmtOffset(ev.camMs) : '—';
      const round = roundStart != null && ev.ts >= roundStart ? '+' + fmtOffset(ev.ts - roundStart) : '—';
      const clock = fmtParisTime(ev.ts, true);
      lines.push(`${pad(cam, 10)} ${pad(round, 10)} ${pad(clock, 10)} ${ev.label}`);
    }
    lines.push('');
    lines.push('CAM = offset from the synced camera start. ROUND = offset from the first hiding bell.');
    return lines.join('\n');
  }

  async function copyText(text) {
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch (e) { /* fall through */ }
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.top = '-1000px';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      ta.setSelectionRange(0, text.length);
      const ok = document.execCommand('copy');
      ta.remove();
      return ok;
    } catch (e) {
      return false;
    }
  }

  async function copyNotes() {
    if (state.events.length === 0) {
      toast('Nothing to copy yet — log a tag or marker first.');
      return;
    }
    const notes = buildNotes();
    const ok = await copyText(notes);
    if (ok) {
      toast('Edit notes copied.');
    } else {
      window.prompt('Long-press to copy your edit notes:', notes);
    }
  }

  function downloadNotes() {
    if (state.events.length === 0) {
      toast('Nothing to download yet.');
      return;
    }
    const blob = new Blob([buildNotes() + '\n'], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `manhunt-notes-${fileDate(Date.now())}.txt`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    toast('Edit notes downloaded.');
  }

  // --------------------------------------------------------------------------
  // Kit: safety pin, alarm, checklist, switches
  // --------------------------------------------------------------------------

  const buddyInput = $('#buddyInput');
  const textPinBtn = $('#textPinBtn');
  const waPinBtn = $('#waPinBtn');
  const copyPinBtn = $('#copyPinBtn');
  const alarmBtn = $('#alarmBtn');
  const alarmHint = $('#alarmHint');
  const checklistEl = $('#checklist');
  const checkCount = $('#checkCount');
  const soundBtn = $('#soundBtn');
  const soundIconOn = $('#soundIconOn');
  const soundIconOff = $('#soundIconOff');
  const soundSwitch = $('#soundSwitch');
  const wakeSwitch = $('#wakeSwitch');
  const resetBtn = $('#resetBtn');

  let lastPin = null;

  function renderChecklist() {
    checklistEl.innerHTML = CHECKLIST.map(
      (text, i) =>
        `<li><label class="check-item">` +
        `<input type="checkbox" data-check="${i}"${state.settings.checklist[i] ? ' checked' : ''}>` +
        `<span class="check-box"><svg class="icon"><use href="#i-check"/></svg></span>` +
        `<span class="check-text">${esc(text)}</span>` +
        `</label></li>`
    ).join('');
    renderCheckCount();
  }

  function renderCheckCount() {
    const done = state.settings.checklist.filter(Boolean).length;
    checkCount.textContent = `${done} / ${CHECKLIST.length}`;
  }

  function renderSoundUi() {
    const on = !!state.settings.sound;
    if (soundIconOn) soundIconOn.toggleAttribute('hidden', !on);
    if (soundIconOff) soundIconOff.toggleAttribute('hidden', on);
    if (soundBtn) {
      soundBtn.classList.toggle('is-muted', !on);
      soundBtn.setAttribute('aria-label', on ? 'Turn sound cues off' : 'Turn sound cues on');
    }
    if (soundSwitch) {
      soundSwitch.setAttribute('aria-checked', on ? 'true' : 'false');
      soundSwitch.setAttribute('aria-label', 'Sound cues');
    }
  }

  function renderKit() {
    if (buddyInput && document.activeElement !== buddyInput) buddyInput.value = state.settings.buddy || '';
    if (wakeSwitch) wakeSwitch.setAttribute('aria-checked', state.settings.keepAwake ? 'true' : 'false');
    renderSoundUi();
    if (!alarmOn) {
      alarmBtn.textContent = 'Sound alarm';
      alarmHint.textContent = 'Runs for 30 seconds or until you stop it.';
    }
    renderChecklist();
  }

  function setSound(on, announce = true) {
    state.settings.sound = !!on;
    save();
    renderSoundUi();
    if (on) {
      ensureAudio();
      cue('tap');
    }
    if (announce) toast(on ? 'Sound cues on.' : 'Sound cues muted.');
  }

  function toggleWake() {
    state.settings.keepAwake = !state.settings.keepAwake;
    save();
    renderKit();
    updateWakeLock();
    toast(state.settings.keepAwake ? 'Screen will stay awake while live.' : 'Screen can sleep while live.');
  }

  async function getLocationPin() {
    if (!('geolocation' in navigator)) throw new Error('Location is not available in this browser.');
    return new Promise((resolve, reject) => {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          const { latitude, longitude, accuracy } = pos.coords;
          const url = `https://maps.google.com/?q=${latitude.toFixed(5)},${longitude.toFixed(5)}`;
          const msg =
            `Manhunt live pin (${fmtParisTime(Date.now(), false)}): ${url} (±${Math.round(accuracy)} m). ` +
            `I’m playing a night game in Paris — I’ll message you when the round ends.`;
          lastPin = { msg, url, at: Date.now() };
          resolve(lastPin);
        },
        (err) => {
          const map = {
            1: 'Location permission denied. Allow it for this site in Chrome settings.',
            2: 'GPS position unavailable. Step outside or near a window and retry.',
            3: 'GPS timed out. Move to an open spot and retry.',
          };
          reject(new Error(map[err.code] || 'Could not get a GPS fix.'));
        },
        { enableHighAccuracy: true, timeout: 12000, maximumAge: 20000 }
      );
    });
  }

  async function pinFlow(action) {
    const buddy = (state.settings.buddy || '').trim();
    const digits = buddy.replace(/[^\d]/g, '');
    if (action === 'sms' && !digits) {
      toast('Add your safety buddy’s number first.');
      switchTab('kit');
      if (buddyInput) buddyInput.focus();
      return;
    }
    toast('Getting your GPS pin…');
    let pin;
    try {
      pin = await getLocationPin();
    } catch (err) {
      toast(err && err.message ? err.message : 'Could not get a GPS pin.');
      return;
    }
    if (action === 'copy') {
      const ok = await copyText(pin.msg);
      if (ok) toast('Live pin copied — paste it to your buddy.');
      else window.prompt('Long-press to copy your live pin:', pin.msg);
      return;
    } else if (action === 'sms') {
      // iOS expects sms:<number>&body=…, Android and others sms:<number>?body=…
      const ios = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
      window.location.href = 'sms:' + (digits || '') + (ios ? '&body=' : '?body=') + encodeURIComponent(pin.msg);
    } else if (action === 'wa') {
      window.location.href = 'https://wa.me/' + (digits || '') + '?text=' + encodeURIComponent(pin.msg);
    }
  }

  let alarmOn = false;
  let alarmTimer = 0;
  let alarmTimeout = 0;
  let alarmOsc = null;
  let alarmGain = null;

  function startAlarm() {
    if (alarmOn) return;
    const c = ensureAudio();
    let audible = false;
    if (c) {
      try {
        const o = c.createOscillator();
        const g = c.createGain();
        o.type = 'sawtooth';
        o.frequency.value = 760;
        g.gain.setValueAtTime(0.0001, c.currentTime);
        g.gain.linearRampToValueAtTime(0.1, c.currentTime + 0.05);
        o.connect(g);
        g.connect(c.destination);
        o.start();
        alarmOsc = o;
        alarmGain = g;
        audible = true;
      } catch (e) {
        alarmOsc = null;
        alarmGain = null;
      }
    }
    let hi = true;
    alarmTimer = window.setInterval(() => {
      if (!alarmOsc) return;
      const ctx = ensureAudio() || c;
      if (!ctx) return;
      const t = ctx.currentTime;
      hi = !hi;
      try {
        alarmOsc.frequency.linearRampToValueAtTime(hi ? 1180 : 760, t + 0.28);
      } catch (e) { /* ignore */ }
    }, 340);
    vibrate([350, 150, 350, 150, 700]);
    alarmOn = true;
    document.body.classList.add('alarm-on');
    alarmBtn.textContent = 'Stop alarm';
    alarmHint.textContent = audible
      ? 'Alarm sounding. Tap again to stop.'
      : 'Alarm is visual only in this browser. Tap again to stop.';
    clearTimeout(alarmTimeout);
    alarmTimeout = window.setTimeout(stopAlarm, 30000);
  }

  function stopAlarm() {
    clearInterval(alarmTimer);
    clearTimeout(alarmTimeout);
    alarmTimer = 0;
    alarmTimeout = 0;
    if (alarmOsc && alarmGain) {
      try {
        const c = ensureAudio();
        if (c) {
          alarmGain.gain.cancelScheduledValues(c.currentTime);
          alarmGain.gain.setTargetAtTime(0.0001, c.currentTime, 0.02);
          alarmOsc.stop(c.currentTime + 0.12);
        }
      } catch (e) { /* already stopped */ }
    }
    alarmOsc = null;
    alarmGain = null;
    if (navigator.vibrate) {
      try { navigator.vibrate(0); } catch (e) { /* ignore */ }
    }
    alarmOn = false;
    document.body.classList.remove('alarm-on');
    if (alarmBtn) {
      alarmBtn.textContent = 'Sound alarm';
      alarmHint.textContent = 'Runs for 30 seconds or until you stop it.';
    }
  }

  // --------------------------------------------------------------------------
  // Wake lock
  // --------------------------------------------------------------------------

  let wakeLock = null;

  async function updateWakeLock() {
    const need = !!(state.settings.keepAwake && (isActive() || cam.active || cam.recording));
    try {
      if (need) {
        if (!wakeLock && 'wakeLock' in navigator) {
          wakeLock = await navigator.wakeLock.request('screen');
          const acquired = wakeLock;
          acquired.addEventListener('release', () => {
            if (wakeLock === acquired) wakeLock = null;
          });
        }
      } else if (wakeLock) {
        const old = wakeLock;
        wakeLock = null;
        await old.release().catch(() => {});
      }
    } catch (e) {
      wakeLock = null;
    }
  }

  // --------------------------------------------------------------------------
  // Film: POV recorder with burned-in HUD
  // --------------------------------------------------------------------------

  const filmHead = $('#filmHead');
  const filmIntro = $('#filmIntro');
  const filmStage = $('#filmStage');
  const camFrame = $('#camFrame');
  const camCanvas = $('#camCanvas');
  const camStatus = $('#camStatus');
  const formatSeg = $('#formatSeg');
  const openCamBtn = $('#openCamBtn');
  const recBtn = $('#recBtn');
  const torchBtn = $('#torchBtn');
  const flipBtn = $('#flipBtn');
  const closeCamBtn = $('#closeCamBtn');
  const recHint = $('#recHint');
  const clipCard = $('#clipCard');
  const clipVideo = $('#clipVideo');
  const clipMeta = $('#clipMeta');
  const clipDownload = $('#clipDownload');
  const clipShareBtn = $('#clipShareBtn');
  const clipDiscardBtn = $('#clipDiscardBtn');

  const CANVAS_SIZE = {
    vertical: { w: 1080, h: 1920 },
    wide: { w: 1920, h: 1080 },
  };

  const cam = {
    active: false,
    opening: false,
    stream: null,
    videoEl: null,
    facing: 'environment',
    torchOn: false,
    torchSupported: false,
    raf: 0,
    lastDraw: 0,
    recorder: null,
    recStream: null,
    chunks: [],
    recording: false,
    saving: false,
    discardOnStop: false,
    recStart: 0,
    recStop: 0,
    recMime: '',
    clipBlob: null,
    clipUrl: '',
    clipName: '',
    leftWhileRecording: false,
  };

  function setupCanvas() {
    const size = CANVAS_SIZE[state.settings.format] || CANVAS_SIZE.vertical;
    if (camCanvas.width !== size.w) camCanvas.width = size.w;
    if (camCanvas.height !== size.h) camCanvas.height = size.h;
  }

  function renderFormatSeg() {
    $$('#formatSeg button').forEach((btn) => {
      const on = btn.dataset.format === state.settings.format;
      btn.classList.toggle('active', on);
      btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
  }

  async function ensureCanvasFonts() {
    if (!document.fonts || !document.fonts.load) return;
    try {
      await Promise.all([
        document.fonts.load('900 100px "Barlow Condensed"'),
        document.fonts.load('800 60px "Barlow Condensed"'),
        document.fonts.load('700 40px "Barlow Condensed"'),
        document.fonts.load('600 26px "Barlow"'),
        document.fonts.load('500 30px "Barlow"'),
      ]);
    } catch (e) { /* fall back to system fonts */ }
  }

  function updateFilmTabIndicator() {
    const filmTab = document.querySelector('.tab[data-tab="film"]');
    if (filmTab) filmTab.classList.toggle('has-live', !!(cam.active || cam.recording));
  }

  function setCamSideLocked(locked) {
    flipBtn.disabled = locked;
    closeCamBtn.disabled = locked;
    flipBtn.classList.toggle('is-locked', locked);
    closeCamBtn.classList.toggle('is-locked', locked);
  }

  function renderTorchBtn() {
    torchBtn.hidden = !cam.torchSupported;
    torchBtn.classList.toggle('is-on', cam.torchOn);
    torchBtn.innerHTML = `<svg class="icon icon-sm"><use href="#i-bolt"/></svg> ${cam.torchOn ? 'Torch on' : 'Torch off'}`;
  }

  function cameraErrorMessage(err) {
    const name = err && err.name;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      if (!window.isSecureContext) {
        return 'Camera access needs HTTPS. Open the app from its hosted https:// link, not a plain file or LAN address.';
      }
      return 'This browser doesn’t allow in-app camera recording. Use the stock camera app and Sync camera now in Log instead.';
    }
    if (name === 'NotAllowedError' || name === 'PermissionDeniedError' || name === 'SecurityError') {
      return 'Camera or mic permission was blocked. Allow it from the lock icon in the browser’s address bar, then try again.';
    }
    if (name === 'NotFoundError' || name === 'DevicesNotFoundError') return 'No usable camera found on this device.';
    if (name === 'NotReadableError' || name === 'TrackStartError') return 'The camera is busy in another app. Close it and try again.';
    return 'Camera could not start. ' + (err && err.message ? err.message : 'Try again.');
  }

  function stopStreamOnly() {
    if (cam.stream) {
      cam.stream.getTracks().forEach((t) => {
        try { t.stop(); } catch (e) { /* ignore */ }
      });
    }
    cam.stream = null;
    cam.videoEl = null;
    cam.torchOn = false;
    cam.torchSupported = false;
  }

  function cleanupRecStream() {
    if (cam.recStream) {
      cam.recStream.getVideoTracks().forEach((t) => {
        try { t.stop(); } catch (e) { /* ignore */ }
      });
    }
    cam.recStream = null;
  }

  async function startStream(facing) {
    stopStreamOnly();
    const videoConstraints = {
      facingMode: { ideal: facing },
      width: { ideal: 1920 },
      height: { ideal: 1080 },
      frameRate: { ideal: 30 },
    };
    const audioConstraints = { echoCancellation: true, noiseSuppression: true, autoGainControl: true };

    let stream = null;
    let lastErr = null;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: videoConstraints, audio: audioConstraints });
    } catch (err) {
      lastErr = err;
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: videoConstraints, audio: false });
      } catch (err2) {
        lastErr = err2;
      }
    }

    if (!stream) {
      cam.opening = false;
      cam.active = false;
      if (cam.raf) cancelAnimationFrame(cam.raf);
      cam.raf = 0;
      camStatus.hidden = false;
      camStatus.classList.add('is-error');
      camStatus.textContent = cameraErrorMessage(lastErr) + ' Tap to try again.';
      recBtn.disabled = true;
      setCamSideLocked(false);
      updateWakeLock();
      updateFilmTabIndicator();
      return false;
    }

    const videoEl = document.createElement('video');
    videoEl.muted = true;
    videoEl.playsInline = true;
    videoEl.setAttribute('playsinline', '');
    videoEl.autoplay = true;
    videoEl.srcObject = stream;
    try {
      await videoEl.play();
    } catch (e) { /* muted inline video normally plays; the draw loop checks readyState anyway */ }

    cam.stream = stream;
    cam.videoEl = videoEl;
    cam.facing = facing;

    const vt = stream.getVideoTracks()[0];
    let caps = {};
    try {
      caps = vt && typeof vt.getCapabilities === 'function' ? vt.getCapabilities() : {};
    } catch (e) { caps = {}; }
    cam.torchSupported = !!(caps && caps.torch);
    cam.torchOn = false;
    renderTorchBtn();

    camStatus.hidden = true;
    camStatus.classList.remove('is-error');
    cam.lastDraw = 0;
    recBtn.disabled = false;
    setCamSideLocked(false);
    recHint.textContent =
      'Tap the button to roll. Recording saves 1080p video' +
      (stream.getAudioTracks().length ? ' with mic audio.' : ' with no audio.') +
      ' Keep this screen on.';
    updateWakeLock();
    return true;
  }

  async function openCamera() {
    if (cam.opening || cam.active) return;
    cam.opening = true;
    filmHead.hidden = true;
    filmIntro.hidden = true;
    filmStage.hidden = false;
    camStatus.hidden = false;
    window.scrollTo(0, 0);
    camStatus.classList.remove('is-error');
    camStatus.textContent = 'Opening camera…';
    recBtn.disabled = true;
    setCamSideLocked(false);

    await ensureCanvasFonts();
    setupCanvas();
    cam.active = true;
    cam.lastDraw = 0;
    if (!cam.raf) cam.raf = requestAnimationFrame(drawLoop);
    updateFilmTabIndicator();

    await startStream(cam.facing);
    cam.opening = false;
    updateFilmTabIndicator();
  }

  async function flipCamera() {
    if (cam.recording || cam.saving || cam.opening || !cam.stream) return;
    const previous = cam.facing;
    const next = previous === 'environment' ? 'user' : 'environment';
    cam.opening = true;
    recBtn.disabled = true;
    setCamSideLocked(true);
    camStatus.hidden = false;
    camStatus.classList.remove('is-error');
    camStatus.textContent = 'Switching camera…';
    const ok = await startStream(next);
    if (!ok) {
      camStatus.textContent = 'Switching camera…';
      const restored = await startStream(previous);
      if (restored) toast('That camera isn’t available. Back to the previous one.');
    }
    cam.opening = false;
    if (cam.stream) recBtn.disabled = false;
    updateWakeLock();
  }

  async function toggleTorch() {
    if (!cam.stream || !cam.torchSupported) return;
    const vt = cam.stream.getVideoTracks()[0];
    if (!vt) return;
    const next = !cam.torchOn;
    try {
      await vt.applyConstraints({ advanced: [{ torch: next }] });
      cam.torchOn = next;
      renderTorchBtn();
    } catch (e) {
      toast('Torch is not available on this camera.');
    }
  }

  function closeCamera(force = false) {
    if (cam.recording) {
      if (!force) {
        toast('Stop the clip first — tap the record button.');
        return;
      }
      stopRecording(true);
    }
    cam.active = false;
    if (cam.raf) cancelAnimationFrame(cam.raf);
    cam.raf = 0;
    stopStreamOnly();
    camStatus.hidden = true;
    camStatus.classList.remove('is-error');
    filmStage.hidden = true;
    filmHead.hidden = false;
    filmIntro.hidden = false;
    recBtn.classList.remove('is-recording');
    recBtn.setAttribute('aria-label', 'Start recording');
    recBtn.disabled = true;
    setCamSideLocked(false);
    cam.opening = false;
    updateWakeLock();
    updateFilmTabIndicator();
  }

  function pickRecorderMime() {
    if (!window.MediaRecorder) return '';
    const candidates = [
      'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
      'video/mp4;codecs=avc1.4D401F,mp4a.40.2',
      'video/mp4',
      'video/webm;codecs=vp9,opus',
      'video/webm;codecs=vp8,opus',
      'video/webm',
    ];
    for (const c of candidates) {
      try {
        if (MediaRecorder.isTypeSupported(c)) return c;
      } catch (e) { /* keep looking */ }
    }
    return '';
  }

  function startRecording() {
    if (!cam.stream || cam.recording || cam.saving) return;
    if (!window.MediaRecorder || typeof camCanvas.captureStream !== 'function') {
      toast('Recording is not supported in this browser. Try Chrome, Edge or Safari on a recent phone.');
      return;
    }

    let recStream = null;
    let recorder = null;
    let silentOnly = false;
    try {
      recStream = camCanvas.captureStream(30);
      const mime = pickRecorderMime();
      const options = { videoBitsPerSecond: 8000000 };
      if (mime) options.mimeType = mime;
      const audioTrack = cam.stream.getAudioTracks()[0];
      if (audioTrack) recStream.addTrack(audioTrack);
      try {
        recorder = new MediaRecorder(recStream, options);
      } catch (firstErr) {
        // Some browsers reject camera audio tracks on a canvas stream — fall back to silent video.
        if (!audioTrack) throw firstErr;
        cleanupRecStreamOf(recStream);
        recStream = camCanvas.captureStream(30);
        recorder = new MediaRecorder(recStream, options);
        silentOnly = true;
      }
    } catch (err) {
      cleanupRecStreamOf(recStream);
      toast('Could not start recording: ' + (err && err.message ? err.message : 'unknown error'));
      return;
    }
    if (silentOnly) toast('Recording without audio — this browser blocks mic audio in canvas recordings.');

    cam.recStream = recStream;
    cam.recorder = recorder;
    cam.chunks = [];
    cam.discardOnStop = false;
    cam.recording = true;
    cam.saving = false;
    cam.leftWhileRecording = false;
    cam.recStart = Date.now();
    cam.recStop = 0;
    cam.recMime = recorder.mimeType || (options.mimeType || 'video/webm');

    recorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) cam.chunks.push(e.data);
    };
    recorder.onerror = (e) => {
      console.warn('MediaRecorder error', e);
      toast('Recording error — the clip may be incomplete.');
    };
    recorder.onstop = onRecorderStop;

    try {
      recorder.start(1000);
    } catch (err) {
      cam.recording = false;
      cleanupRecStream();
      cam.recorder = null;
      toast('Could not start recording. Close other camera apps and try again.');
      return;
    }

    // The clip's timecode becomes the CAM sync for markers and edit notes.
    state.cameraStartAt = cam.recStart;
    save();

    recBtn.classList.add('is-recording');
    recBtn.setAttribute('aria-label', 'Stop recording');
    setCamSideLocked(true);
    recHint.textContent = 'Recording. Keep this screen on. Tap the square to stop and save.';
    vibrate(25);
    updateWakeLock();
    updateCamSyncUi();
    renderGame();
  }

  function cleanupRecStreamOf(stream) {
    if (!stream) return;
    try {
      stream.getVideoTracks().forEach((t) => t.stop());
    } catch (e) { /* ignore */ }
  }

  function stopRecording(discard = false) {
    if (!cam.recorder || !cam.recording) return;
    cam.recStop = Date.now();
    cam.discardOnStop = !!discard;
    cam.recording = false;
    cam.saving = !discard;
    recBtn.disabled = true;
    recBtn.classList.remove('is-recording');
    recBtn.setAttribute('aria-label', 'Start recording');
    recHint.textContent = discard ? 'Discarding clip…' : 'Saving clip…';
    try {
      cam.recorder.stop();
    } catch (e) {
      cam.recorder = null;
      cam.saving = false;
      cleanupRecStream();
      recBtn.disabled = !cam.stream;
      recHint.textContent = 'Could not finish the clip.';
    }
    updateWakeLock();
  }

  function onRecorderStop() {
    const discard = cam.discardOnStop;
    cam.discardOnStop = false;
    cleanupRecStream();
    cam.recorder = null;
    cam.recording = false;
    cam.saving = false;

    const mimeBase = (cam.recMime || 'video/webm').split(';')[0] || 'video/webm';
    const blob = new Blob(cam.chunks, { type: mimeBase });
    cam.chunks = [];
    const stopAt = cam.recStop || Date.now();

    recBtn.classList.remove('is-recording');
    recBtn.setAttribute('aria-label', 'Start recording');
    recBtn.disabled = !cam.stream;
    setCamSideLocked(false);
    recHint.textContent = cam.stream
      ? 'Clip saved below. Tap the button to roll another.'
      : 'Clip saved below.';
    updateWakeLock();

    if (discard || !blob.size) {
      if (!discard) toast('The clip was empty — nothing saved.');
      return;
    }

    const ext = mimeBase.includes('mp4') ? 'mp4' : 'webm';
    const name = `manhunt-pov-${fileDate(cam.recStart)}-${fileTime(cam.recStart)}.${ext}`;
    if (cam.clipUrl) URL.revokeObjectURL(cam.clipUrl);
    cam.clipBlob = blob;
    cam.clipUrl = URL.createObjectURL(blob);
    cam.clipName = name;

    let poster = '';
    try { poster = camCanvas.toDataURL('image/jpeg', 0.82); } catch (e) { poster = ''; }

    clipVideo.pause?.();
    clipVideo.removeAttribute('poster');
    clipVideo.src = cam.clipUrl;
    if (poster) clipVideo.poster = poster;
    clipVideo.load?.();

    clipDownload.href = cam.clipUrl;
    clipDownload.download = name;
    const durMs = Math.max(0, stopAt - cam.recStart);
    clipMeta.textContent = `${fmtOffset(durMs).slice(3)} · ${(blob.size / 1048576).toFixed(1)} MB · .${ext}`;
    clipShareBtn.hidden = !canShareClip(blob, name);

    clipCard.hidden = false;
    clipCard.scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth', block: 'nearest' });
  }

  function canShareClip(blob, name) {
    try {
      if (!navigator.canShare || typeof File !== 'function') return false;
      const file = new File([blob], name, { type: blob.type || 'video/webm' });
      return navigator.canShare({ files: [file] });
    } catch (e) {
      return false;
    }
  }

  async function shareClip() {
    if (!cam.clipBlob) return;
    try {
      const file = new File([cam.clipBlob], cam.clipName, { type: cam.clipBlob.type || 'video/webm' });
      await navigator.share({ files: [file], title: 'Manhunt POV clip' });
    } catch (e) {
      if (e && e.name !== 'AbortError') toast('Sharing is not available here — save the clip instead.');
    }
  }

  function discardClip() {
    if (cam.clipUrl) URL.revokeObjectURL(cam.clipUrl);
    cam.clipUrl = '';
    cam.clipBlob = null;
    cam.clipName = '';
    clipVideo.pause?.();
    clipVideo.removeAttribute('src');
    clipVideo.removeAttribute('poster');
    clipVideo.load?.();
    clipCard.hidden = true;
    clipShareBtn.hidden = true;
  }

  // ---- HUD drawing ----------------------------------------------------------

  function setCanvasFont(ctx, weight, size, family, spacing = '0px') {
    ctx.font = `${weight} ${size}px ${family}`;
    if ('letterSpacing' in ctx) ctx.letterSpacing = spacing;
  }

  function roundedRectPath(ctx, x, y, w, h, r) {
    const rr = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + rr, y);
    ctx.arcTo(x + w, y, x + w, y + h, rr);
    ctx.arcTo(x + w, y + h, x, y + h, rr);
    ctx.arcTo(x, y + h, x, y, rr);
    ctx.arcTo(x, y, x + w, y, rr);
    ctx.closePath();
  }

  function drawHud() {
    const ctx = camCanvas.getContext('2d');
    if (!ctx) return;
    const W = camCanvas.width;
    const H = camCanvas.height;
    const now = Date.now();
    const vertical = H > W;

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.fillStyle = '#04070c';
    ctx.fillRect(0, 0, W, H);

    const v = cam.videoEl;
    if (v && v.readyState >= 2 && v.videoWidth > 0 && v.videoHeight > 0) {
      const vw = v.videoWidth;
      const vh = v.videoHeight;
      const scale = Math.max(W / vw, H / vh);
      const sw = W / scale;
      const sh = H / scale;
      try {
        ctx.drawImage(v, (vw - sw) / 2, (vh - sh) / 2, sw, sh, 0, 0, W, H);
      } catch (e) { /* frame not ready */ }
    }

    const snap = clockSnapshot(now);
    const g = state.game;
    const top = vertical ? 64 : 52;
    const bottom = vertical ? 94 : 66;
    const mx = vertical ? 56 : 64;

    // Legibility gradients
    let grad = ctx.createLinearGradient(0, 0, 0, H * 0.25);
    grad.addColorStop(0, 'rgba(4,7,12,0.88)');
    grad.addColorStop(0.55, 'rgba(4,7,12,0.4)');
    grad.addColorStop(1, 'rgba(4,7,12,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H * 0.25);

    grad = ctx.createLinearGradient(0, H * 0.66, 0, H);
    grad.addColorStop(0, 'rgba(4,7,12,0)');
    grad.addColorStop(0.5, 'rgba(4,7,12,0.64)');
    grad.addColorStop(1, 'rgba(4,7,12,0.94)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, H * 0.66, W, H * 0.34);

    // Phase accent strip
    ctx.fillStyle = snap.accent;
    ctx.fillRect(0, 0, W, 10);

    ctx.shadowColor = 'rgba(0,0,0,0.62)';
    ctx.shadowBlur = 14;
    ctx.shadowOffsetY = 3;

    // ---- Top left: brand
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillStyle = '#f4efe4';
    setCanvasFont(ctx, 800, vertical ? 66 : 60, '"Barlow Condensed", sans-serif', '2px');
    ctx.fillText('MANHUNT', mx, top);

    ctx.fillStyle = 'rgba(244,239,228,0.76)';
    setCanvasFont(ctx, 600, vertical ? 25 : 23, '"Barlow", sans-serif', '3px');
    ctx.fillText('PARIS · ' + dateUpper(now), mx + 2, top + (vertical ? 74 : 66));

    // ---- Top right: REC pill + camera clock
    const rightX = W - mx;
    const camElapsed = cam.recording && cam.recStart ? Math.max(0, now - cam.recStart) : 0;
    const camY = top + (vertical ? 74 : 66);

    if (cam.recording) {
      const pillH = vertical ? 54 : 48;
      const pillFont = vertical ? 32 : 28;
      setCanvasFont(ctx, 700, pillFont, '"Barlow Condensed", sans-serif', '2px');
      const recWidth = ctx.measureText('REC').width;
      const pillW = recWidth + (vertical ? 78 : 68);
      const px = rightX - pillW;
      const py = top - 2;
      ctx.save();
      ctx.shadowColor = 'transparent';
      ctx.fillStyle = 'rgba(4,7,12,0.58)';
      roundedRectPath(ctx, px, py, pillW, pillH, 999);
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,106,43,0.7)';
      ctx.lineWidth = 2;
      roundedRectPath(ctx, px, py, pillW, pillH, 999);
      ctx.stroke();
      ctx.fillStyle = Math.floor(now / 500) % 2 === 0 ? '#ff4b3a' : 'rgba(255,75,58,0.35)';
      ctx.beginPath();
      ctx.arc(px + (vertical ? 25 : 22), py + pillH / 2, 7, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      ctx.fillStyle = '#ffc4b0';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      setCanvasFont(ctx, 700, pillFont, '"Barlow Condensed", sans-serif', '2px');
      ctx.fillText('REC', px + (vertical ? 42 : 38), py + pillH / 2 + 1);
      ctx.textAlign = 'right';
      ctx.textBaseline = 'top';
    } else {
      ctx.fillStyle = 'rgba(244,239,228,0.62)';
      ctx.textAlign = 'right';
      ctx.textBaseline = 'top';
      setCanvasFont(ctx, 700, vertical ? 30 : 28, '"Barlow Condensed", sans-serif', '4px');
      ctx.fillText('STANDBY', rightX, top + 6);
    }

    ctx.textAlign = 'right';
    ctx.textBaseline = 'top';
    ctx.fillStyle = '#f4efe4';
    setCanvasFont(ctx, 700, vertical ? 40 : 36, '"Barlow Condensed", sans-serif', '1.5px');
    ctx.fillText(`CAM ${fmtOffset(camElapsed)}`, rightX, camY);
    ctx.fillStyle = 'rgba(244,239,228,0.68)';
    setCanvasFont(ctx, 500, vertical ? 24 : 22, '"Barlow", sans-serif', '0.5px');
    ctx.fillText(fmtParisTime(now, true), rightX, camY + (vertical ? 48 : 44));

    // ---- Bottom: phase, countdown, sublabel
    const subY = H - bottom;
    const timerSize = vertical ? 196 : 168;
    const timerY = subY - (vertical ? 46 : 38);
    const labelY = timerY - (vertical ? 172 : 144);

    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = snap.accent;
    setCanvasFont(ctx, 700, vertical ? 36 : 32, '"Barlow Condensed", sans-serif', '6px');
    ctx.fillText(snap.hudPhase, mx, labelY);

    ctx.fillStyle = snap.paused ? 'rgba(244,239,228,0.72)' : '#f4efe4';
    setCanvasFont(ctx, 900, timerSize, '"Barlow Condensed", sans-serif', '0px');
    ctx.fillText(snap.timerText, mx - 4, timerY);

    ctx.fillStyle = 'rgba(244,239,228,0.86)';
    setCanvasFont(ctx, 500, vertical ? 31 : 28, '"Barlow", sans-serif', '0.4px');
    ctx.fillText(snap.hudSub, mx + 2, subY);

    // ---- Bottom right: round elapsed
    if (g.roundStartedAt != null) {
      const endAt = g.endedAt != null ? g.endedAt : now;
      const elapsed = Math.max(0, endAt - g.roundStartedAt);
      ctx.textAlign = 'right';
      ctx.fillStyle = 'rgba(244,239,228,0.64)';
      setCanvasFont(ctx, 600, vertical ? 23 : 21, '"Barlow", sans-serif', '4px');
      ctx.fillText('ROUND', rightX, subY - (vertical ? 60 : 54));
      ctx.fillStyle = '#f4efe4';
      setCanvasFont(ctx, 700, vertical ? 52 : 46, '"Barlow Condensed", sans-serif', '1.5px');
      ctx.fillText('+' + fmtOffset(elapsed), rightX + 2, subY + 1);
    }

    ctx.shadowColor = 'transparent';
    ctx.shadowBlur = 0;
    ctx.shadowOffsetY = 0;
  }

  function drawLoop(ts) {
    if (!cam.active) return;
    cam.raf = requestAnimationFrame(drawLoop);
    if (ts - cam.lastDraw < 32) return;
    cam.lastDraw = ts;
    drawHud();
  }

  // --------------------------------------------------------------------------
  // Tabs
  // --------------------------------------------------------------------------

  const tabButtons = $$('.tab');
  const views = $$('.view');
  let currentTab = 'game';

  function switchTab(tab, options = {}) {
    if (!tab || tab === currentTab) return;
    if (cam.recording && tab !== 'film') {
      toast('Recording — stop the clip before leaving Film.');
      return;
    }
    currentTab = tab;
    views.forEach((v) => {
      v.hidden = v.dataset.view !== tab;
    });
    tabButtons.forEach((btn) => {
      const on = btn.dataset.tab === tab;
      btn.classList.toggle('is-active', on);
      if (on) btn.setAttribute('aria-current', 'page');
      else btn.removeAttribute('aria-current');
    });
    if (!options.keepScroll) window.scrollTo(0, 0);
    if (tab === 'game') renderGame();
    else if (tab === 'teams') renderTeams();
    else if (tab === 'log') renderLog();
    else if (tab === 'kit') renderKit();
  }

  // --------------------------------------------------------------------------
  // Tick loop
  // --------------------------------------------------------------------------

  function tick() {
    const now = Date.now();
    if (isActive() && !state.game.paused) {
      checkPhase(now);
      const rem = Math.max(0, (state.game.phaseEndsAt || now) - now);
      const sec = Math.ceil(rem / 1000);
      if (state.game.phase !== 'ended' && sec > 0 && sec <= 10 && sec !== lastTickSec) {
        lastTickSec = sec;
        cue('tick');
        if (sec <= 5) vibrate(18);
      }
    }
    renderGame(now);
    updateHeaderClock(now);
    updateDocumentTitle(now);
    if (currentTab === 'log') updateCamSyncUi(now);
    if (soundBtn && soundIconOn && soundIconOff) {
      // Sound UI is event-driven; nothing per tick.
    }
  }

  // --------------------------------------------------------------------------
  // Reset everything
  // --------------------------------------------------------------------------

  function resetAllData() {
    if (cam.recording) {
      toast('Stop the recording before resetting.');
      return;
    }
    if (!confirm('Reset everything? Players, roles, timeline, tags and settings will be cleared.')) return;
    stopAlarm();
    if (cam.active) closeCamera(true);
    discardClip();
    try { localStorage.removeItem(KEY); } catch (e) { /* ignore */ }
    state = freshState();
    save();
    lastPin = null;
    lastTickSec = null;
    modalPlayerId = null;
    lastRevealedId = null;
    roleModal.hidden = true;
    document.body.style.overflow = '';
    setupCanvas();
    renderFormatSeg();
    renderSoundUi();
    renderTeams();
    renderLog();
    renderKit();
    renderGame();
    if (currentTab !== 'game') switchTab('game');
    else window.scrollTo(0, 0);
    updateWakeLock();
    toast('Everything reset.');
  }

  // --------------------------------------------------------------------------
  // Event wiring
  // --------------------------------------------------------------------------

  function bindEvents() {
    // Tabs
    tabButtons.forEach((btn) => btn.addEventListener('click', () => switchTab(btn.dataset.tab)));

    // Header sound
    soundBtn.addEventListener('click', () => setSound(!state.settings.sound));

    // Game
    startBtn.addEventListener('click', startRound);
    pauseBtn.addEventListener('click', togglePause);
    endBtn.addEventListener('click', endRoundEarly);
    hideMinus.addEventListener('click', () => {
      if (isActive()) return;
      state.settings.hideMin = clamp(state.settings.hideMin - 1, 1, 30);
      save();
      renderGame();
    });
    hidePlus.addEventListener('click', () => {
      if (isActive()) return;
      state.settings.hideMin = clamp(state.settings.hideMin + 1, 1, 30);
      save();
      renderGame();
    });
    roundMinus.addEventListener('click', () => {
      if (isActive()) return;
      state.settings.roundMin = clamp(state.settings.roundMin - 5, 5, 180);
      save();
      renderGame();
    });
    roundPlus.addEventListener('click', () => {
      if (isActive()) return;
      state.settings.roundMin = clamp(state.settings.roundMin + 5, 5, 180);
      save();
      renderGame();
    });
    $('#sharePinGameBtn').addEventListener('click', () => pinFlow('copy'));
    $('#gotoFilmBtn').addEventListener('click', () => switchTab('film'));

    // Teams
    addPlayerForm.addEventListener('submit', (e) => {
      e.preventDefault();
      addPlayer(playerNameInput.value);
    });
    playerList.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-remove]');
      if (btn) removePlayer(btn.dataset.remove);
    });
    huntersMinus.addEventListener('click', () => changeHunterCount(-1));
    huntersPlus.addEventListener('click', () => changeHunterCount(1));
    drawBtn.addEventListener('click', () => drawTeams(true));
    redealBtn.addEventListener('click', () => drawTeams(true));
    roleCards.addEventListener('click', (e) => {
      const card = e.target.closest('[data-reveal]');
      if (card) openRoleModal(card.dataset.reveal);
    });

    // Role modal
    roleRevealBtn.addEventListener('click', revealCurrentRole);
    roleCancelBtn.addEventListener('click', closeRoleModal);
    roleCloseBtn.addEventListener('click', closeRoleModal);
    roleHideBtn.addEventListener('click', closeRoleModal);
    roleModal.addEventListener('click', (e) => {
      if (e.target === roleModal) closeRoleModal();
    });

    // Film
    formatSeg.addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-format]');
      if (!btn || cam.active) return;
      const fmt = btn.dataset.format === 'wide' ? 'wide' : 'vertical';
      if (fmt === state.settings.format) return;
      state.settings.format = fmt;
      save();
      renderFormatSeg();
      setupCanvas();
      cue('tap');
    });
    openCamBtn.addEventListener('click', openCamera);
    camStatus.addEventListener('click', () => {
      if (camStatus.classList.contains('is-error') && !cam.opening && !cam.stream) openCamera();
    });
    recBtn.addEventListener('click', () => {
      if (cam.recording) stopRecording(false);
      else if (cam.stream && !cam.saving) startRecording();
    });
    torchBtn.addEventListener('click', toggleTorch);
    flipBtn.addEventListener('click', flipCamera);
    closeCamBtn.addEventListener('click', () => closeCamera(false));
    clipShareBtn.addEventListener('click', shareClip);
    clipDiscardBtn.addEventListener('click', () => {
      discardClip();
      toast('Clip discarded.');
    });

    // Log
    const pickHandler = (e) => {
      const chip = e.target.closest('[data-pick]');
      if (chip) {
        const kind = chip.dataset.pick;
        const id = chip.dataset.id;
        const picks = state.settings.picks;
        picks[kind] = picks[kind] === id ? null : id;
        save();
        cue('tap');
        renderPicks();
        return;
      }
      const goto = e.target.closest('[data-goto]');
      if (goto) switchTab(goto.dataset.goto);
    };
    pickHunterEl.addEventListener('click', pickHandler);
    pickRunnerEl.addEventListener('click', pickHandler);
    logTagBtn.addEventListener('click', logTag);
    scoreboardEl.addEventListener('click', (e) => {
      if (e.target.closest('[data-action="undo-tag"]')) undoLastTag();
    });
    syncNowBtn.addEventListener('click', () => {
      if (state.cameraStartAt != null) {
        if (!confirm('Re-sync the camera to right now? Earlier markers keep the offsets they already have.')) return;
      }
      setCameraStart(Date.now());
      cue('tap');
      toast('Camera synced — CAM starts now.');
    });
    syncClearBtn.addEventListener('click', () => {
      setCameraStart(null);
      cue('tap');
      toast('Camera sync cleared. Old markers keep their offsets.');
    });
    $('#markerGrid').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-marker]');
      if (btn) logMarker(btn.dataset.marker);
    });
    $('#noteForm').addEventListener('submit', (e) => {
      e.preventDefault();
      const input = $('#noteInput');
      if (addNote(input.value)) input.value = '';
    });
    timelineEl.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-del]');
      if (btn) removeEvent(btn.dataset.del);
    });
    copyNotesBtn.addEventListener('click', copyNotes);
    downloadNotesBtn.addEventListener('click', downloadNotes);

    // Kit
    buddyInput.addEventListener('input', () => {
      state.settings.buddy = buddyInput.value.slice(0, 40);
      save();
    });
    textPinBtn.addEventListener('click', () => pinFlow('sms'));
    waPinBtn.addEventListener('click', () => pinFlow('wa'));
    copyPinBtn.addEventListener('click', () => pinFlow('copy'));
    alarmBtn.addEventListener('click', () => {
      if (alarmOn) stopAlarm();
      else startAlarm();
    });
    checklistEl.addEventListener('change', (e) => {
      const input = e.target.closest('input[data-check]');
      if (!input) return;
      const idx = Number(input.dataset.check);
      if (Number.isInteger(idx) && idx >= 0 && idx < CHECKLIST.length) {
        state.settings.checklist[idx] = input.checked;
        save();
        renderCheckCount();
      }
    });
    soundSwitch.addEventListener('click', () => setSound(!state.settings.sound));
    wakeSwitch.addEventListener('click', toggleWake);
    resetBtn.addEventListener('click', resetAllData);

    // Global
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !roleModal.hidden) closeRoleModal();
    });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        if (cam.recording) cam.leftWhileRecording = true;
        return;
      }
      tick();
      updateWakeLock();
      if (cam.recording && cam.leftWhileRecording) {
        cam.leftWhileRecording = false;
        toast('You left the app while recording — the clip may have frozen frames.');
      }
    });
    window.addEventListener('beforeunload', (e) => {
      if (cam.recording) {
        e.preventDefault();
        e.returnValue = '';
      }
    });
    // Wake lock requests can be rejected before the first gesture (e.g. after reloading mid-round). Retry on any tap.
    document.addEventListener('pointerdown', () => {
      if (!wakeLock) updateWakeLock();
    }, { passive: true, capture: true });
  }

  // --------------------------------------------------------------------------
  // Init
  // --------------------------------------------------------------------------

  function init() {
    setupCanvas();
    renderFormatSeg();
    renderTeams();
    renderLog();
    renderKit();
    renderSoundUi();
    bindEvents();
    tick();
    save();

    if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
      window.addEventListener('load', () => {
        navigator.serviceWorker.register('./sw.js').catch(() => {});
      });
    }

    updateWakeLock();
    setInterval(tick, 200);
  }

  init();
})();
