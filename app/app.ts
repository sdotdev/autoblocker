// The data module: everything the screens ask for. It loads the State from
// SQLite, calls the engine, saves, and answers with exactly what a screen shows.
// No logic about the day lives here: that is engine/.

import { closeNotification, showNotification } from '@exact/notifications';
import type { Answer, Database, Sources, Storage } from './app.contract.d.ts';
import { calendar } from './engine/calendar.ts';
import { capture, undo } from './engine/capture.ts';
import { activeDay } from './engine/plan.ts';
import { reminders, type Buttons } from './engine/reminders.ts';
import {
  addHomework,
  approveTomorrow,
  cancel,
  finish,
  finishRunning,
  freshStart,
  reflow,
  runOver,
  type State,
} from './engine/state.ts';
import { lessonOverlap } from './engine/schedule-apply.ts';
import { load, save } from './engine/store.ts';
import { parseClock, parseDay } from './engine/time.ts';
import type { Anchor, AnchorType, Inside, Lesson, Size } from './engine/types.ts';
import { anchorViews, settingsView, whyView } from './engine/view.ts';

const DB = 'app:/data/blocker.db';
export const grants = `sqlite.open ${DB}\ndevice.notifications purpose.notifications`;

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

const OK = { ok: true, error: '', id: '' };
const refuse = (error: string) => ({ ok: false, error, id: '' });

/** Load, rebuild the plan for `now`, and save it if time alone changed it. */
async function current(db: Database, now: number): Promise<State> {
  const saved = await load(db);
  const next = reflow(saved, now);
  if (JSON.stringify([next.blocks, next.notes]) !== JSON.stringify([saved.blocks, saved.notes])) await save(db, next);
  return next;
}

/**
 * The buttons on a notification. The host registers each list the Contract writes
 * (see `declareButtons` there), so these must match it word for word.
 */
const BUTTONS: Record<Exclude<Buttons, 'none'>, { action: string; title: string; foreground: boolean; destructive: boolean; authenticationRequired: boolean }[]> = {
  still: [
    { action: '+15', title: '+15 min', foreground: false, destructive: false, authenticationRequired: false },
    { action: '+30', title: '+30 min', foreground: false, destructive: false, authenticationRequired: false },
    { action: 'done', title: 'Done', foreground: false, destructive: false, authenticationRequired: false },
  ],
  homework: [{ action: 'homework', title: 'Add homework', foreground: true, destructive: false, authenticationRequired: false }],
  preview: [{ action: 'approve', title: 'Looks good', foreground: false, destructive: false, authenticationRequired: false }],
};

/**
 * Hand the system what the plan calls for. A refusal (permission taken away) turns
 * reminders off, so the switch tells the truth and the app never nags.
 */
async function syncReminders(s: State, now: number): Promise<State> {
  const r = reminders(s, now);
  if (r.sig === s.alertSig) return s;
  for (const tag of r.close) await closeNotification({ tag });
  for (const p of r.posts) {
    const sent = await showNotification({
      title: p.title,
      body: p.body,
      tag: p.tag,
      silent: p.silent,
      showTrigger: p.at,
      navigate: p.route,
      ...(p.buttons === 'none' ? {} : { actions: BUTTONS[p.buttons] }),
    });
    if (sent !== undefined && sent !== null) return { ...s, alertsOn: false, scheduled: [], alertSig: '' };
  }
  return { ...s, scheduled: r.posts.map((p) => p.tag), alertSig: r.sig };
}

/** Apply one event to the current state, schedule its reminders, and save the result. */
async function change(db: Database, now: number, event: (s: State) => State) {
  await save(db, await syncReminders(event(await current(db, now)), now));
  return OK;
}

const isClock = (v: string) => /^([01]\d|2[0-3]):[0-5]\d$/.test(v);
const whole = (v: string, lo: number, hi: number): number | null => {
  const n = Number(v);
  return v.trim() !== '' && Number.isInteger(n) && n >= lo && n <= hi ? n : null;
};
const dayList = (csv: string): number[] =>
  csv
    .split(',')
    .filter((d) => d !== '')
    .map(Number);
const validDays = (days: number[]) => days.length > 0 && days.every((d) => Number.isInteger(d) && d >= 0 && d <= 6);

