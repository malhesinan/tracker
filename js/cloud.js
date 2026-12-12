/* ============================================================================
   CLOUD — Supabase only.
   ----------------------------------------------------------------------------
   Data lives in one table of the shared Supabase project "Meshari
   Applications": public.tracker_records, one row per record (a programme, a
   custom exercise, a workout session, the settings profile, the last safety
   backup), the record itself as JSON. Row level security limits every row to
   its owner on a trusted device.

   At start everything is downloaded into memory (storage.js) and the screens
   work from there. For every record we keep the hash and updated_at of the
   version last agreed with Supabase. A record whose hash has moved since is
   "dirty": it is sent, and a change to it from another device is ignored
   until then (the device you are holding wins). A record that disappeared
   locally is deleted in Supabase; deletes are real deletes.

   Nothing is kept in the browser. If the connection drops, unsent changes
   wait in memory (keep the app open) and go out when it is back.
   ========================================================================== */

import { CLOUD, OLD_BROWSER_KEYS, DEFAULT_SETTINGS } from './config.js';
import { storage, onStorageChange } from './storage.js';
import { reloadFromStorage } from './store.js';

const KINDS = ['program', 'exercise', 'session', 'profile', 'backup'];
const PROFILE_ID = 'main';
const BACKUP_ID = 'last';
const PAGE = 1000;        // rows per read (Supabase returns at most 1,000)
const PUSH_BATCH = 50;    // rows per write
const FETCH_BATCH = 100;  // ids per changed-rows read

let sb = null;
let userId = null;
const known = new Map();  // 'kind:id' → { h: hash, u: updated_at } last agreed with Supabase

/* ------------------------------------------------------------------ status */
const status = { syncing: false, lastSyncAt: null, error: null, pending: 0, loaded: false };
const listeners = new Set();

export function cloudStatus() {
  return { ...status, online: navigator.onLine };
}

