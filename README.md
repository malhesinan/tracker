# Workout Tracker — personal training log

Mobile-first workout logger. Part of meshari.app. No build step, no dependencies:
plain HTML, CSS and ES modules.

- Live: https://tracker.meshari.app
- Hosting: GitHub Pages, published by `.github/workflows/static.yml` on every push to `main`
  (the custom domain lives in the repo's Pages settings; `CNAME` is kept for reference).
- Data lives only in Supabase (shared project "Meshari Applications", ref `owrcahkigdriklkgvqha`, Mumbai),
  table `public.tracker_records`. Nothing personal is kept in the browser — see **Where the data lives**.
- Sign-in: `meshari-auth.js` (shared module, v1.2.2, unchanged copy), which loads the Supabase library from
  `vendor/supabase-js-2.120.0.js` beside it. No code comes from an outside server (see `vendor/README.md`
  for where that file came from and how it was checked). A new device asks for email and
  password, then a 6-digit authenticator code, once; after that it opens straight away. One sign-in per device covers every `*.meshari.app` app.
  **More → Account** has **Devices** and **Sign out this device**.

Exercise images come from the ExerciseDB free tier operated by AscendAPI —
a public endpoint, no key and no sign-up. Only the image links are stored;
nothing is rehosted. Built-in exercises link to their image directly; custom
exercises are matched by downloading the catalogue from **More → Exercise images**.

---

## Run it

The app uses ES modules and a service worker, so it must be served over HTTP —
opening `index.html` from the file system will not work.

```bash
cd tracker
python3 -m http.server 8000
# then open http://localhost:8000
```

Sign-in works on localhost too (the session is then kept in that site's storage, not the shared cookie).

## Install on iPhone

1. Open the URL in **Safari** (Chrome on iOS cannot install web apps).
2. Tap the **Share** button.
3. Choose **Add to Home Screen**.
4. Tap **Add**.

It now launches full screen with no browser chrome and works with no signal. The
dumbbell icon appears on the Home Screen under the name **Workout**.

## Where the data lives

`public.tracker_records` in the shared Supabase project, one row per record:

| kind | id | what |
|---|---|---|
| `program` | programme id | a programme with its days and prescriptions |
| `exercise` | exercise id | a custom exercise, or your edits to a built-in one |
| `session` | session id | one workout, with every set |
| `profile` | `main` | settings (units, steps, rest timer…) and which built-in programmes were added |
| `backup` | `last` | the safety copy taken before a delete, import or reset (**More → Data → Restore last backup**) |

Row level security: owner only, plus "trusted device only" (a device signed out from the Devices panel
loses access at once). No access for `anon`. The table definition is in `supabase/migrations/` (all applied).

How the app uses it (`js/cloud.js`):
- At start everything is downloaded into memory; the screens work from there (`js/storage.js`).
- A change is sent a couple of seconds after it is made; **Finish** and **Discard** are sent at once. When the app
  goes to the background, anything unsent leaves immediately as a keepalive request, which the browser completes
  even after the phone freezes or closes the app. The summary after Finish says **Saved to your account** once the
  workout is in Supabase.
- A trigger in Supabase (`tracker_keep_newest`) keeps the newest copy of each record: a write older than what is
  stored is skipped, so a slow request can never undo a newer change.
- Other devices' changes are picked up when the app comes back to the front and every five minutes — never
  during a workout or while a day is being edited; they arrive once you leave that screen. If the same record
  was changed on two devices before either sent it, the one that sends last wins.
- Deletes are real deletes.
- If Supabase can't be reached at start, the app shows **Can't reach your data** with **Try again**.
  If the connection drops while it's open, changes wait in memory and are sent when it's back:
  keep the app open until **More → Account** says **Saved**. A new version of the app is not loaded
  while changes are waiting or a workout is open.
- The only thing kept in the browser is the exercise-image lookup cache (public catalogue links).

---

## Manual test checklist

**Exercise images**
- [ ] More → Exercise images → Download images reports how many exercises matched
- [ ] Thumbnails appear on the workout screen, exercise picker and library
- [ ] Exercise detail shows the large image with the ExerciseDB credit underneath
- [ ] Turning "Show exercise images" off falls back to the initials tiles
- [ ] An image you add yourself still shows with the setting off
- [ ] With no connection, the download fails with a clear message and nothing else breaks
- [ ] Revisit a workout offline: images seen before still appear (service worker cache)

**Sign-in**
- [ ] A new device shows the meshari.app sign-in screen; a wrong password says "Email or password is incorrect."
- [ ] Signing in opens Train; relaunching does not ask again
- [ ] More → Account → Devices lists this device; Sign out this device returns to the sign-in screen
- [ ] A device signed out from another device's Devices panel goes back to the sign-in screen

**Train**
- [ ] On a scheduled day the correct workout appears with exercise count and duration
- [ ] On a rest day the next scheduled session is shown
- [ ] Start → the workout screen opens with exercise 01 expanded
- [ ] Leave mid-workout → Train shows "IN PROGRESS" and percentage
- [ ] Tapping TRAIN in the nav during a live session goes straight back to it

**Logging**
- [ ] − and + change weight by the configured step and reps by 1
- [ ] Typing into a field keeps focus (no re-render flicker)
- [ ] Completing a set turns the row red and starts the rest timer
- [ ] Completing the last set of an exercise collapses it and opens the next
- [ ] − SET removes the last set (asks first if it has values or is done)
- [ ] + SET adds a set carrying the previous values
- [ ] COPY LAST fills the fields but marks nothing done
- [ ] COPY LAST also copies last session's exercise note (unless a note is already written)
- [ ] Last session's numbers appear as grey placeholders
- [ ] Last session's exercise note shows under its sets in the LAST SESSION box
- [ ] Tapping the LAST SESSION box (or All N sessions) opens the exercise's history panel over the workout; with a rest running, its time shows in the panel header and keeps counting
- [ ] In that panel (and History → Exercises), a session with an exercise note shows the note under its sets; sessions without one show no empty line
- [ ] Closing the panel (X, the dimmed strip, or dragging the header down) returns to the same open card and set

**Prescription types**
- [ ] Reps exercise shows KG + REPS
- [ ] Bodyweight exercise shows REPS only
- [ ] Treadmill (20 min) shows TIME only, entered as `20:00`
- [ ] Rowing (10 × 250 m) shows DISTANCE and TIME
- [ ] A 2–3 set range renders as "2–3 ×" and lays out 3 rows

**Rest timer**
- [ ] Counts down, +30 / +60 extend, PAUSE and RESUME work, SKIP dismisses
- [ ] At zero: vibration, tone, red state — and no browser dialog
- [ ] Backgrounding the app and returning keeps the correct remaining time
- [ ] Finishing the last set of an exercise starts a 2:00 rest showing NEXT · the next exercise
- [ ] No rest after the first half of a superset (rest 0) or after the last exercise of the workout

**Records**
- [ ] Beating a previous top weight flags NEW PR on the row and shows a toast
- [ ] The PR also appears in the session summary and history

**Finish**
- [ ] Finish sheet shows sets / minutes / volume and optional difficulty, energy, notes
- [ ] Summary shows volume change vs the previous session of the same day
- [ ] Discard asks for confirmation and removes the session

**Program**
- [ ] Create, rename, duplicate, activate, archive, delete a programme
- [ ] Add / rename / reorder / disable / delete a workout day
- [ ] Add, edit, reorder, remove exercises
- [ ] Set and rep ranges save correctly; single number when min = max
- [ ] ADVANCED holds tempo, RPE, equipment, display name, cue, notes, image
- [ ] Search finds by name ("bench"), alias ("BB bench"), muscle ("hamstring"), equipment ("cable")
- [ ] Create a custom exercise and use it in a workout

**Versioning**
- [ ] Complete a workout, change the prescription in Program, reopen the past
      session → it still shows the old prescription

**History**
- [ ] Sessions list groups by month with consistency bars
- [ ] Exercise view shows today / previous / best, trend arrow and chart
- [ ] Chart metric switcher works (est. 1RM, top set, volume)

**Data**
- [ ] Export JSON downloads and re-imports cleanly
- [ ] Export CSV opens in a spreadsheet with one row per set
- [ ] Importing a corrupt file is rejected and changes nothing
- [ ] Reset asks for confirmation, and Restore last backup brings the data back

**Data**
- [ ] Log a set, wait a few seconds → More → Account shows a fresh "Saved" time; the row changes in `tracker_records`
- [ ] Open on a second device → the same programmes and history appear, with no duplicate programmes
- [ ] Edit on one device, reopen the other → the change appears (not while a workout is open)
- [ ] Log in Airplane Mode (app left open), then reconnect → "Back online · changes saved" and the sets reach Supabase
- [ ] Delete a session → it is gone on the other device too

**Offline / PWA**
- [ ] Add to Home Screen, then enable Airplane Mode and relaunch → "Can't reach your data" with Try again
- [ ] Icon and name appear correctly on the Home Screen
- [ ] Safe areas respected on a notched iPhone (nothing under the home indicator)


---

## Changelog

**2.2.6**
- Content-Security-Policy: `index.html` carries one `<meta http-equiv="Content-Security-Policy">` line, right after the charset line. The browser now runs scripts only from the app's own files, lets the app talk only to its Supabase project and the ExerciseDB picture catalogue, and refuses everything else (injected scripts, `eval`, frames, requests to other servers). Pictures may come from any https address, because built-in exercises use ExerciseDB, the catalogue can name other addresses and an exercise can be given a picture address by hand (pictures can't run code). The app's code is in separate files, so there is no fingerprint to refresh; if a new outside address is ever needed, add it to the line (the policy of each app is kept in `csp_tool.py` in the test pack). Service worker `workout-tracker-v2.2.6`. No change to the tracker itself.

**2.2.5**
- No code from outside servers any more: the Supabase library (same version, 2.120.0) is now one of the app's own files, `vendor/supabase-js-2.120.0.js`, instead of being loaded from jsDelivr. It is the unchanged file of the official npm package, checked against npm's published hash (`vendor/README.md`). Shared sign-in `meshari-auth.js` v1.2.2 loads it from beside itself; the service worker keeps it with the rest of the app's files. Exercise pictures still come from ExerciseDB (pictures can't run code). No change to the tracker itself, and no device is asked to sign in again.

