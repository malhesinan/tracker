/* ============================================================================
   CONFIG
   Single place for app-level constants. Nothing here reaches into the DOM.
   ========================================================================== */

export const APP = {
  name: 'Workout Tracker',
  shortName: 'Workout',
  tagline: 'Training log',
  version: '2.0.0',
  schemaVersion: 4
};

const PREFIX = 'wt.';

/* Data lives only in Supabase (see cloud.js). The one thing kept in this
   browser is the exercise-image lookup cache: public catalogue links, no
   personal data. */
export const STORAGE_KEYS = {
  programs:   PREFIX + 'programs',
  exercises:  PREFIX + 'exercises',
  sessions:   PREFIX + 'sessions',
  settings:   PREFIX + 'settings',
  meta:       PREFIX + 'meta',
  backup:     PREFIX + 'backup',
  imageCache: PREFIX + 'imagecache'
};

/* What versions before 2.0 kept in this browser. 2.0 sends any change that
   never reached the old database to the new one, then deletes these. */
export const OLD_BROWSER_KEYS = {
  data: ['wt.programs', 'wt.exercises', 'wt.sessions', 'wt.settings', 'wt.meta', 'wt.backup'],
  sync: 'wt.sync',
  other: ['wt.auth', 'wt.unlock',
    'redline.programs', 'redline.exercises', 'redline.sessions', 'redline.settings',
    'redline.meta', 'redline.backup', 'redline.unlock']
};

/* ---------------------------------------------------------------------------
   Exercise images — ExerciseDB free tier, operated by AscendAPI.
   No API key, no sign-up. Images are served from their CDN and cached by the
   service worker after first view. Built-in exercises link straight to their
   media by ExerciseDB id; the catalogue endpoint is only used to match custom
   exercises. The app works fully without any of this.
   ------------------------------------------------------------------------ */
export const IMAGE_SOURCE = {
  name: 'ExerciseDB (AscendAPI)',
  endpoint: 'https://oss.exercisedb.dev/api/v1/exercises',
  mediaBase: 'https://static.exercisedb.dev/media',   // + /<exerciseId>.gif
  homepage: 'https://ascendapi.com',
  attribution: 'ExerciseDB by AscendAPI',
  license: 'Free tier — see ascendapi.com terms',
  pageSize: 100,
  maxPages: 60,
  requestSpacingMs: 80
};

/* ---------------------------------------------------------------------------
   Data — Supabase project "Meshari Applications", table tracker_records.
   Sign-in and the Supabase address/key come from meshari-auth.js.
   ------------------------------------------------------------------------ */
export const CLOUD = {
  table: 'tracker_records',
  syncDelayMs: 2000,
  /* Settings that never go to Supabase (from older versions). */
  deviceOnlySettings: ['rememberUnlock', 'firstRun']
};

export const DEFAULT_SETTINGS = {
  units: 'lb',                 // lb | kg
  weightStep: 5,               // stepper increment
  repStep: 1,
  distanceUnit: 'm',           // m | km
  restAutoStart: true,
  restSound: true,
  restVibrate: true,
  keepAwake: true,
  weekStartsOn: 0,             // 0 = Sunday
  confirmDeletes: true,
  exerciseImages: true         // fetch demonstration images from ExerciseDB
};

export const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
export const WEEKDAYS_SHORT = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
