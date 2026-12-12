/* ============================================================================
   MORE — preferences, data management, app information.
   ========================================================================== */

import { el, download, longDate, num, mmss, relativeDay, timeOfDay } from '../util.js';
import { APP, IMAGE_SOURCE } from '../config.js';
import { storage } from '../storage.js';
import {
  getSettings, updateSettings, reloadFromStorage, completedSessions, getPrograms, allExercises
} from '../store.js';
import { syncImages, imageCacheInfo, clearImages, imageFor } from '../images.js';
import { cloudStatus, onCloudStatus, syncNow, hasUnsent } from '../cloud.js';
import { setLabel } from '../prescription.js';
import { sessionTotals, summaryStats } from '../stats.js';
import {
  topbar, field, segmented, switchRow, sheet, confirmSheet, toast, emptyState, icon
} from './components.js';

export function renderMore(root, ctx) {
  root.innerHTML = '';
  root.appendChild(topbar({ title: 'More', subtitle: 'Settings and data' }));
  const screen = el('div', { class: 'screen' });
  root.appendChild(screen);

  const s = getSettings();

  /* ------------------------------------------------------------ training */
  screen.appendChild(sectionHead('Training'));

  screen.appendChild(field('Units', segmented(
    [{ label: 'LB', value: 'lb' }, { label: 'KG', value: 'kg' }],
    s.units,
    (v) => { updateSettings({ units: v }); toast(`Units set to ${v.toUpperCase()}`); }
  ), 'Applies to new prescriptions and the weight steppers.'));

  screen.appendChild(field('Weight step', segmented(
    [{ label: '1', value: 1 }, { label: '2.5', value: 2.5 }, { label: '5', value: 5 }],
    s.weightStep,
    (v) => updateSettings({ weightStep: v })
  ), 'How much the − and + buttons change the weight.'));

  /* ------------------------------------------------------------ rest */
  screen.appendChild(sectionHead('Rest timer'));
  const restCard = el('div', { class: 'card' });
  restCard.appendChild(switchRow('Start automatically', s.restAutoStart,
    (v) => updateSettings({ restAutoStart: v }),
    'Begins the moment you complete a set.'));
  restCard.appendChild(switchRow('Sound', s.restSound,
    (v) => updateSettings({ restSound: v }),
    'A short tone when rest ends. Silent switch still wins.'));
  restCard.appendChild(switchRow('Vibration', s.restVibrate,
    (v) => updateSettings({ restVibrate: v }),
    'Where the browser supports it.'));
  screen.appendChild(restCard);

  /* ------------------------------------------------------- exercise images */
  screen.appendChild(sectionHead('Exercise images'));
  screen.appendChild(imagesCard(ctx, s));

  /* ------------------------------------------------------------ library */
  screen.appendChild(sectionHead('Library'));
  screen.appendChild(navCard([
    { label: 'Exercise library', hint: 'Browse, edit and create exercises', run: () => ctx.go({ tab: 'more', name: 'library' }) },
    { label: 'Programmes', hint: `${getPrograms().length} saved`, run: () => ctx.go({ tab: 'program', name: 'programList' }) }
  ]));

  /* ------------------------------------------------------------ account */
  screen.appendChild(sectionHead('Account'));
  screen.appendChild(cloudCard(ctx));

  /* ------------------------------------------------------------ data */
  screen.appendChild(sectionHead('Data'));
  const stats = summaryStats();
  screen.appendChild(el('div', { class: 'stat-grid', style: 'margin-bottom:14px' }, [
    cell(String(getPrograms().length), 'Programmes'),
    cell(String(stats.count), 'Workouts'),
    cell(String(stats.totalSets), 'Sets')
  ]));

  screen.appendChild(navCard([
    { label: 'Export all data', hint: 'Full JSON backup', run: exportJSON },
    { label: 'Export workout history', hint: 'CSV, one row per set', run: exportCSV },
    { label: 'Import data', hint: 'Validated before anything is replaced', run: () => importFlow(ctx) },
    { label: 'Restore last backup', hint: backupHint(), run: () => restoreBackup(ctx) },
    { label: 'Reset application', hint: 'Delete everything in your account', danger: true, run: () => resetFlow(ctx) }
  ]));

  /* ------------------------------------------------------------ about */
  screen.appendChild(sectionHead('About'));
  const about = el('div', { class: 'card' });
  about.appendChild(kv('Version', `${APP.name} ${APP.version}`));
  about.appendChild(kv('Data schema', `v${APP.schemaVersion}`));
  about.appendChild(kv('Storage', 'Your account (Supabase)'));
  about.appendChild(kv('Connection', navigator.onLine ? 'Online' : 'Offline — changes wait in memory'));
  screen.appendChild(about);

  const install = el('button', { class: 'btn btn-block btn-outline', type: 'button', text: 'INSTALL ON IPHONE', style: 'margin-top:12px' });
  install.addEventListener('click', showInstall);
  screen.appendChild(install);

  screen.appendChild(el('div', { class: 'attribution', style: 'margin-top:22px' }, [
    el('div', { text: `Exercise images: ${IMAGE_SOURCE.attribution}. Images are linked from their CDN, never rehosted. Any image you add yourself is stored with the attribution and licence you enter.` })
  ]));
}

