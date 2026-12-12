/* ============================================================================
   APP — bootstrap, routing and the bottom navigation.
   ========================================================================== */

import { el } from './util.js';
import { initStore, getActiveSession, getSettings } from './store.js';
import { icon, closeAllSheets, toast } from './ui/components.js';
import { renderTrain } from './ui/train.js';
import { renderWorkout } from './ui/workout.js';
import { renderProgramList, renderProgramDetail, renderDayEditor, renderLibrary } from './ui/program.js';
import { renderHistory, renderSessionDetail, renderExerciseDetail } from './ui/history.js';
import { renderMore } from './ui/more.js';
import { resync } from './ui/resttimer.js';
import { initCloud, scheduleSync, onCloudStatus, hasUnsent } from './cloud.js';

const TABS = [
  { key: 'train', label: 'Train', icon: 'train', root: { tab: 'train', name: 'today' } },
  { key: 'program', label: 'Program', icon: 'program', root: { tab: 'program', name: 'programList' } },
  { key: 'history', label: 'History', icon: 'history', root: { tab: 'history', name: 'historyList' } },
  { key: 'more', label: 'More', icon: 'more', root: { tab: 'more', name: 'settings' } }
];

/* Screens holding unsaved input; remote data waits until they close. */
const EDITING_ROUTES = ['workout', 'dayEditor'];

let route = { tab: 'train', name: 'today' };
let leaveHooks = [];
let viewRoot = null;
let started = false;      // false until signed in and the data has loaded
let navRoot = null;

const ctx = {
  go(next) {
    runLeaveHooks();
    closeAllSheets();
    route = next;
    render();
    scheduleSync();
    applyUpdateIfReady();
    window.scrollTo(0, 0);
  },
  rerender() { render(); },
  onLeave(fn) { leaveHooks.push(fn); }
};

function start() {
  started = true;
  const live = getActiveSession();
  route = live ? { tab: 'train', name: 'workout', sessionId: live.id } : { tab: 'train', name: 'today' };
  render();
}

function runLeaveHooks() {
  leaveHooks.forEach((fn) => { try { fn(); } catch (e) { /* ignore */ } });
  leaveHooks = [];
}

/* ------------------------------------------------------------------ render */
function render() {
  if (!viewRoot || !started) return;
  runLeaveHooks();
  viewRoot.innerHTML = '';

  switch (route.name) {
    case 'today':          renderTrain(viewRoot, ctx); break;
    case 'workout':        renderWorkout(viewRoot, ctx, route); break;
    case 'programList':    renderProgramList(viewRoot, ctx, route); break;
    case 'programDetail':  renderProgramDetail(viewRoot, ctx, route); break;
    case 'dayEditor':      renderDayEditor(viewRoot, ctx, route); break;
    case 'library':        renderLibrary(viewRoot, ctx); break;
    case 'historyList':    renderHistory(viewRoot, ctx); break;
    case 'sessionDetail':  renderSessionDetail(viewRoot, ctx, route); break;
    case 'exerciseDetail': renderExerciseDetail(viewRoot, ctx, route); break;
    case 'settings':       renderMore(viewRoot, ctx); break;
    default:               renderTrain(viewRoot, ctx);
  }
  paintNav();
}

function paintNav() {
  if (!navRoot) return;
  Array.from(navRoot.children).forEach((b) => {
    if (b.dataset.tab === route.tab) b.setAttribute('aria-current', 'page');
    else b.removeAttribute('aria-current');
  });
}

function buildNav() {
  navRoot = el('nav', { class: 'nav', 'aria-label': 'Primary' });
  TABS.forEach((t) => {
    const b = el('button', { type: 'button' }, [icon(t.icon), el('span', { text: t.label.toUpperCase() })]);
    b.dataset.tab = t.key;
    b.addEventListener('click', () => {
      if (t.key === 'train') {
        const live = getActiveSession();
        if (live && route.name !== 'today') {
          ctx.go({ tab: 'train', name: 'workout', sessionId: live.id });
          return;
        }
      }
      ctx.go({ ...t.root });
    });
    navRoot.appendChild(b);
  });
  document.body.appendChild(navRoot);
}

