/* ============================================================================
   STORAGE
   ----------------------------------------------------------------------------
   Every read and write goes through this module, so the screens never know
   where data lives. Since 2.0 the working copy is held in memory only: it is
   loaded from Supabase at start (cloud.js) and every change is sent back
   there. Nothing personal is kept in this browser. The one exception is the
   exercise-image lookup cache (public catalogue links), kept in localStorage.
   ========================================================================== */

import { STORAGE_KEYS, DEFAULT_SETTINGS, APP } from './config.js';

/* --- adapters ------------------------------------------------------------ */
/* Records are kept as JSON text, so every load hands out a fresh copy —
   exactly as the localStorage version did. */
const memory = new Map();
const adapter = {
  get(key)        { return memory.has(key) ? memory.get(key) : null; },
  set(key, value) { memory.set(key, value); },
  remove(key)     { memory.delete(key); }
};

/* This browser's own storage, for the image cache only. */
const device = {
  get(key)        { try { return localStorage.getItem(key); } catch (e) { return null; } },
  set(key, value) { try { localStorage.setItem(key, value); } catch (e) { /* full or private mode */ } },
  remove(key)     { try { localStorage.removeItem(key); } catch (e) { /* private mode */ } }
};

/* --- change notifications (used by cloud.js) ----------------------------- */
let changeListener = null;
let notifyMuted = 0;

/** Register one listener for data changes: fn(kind), kind = 'data' | 'reset'. */
export function onStorageChange(fn) { changeListener = fn; }

function notify(kind = 'data') {
  if (notifyMuted || !changeListener) return;
  try { changeListener(kind); } catch (e) { console.warn('[storage] change listener failed', e); }
}

/* --- json helpers -------------------------------------------------------- */
function read(key, fallback, from = adapter) {
  try {
    const raw = from.get(key);
    if (raw === null || raw === undefined) return fallback;
    const parsed = JSON.parse(raw);
    return parsed === null || parsed === undefined ? fallback : parsed;
  } catch (e) {
    console.warn('[storage] unreadable key, using fallback:', key, e);
    return fallback;
  }
}

function write(key, value, to = adapter) {
  try {
    to.set(key, JSON.stringify(value));
    return true;
  } catch (e) {
    console.error('[storage] write failed:', key, e);
    return false;
  }
}