/* ------------------------------------------------------------ account */
function cloudCard(ctx) {
  const card = el('div', { class: 'card' });
  const auth = window.MeshariAuth;
  card.appendChild(kv('Signed in as', (auth && auth.user && auth.user.email) || 'Signed in'));
  const statusValue = el('div', { class: 'v' });
  card.appendChild(el('div', { class: 'kv' }, [el('div', { class: 'k', text: 'Data' }), statusValue]));
  const errorLine = el('div', { class: 'hint' });
  card.appendChild(errorLine);

  const paint = (now) => {
    const waiting = hasUnsent();
    statusValue.textContent = now.syncing ? 'Saving…'
      : waiting ? 'Not saved yet'
      : now.lastSyncAt ? `Saved ${relativeDay(now.lastSyncAt).toLowerCase()} ${timeOfDay(now.lastSyncAt)}` : 'Saved';
    const msg = now.error
      ? (waiting ? `${now.error}. Keep the app open: changes are sent when the connection is back.` : now.error)
      : '';
    errorLine.textContent = msg;
    errorLine.style.display = msg ? '' : 'none';
    errorLine.style.color = msg ? 'var(--accent-bright)' : '';
  };
  paint(cloudStatus());
  ctx.onLeave(onCloudStatus(paint));

  const syncBtn = el('button', { class: 'btn btn-block btn-outline', type: 'button', text: 'SYNC NOW', style: 'margin-top:12px' });
  syncBtn.addEventListener('click', async () => {
    syncBtn.disabled = true;
    try {
      const r = await syncNow();
      toast(r && r.pushed ? `Saved · ${r.pushed} change${r.pushed === 1 ? '' : 's'} sent` : 'Up to date');
    } catch (e) {
      toast('Couldn’t reach your data', 'warn');
    } finally {
      syncBtn.disabled = false;
    }
  });

  const devicesBtn = el('button', { class: 'btn btn-block btn-outline', type: 'button', text: 'DEVICES', style: 'margin-top:8px' });
  devicesBtn.addEventListener('click', () => { if (auth) auth.openDevices(); });

  const outBtn = el('button', { class: 'btn btn-block btn-ghost', type: 'button', text: 'SIGN OUT THIS DEVICE', style: 'margin-top:8px' });
  outBtn.addEventListener('click', () => confirmSheet({
    title: 'Sign out this device',
    message: hasUnsent()
      ? 'Some changes have not reached your account yet and will be lost. Signing out also signs this device out of your other meshari.app apps.'
      : 'This device will ask for your email and password next time. It also signs this device out of your other meshari.app apps. Your data stays in your account.',
    confirmLabel: 'Sign out',
    onConfirm: () => { if (auth) auth.signOut(); }
  }));

  card.append(syncBtn, devicesBtn, outBtn);
  return card;
}