export function onCloudStatus(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function setStatus(patch) {
  Object.assign(status, patch);
  const snapshot = cloudStatus();
  listeners.forEach((fn) => { try { fn(snapshot); } catch (e) { /* ignore */ } });
}

/* ---------------------------------------------------------------- hashing */
/** JSON with sorted keys, so the same record always hashes the same. */
function canonical(value) {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  if (value && typeof value === 'object') {
    return '{' + Object.keys(value).sort()
      .filter((k) => value[k] !== undefined)
      .map((k) => JSON.stringify(k) + ':' + canonical(value[k])).join(',') + '}';
  }
  return JSON.stringify(value === undefined ? null : value);
}

/** cyrb53 — small, fast, good enough to spot a changed record. */
function hash(value) {
  const str = canonical(value);
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

/* ------------------------------------------------------------- local data */
function profileOf(settingsIn, seededIn) {
  const settings = { ...settingsIn };
  CLOUD.deviceOnlySettings.forEach((k) => { delete settings[k]; });
  return { settings, seeded: (seededIn || []).slice().sort() };
}

const profileFromLocal = () => profileOf(storage.loadSettings(), storage.loadMeta().seeded);

const byId = (list) => new Map((list || []).filter((x) => x && x.id).map((x) => [x.id, x]));

/** Everything that syncs, as kind → Map(id → record). */
function localSnapshot() {
  const backup = storage.loadBackup();
  return {
    program: byId(storage.loadPrograms()),
    exercise: byId(storage.loadExercises()),
    session: byId(storage.loadSessions()),
    profile: new Map([[PROFILE_ID, profileFromLocal()]]),
    backup: new Map(backup ? [[BACKUP_ID, backup]] : [])
  };
}

/** Write a snapshot into memory without triggering another sync. */
function writeSnapshot(snap) {
  storage.quietly(() => {
    storage.savePrograms(Array.from(snap.program.values()));
    storage.saveExercises(Array.from(snap.exercise.values()));
    storage.saveSessions(Array.from(snap.session.values()));
    storage.saveBackup(snap.backup.get(BACKUP_ID) || null);

    const profile = snap.profile.get(PROFILE_ID);
    if (profile) {
      storage.saveSettings({ ...storage.loadSettings(), ...(profile.settings || {}) });
      const meta = storage.loadMeta();
      const seeded = new Set([...(meta.seeded || []), ...(profile.seeded || [])]);
      storage.saveMeta({ ...meta, seeded: Array.from(seeded) });
    }
  });
}

const keyOf = (kind, id) => `${kind}:${id}`;
const splitKey = (key) => { const i = key.indexOf(':'); return [key.slice(0, i), key.slice(i + 1)]; };

/* -------------------------------------------------------------- requests */
function check(r) {
  if (r.error) {
    const e = new Error(r.error.message || 'Request failed');
    e.code = r.error.code;
    throw e;
  }
  return r.data;
}

/** A device signed out from the Devices panel reads nothing and can't write. */
async function stillTrusted() {
  try {
    const r = await sb.rpc('meshari_session_active');
    return r.error ? null : r.data === true;
  } catch (e) { return null; }
}

async function readAll(columns) {
  const rows = [];
  for (let from = 0; ; from += PAGE) {
    const page = check(await sb.from(CLOUD.table).select(columns).eq('user_id', userId)
      .order('kind').order('id').range(from, from + PAGE - 1));
    rows.push(...page);
    if (page.length < PAGE) break;
  }
  return rows;
}

/* ------------------------------------------------------------------- pull */
/**
 * Bring down what changed on other devices: list every row's updated_at,
 * download only the rows that moved, drop the ones that were deleted.
 * Returns true if data in memory changed.
 */
async function pull() {
  const list = await readAll('kind,id,updated_at');
  if (!list.length && known.size && await stillTrusted() === false) { location.reload(); return false; }

  const local = localSnapshot();
  const remote = new Set();
  const moved = {};
  let changed = false;

  list.forEach((r) => {
    if (!KINDS.includes(r.kind)) return;
    const key = keyOf(r.kind, r.id);
    remote.add(key);
    const k = known.get(key);
    if (!k || k.u !== r.updated_at) (moved[r.kind] = moved[r.kind] || []).push(r.id);
  });

  // Deleted on another device: drop it here too, unless it was edited here since.
  Array.from(known.keys()).forEach((key) => {
    if (remote.has(key)) return;
    const [kind, id] = splitKey(key);
    const mine = local[kind] && local[kind].get(id);
    if (mine && hash(mine) === known.get(key).h) { local[kind].delete(id); changed = true; }
    known.delete(key);   // an edited copy is now new: it is sent again
  });

  for (const kind of Object.keys(moved)) {
    const ids = moved[kind];
    for (let i = 0; i < ids.length; i += FETCH_BATCH) {
      const rows = check(await sb.from(CLOUD.table).select('kind,id,data,updated_at')
        .eq('user_id', userId).eq('kind', kind).in('id', ids.slice(i, i + FETCH_BATCH)));
      rows.forEach((r) => {
        const key = keyOf(kind, r.id);
        const k = known.get(key);
        const mine = local[kind].get(r.id);
        const mineHash = mine ? hash(mine) : null;
        const remoteHash = hash(r.data);
        if (mineHash === remoteHash) { known.set(key, { h: remoteHash, u: r.updated_at }); return; }
        if (k && mineHash !== k.h) { known.set(key, { h: k.h, u: r.updated_at }); return; }   // edited here: ours wins
        if (!k && mine) { known.set(key, { h: remoteHash, u: r.updated_at }); return; }       // new here too: ours wins
        local[kind].set(r.id, r.data);
        known.set(key, { h: remoteHash, u: r.updated_at });
        changed = true;
      });
    }
  }

  if (changed) writeSnapshot(local);
  return changed;
}

/* ------------------------------------------------------------------- push */
/** Send every record that changed or disappeared since it was last agreed. */
async function push() {
  const local = localSnapshot();
  const ups = [];
  const dels = {};
  let count = 0;

  KINDS.forEach((kind) => {
    local[kind].forEach((record, id) => {
      const key = keyOf(kind, id);
      const h = hash(record);
      const k = known.get(key);
      if (!k || k.h !== h) ups.push({ key, h, row: { user_id: userId, kind, id, data: record } });
    });
  });
  known.forEach((k, key) => {
    const [kind, id] = splitKey(key);
    if (kind === 'profile' || (local[kind] && local[kind].has(id))) return;
    (dels[kind] = dels[kind] || []).push(id);
  });
  Object.values(dels).forEach((ids) => { count += ids.length; });
  count += ups.length;
  setStatus({ pending: count });
  if (!count) return 0;

  // The backup holds a copy of everything, so it goes last and on its own:
  // if it fails, every other change has already been sent.
  const batches = [];
  const records = ups.filter((x) => x.row.kind !== 'backup');
  for (let i = 0; i < records.length; i += PUSH_BATCH) batches.push(records.slice(i, i + PUSH_BATCH));
  ups.filter((x) => x.row.kind === 'backup').forEach((x) => batches.push([x]));
  for (const batch of batches) {
    const now = new Date().toISOString();
    check(await sb.from(CLOUD.table).upsert(batch.map((x) => ({ ...x.row, updated_at: now })), { onConflict: 'user_id,kind,id' }));
    batch.forEach((x) => known.set(x.key, { h: x.h, u: now }));
  }
  for (const kind of Object.keys(dels)) {
    const ids = dels[kind];
    for (let i = 0; i < ids.length; i += FETCH_BATCH) {
      const part = ids.slice(i, i + FETCH_BATCH);
      check(await sb.from(CLOUD.table).delete().eq('user_id', userId).eq('kind', kind).in('id', part));
      part.forEach((id) => known.delete(keyOf(kind, id)));
    }
  }
  setStatus({ pending: 0 });
  return count;
}

/* A change made here that a running sync has not picked up yet. */
let localChange = false;

/* -------------------------------------------- changes left by version 1.x */
/*
 * Versions before 2.0 kept a full copy in this browser and synced it to the
 * old database. A change that never reached it is "dirty" there (its hash
 * differs from the one recorded as synced). Those changes are applied on top
 * of the downloaded data, so they are sent to the new table; the old copy is
 * deleted from this browser once they have gone out.
 */
let oldKeysPending = false;

function takeOldBrowserData() {
  let ls;
  try { ls = window.localStorage; ls.getItem('x'); } catch (e) { return; }
  const read = (k) => { try { return JSON.parse(ls.getItem(k)); } catch (e) { return null; } };
  const hasOld = OLD_BROWSER_KEYS.data.concat(OLD_BROWSER_KEYS.sync, OLD_BROWSER_KEYS.other).some((k) => ls.getItem(k) !== null);
  if (!hasOld) return;

  const sync = read(OLD_BROWSER_KEYS.sync);
  let taken = 0;
  if (sync && sync.synced) {
    const synced = sync.synced;
    const old = {
      program: byId(read('wt.programs')),
      exercise: byId(read('wt.exercises')),
      session: byId(read('wt.sessions'))
    };
    const local = localSnapshot();
    ['program', 'exercise', 'session'].forEach((kind) => {
      old[kind].forEach((record, id) => {
        if (hash(record) !== (synced[keyOf(kind, id)] || null)) { local[kind].set(id, record); taken += 1; }
      });
    });
    Object.keys(synced).forEach((key) => {
      const [kind, id] = splitKey(key);
      if (!old[kind] || old[kind].has(id)) return;
      if (local[kind].delete(id)) taken += 1;      // deleted there, never sent
    });
    const oldSettings = read('wt.settings');
    const oldMeta = read('wt.meta') || {};
    if (oldSettings) {
      const oldProfile = profileOf({ ...DEFAULT_SETTINGS, ...oldSettings }, oldMeta.seeded);
      if (hash(oldProfile) !== (synced[keyOf('profile', PROFILE_ID)] || null)) {
        const p = local.profile.get(PROFILE_ID);
        local.profile.set(PROFILE_ID, { settings: { ...p.settings, ...oldProfile.settings }, seeded: p.seeded });
        taken += 1;
      }
    }
    if (taken) {
      writeSnapshot(local);
      console.info(`[cloud] ${taken} change(s) from the previous version will be sent`);
    }
  }
  oldKeysPending = true;
  if (!taken) clearOldBrowserData();
}

function clearOldBrowserData() {
  oldKeysPending = false;
  try {
    OLD_BROWSER_KEYS.data.concat(OLD_BROWSER_KEYS.sync, OLD_BROWSER_KEYS.other)
      .forEach((k) => window.localStorage.removeItem(k));
    window.sessionStorage.removeItem('wt.unlock');
  } catch (e) { /* private mode */ }
}

/* ------------------------------------------------------------- scheduling */
let running = null;
let again = false;
let timer = null;
let canApplyRemote = () => true;
let onRemoteData = () => {};

/**
 * Send, then bring down other devices' changes. Only one sync runs at a
 * time; a request during a sync queues exactly one more.
 * Resolves to { pushed, pulled } or rejects.
 */
export function syncNow() {
  if (!status.loaded) return Promise.resolve({ pushed: 0, pulled: false });
  if (running) { again = true; return running; }
  running = (async () => {
    const result = { pushed: 0, pulled: false };
    try {
      if (!navigator.onLine) {
        setStatus({ error: 'Offline' });
        return result;
      }
      setStatus({ syncing: true, error: null });
      localChange = false;
      result.pushed = await push();
      if (oldKeysPending) clearOldBrowserData();
      if (canApplyRemote()) {
        result.pulled = await pull();
        if (result.pulled) result.pushed += await push();   // a merged profile may need sending back
      }
      setStatus({ syncing: false, lastSyncAt: Date.now(), error: null });
      if (result.pulled) { reloadFromStorage(); onRemoteData(); }
      return result;
    } catch (e) {
      console.warn('[cloud] sync failed', e);
      if (navigator.onLine && await stillTrusted() === false) { location.reload(); return result; }
      setStatus({ syncing: false, error: navigator.onLine ? (e.message || 'Sync failed') : 'Offline' });
      throw e;
    } finally {
      running = null;
      if (again) { again = false; scheduleSync(0); }
    }
  })();
  return running;
}

export function scheduleSync(delay = CLOUD.syncDelayMs) {
  if (!status.loaded) return;
  clearTimeout(timer);
  timer = setTimeout(() => { timer = null; syncNow().catch(() => { /* shown through status */ }); }, delay);
}

/** True while a change made here has not reached Supabase yet. */
export const hasUnsent = () => Boolean(localChange || status.pending || oldKeysPending);

/**
 * Download everything and start syncing. Throws if Supabase can't be
 * reached (the app then shows "Can't reach your data").
 * `canApply` says whether it is safe to swap in data from other devices right
 * now (not mid-workout); `onRemoteData` runs after such data was loaded.
 */
export async function initCloud({ client, user, canApply, onRemoteData: onData } = {}) {
  sb = client;
  userId = user;
  if (canApply) canApplyRemote = canApply;
  if (onData) onRemoteData = onData;

  const rows = await readAll('kind,id,data,updated_at');
  const snap = { program: new Map(), exercise: new Map(), session: new Map(), profile: new Map(), backup: new Map() };
  known.clear();
  rows.forEach((r) => {
    if (!KINDS.includes(r.kind)) return;
    snap[r.kind].set(r.id, r.data);
    known.set(keyOf(r.kind, r.id), { h: hash(r.data), u: r.updated_at });
  });
  writeSnapshot(snap);
  takeOldBrowserData();

  onStorageChange(() => { localChange = true; scheduleSync(); });
  status.loaded = true;
  setStatus({ lastSyncAt: Date.now() });

  window.addEventListener('online', () => scheduleSync(0));
  window.addEventListener('offline', () => setStatus({ error: 'Offline' }));
  document.addEventListener('visibilitychange', () => {
    // Send what is waiting before the phone suspends the app; look for news when it comes back.
    if (document.hidden) { if (hasUnsent()) syncNow().catch(() => {}); }
    else scheduleSync(500);
  });
  setInterval(() => { if (status.pending || status.error) scheduleSync(0); }, 30 * 1000);
  setInterval(() => scheduleSync(0), 5 * 60 * 1000);
  window.addEventListener('beforeunload', (e) => {
    if (hasUnsent()) { e.preventDefault(); e.returnValue = ''; }
  });
  scheduleSync(0);
}
