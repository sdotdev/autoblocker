// What each screen shows, computed from a State and `now`. Pure, so the screens
// only display it and the tests can read it.

import { activeDay } from './plan.ts';
import { currentBlock, tomorrow as tomorrowBlocks, type State } from './state.ts';
import { at, clock12, dateLabel, formatDay, minutesText, parseClock, minuteOf, DAY } from './time.ts';
import type { Anchor, Block } from './types.ts';

export interface BlockView {
  id: string;
  kind: string;
  label: string;
  start: string;
  end: string;
  minutes: number;
  /** "past", "now" or "later". */
  state: string;
  locked: boolean;
}

export interface TodayView {
  date: string;
  /** What is happening now, or what is next. */
  focus: string;
  line: string;
  /** The block Done and Running over act on; empty between blocks. */
  currentId: string;
  sleeping: boolean;
  note: string;
  blocks: BlockView[];
  tomorrowCount: number;
  tomorrowApproved: boolean;
  setup: boolean;
}

const hidden = (b: Block) => b.sourceId === 'wake';

const toView = (b: Block, now: number): BlockView => ({
  id: b.id,
  kind: b.kind,
  label: b.label,
  start: clock12(b.start),
  end: clock12(b.end),
  minutes: b.end - b.start,
  state: b.end <= now ? 'past' : b.start <= now ? 'now' : 'later',
  locked: b.locked,
});

/**
 * The day to show. In the small hours, before the wake time, the person is
 * asleep or nearly: show the day about to start, not the one that ended.
 */
export function displayDay(state: State, now: number): number {
  const active = activeDay(now, state.rules);
  const sleep = state.blocks.find((b) => b.sourceId === 'sleep' && b.start <= now && now < b.end);
  return sleep ? active + 1 : active;
}

function dayBlocks(state: State, day: number): Block[] {
  const from = at(day, state.rules.wakeMin);
  return state.blocks.filter((b) => b.start >= from && b.start < from + DAY && !hidden(b));
}

export function todayView(state: State, now: number): TodayView {
  const day = displayDay(state, now);
  const blocks = dayBlocks(state, day);
  const active = activeDay(now, state.rules);
  const here = state.blocks.find((b) => b.start <= now && now < b.end && !hidden(b));
  const running = currentBlock(state.blocks, now);
  const next = state.blocks.find((b) => b.start > now && b.sourceId !== 'sleep' && !hidden(b));

  let focus = 'Free';
  let line = next ? `Next: ${next.label} at ${clock12(next.start)}` : 'Nothing else planned';
  let sleeping = false;
  if (here) {
    focus = here.label;
    line = `Until ${clock12(here.end)}`;
    sleeping = here.sourceId === 'sleep';
  } else if (next) {
    line = `Next: ${next.label} at ${clock12(next.start)}`;
  }
  if (sleeping) line = `Until ${clock12(here!.end)}`;

  const tomorrow = tomorrowBlocks(state, now);
  return {
    date: dateLabel(day),
    focus,
    line,
    currentId: running ? running.id : '',
    sleeping,
    note: state.notes[0] ?? '',
    blocks: blocks.map((b) => toView(b, now)),
    tomorrowCount: tomorrow.filter((b) => b.kind === 'anchor' || b.kind === 'task' || b.kind === 'goal').length,
    tomorrowApproved: state.approvedDay === active,
    setup: state.anchors.length === 0,
  };
}

export interface TomorrowView {
  date: string;
  blocks: BlockView[];
  summary: string;
  approved: boolean;
}

export function tomorrowView(state: State, now: number): TomorrowView {
  const day = activeDay(now, state.rules) + 1;
  const blocks = tomorrowBlocks(state, now);
  const work = blocks.filter((b) => b.kind === 'task' || b.kind === 'goal');
  const minutes = work.reduce((n, b) => n + (b.end - b.start), 0);
  const first = blocks.find((b) => b.kind === 'anchor' || b.kind === 'task');
  const summary =
    blocks.length === 0
      ? 'Nothing planned.'
      : `${first ? `Starts at ${clock12(first.start)}. ` : ''}${minutes > 0 ? `${minutesText(minutes)} of work.` : 'No homework.'}`;
  return {
    date: dateLabel(day),
    blocks: blocks.map((b) => toView(b, now)),
    summary,
    approved: state.approvedDay === activeDay(now, state.rules),
  };
}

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

export function whyView(state: State, id: string, now: number): WhyView {
  const b = state.blocks.find((x) => x.id === id);
  if (!b) return { id, label: '', kind: '', when: '', reason: '', action: '', found: false };
  const action = b.kind === 'anchor' ? 'cancel' : (b.kind === 'task' || b.kind === 'goal') && b.end > now ? 'done' : '';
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
}

const SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export function daysText(days: number[]): string {
  const set = [...days].sort((a, b) => a - b);
  if (set.join() === '1,2,3,4,5') return 'Weekdays';
  if (set.length === 7) return 'Every day';
  if (set.join() === '0,6') return 'Weekends';
  return set.map((d) => SHORT[d]).join(' ');
}

export function anchorViews(anchors: Anchor[]): AnchorView[] {
  return [...anchors]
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
    }));
}

/** Convert the form's "HH:MM" and "YYYY-MM-DD" back to engine values. */
export const minutesOfClock = parseClock;
export { formatDay, minuteOf };