/* ------------------------------------------------------ exercise images */
function imagesCard(ctx, settings) {
  const card = el('div', { class: 'card' });
  const info = imageCacheInfo();

  card.appendChild(switchRow('Show exercise images', settings.exerciseImages !== false,
    (v) => { updateSettings({ exerciseImages: v }); },
    'Demonstration images beside each exercise. Your own images always show.'));

  const library = allExercises();
  const unlinked = library.filter((ex) => !ex.exerciseDbId);
  const covered = library.filter((ex) => imageFor(ex, null, { exerciseImages: true })).length;
  const status = el('div', { class: 'small muted', style: 'margin:14px 0 10px' , text:
    `${covered} of ${library.length} exercises have an image` +
    (info.present ? ` · catalogue matched ${longDate(info.fetchedAt)}` : '') });
  card.appendChild(status);

  card.appendChild(el('div', { class: 'hint', style: 'margin:-4px 0 10px', text:
    `Built-in exercises link to their image directly. Downloading the catalogue matches the other ${unlinked.length} — your custom exercises and the few built-ins ExerciseDB has no equivalent for — against the catalogue by name. Any exercise without an image keeps its initials tile, and you can paste your own image URL into it from the exercise library.` }));

  const btn = el('button', {
    class: 'btn btn-block ' + (info.present ? 'btn-outline' : 'btn-primary'),
    type: 'button',
    text: info.present ? 'REFRESH IMAGES' : 'DOWNLOAD IMAGES'
  });
  btn.addEventListener('click', async () => {
    btn.disabled = true;
    btn.textContent = 'DOWNLOADING…';
    try {
      const result = await syncImages(allExercises(), ({ fetched, searching }) => {
        btn.textContent = searching ? `MATCHING… ${searching}`.slice(0, 34) : `DOWNLOADING… ${fetched}`;
      });
      toast(`Matched ${result.count} of ${unlinked.length} · ${result.remoteCount} in catalogue`);
      ctx.rerender();
    } catch (err) {
      btn.disabled = false;
      btn.textContent = info.present ? 'REFRESH IMAGES' : 'DOWNLOAD IMAGES';
      status.textContent = `Could not reach the image service (${err.message}). Everything else still works.`;
      toast('Image download failed', 'warn');
    }
  });
  card.appendChild(btn);

  if (info.present) {
    const clear = el('button', { class: 'btn btn-block btn-ghost', type: 'button', text: 'REMOVE CATALOGUE MATCHES', style: 'margin-top:8px' });
    clear.addEventListener('click', () => { clearImages(); toast('Catalogue matches removed'); ctx.rerender(); });
    card.appendChild(clear);
  }

  card.appendChild(el('div', { class: 'hint', style: 'margin-top:12px', text:
    `Images come from ${IMAGE_SOURCE.name} over its free public endpoint. Only the links are stored — nothing is copied onto this device until you view it, and each image is then cached for offline use. The app works normally with this off.` }));

  return card;
}

/* ------------------------------------------------------------- helpers */
function sectionHead(text) {
  return el('div', { class: 'section-head' }, [el('div', { class: 'eyebrow', text })]);
}

function cell(v, k) {
  return el('div', { class: 'cell' }, [el('div', { class: 'v num', text: v }), el('div', { class: 'k', text: k })]);
}

function kv(k, v) {
  return el('div', { class: 'kv' }, [el('div', { class: 'k', text: k }), el('div', { class: 'v', text: v })]);
}

