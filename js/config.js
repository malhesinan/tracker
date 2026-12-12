/* ============================================================================
   CONFIG
   Single place for app-level constants. Nothing here reaches into the DOM.
   ========================================================================== */

export const APP = {
  name: 'Workout Tracker',
  shortName: 'Workout',
  tagline: 'Training log',
  version: '1.6.1',
  schemaVersion: 4
};

const PREFIX = 'wt.';

export const STORAGE_KEYS = {
  programs:   PREFIX + 'programs',
  exercises:  PREFIX + 'exercises',
  sessions:   PREFIX + 'sessions',
  settings:   PREFIX + 'settings',
  meta:       PREFIX + 'meta',
  backup:     PREFIX + 'backup',
  unlock:     PREFIX + 'unlock',      // passcode era (removed in 1.6.1); only cleared now
  imageCache: PREFIX + 'imagecache',
  auth:       PREFIX + 'auth',
  sync:       PREFIX + 'sync'
};

/* Keys used by version 1.0 (app name "REDLINE"). Migrated once, then ignored. */
export const LEGACY_KEYS = {
  programs:  'redline.programs',
  exercises: 'redline.exercises',
  sessions:  'redline.sessions',
  settings:  'redline.settings',
  meta:      'redline.meta',
  backup:    'redline.backup',
  unlock:    'redline.unlock'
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
   Cloud sync — Supabase. Leave both empty to keep the app device-only.
   The anon key is designed to be public: Row Level Security in
   supabase/schema.sql limits every row to the account that owns it.
   ------------------------------------------------------------------------ */
export const CLOUD = {
  url: 'https://evmqjvtinsounlcgmtnk.supabase.co',
  anonKey: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImV2bXFqdnRpbnNvdW5sY2dtdG5rIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTE5MTQ2MDcsImV4cCI6MjEwNzQ5MDYwN30.iD-yAjvxantlLXEwQ6zlbr66zAIy0ScoHceoHSGbOHM',
  table: 'records',
  syncDelayMs: 2000,
  /* Settings that belong to one device and are never synced.
     ('rememberUnlock' is from the removed passcode lock: kept here so an old value is never uploaded.) */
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
  exerciseImages: true,        // fetch demonstration images from ExerciseDB
  firstRun: true
};

export const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
export const WEEKDAYS_SHORT = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