const sources: Sources = {
  // The calendar, for a phone (one day) or a wide window (the week). Reading it also keeps
  // the reminders current, and remembers the zone's offset so they can be timed in UTC.
  calendar: ([now, offset, shift, wide], _store, storage) =>
    use(storage, async (db) => {
      const s = await current(db, now);
      const next = await syncReminders({ ...s, utcOffset: offset }, now);
      if (JSON.stringify([next.utcOffset, next.scheduled, next.alertSig, next.alertsOn]) !== JSON.stringify([s.utcOffset, s.scheduled, s.alertSig, s.alertsOn])) {
        await save(db, next);
      }
      return calendar(next, now, shift, wide);
    }),
  whyOf: ([now, id], _store, storage) => use(storage, async (db) => whyView(await current(db, now), id, now)),
  settings: ([now], _store, storage) =>
    use(storage, async (db) => {
      const s = await current(db, now);
      return settingsView(s, s.alertsOn);
    }),
  anchors: ([now], _store, storage) => use(storage, async (db) => anchorViews((await current(db, now)).anchors)),

  // "Tell me what changed": one sentence, the day re-planned, one sentence back.
  say: ([now, text], _store, storage) =>
    use(storage, async (db) => {
      const before = await current(db, now);
      const r = capture(before, text, now);
      // Questions and "show friday" answer without changing anything, so there is nothing to save.
      // "Undo" typed in the bar changes the state too, but leaves nothing further to undo.
      if (r.ok && (r.canUndo || r.state !== before)) await save(db, await syncReminders(r.state, now));
      // Beyond ok, message and canUndo: `lines` (the message one row per thing, in order) and `shift`
      // (days from today to move the calendar to, only for "show friday" and "go to tomorrow").
      const out: { ok: boolean; message: string; canUndo: boolean; lines: string[]; shift: number | null } = {
        ok: r.ok,
        message: r.message,
        canUndo: r.canUndo,
        lines: r.lines,
        shift: r.shift ?? null,
      };
      return out;
    }),
  undoLast: ([now], _store, storage) => use(storage, (db) => change(db, now, (s) => undo(s, now))),

  runOver: ([now, minutes], _store, storage) => use(storage, (db) => change(db, now, (s) => runOver(s, now, minutes))),
  finishRunning: ([now], _store, storage) => use(storage, (db) => change(db, now, (s) => finishRunning(s, now))),
  setReminders: ([now, on], _store, storage) => use(storage, (db) => change(db, now, (s) => ({ ...s, alertsOn: on }))),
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

  saveAnchor: ([now, id, title, type, days, start, end, travel, inside], _store, storage) =>
    use(storage, async (db) => {
      const chosen = dayList(days);
      const t = whole(travel, 0, 120);
      if (title.trim() === '') return refuse('Give it a name.');
      if (!validDays(chosen)) return refuse('Pick at least one day.');
      if (!isClock(start) || !isClock(end)) return refuse('Enter times as hours and minutes.');
      if (parseClock(end) <= parseClock(start)) return refuse('It has to end after it starts.');
      if (t === null) return refuse('Travel is minutes, 0 to 120.');
      if (type !== 'class' && type !== 'work' && type !== 'other') return refuse('Pick a type.');
      if (inside !== 'busy' && inside !== 'study' && inside !== 'any') return refuse('Pick what free time inside can be used for.');
      let saved = '';
      const result = await change(db, now, (s) => {
        const old = s.anchors.find((x) => x.id === id);
        const anchor: Anchor = {
          ...old,
          id: old ? old.id : `a${s.nextId}`,
          title: title.trim(),
          type: type as AnchorType,
          days: chosen,
          startMin: parseClock(start),
          endMin: parseClock(end),
          travelBefore: t,
          travelAfter: t,
          inside: inside as Inside,
        };
        saved = anchor.id;
        const anchors = old ? s.anchors.map((x) => (x.id === id ? anchor : x)) : [...s.anchors, anchor];
        return reflow({ ...s, anchors, nextId: old ? s.nextId : s.nextId + 1 }, now, 'your timetable changed');
      });
      return { ...result, id: saved };
    }),

  removeAnchor: ([now, id], _store, storage) =>
    use(storage, (db) =>
      change(db, now, (s) => reflow({ ...s, anchors: s.anchors.filter((x) => x.id !== id) }, now, 'your timetable changed')),
    ),

  // A lesson sits inside a block such as School, on some or all of its days.
  saveLesson: ([now, anchorId, lessonId, title, days, start, end], _store, storage) =>
    use(storage, async (db) => {
      const chosen = dayList(days);
      if (title.trim() === '') return refuse('Give it a name.');
      if (!validDays(chosen)) return refuse('Pick at least one day.');
      if (!isClock(start) || !isClock(end)) return refuse('Enter times as hours and minutes.');
      if (parseClock(end) <= parseClock(start)) return refuse('It has to end after it starts.');
      const state = await current(db, now);
      const parent = state.anchors.find((a) => a.id === anchorId);
      if (!parent) return refuse('That block is gone.');
      if (parseClock(start) < parent.startMin || parseClock(end) > parent.endMin) {
        return refuse(`It has to be inside ${parent.title}.`);
      }
      if (chosen.some((d) => !parent.days.includes(d))) return refuse(`${parent.title} does not run on all of those days.`);
      // Two lessons cannot be on at once: say which one is in the way.
      const clashing = lessonOverlap(parent, lessonId, chosen, parseClock(start), parseClock(end));
      if (clashing) return refuse(clashing);
      let saved = '';
      const result = await change(db, now, (s) => {
        const own = chosen.length === parent.days.length && parent.days.every((d) => chosen.includes(d)) ? undefined : chosen;
        const lesson: Lesson = {
          id: lessonId !== '' ? lessonId : `l${s.nextId}`,
          title: title.trim(),
          days: own,
          startMin: parseClock(start),
          endMin: parseClock(end),
        };
        saved = lesson.id;
        const anchors = s.anchors.map((a) => {
          if (a.id !== anchorId) return a;
          const lessons = a.lessons ?? [];
          return { ...a, lessons: lessons.some((l) => l.id === lesson.id) ? lessons.map((l) => (l.id === lesson.id ? lesson : l)) : [...lessons, lesson] };
        });
        return reflow({ ...s, anchors, nextId: lessonId !== '' ? s.nextId : s.nextId + 1 }, now, 'your timetable changed');
      });
      return { ...result, id: saved };
    }),

  removeLesson: ([now, anchorId, lessonId], _store, storage) =>
    use(storage, (db) =>
      change(db, now, (s) =>
        reflow(
          { ...s, anchors: s.anchors.map((a) => (a.id === anchorId ? { ...a, lessons: (a.lessons ?? []).filter((l) => l.id !== lessonId) } : a)) },
          now,
          'your timetable changed',
        ),
      ),
    ),
};

export const answer: Answer = (source, args, store, storage, native) => sources[source](args, store, storage, native);
