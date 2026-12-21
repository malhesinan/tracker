/* ============================================================================
   HISTORY — what I did, and whether it is going anywhere.
   ========================================================================== */

import { el, num, mmss, mmssPadded, shortDate, longDate, monthKey, relativeDay, timeOfDay, restLabel } from '../util.js';
import { completedSessions, getSession, deleteSession, getExercise } from '../store.js';
import { sessionTotals, volumeDelta, exerciseSeries, trend, consistency, summaryStats, trainedExercises } from '../stats.js';
import { prescriptionLabel, setLabel, estimated1RM } from '../prescription.js';
import { topbar, icon, iconButton, emptyState, barStrip, segmented, confirmSheet, sheet } from './components.js';
import { isSessionSaved, onCloudStatus } from '../cloud.js';
import { restStatus } from './resttimer.js';

let historyTab = 'sessions';

/* ================================================================== LIST */
export function renderHistory(root, ctx) {
  root.innerHTML = '';
  root.appendChild(topbar({ title: 'History' }));
  const screen = el('div', { class: 'screen' });
  root.appendChild(screen);

  const sessions = completedSessions();

  if (!sessions.length) {
    screen.appendChild(emptyState({
      title: 'No workouts yet',
      message: 'Complete your first workout to start building your history.',
      actionLabel: 'Go to today',
      onAction: () => ctx.go({ tab: 'train', name: 'today' })
    }));
    return;
  }

  const stats = summaryStats();
  screen.appendChild(el('div', { class: 'stat-grid' }, [
    statCell(String(stats.count), 'Workouts'),
    statCell(String(stats.totalSets), 'Sets'),
    statCell(String(stats.last30), 'Last 30d')
  ]));

  screen.appendChild(el('div', { style: 'margin:20px 0 4px' }, [
    segmented(
      [{ label: 'Sessions', value: 'sessions' }, { label: 'Exercises', value: 'exercises' }],
      historyTab,
      (v) => { historyTab = v; ctx.rerender(); }
    )
  ]));

  const body = el('div', {});
  screen.appendChild(body);

  if (historyTab === 'sessions') renderSessionList(body, sessions, ctx);
  else renderExerciseList(body, ctx);
}

function statCell(v, k) {
  return el('div', { class: 'cell' }, [
    el('div', { class: 'v num', text: v }),
    el('div', { class: 'k', text: k })
  ]);
}

function renderSessionList(body, sessions, ctx) {
  const weeks = consistency(8);
  body.appendChild(el('div', { class: 'section-head' }, [
    el('div', { class: 'eyebrow', text: 'Consistency · 8 weeks' }),
    el('div', { class: 'eyebrow', text: `${weeks.reduce((n, w) => n + w.count, 0)} TOTAL` })
  ]));
  body.appendChild(barStrip(weeks));

  let currentMonth = null;
  sessions.forEach((s) => {
    const key = monthKey(s.startedAt);
    if (key !== currentMonth) {
      currentMonth = key;
      body.appendChild(el('div', { class: 'month-label', text: key }));
    }
    const totals = sessionTotals(s);
    const item = el('button', { class: 'card tappable', type: 'button', style: 'display:block;width:100%;text-align:left;margin-bottom:10px' }, [
      el('div', { class: 'row between' }, [
        el('div', {}, [
          el('div', { class: 'h2', text: s.dayName }),
          el('div', { class: 'tiny dim', style: 'margin-top:3px', text: `${s.programName} · ${timeOfDay(s.startedAt)}` })
        ]),
        el('div', { class: 'eyebrow accent', text: relativeDay(s.startedAt) })
      ]),
      el('div', { class: 'row', style: 'gap:18px;margin-top:12px' }, [
        miniStat(`${totals.completedExercises}/${totals.exercises}`, 'EXERCISES'),
        miniStat(String(totals.sets), 'SETS'),
        miniStat(String(totals.minutes), 'MIN'),
        totals.prs.length ? el('div', { class: 'badge pr', text: `${totals.prs.length} PR` }) : null
      ])
    ]);
    item.addEventListener('click', () => ctx.go({ tab: 'history', name: 'sessionDetail', sessionId: s.id }));
    body.appendChild(item);
  });
}

function miniStat(v, k) {
  return el('div', {}, [
    el('div', { class: 'num', style: 'font-size:17px;font-weight:800', text: v }),
    el('div', { class: 'tiny dim', style: 'letter-spacing:.14em', text: k })
  ]);
}