/* --- public API ---------------------------------------------------------- */
export const storage = {
  loadPrograms()            { return read(STORAGE_KEYS.programs, []); },
  savePrograms(programs)    { const ok = write(STORAGE_KEYS.programs, programs); notify(); return ok; },

  /** Custom + edited exercises only. Built-ins live in code. */
  loadExercises()           { return read(STORAGE_KEYS.exercises, []); },
  saveExercises(exercises)  { const ok = write(STORAGE_KEYS.exercises, exercises); notify(); return ok; },

  loadSessions()            { return read(STORAGE_KEYS.sessions, []); },
  saveSessions(sessions)    { const ok = write(STORAGE_KEYS.sessions, sessions); notify(); return ok; },

  loadSettings()            { return { ...DEFAULT_SETTINGS, ...read(STORAGE_KEYS.settings, {}) }; },
  saveSettings(settings)    { const ok = write(STORAGE_KEYS.settings, settings); notify(); return ok; },

  loadMeta()                { return read(STORAGE_KEYS.meta, { schemaVersion: APP.schemaVersion, createdAt: Date.now(), seeded: [] }); },
  saveMeta(meta)            { return write(STORAGE_KEYS.meta, meta); },

  loadImageCache()          { return read(STORAGE_KEYS.imageCache, null, device); },
  saveImageCache(cache)     { return write(STORAGE_KEYS.imageCache, cache, device); },
  clearImageCache()         { device.remove(STORAGE_KEYS.imageCache); },

  /** Run fn without firing change notifications — for writes that came from Supabase. */
  quietly(fn) {
    notifyMuted += 1;
    try { return fn(); } finally { notifyMuted -= 1; }
  },

  /* --- safety net ------------------------------------------------------- */
  /** Snapshot everything before a destructive operation (kept in Supabase as the 'backup' record). */
  makeBackup(reason) {
    const payload = {
      reason,
      takenAt: Date.now(),
      data: storage.exportAll()
    };
    const ok = write(STORAGE_KEYS.backup, payload);
    notify();
    return ok;
  },
  loadBackup()        { return read(STORAGE_KEYS.backup, null); },
  saveBackup(backup)  { if (backup) write(STORAGE_KEYS.backup, backup); else adapter.remove(STORAGE_KEYS.backup); notify(); },

  /* --- export / import -------------------------------------------------- */
  exportAll() {
    return {
      app: 'Workout Tracker',
      schemaVersion: APP.schemaVersion,
      exportedAt: new Date().toISOString(),
      programs: storage.loadPrograms(),
      exercises: storage.loadExercises(),
      sessions: storage.loadSessions(),
      settings: storage.loadSettings(),
      meta: storage.loadMeta()
    };
  },

  /**
   * Validate an imported payload before anything is written.
   * Returns { ok, errors[], warnings[], counts{} } — never mutates storage.
   */
  validateImport(payload) {
    const errors = [];
    const warnings = [];

    if (!payload || typeof payload !== 'object') {
      return { ok: false, errors: ['The file is not valid JSON object data.'], warnings, counts: {} };
    }
    if (payload.app && payload.app !== 'Workout Tracker' && payload.app !== 'REDLINE') {
      warnings.push(`File reports app "${payload.app}". Importing anyway.`);
    }
    const arrays = ['programs', 'exercises', 'sessions'];
    for (const key of arrays) {
      if (payload[key] !== undefined && !Array.isArray(payload[key])) {
        errors.push(`"${key}" must be a list.`);
      }
    }
    if (payload.settings !== undefined && (typeof payload.settings !== 'object' || Array.isArray(payload.settings))) {
      errors.push('"settings" must be an object.');
    }
    if (!payload.programs && !payload.sessions && !payload.exercises) {
      errors.push('Nothing to import: no programmes, sessions or exercises found.');
    }

    (payload.programs || []).forEach((p, i) => {
      if (!p.id || !p.name) errors.push(`Programme ${i + 1} is missing an id or name.`);
      if (p.days && !Array.isArray(p.days)) errors.push(`Programme "${p.name || i + 1}" has invalid days.`);
    });

    (payload.sessions || []).forEach((s, i) => {
      if (!s.id || !s.startedAt) errors.push(`Session ${i + 1} is missing an id or start time.`);
      if (s.logs && !Array.isArray(s.logs)) errors.push(`Session ${i + 1} has invalid logs.`);
    });

    if (payload.schemaVersion && payload.schemaVersion > APP.schemaVersion) {
      warnings.push('This file was exported by a newer version of the app. Some fields may be ignored.');
    }

    return {
      ok: errors.length === 0,
      errors,
      warnings,
      counts: {
        programs: (payload.programs || []).length,
        exercises: (payload.exercises || []).length,
        sessions: (payload.sessions || []).length
      }
    };
  },

  /** Replace everything. Caller must have validated first. Backs up automatically. */
  applyImport(payload) {
    storage.makeBackup('before-import');
    if (payload.programs) storage.savePrograms(payload.programs);
    if (payload.exercises) storage.saveExercises(payload.exercises);
    if (payload.sessions) storage.saveSessions(payload.sessions);
    if (payload.settings) storage.saveSettings({ ...DEFAULT_SETTINGS, ...payload.settings });
    storage.saveMeta({ ...storage.loadMeta(), importedAt: Date.now(), schemaVersion: APP.schemaVersion });
    return true;
  },

  /** Merge import: keeps existing records, adds anything with a new id. */
  applyMerge(payload) {
    storage.makeBackup('before-merge');
    const mergeById = (existing, incoming) => {
      const map = new Map(existing.map((x) => [x.id, x]));
      (incoming || []).forEach((x) => { if (x && x.id && !map.has(x.id)) map.set(x.id, x); });
      return Array.from(map.values());
    };
    storage.savePrograms(mergeById(storage.loadPrograms(), payload.programs));
    storage.saveExercises(mergeById(storage.loadExercises(), payload.exercises));
    storage.saveSessions(mergeById(storage.loadSessions(), payload.sessions));
    return true;
  },

  /** Wipe everything in the account (a backup is written first and kept). */
  resetAll() {
    storage.makeBackup('before-reset');
    adapter.remove(STORAGE_KEYS.programs);
    adapter.remove(STORAGE_KEYS.exercises);
    adapter.remove(STORAGE_KEYS.sessions);
    adapter.remove(STORAGE_KEYS.settings);
    adapter.remove(STORAGE_KEYS.meta);
    device.remove(STORAGE_KEYS.imageCache);
    notify('reset');
  }
};