function navCard(items) {
  const card = el('div', { class: 'card flush' });
  items.forEach((it) => {
    const b = el('button', { class: 'list-item', type: 'button' }, [
      el('div', { class: 'grow' }, [
        el('div', { class: 'h3', text: it.label, style: it.danger ? 'color:var(--accent-bright)' : '' }),
        el('div', { class: 'tiny dim', text: it.hint })
      ]),
      el('span', { class: 'chev', text: '›' })
    ]);
    b.addEventListener('click', it.run);
    card.appendChild(b);
  });
  return card;
}

function backupHint() {
  const b = storage.loadBackup();
  return b ? `Taken ${longDate(b.takenAt)} · ${b.reason}` : 'No backup yet';
}

/* --------------------------------------------------------------- export */
function exportJSON() {
  const data = storage.exportAll();
  const stamp = new Date().toISOString().slice(0, 10);
  download(`workout-tracker-backup-${stamp}.json`, JSON.stringify(data, null, 2));
  toast('Export ready');
}

function exportCSV() {
  const rows = [[
    'date', 'time', 'programme', 'workout', 'exercise', 'set',
    'weight', 'unit', 'reps', 'time_seconds', 'distance', 'distance_unit',
    'prescribed_sets', 'prescribed_target', 'rest_seconds', 'pr'
  ]];

  completedSessions().forEach((s) => {
    const d = new Date(s.startedAt);
    const date = d.toISOString().slice(0, 10);
    const time = d.toTimeString().slice(0, 5);
    (s.logs || []).forEach((log) => {
      const rx = log.prescription || {};
      const sets = (log.sets || []).filter((x) => x.done);
      sets.forEach((set, i) => {
        rows.push([
          date, time, s.programName, s.dayName, log.name, i + 1,
          set.weight === null || set.weight === undefined ? '' : set.weight,
          (rx.load && rx.load.unit) || '',
          set.reps === null || set.reps === undefined ? '' : set.reps,
          set.timeSec || '',
          set.distance || '',
          (rx.target && rx.target.unit) || '',
          rx.sets ? (rx.sets.min === rx.sets.max ? rx.sets.min : `${rx.sets.min}-${rx.sets.max}`) : '',
          rx.target ? (rx.target.min === rx.target.max ? rx.target.min : `${rx.target.min}-${rx.target.max}`) : '',
          rx.restSec === undefined ? '' : rx.restSec,
          (set.prs || []).join('|')
        ]);
      });
    });
  });

  if (rows.length === 1) { toast('No completed workouts to export', 'warn'); return; }

  const csv = rows.map((r) => r.map((cellValue) => {
    const v = String(cellValue === null || cellValue === undefined ? '' : cellValue);
    return /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
  }).join(',')).join('\n');

  const stamp = new Date().toISOString().slice(0, 10);
  download(`workout-tracker-history-${stamp}.csv`, csv, 'text/csv');
  toast(`Exported ${rows.length - 1} sets`);
}

/* --------------------------------------------------------------- import */
function importFlow(ctx) {
  const input = el('input', { type: 'file', accept: 'application/json,.json', style: 'display:none' });
  document.body.appendChild(input);
  input.addEventListener('change', () => {
    const file = input.files && input.files[0];
    input.remove();
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      let payload;
      try {
        payload = JSON.parse(String(reader.result));
      } catch (e) {
        showImportResult({ ok: false, errors: ['The file is not valid JSON.'], warnings: [], counts: {} }, null, ctx);
        return;
      }
      const result = storage.validateImport(payload);
      showImportResult(result, payload, ctx);
    };
    reader.onerror = () => toast('Could not read the file', 'warn');
    reader.readAsText(file);
  });
  input.click();
}