function renderExerciseList(body, ctx) {
  const list = trainedExercises();
  if (!list.length) {
    body.appendChild(el('p', { class: 'muted small', style: 'margin-top:20px', text: 'No exercise data yet.' }));
    return;
  }
  body.appendChild(el('div', { class: 'spacer' }));
  const card = el('div', { class: 'card flush' });
  list.forEach((e) => {
    const series = exerciseSeries(e.exerciseId);
    const t = trend(series, series.some((p) => p.e1rm) ? 'e1rm' : 'volume');
    const item = el('button', { class: 'list-item', type: 'button' }, [
      el('div', { class: 'grow' }, [
        el('div', { class: 'h3', text: e.name }),
        el('div', { class: 'tiny dim', text: `${e.sessions} sessions · last ${shortDate(e.lastDate)}` })
      ]),
      el('div', { class: `h2 trend-${t.direction}`, text: t.arrow }),
      el('span', { class: 'chev', text: '›' })
    ]);
    item.addEventListener('click', () => ctx.go({ tab: 'history', name: 'exerciseDetail', exerciseId: e.exerciseId }));
    card.appendChild(item);
  });
  body.appendChild(card);
}

/* ======================================================== SESSION DETAIL */
export function renderSessionDetail(root, ctx, params) {
  const session = getSession(params.sessionId);
  if (!session) { ctx.go({ tab: 'history', name: 'historyList' }); return; }

  root.innerHTML = '';
  const bar = topbar({
    title: session.dayName,
    subtitle: longDate(session.startedAt),
    onBack: () => ctx.go({ tab: 'history', name: 'historyList' })
  });
  bar.appendChild(iconButton('trash', 'Delete session', () => {
    confirmSheet({
      title: 'Delete workout',
      message: 'This session and everything logged in it will be removed. A backup is written first.',
      confirmLabel: 'Delete',
      onConfirm: () => { deleteSession(session.id); ctx.go({ tab: 'history', name: 'historyList' }); }
    });
  }));
  root.appendChild(bar);

  const screen = el('div', { class: 'screen' });
  root.appendChild(screen);

  const totals = sessionTotals(session);
  const delta = volumeDelta(session);

  if (params.celebrate) {
    screen.appendChild(el('div', { style: 'text-align:center;padding:10px 0 22px' }, [
      el('div', { class: 'complete-mark', style: 'margin:0 auto' }, [icon('check', 30)]),
      el('div', { class: 'eyebrow accent', style: 'margin-top:16px', text: 'WORKOUT COMPLETE' }),
      saveLine(session.id, ctx)
    ]));
  }

  screen.appendChild(el('div', { class: 'stat-grid' }, [
    statCell(String(totals.sets), 'Sets'),
    statCell(String(totals.minutes), 'Minutes'),
    statCell(totals.volume ? String(totals.volume) : '—', 'Volume')
  ]));

  if (delta) {
    const up = delta.percent >= 0;
    screen.appendChild(el('div', { class: 'row between', style: 'margin-top:14px' }, [
      el('div', { class: 'eyebrow', text: `VS ${shortDate(delta.previousDate)}` }),
      el('div', { class: `h2 ${up ? 'trend-up' : 'trend-down'}`, text: `${up ? '+' : ''}${delta.percent}% VOLUME` })
    ]));
  }

  if (totals.prs.length) {
    screen.appendChild(el('div', { class: 'section-head' }, [el('div', { class: 'eyebrow accent', text: 'Personal records' })]));
    totals.prs.forEach((pr) => {
      screen.appendChild(el('div', { class: 'card', style: 'margin-bottom:8px;border-color:var(--accent-line)' }, [
        el('div', { class: 'row between' }, [
          el('div', {}, [
            el('div', { class: 'h3', text: pr.exercise }),
            el('div', { class: 'tiny dim', style: 'margin-top:3px', text: pr.labels.join(' · ') })
          ]),
          el('div', { class: 'h2 num accent-text', text: setLabel(pr.set, null) })
        ])
      ]));
    });
  }

  if (session.notes || session.rpe || session.energy) {
    screen.appendChild(el('div', { class: 'section-head' }, [el('div', { class: 'eyebrow', text: 'Session' })]));
    if (session.rpe) screen.appendChild(kv('Difficulty', `RPE ${session.rpe}`));
    if (session.energy) screen.appendChild(kv('Energy', String(session.energy)));
    if (session.notes) screen.appendChild(el('div', { class: 'cue', style: 'margin-top:12px', text: session.notes }));
  }

  screen.appendChild(el('div', { class: 'section-head' }, [
    el('div', { class: 'eyebrow', text: 'Exercises' }),
    el('div', { class: 'tiny dim', text: 'AS PRESCRIBED THAT DAY' })
  ]));

  session.logs.forEach((log, i) => {
    const done = log.sets.filter((s) => s.done);
    const card = el('div', { class: 'card', style: 'margin-bottom:10px' });
    card.appendChild(el('div', { class: 'row', style: 'align-items:flex-start' }, [
      el('div', { class: 'num', style: 'font-size:13px;font-weight:800;color:var(--text-dim);width:24px', text: String(i + 1).padStart(2, '0') }),
      el('div', { class: 'grow' }, [
        el('div', { class: 'h3', text: log.name }),
        el('div', { class: 'tiny dim', style: 'margin-top:3px', text: `${prescriptionLabel(log.prescription)} · REST ${restLabel(log.prescription.restSec)}` })
      ]),
      done.length ? null : el('div', { class: 'badge', text: 'SKIPPED' })
    ]));

    if (done.length) {
      const sets = el('div', { style: 'margin-top:12px' });
      done.forEach((s, j) => {
        sets.appendChild(el('div', { class: 'kv' }, [
          el('div', { class: 'k num', text: `SET ${String(j + 1).padStart(2, '0')}` }),
          el('div', { class: 'row', style: 'gap:8px' }, [
            s.prs && s.prs.length ? el('span', { class: 'badge pr', text: 'PR' }) : null,
            el('div', { class: 'v', text: setLabel(s, log.prescription) })
          ])
        ]));
      });
      card.appendChild(sets);
    }

    if (log.notes) card.appendChild(el('div', { class: 'cue', style: 'margin-top:12px', text: log.notes }));
    screen.appendChild(card);
  });

  screen.appendChild(el('div', { class: 'attribution', style: 'margin-top:20px', text:
    `Recorded against ${session.programName} v${session.programVersion}. Editing the programme later does not change this record.` }));
}

