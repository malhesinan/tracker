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

   Closing the app (2.0.3): an iPhone freezes a Home Screen app within a
   moment of it leaving the screen, before the normal sync can get a request
   out, and later discards it. So when the app is hidden, unsent changes are
   sent at once with a keepalive request, which the browser completes even
   after the page is frozen or closed. Finish sends straight away too. In
   Supabase a trigger keeps the newest copy of each record, so an older
   request that lands late never overwrites a newer one.
   ========================================================================== */

import { CLOUD } from './config.js';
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
const profileFromLocal = () => ({
  settings: { ...storage.loadSettings() },
  seeded: (storage.loadMeta().seeded || []).slice().sort()
});

const byId = (list) => new Map((list || []).filter((x) => x && x.id).map((x) => [x.id, x]));

/** Everything that syncs, as kind → Map(id → record). */
function localSnapshot({ withBackup = true } = {}) {
  const backup = withBackup ? storage.loadBackup() : null;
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
/**
 * What has to go out: records that changed since last agreed (ups) and
 * records that disappeared here (dels, kind → ids). With skipBackup the large
 * safety-copy record is left out on both sides.
 */
function diff(local, skipBackup = false) {
  const ups = [];
  const dels = {};
  KINDS.forEach((kind) => {
    if (skipBackup && kind === 'backup') return;
    local[kind].forEach((record, id) => {
      const key = keyOf(kind, id);
      const h = hash(record);
      const k = known.get(key);
      if (!k || k.h !== h) ups.push({ key, h, row: { user_id: userId, kind, id, data: record } });
    });
  });
  known.forEach((k, key) => {
    const [kind, id] = splitKey(key);
    if (kind === 'profile' || (skipBackup && kind === 'backup') || (local[kind] && local[kind].has(id))) return;
    (dels[kind] = dels[kind] || []).push(id);
  });
  return { ups, dels };
}

/** Send every record that changed or disappeared since it was last agreed. */
async function push() {
  const { ups, dels } = diff(localSnapshot());
  let count = 0;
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

/* --------------------------------------------------------- on the way out */
let authSession = null;          // the signed-in session, kept current by supabase-js
const KEEPALIVE_BUDGET = 60000;  // browsers allow 64 KB of keepalive bodies in flight
const sentOnHide = new Map();    // 'kind:id' → hash already sent since the app was hidden

/**
 * The app is leaving the screen: send what is unsent right now, with
 * keepalive requests started in this same call, so they leave before the
 * phone freezes the page and finish even if it is closed. The normal sync
 * still runs too and, if the page survives, confirms or repeats them.
 * The safety-copy record (too big for keepalive) waits for the normal sync.
 * Returns the number of records sent.
 */
function flushOnHide() {
  if (!status.loaded || !sb || !userId || !navigator.onLine || typeof fetch !== 'function') return 0;
  const s = authSession;
  if (!s || !s.access_token || (s.expires_at && s.expires_at * 1000 < Date.now() + 5000)) return 0;
  const base = String(sb.supabaseUrl || '').replace(/\/+$/, '');
  const apikey = sb.supabaseKey;
  if (!base || !apikey) return 0;

  let ups, dels;
  try { ({ ups, dels } = diff(localSnapshot({ withBackup: false }), true)); } catch (e) { return 0; }
  ups = ups.filter((x) => sentOnHide.get(x.key) !== x.h);
  // Workouts first: they are what was just being logged.
  ups.sort((a, b) => (a.row.kind === 'session' ? 0 : 1) - (b.row.kind === 'session' ? 0 : 1));

  const url = `${base}/rest/v1/${CLOUD.table}`;
  const headers = {
    apikey,
    Authorization: `Bearer ${s.access_token}`,
    'Content-Type': 'application/json',
    Prefer: 'resolution=merge-duplicates,return=minimal'
  };
  const now = new Date().toISOString();
  let budget = KEEPALIVE_BUDGET;
  let sent = 0;

  const batch = [];
  let body = '';
  ups.forEach((x) => {
    const row = JSON.stringify({ ...x.row, updated_at: now });
    const next = batch.length ? `${body.slice(0, -1)},${row}]` : `[${row}]`;
    if (next.length > budget) return;            // too big now: the normal sync sends it
    batch.push(x);
    body = next;
  });
  if (batch.length) {
    budget -= body.length;
    batch.forEach((x) => sentOnHide.set(x.key, x.h));
    sent += batch.length;
    try {
      fetch(`${url}?on_conflict=user_id,kind,id`, { method: 'POST', keepalive: true, headers, body })
        .then((r) => {
          if (!r.ok) { batch.forEach((x) => sentOnHide.delete(x.key)); return; }
          batch.forEach((x) => known.set(x.key, { h: x.h, u: now }));
          setStatus({});
        })
        .catch(() => { batch.forEach((x) => sentOnHide.delete(x.key)); });
    } catch (e) { batch.forEach((x) => sentOnHide.delete(x.key)); }
  }

  Object.keys(dels).forEach((kind) => {
    const ids = dels[kind].filter((id) => !sentOnHide.has(keyOf(kind, `-${id}`)));
    if (!ids.length) return;
    const list = ids.map((id) => `"${String(id).replace(/["\\]/g, '\\$&')}"`).join(',');
    const q = `user_id=eq.${encodeURIComponent(userId)}&kind=eq.${encodeURIComponent(kind)}&id=in.${encodeURIComponent(`(${list})`)}`;
    ids.forEach((id) => sentOnHide.set(keyOf(kind, `-${id}`), 'deleted'));
    sent += ids.length;
    try {
      fetch(`${url}?${q}`, { method: 'DELETE', keepalive: true, headers })
        .then((r) => {
          if (!r.ok) { ids.forEach((id) => sentOnHide.delete(keyOf(kind, `-${id}`))); return; }
          ids.forEach((id) => known.delete(keyOf(kind, id)));
          setStatus({});
        })
        .catch(() => { ids.forEach((id) => sentOnHide.delete(keyOf(kind, `-${id}`))); });
    } catch (e) { ids.forEach((id) => sentOnHide.delete(keyOf(kind, `-${id}`))); }
  });
  return sent;
}

/** True once this workout, exactly as it is here, is in Supabase. */
export function isSessionSaved(id) {
  const rec = storage.loadSessions().find((x) => x && x.id === id);
  const k = known.get(keyOf('session', id));
  return Boolean(rec && k && k.h === hash(rec));
}

/* A change made here that a running sync has not picked up yet. */
let localChange = false;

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
      // A change made while this was sending (Finish) goes out next, before any download.
      if (canApplyRemote() && !again) {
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

/** Send now instead of after the usual short wait (Finish, Discard). */
export function saveNow() {
  if (!status.loaded) return Promise.resolve();
  clearTimeout(timer);
  timer = null;
  localChange = true;
  return syncNow().catch(() => { /* shown through status; retried every 30 s */ });
}

/** True while a change made here has not reached Supabase yet. */
export const hasUnsent = () => Boolean(localChange || status.pending);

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
  if (sb.auth && typeof sb.auth.onAuthStateChange === 'function') {
    sb.auth.onAuthStateChange((event, session) => { authSession = session || null; });
  }

  const rows = await readAll('kind,id,data,updated_at');
  const snap = { program: new Map(), exercise: new Map(), session: new Map(), profile: new Map(), backup: new Map() };
  known.clear();
  rows.forEach((r) => {
    if (!KINDS.includes(r.kind)) return;
    snap[r.kind].set(r.id, r.data);
    known.set(keyOf(r.kind, r.id), { h: hash(r.data), u: r.updated_at });
  });
  writeSnapshot(snap);

  onStorageChange(() => { localChange = true; scheduleSync(); });
  status.loaded = true;
  setStatus({ lastSyncAt: Date.now() });

  window.addEventListener('online', () => scheduleSync(0));
  window.addEventListener('offline', () => setStatus({ error: 'Offline' }));
  document.addEventListener('visibilitychange', () => {
    // Send what is waiting before the phone freezes the app; look for news when it comes back.
    if (document.hidden) {
      flushOnHide();
      if (hasUnsent()) syncNow().catch(() => {});
    } else {
      sentOnHide.clear();
      scheduleSync(500);
    }
  });
  window.addEventListener('pagehide', () => { flushOnHide(); });
  setInterval(() => { if (status.pending || status.error) scheduleSync(0); }, 30 * 1000);
  setInterval(() => scheduleSync(0), 5 * 60 * 1000);
  window.addEventListener('beforeunload', (e) => {
    if (hasUnsent()) { e.preventDefault(); e.returnValue = ''; }
  });
  scheduleSync(0);
}