function showImportResult(result, payload, ctx) {
  const body = el('div', {});

  if (!result.ok) {
    body.appendChild(el('div', { class: 'h2', style: 'color:var(--accent-bright);margin-bottom:12px', text: 'Import rejected' }));
    body.appendChild(el('p', { class: 'small muted', style: 'margin-bottom:12px', text: 'Nothing in your account has been changed.' }));
    result.errors.forEach((e) => body.appendChild(el('div', { class: 'cue', style: 'margin-bottom:8px', text: e })));
    sheet({ title: 'Import', body, actions: [{ label: 'Close', onClick: ({ close }) => close() }] });
    return;
  }

  body.appendChild(el('div', { class: 'stat-grid', style: 'margin-bottom:16px' }, [
    cell(String(result.counts.programs), 'Programmes'),
    cell(String(result.counts.sessions), 'Workouts'),
    cell(String(result.counts.exercises), 'Exercises')
  ]));
  result.warnings.forEach((w) => body.appendChild(el('div', { class: 'cue', style: 'margin-bottom:8px', text: w })));
  body.appendChild(el('p', { class: 'small muted', style: 'line-height:1.6', text:
    'Replace overwrites everything currently in your account. Merge keeps what you have and only adds records that are not already there. Either way a backup of the current data is written first.' }));

  sheet({
    title: 'Import data',
    body,
    actions: [
      { label: 'Cancel', onClick: ({ close }) => close() },
      {
        label: 'Merge',
        onClick: ({ close }) => {
          storage.applyMerge(payload);
          reloadFromStorage();
          close();
          toast('Merged');
          ctx.rerender();
        }
      },
      {
        label: 'Replace',
        variant: 'btn-primary',
        onClick: ({ close }) => {
          close();
          confirmSheet({
            title: 'Replace all data',
            message: 'Everything currently in your account will be replaced by the file contents.',
            confirmLabel: 'Replace',
            onConfirm: () => {
              storage.applyImport(payload);
              reloadFromStorage();
              toast('Data replaced');
              ctx.rerender();
            }
          });
        }
      }
    ]
  });
}

function restoreBackup(ctx) {
  const backup = storage.loadBackup();
  if (!backup) { toast('No backup available', 'warn'); return; }
  confirmSheet({
    title: 'Restore backup',
    message: `Restore the snapshot taken on ${longDate(backup.takenAt)} (${backup.reason}). Current data is backed up first.`,
    confirmLabel: 'Restore',
    onConfirm: () => {
      storage.applyImport(backup.data);
      reloadFromStorage();
      toast('Backup restored');
      ctx.rerender();
    }
  });
}

function resetFlow(ctx) {
  confirmSheet({
    title: 'Reset application',
    message: 'Every programme, workout and custom exercise in your account will be deleted, on every device. A backup is written first and can be restored from this screen. Export first if the data matters.',
    confirmLabel: 'Delete everything',
    onConfirm: () => {
      storage.resetAll();
      reloadFromStorage();
      toast('Application reset');
      ctx.go({ tab: 'train', name: 'today' });
    }
  });
}

/* -------------------------------------------------------------- install */
function showInstall() {
  const body = el('div', {});
  const steps = [
    ['1', 'Open the app in Safari', 'Chrome on iOS cannot install web apps.'],
    ['2', 'Tap the Share button', 'The square with an arrow, in the toolbar.'],
    ['3', 'Choose "Add to Home Screen"', 'Scroll down the share sheet if you do not see it.'],
    ['4', 'Tap Add', 'Workout Tracker now launches full screen with no browser chrome.']
  ];
  steps.forEach(([n, title, hint]) => {
    body.appendChild(el('div', { class: 'row', style: 'align-items:flex-start;padding:14px 0;border-bottom:1px solid var(--border)' }, [
      el('div', { class: 'num', style: 'font-size:13px;font-weight:800;color:var(--accent);width:24px', text: n }),
      el('div', { class: 'grow' }, [
        el('div', { class: 'h3', text: title }),
        el('div', { class: 'tiny dim', style: 'margin-top:4px', text: hint })
      ])
    ]));
  });
  sheet({ title: 'Install on iPhone', body, actions: [{ label: 'Got it', variant: 'btn-primary', onClick: ({ close }) => close() }] });
}