function kv(k, v) {
  return el('div', { class: 'kv' }, [el('div', { class: 'k', text: k }), el('div', { class: 'v', text: v })]);
}

/* ======================================================= EXERCISE DETAIL */
export function renderExerciseDetail(root, ctx, params) {
  const ex = getExercise(params.exerciseId);

  root.innerHTML = '';
  root.appendChild(topbar({
    title: ex.name,
    subtitle: `${ex.category} · ${ex.equipment}`,
    onBack: () => ctx.go({ tab: 'history', name: 'historyList' })
  }));
  const screen = el('div', { class: 'screen' });
  root.appendChild(screen);
  screen.appendChild(exerciseHistoryContent(params.exerciseId));
}

/* ============================================ EXERCISE HISTORY (shared) */
/** Latest / previous / best and every session, newest first.
    Used by the History tab page and by the panel opened during a workout. */
function exerciseHistoryContent(exerciseId) {
  const series = exerciseSeries(exerciseId);
  const wrap = el('div', { class: 'ex-history' });

  if (!series.length) {
    wrap.appendChild(emptyState({
      title: 'No history',
      message: 'Log this exercise in a workout and its progression appears here.'
    }));
    return wrap;
  }

  /* One record at the top: the heaviest set ever. Exercises without a load
     (reps, time, distance) or with assistance show their best set instead:
     most reps, longest or farthest. */
  const assisted = series.some((p) => p.prescription && p.prescription.load && p.prescription.load.type === 'assisted');
  const weighted = !assisted && series.some((p) => p.topWeight > 0);
  let record;
  if (weighted) {
    const heavy = heaviestOf(series);
    record = recordCell('Heaviest set', heavy.label,
      heavy.times > 1 ? `${heavy.times}× · last ${shortDate(heavy.last)}` : `on ${shortDate(heavy.last)}`);
  } else {
    const best = bestOf(series);
    const kind = best.set && Number(best.set.reps) ? 'Most reps'
      : best.set && Number(best.set.timeSec) ? 'Longest'
        : best.set && Number(best.set.distance) ? 'Farthest' : 'Best set';
    record = recordCell(kind, best.label, best.date ? `on ${shortDate(best.date)}` : '');
  }
  wrap.appendChild(el('div', { class: 'record-grid one' }, [record]));

  wrap.appendChild(el('div', { class: 'section-head' }, [el('div', { class: 'eyebrow', text: 'Session by session' })]));

  [...series].reverse().forEach((p) => {
    const card = el('div', { class: 'card', style: 'margin-bottom:10px' });
    card.appendChild(el('div', { class: 'row between' }, [
      el('div', {}, [
        el('div', { class: 'h3', text: shortDate(p.date) }),
        el('div', { class: 'tiny dim', style: 'margin-top:3px', text: prescriptionLabel(p.prescription) })
      ]),
      el('div', { class: 'num small dim', text: p.volume ? `${p.volume} vol` : `${p.sets.length} sets` })
    ]));
    card.appendChild(el('div', { class: 'ls-sets', style: 'margin-top:10px' },
      p.sets.map((s) => el('div', {
        class: 'ls-set',
        style: s.prs && s.prs.length ? 'border-color:var(--accent);color:var(--accent)' : '',
        text: setLabel(s, p.prescription)
      }))));
    // The note written on this exercise that day: it explains the numbers above.
    if (p.notes) {
      card.appendChild(el('div', { class: 'hist-note' }, [
        el('div', { class: 'hist-note-k', text: 'NOTE' }),
        el('div', { class: 'hist-note-v', text: p.notes })
      ]));
    }
    wrap.appendChild(card);
  });

  return wrap;
}

