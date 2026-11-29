// The data module: everything the screens ask for. It loads the State from
// SQLite, calls the engine, saves, and answers with exactly what a screen shows.
// No logic about the day lives here: that is engine/.

import type { Answer, Database, Sources, Storage } from './app.contract.d.ts';
import { activeDay } from './engine/plan.ts';
import {
  addHomework,
  approveTomorrow,
  cancel,
  finish,
  freshStart,
  reflow,
  runOver,
  type State,
} from './engine/state.ts';
import { load, save } from './engine/store.ts';
import { parseClock, parseDay } from './engine/time.ts';
import type { Anchor, AnchorType, Size } from './engine/types.ts';
import { anchorViews, settingsView, todayView, tomorrowView, whyView } from './engine/view.ts';

const DB = 'app:/data/blocker.db';
export const grants = `sqlite.open ${DB}`;

// One database use at a time. On the web an open database locks its file until it
// closes, and a second open that waits blocks the first one's queries behind it.
// Requests arrive together (a save and the refresh it causes), so they queue here.
let queue: Promise<unknown> = Promise.resolve();

function use<T>(storage: Storage, work: (db: Database) => Promise<T>): Promise<T> {
  const run = async () => {
    const db = await storage.sqlite.open(DB);
    try {
      return await work(db);
    } finally {
      await db.close();
    }
  };
  const next = queue.then(run, run);
  queue = next.catch(() => undefined);
  return next;
}

const OK = { ok: true, error: '' };
const refuse = (error: string) => ({ ok: false, error });

/** Load, rebuild the plan for `now`, and save it if time alone changed it. */
async function current(db: Database, now: number): Promise<State> {
  const saved = await load(db);
  const next = reflow(saved, now);
  if (JSON.stringify([next.blocks, next.notes]) !== JSON.stringify([saved.blocks, saved.notes])) await save(db, next);
  return next;
}

/** Apply one event to the current state and save the result. */
async function change(db: Database, now: number, event: (s: State) => State) {
  await save(db, event(await current(db, now)));
  return OK;
}

const isClock = (v: string) => /^([01]\d|2[0-3]):[0-5]\d$/.test(v);
const whole = (v: string, lo: number, hi: number): number | null => {
  const n = Number(v);
  return v.trim() !== '' && Number.isInteger(n) && n >= lo && n <= hi ? n : null;
};

const sources: Sources = {
  today: ([now], _store, storage) => use(storage, async (db) => todayView(await current(db, now), now)),
  tomorrow: ([now], _store, storage) => use(storage, async (db) => tomorrowView(await current(db, now), now)),
  whyOf: ([now, id], _store, storage) => use(storage, async (db) => whyView(await current(db, now), id, now)),
  settings: ([now], _store, storage) => use(storage, async (db) => settingsView(await current(db, now), false)),
  anchors: ([now], _store, storage) => use(storage, async (db) => anchorViews((await current(db, now)).anchors)),

  runOver: ([now, minutes], _store, storage) => use(storage, (db) => change(db, now, (s) => runOver(s, now, minutes))),
  finish: ([now, id], _store, storage) => use(storage, (db) => change(db, now, (s) => finish(s, id, now))),
  freshStart: ([now], _store, storage) => use(storage, (db) => change(db, now, (s) => freshStart(s, now))),
  approve: ([now], _store, storage) => use(storage, (db) => change(db, now, (s) => approveTomorrow(s, now))),
  cancelBlock: ([now, id], _store, storage) => use(storage, (db) => change(db, now, (s) => cancel(s, id, now))),

  addHomework: ([now, subject, task, due, size], _store, storage) =>
    use(storage, async (db) => {
      const title = task.trim() !== '' ? task.trim() : subject.trim() !== '' ? `${subject.trim()} homework` : '';
      if (title === '') return refuse('Add a subject or say what it is.');
      if (due !== '' && !/^\d{4}-\d{2}-\d{2}$/.test(due)) return refuse('Pick a due date.');
      if (size !== 'quick' && size !== 'medium' && size !== 'big') return refuse('Pick a size.');
      return change(db, now, (s) =>
        addHomework(
          s,
          {
            title,
            subject: subject.trim(),
            due: due === '' ? activeDay(now, s.rules) + 1 : parseDay(due),
            size: size as Size,
          },
          now,
        ),
      );
    }),

  saveRules: ([now, wake, sleepHours, unwind, windDown, preview], _store, storage) =>
    use(storage, async (db) => {
      const sleep = whole(sleepHours, 4, 12);
      const un = whole(unwind, 0, 120);
      const wind = whole(windDown, 0, 120);
      if (!isClock(wake) || !isClock(preview)) return refuse('Enter times as hours and minutes.');
      if (sleep === null) return refuse('Sleep needs a whole number of hours, 4 to 12.');
      if (un === null || wind === null) return refuse('Unwind and wind-down are minutes, 0 to 120.');
      return change(db, now, (s) =>
        reflow(
          {
            ...s,
            rules: { ...s.rules, wakeMin: parseClock(wake), sleepHours: sleep, unwindMin: un, windDownMin: wind, checkInMin: parseClock(preview) },
          },
          now,
          'your routine changed',
        ),
      );
    }),

  saveAnchor: ([now, id, title, type, days, start, end, before, after], _store, storage) =>
    use(storage, async (db) => {
      const chosen = days
        .split(',')
        .filter((d) => d !== '')
        .map(Number);
      const b = whole(before, 0, 120);
      const a = whole(after, 0, 120);
      if (title.trim() === '') return refuse('Give it a name.');
      if (chosen.length === 0 || chosen.some((d) => !Number.isInteger(d) || d < 0 || d > 6)) return refuse('Pick at least one day.');
      if (!isClock(start) || !isClock(end)) return refuse('Enter times as hours and minutes.');
      if (parseClock(end) <= parseClock(start)) return refuse('It has to end after it starts.');
      if (b === null || a === null) return refuse('Travel is minutes, 0 to 120.');
      if (type !== 'class' && type !== 'work' && type !== 'other') return refuse('Pick a type.');
      return change(db, now, (s) => {
        const anchor: Anchor = {
          id: id !== '' ? id : `a${s.nextId}`,
          title: title.trim(),
          type: type as AnchorType,
          days: chosen,
          startMin: parseClock(start),
          endMin: parseClock(end),
          travelBefore: b,
          travelAfter: a,
        };
        const anchors = id !== '' ? s.anchors.map((x) => (x.id === id ? anchor : x)) : [...s.anchors, anchor];
        return reflow({ ...s, anchors, nextId: id !== '' ? s.nextId : s.nextId + 1 }, now, 'your timetable changed');
      });
    }),

  removeAnchor: ([now, id], _store, storage) =>
    use(storage, (db) =>
      change(db, now, (s) => reflow({ ...s, anchors: s.anchors.filter((x) => x.id !== id) }, now, 'your timetable changed')),
    ),
};

export const answer: Answer = (source, args, store, storage, native) => sources[source](args, store, storage, native);
