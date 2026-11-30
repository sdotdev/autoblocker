// What each screen shows, computed from a State and `now`. Pure, so the screens
// only display it and the tests can read it.

import { blocksOfDay } from './calendar.ts';
import type { State } from './state.ts';
import { clock12, minutesText, DAY } from './time.ts';
import type { Anchor, Block, Inside } from './types.ts';

export interface WhyView {
  id: string;
  label: string;
  kind: string;
  when: string;
  reason: string;
  /** What the person can do about it: "cancel", "done" or none. */
  action: string;
  found: boolean;
}

/** A block by id: in the plan, or on a day outside it (an id ends in its day). */
export function findBlock(state: State, whole: string, now: number): Block | undefined {
  // A free period drawn in pieces has a piece's start after an @; the block is the one before it.
  const id = whole.split('@')[0];
  const planned = state.blocks.find((x) => x.id === id);
  if (planned) return planned;
  const day = /:(\d{5})(?::|$)/.exec(id)?.[1];
  return day ? blocksOfDay(state, Number(day), now).find((x) => x.id === id) : undefined;
}

export function whyView(state: State, id: string, now: number): WhyView {
  const b = findBlock(state, id, now);
  if (!b) return { id, label: '', kind: '', when: '', reason: '', action: '', found: false };
  const action = (b.kind === 'anchor' || b.kind === 'lesson') && !b.container && b.end > now ? 'cancel' : (b.kind === 'task' || b.kind === 'goal') && b.end > now ? 'done' : '';
  return {
    id,
    label: b.label,
    kind: b.kind,
    when: `${clock12(b.start)} to ${clock12(b.end)}, ${minutesText(b.end - b.start)}`,
    reason: b.reason,
    action,
    found: true,
  };
}

export interface SettingsView {
  wake: string;
  sleepHours: number;
  unwindMin: number;
  windDownMin: number;
  preview: string;
  lightsOut: string;
  alerts: boolean;
}

const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

export function settingsView(state: State, alerts: boolean): SettingsView {
  const r = state.rules;
  return {
    wake: hhmm(r.wakeMin),
    sleepHours: r.sleepHours,
    unwindMin: r.unwindMin,
    windDownMin: r.windDownMin,
    preview: hhmm(r.checkInMin),
    lightsOut: clock12(r.wakeMin - r.sleepHours * 60 + DAY),
    alerts,
  };
}

export interface LessonView {
  id: string;
  title: string;
  days: string;
  time: string;
  dayList: number[];
  startText: string;
  endText: string;
}

export interface AnchorView {
  id: string;
  title: string;
  type: string;
  /** "Weekdays", "Mon Wed". */
  days: string;
  time: string;
  /** The raw values an edit sheet fills in. */
  dayList: number[];
  startText: string;
  endText: string;
  before: number;
  after: number;
  /** What free periods inside may be used for: busy, study or any. */
  inside: string;
  insideText: string;
  lessons: LessonView[];
  /** A one-off on a single day, not part of the weekly timetable. */
  oneOff: boolean;
}

const SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export function daysText(days: number[]): string {
  const set = [...days].sort((a, b) => a - b);
  if (set.join() === '1,2,3,4,5') return 'Weekdays';
  if (set.length === 7) return 'Every day';
  if (set.join() === '0,6') return 'Weekends';
  return set.map((d) => SHORT[d]).join(' ');
}

const INSIDE_TEXT: Record<Inside, string> = {
  busy: 'Nothing fits inside',
  study: 'Study only',
  any: 'Anything',
};

export function anchorViews(anchors: Anchor[]): AnchorView[] {
  return [...anchors]
    .filter((a) => a.date === undefined)
    .sort((a, b) => a.startMin - b.startMin || a.title.localeCompare(b.title))
    .map((a) => ({
      id: a.id,
      title: a.title,
      type: a.type,
      days: daysText(a.days),
      time: `${clock12(a.startMin)} to ${clock12(a.endMin)}`,
      dayList: [...a.days].sort((x, y) => x - y),
      startText: hhmm(a.startMin),
      endText: hhmm(a.endMin),
      before: a.travelBefore,
      after: a.travelAfter,
      inside: a.inside ?? 'busy',
      insideText: INSIDE_TEXT[a.inside ?? 'busy'],
      oneOff: false,
      lessons: [...(a.lessons ?? [])]
        .sort((x, y) => x.startMin - y.startMin || x.title.localeCompare(y.title))
        .map((l) => ({
          id: l.id,
          title: l.title,
          days: l.days ? daysText(l.days) : 'Every school day',
          time: `${clock12(l.startMin)} to ${clock12(l.endMin)}`,
          dayList: [...(l.days ?? a.days)].sort((x, y) => x - y),
          startText: hhmm(l.startMin),
          endText: hhmm(l.endMin),
        })),
    }));
}