/** The same history in a panel over the workout. Closing it (X, the dimmed
    strip, or dragging the header down) leaves the workout exactly as it was;
    the rest timer keeps running and its time shows in the panel header. */
export function openExerciseHistory(exerciseId, { title, equipment } = {}) {
  const ex = getExercise(exerciseId);

  const pill = el('div', { class: 'rest-pill', role: 'timer', 'aria-live': 'off', hidden: true }, [
    icon('timer', 14),
    el('span', { text: '' })
  ]);
  const pillText = pill.lastChild;
  const paintRest = () => {
    const st = restStatus();
    pill.hidden = !st.active;
    if (!st.active) return;
    pill.classList.toggle('done', st.finished);
    pillText.textContent = st.finished
      ? 'REST DONE'
      : `REST ${mmssPadded(st.remainingMs / 1000)}${st.paused ? ' · PAUSED' : ''}`;
  };
  paintRest();
  const restTick = setInterval(paintRest, 250);

  return sheet({
    title: title || ex.name,
    subtitle: `${ex.category} · ${equipment || ex.equipment}`,
    headExtra: pill,
    body: exerciseHistoryContent(exerciseId),
    tall: true,
    swipe: true,
    onClose: () => clearInterval(restTick)
  });
}

function recordCell(label, value, note) {
  return el('div', { class: 'record' }, [
    el('div', { class: 'record-k', text: label }),
    el('div', { class: 'record-v num', text: value }),
    note ? el('div', { class: 'record-n', text: note }) : null
  ]);
}

/** Heaviest weight in any completed set (most reps at it breaks a tie), how
    many sessions had that exact set, and the last time it was done. */
function heaviestOf(series) {
  let top = null;
  series.forEach((p) => {
    p.sets.forEach((s) => {
      const w = Number(s.weight) || 0;
      const r = Number(s.reps) || 0;
      if (w <= 0) return;
      if (!top || w > top.w || (w === top.w && r > top.r)) top = { w, r, set: s, rx: p.prescription };
    });
  });
  if (!top) return { label: '—', times: 0, last: 0 };
  const hits = series.filter((p) => p.sets.some((s) => (Number(s.weight) || 0) === top.w && (Number(s.reps) || 0) === top.r));
  return { label: setLabel(top.set, top.rx), times: hits.length, last: hits[hits.length - 1].date };
}

function bestOf(series) {
  let best = { value: 0, label: '—', date: 0, set: null };
  series.forEach((p) => {
    p.sets.forEach((s) => {
      const w = Number(s.weight) || 0;
      const score = w ? estimated1RM(s) : (Number(s.reps) || Number(s.timeSec) || Number(s.distance) || 0);
      if (score > best.value) {
        best = { value: score, label: setLabel(s, p.prescription), date: p.date, set: s };
      }
    });
  });
  return best;
}

/** Under WORKOUT COMPLETE: whether the finished workout has reached your account. */
function saveLine(sessionId, ctx) {
  const line = el('div', { class: 'tiny save-line', role: 'status', 'aria-live': 'polite' });
  const paint = (st) => {
    if (isSessionSaved(sessionId)) {
      line.textContent = 'Saved to your account';
      line.dataset.state = 'saved';
    } else if (st && st.error) {
      line.textContent = 'Not saved yet · keep the app open, it retries';
      line.dataset.state = 'waiting';
    } else {
      line.textContent = 'Saving…';
      line.dataset.state = 'saving';
    }
  };
  paint(null);
  const off = onCloudStatus(paint);
  ctx.onLeave(off);
  return line;
}