/* ------------------------------------------------------- start-up screens */
function startScreen(sub, hint, retry) {
  if (!viewRoot) return;
  viewRoot.innerHTML = '';
  const top = el('div', { class: 'lock-top' }, [
    el('img', { class: 'lock-logo', src: './icons/icon-192.png', alt: '', width: '64', height: '64' }),
    el('div', { class: 'lock-mark', text: 'WORKOUT TRACKER' }),
    el('div', { class: 'lock-sub', text: sub })
  ]);
  if (hint) top.appendChild(el('div', { class: 'signin-hint', text: hint }));
  if (retry) {
    const btn = el('button', { class: 'btn btn-primary btn-lg', type: 'button', text: 'TRY AGAIN' });
    btn.addEventListener('click', () => window.location.reload());   // sign-in only retries after a reload
    top.appendChild(btn);
  }
  viewRoot.appendChild(el('div', { class: 'lock', role: retry ? 'alert' : 'status' }, [top]));
}

const showLoading = () => startScreen('Loading…');
const showOffline = () => startScreen('Can’t reach your data',
  'Your workouts are kept in your account online. Check your connection, then try again.', true);

/* -------------------------------------------------------------------- boot */
async function boot() {
  viewRoot = document.getElementById('app');
  if ('serviceWorker' in navigator) registerWorker();
  showLoading();

  /* Sign-in is the shared meshari.app module (meshari-auth.js): a new device
     asks for email + password once, then opens straight away until that
     device is signed out. On *.meshari.app one sign-in covers every app. */
  let auth;
  try {
    auth = await window.MeshariAuth.start({ app: 'Workout Tracker', accent: '#F26228' });
    /* Data from other devices is never swapped in mid-workout; it is picked
       up on the next sync after the workout or editor closes. */
    await initCloud({
      client: auth.sb,
      user: auth.user.id,
      canApply: () => !EDITING_ROUTES.includes(route.name),
      onRemoteData: () => { if (started) render(); }
    });
  } catch (e) {
    console.warn('[app] start failed', e);
    showOffline();
    return;
  }

  initStore();
  buildNav();
  start();

  /* Keep the wall-clock timer honest after the app returns from background. */
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) {
      resync();
      if (route.name === 'workout') render();
    }
  });

  /* Say so when changes are waiting for a connection, and when they have gone. */
  let waiting = false;
  onCloudStatus((st) => {
    if (st.error && hasUnsent() && !waiting) {
      waiting = true;
      toast('Not saved yet — keep the app open; changes are sent when you’re back online', 'warn', 5000);
    } else if (waiting && !st.error && !st.syncing && !hasUnsent()) {
      waiting = false;
      toast('Back online · changes saved');
    }
    if (!st.syncing) applyUpdateIfReady();   // a new version waits until changes are sent
  });

  /* Keep the screen awake during a workout where supported. */
  let wakeLock = null;
  const requestWake = async () => {
    try {
      if (!getSettings().keepAwake) return;
      if ('wakeLock' in navigator && route.name === 'workout' && !wakeLock) {
        wakeLock = await navigator.wakeLock.request('screen');
        wakeLock.addEventListener('release', () => { wakeLock = null; });
      }
    } catch (e) { /* not supported */ }
  };
  document.addEventListener('visibilitychange', requestWake);
  setInterval(requestWake, 30000);
}

/* ---------------------------------------------------------------- updates
   A Home Screen app on iPhone is usually resumed, not relaunched, so it would
   rarely look for a new version. Check whenever the app comes to the front,
   and reload once the new version has taken over. Never reload mid-workout,
   or while changes are still on their way to Supabase (they live in memory
   only) — that waits until both are done. */
let updateReady = false;

function applyUpdateIfReady() {
  if (updateReady && (!started || (!EDITING_ROUTES.includes(route.name) && !hasUnsent()))) {
    updateReady = false;
    window.location.reload();
  }
}

function registerWorker() {
  const hadController = Boolean(navigator.serviceWorker.controller);
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController) return;          // first install, nothing old to replace
    updateReady = true;
    applyUpdateIfReady();
  });

  const register = () => {
    navigator.serviceWorker.register('./service-worker.js').then((reg) => {
      const check = () => { if (navigator.onLine) reg.update().catch(() => { /* offline */ }); };
      document.addEventListener('visibilitychange', () => { if (!document.hidden) check(); });
      setInterval(check, 30 * 60 * 1000);
    }).catch(() => { /* offline install optional */ });
  };
  if (document.readyState === 'complete') register();
  else window.addEventListener('load', register);
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
else boot();