**2.2.4**
- Shared sign-in updated to `meshari-auth.js` v1.2.1: the one-time authenticator setup no longer shows "Factor not found" when two setup screens were open (a code from the newer QR code is accepted; otherwise a fresh QR code appears with a plain sentence). No change to the tracker itself.

**2.2.3**
- Shared sign-in updated to `meshari-auth.js` v1.2.0: a new device now also asks for a 6-digit code from the authenticator app, once (password, then code; after that the device opens straight away as before). The first open after this update offers the one-time authenticator setup. No change to the tracker itself.

**2.2.2**
- An exercise's history (**All N sessions** in a workout, and History → Exercises) now shows the note written on that exercise under each session's sets, in a grey box labelled **Note**, so the numbers come with their reason

**2.2.1**
- Removed the chart from an exercise's history (the workout panel and History → Exercises), with its metric switch (Est. 1RM / Top set / Volume) and the Trend line above it
- The three unlabelled boxes at the top (latest, previous, best) are now one labelled box: **Heaviest set** (the heaviest weight ever, most reps at it, how many sessions had it and the last time). Exercises without a weight show **Most reps**, **Longest** or **Farthest** instead. The old Best ranked sets by estimated 1RM and could pick a high-rep light set

**2.2.0**
- During a workout, the **Last session** box on an exercise now opens every past session of that exercise: tap it (or **All N sessions**) and a panel slides up over the workout with the same view as History → Exercises (latest, previous and best, trend, chart and each session's sets; the chart and trend were removed in 2.2.1). The rest timer keeps running and shows in the panel header. Close it with the X, by tapping the dimmed strip at the top, or by dragging the header down; the workout stays where you left it

**2.1.0**
- Added the **Extra** programme for stand-in sessions, kept apart from the main programme. It arrives as a draft and should stay one: start its days from Train → Choose a workout, so the Nov-Dec Program stays active. Add more days to it in the Program tab
- Two full-body days, 21 sets each: **Sat if Friday is missed** (Upper A + Lower A, in place of Lower A) and **Tue if Monday is missed** (Upper B + Lower B, in place of Lower B)

**2.0.3**
- Fix: a workout finished just before closing the app could stay open the next day. Since 2.0 nothing is kept on the phone, and Finish waited 2 seconds before sending; closing the app in that window lost it (14 and 16 Dec 2026). Finish now sends at once, unsent changes leave as a keepalive request when the app goes to the background, the summary shows **Saving… / Saved to your account**, and the new `tracker_keep_newest` trigger stops a late, older copy from overwriting a newer one

**2.0.2**
- Shared sign-in updated to `meshari-auth.js` v1.1.0: on the iPhone Home Screen app the sign-in is kept in the app's own storage, so leaving the app unopened for 7+ days no longer asks for the password again (Safari tabs unchanged)

**2.0.1**
- Clean-up after the move: removed the one-time hand-over of data from version 1.x browsers (it can no longer run: the old address now forwards here) and the unused sign-in form styles

**2.0.0**
- Moved to the shared Supabase project "Meshari Applications" (table `tracker_records`) and to https://tracker.meshari.app
- Sign-in through the shared `meshari-auth.js`: one sign-in per device for every meshari.app app, with a Devices panel and Sign out this device (More → Account)
- Data lives only in Supabase; the copy in the browser is gone. With no connection at start the app says "Can't reach your data"; a connection lost mid-workout keeps changes in memory until it's back
- Deletes are real deletes (the old sync kept a "deleted" marker row per removed session; those markers held no data and were not carried over)
- The safety backup (Restore last backup) is now kept in your account
- Removed the one-time 1.6.0 kg → lb relabel (already applied to all data)

**1.6.1**
- Removed the 4-digit passcode lock completely. With cloud sync, you sign in with email and password once per device and the app then opens straight away; without cloud sync it opens straight away
- Sign out now signs out only the device you're on; your other devices stay signed in

**1.6.0**
- Pounds are now the default weight unit everywhere: new prescriptions, the weight fields while logging, set summaries, the Train screen's volume and CSV export. More → Settings → Units still switches to KG
- Weights already logged were entered in pounds, so on first launch every existing programme and session is relabelled from kg to lb with the numbers unchanged (a backup is taken first). The progression note in the Nov-Dec Program now reads "add 5 lb"
- The default weight step for new installs is 5

**1.5.1**
- The Nov-Dec Program now starts Friday 30 Oct and ends Thursday 24 Dec 2026 (deload 18–24 Dec). Week 1 only: Upper A on Friday 30 Oct and Lower A on Saturday 31 Oct
- Devices that already have the programme get the new dates in its notes once on launch; days, exercises and logged sessions are not touched, and notes you have edited are left as they are

**1.5.0**
- Added the **Nov-Dec Program**: an 8-week block from Friday 6 Nov to Thursday 31 Dec 2026, weeks running Friday to Thursday. Lower A (Friday), Upper A (Saturday), optional hybrid Cindy or incline walk (Sunday), Lower B (Monday), Upper B (Tuesday), rest (Wednesday), Arms & Shoulders (Thursday), about 105 working sets a week
- One superset only (EZ-bar curl + skull crusher); everything else is straight sets
- Two unscheduled sessions, Full-Body A and B, for busy weeks: start them from Train → Choose a workout
- The programme's notes carry the week-by-week plan: week 1 calibration, extra sets in weeks 5–7, the week-8 deload and the early-deload rule
- It arrives as a draft on every device, so the Fat Loss Block stays active until you switch: Program → Nov-Dec Program → Make this my active programme
- New built-in exercises: Machine Lateral Raise, Dumbbell Side Bend and Hybrid Cindy. They have no ExerciseDB match yet, so they show initials until More → Exercise images → Download finds one

**1.4.2**
- Tapping an open exercise collapses it again, so every card can be closed. Entering a workout still opens the first unfinished exercise

**1.4.1**
- Finishing the last set of an exercise starts a 2-minute rest before the next one, with the next exercise named under the timer. It is skipped after the last exercise of the workout and after the first half of a superset, and follows the Start automatically setting

**1.4.0**
- The Fat Loss Block is now a 4-day upper/lower split with optional cardio: Upper A (Saturday), Lower A (Sunday), Upper B (Tuesday), Lower B (Wednesday), optional outdoor cardio Monday and Thursday, full rest Friday
- Every exercise carries its RIR target and notes; the two arm supersets are marked Superset A and B, with no rest between the pair
- Existing devices update the programme once on launch. Logged sessions are not touched, the four lifting days keep their ids so comparisons with earlier sessions still work, and a backup is taken first (More → Data → Restore last backup)

**1.3.3**
- The LAST SESSION box now shows last session's exercise note under its sets

**1.3.2**
- COPY LAST also copies the exercise note from last session, unless you have already written one today
- Sets can be deleted with the new − SET button, which removes the last set (asking first if it has values or is done). The hidden long-press on a set number is gone

**1.3.1**
- Exercise images no longer depend on downloading the ExerciseDB catalogue. The free endpoint is rate limited and can stop answering after a page or two, which left only about a dozen exercises with images
- 106 of the 112 built-in exercises now record the ExerciseDB id of the same exercise and show its image straight away, with no download; wrong guesses such as Dumbbell Curl showing a Zottman curl are gone
- Download/refresh in More → Exercise images now only matches custom exercises and the six built-ins ExerciseDB has no equivalent for (Dumbbell Floor Press, Hollow Hold, Rowing Machine, Sled Push, Indoor Walk, Box Jump)

**1.3.0**
- Sign-in is required when the app opens: email and password once per device, replacing the passcode screen
- Sign-in errors say what to fix (wrong password, unconfirmed account, missing table, no connection)
- When a second device that already has data joins, only one programme stays active

**1.2.1**
- Updates now arrive reliably on an installed iPhone app: the app checks for a new version each time it comes to the front and reloads itself once it is downloaded (never mid-workout)
- A new version no longer picks up stale files from the browser cache

**1.2.0**
- Cloud sync with Supabase: email sign-in, automatic two-way sync, offline-first (works with no signal and catches up when back online)
- The first sign-in uploads everything already on the device, so an existing log moves to the database without an export/import step
- `supabase/schema.sql`: the `records` table with Row Level Security, plus `workout_sessions` and `workout_sets` views for querying
- Built-in programmes now get a stable id, so a second device never duplicates them

**1.1.1**
- Fixed the image download stopping after the first page when the endpoint returns fewer exercises than requested — this was capping matches at a handful
- Added a per-exercise search fallback for anything the catalogue misses, which gives up quickly if the endpoint does not support search
- Settings now reports how many exercises came back from the catalogue, not just how many matched

**1.1.0**
- Renamed to Workout Tracker; new dumbbell icon across the manifest, favicon and Home Screen
- Light theme: white surfaces, near-black type, a single orange (`#F26228`) for active, complete and record states
- Exercise images via the ExerciseDB free API (AscendAPI) with per-exercise and per-prescription overrides, an on/off setting, and offline caching after first view
- Added the **PT Program**: Push / Pull / Legs / Upper / Lower across Friday–Tuesday, Wednesday steps, Thursday standalone cardio
- Storage keys moved from `redline.*` to `wt.*`, migrated automatically on first launch
- Built-in programmes are now seeded by stable id, so one you delete stays deleted
