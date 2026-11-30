// The calendar as the screens draw it: days, hours, and blocks placed by the
// minute. Pure, so what is drawn where can be tested without a screen.

import { activeDay, plan } from './plan.ts';
import type { State } from './state.ts';
import { at, civilFromDays, clock12, dayName, dateLabel, DAY, minutesText, weekday } from './time.ts';
import type { Block } from './types.ts';

/**
 * The grid is measured in rem, so it grows with the reader's text: at a large size
 * an hour is taller and a block still has room for its words.
 */
export const HOUR_REM = 6;
const PER_MIN = HOUR_REM / 60;
/** Blocks shorter than this have no room for words, only a colour. */
/** The least a pressable may be: 24 px, so a 15 minute block is exactly that tall. */
const TAP = 1.5;
const ROOM_FOR_LABEL = 1.5;
const ROOM_FOR_TIME = 2.9;
const THIN = 0.5;
/** Sideways room a nested block leaves at its parent's right edge. */
const INSET = 0.375;
/** The strip down a block's left edge that carries its name; what is inside sits beside it. */
const SPINE = 1.5;
/** Blocks take exactly the room of their minutes; the small visual gap is drawn inside them. */
const GAP = 0;

/** Each subject keeps its colour: the same name is the same one of six on every day. */
export const hueOf = (name: string): number => [...name.toLowerCase()].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) % 997, 7) % 6;

/** What can be run over or finished, as the planner counts it. */
const RUNNABLE = ['anchor', 'lesson', 'task', 'goal'];

/** A block the person has just finished stays in the plan for a few minutes, marked done; it is not "now". */
const isDone = (b: Block): boolean => b.locked && b.reason === 'Done.';

const rem = (n: number): number => Math.round(n * 1000) / 1000;

/** One block in the grid, positioned in rem from its column's (or its container's) top. */
export interface CalKid {
  id: string;
  kind: string;
  /** How it is coloured: lesson, free, task, goal, event or quiet. */
  tone: string;
  /** Which of six colours a lesson takes, the same for the same subject. */
  hue: number;
  label: string;
  /** The time, as short as the column needs: a range with its length, or just the range in a narrow week. */
  sub: string;
  /** The start alone ("9:45"), for a column too narrow for a range. */
  short: string;
  /** The range and its length, whatever the column. */
  long: string;
  /** "9:45 am to 10:45 am". */
  when: string;
  /** What kind of thing it is, in words: Lesson, Homework, Free period. */
  kindText: string;
  /** Why it is where it is, in the planner's words. */
  reason: string;
  /** "Part of School" for what sits inside a block, otherwise empty. */
  part: string;
  /** Minutes into the day, to sort the agenda. */
  order: number;
  top: number;
  /** rem from the top of the day's column, whatever it sits inside. */
  abs: number;
  height: number;
  left: number;
  right: number;
  /** "past", "now" or "later". */
  state: string;
  locked: boolean;
  showLabel: boolean;
  showTime: boolean;
  /** Quiet strips (travel, relax) are drawn but not pressed. */
  pressable: boolean;
}

/** A block that holds others, such as School: its name runs down its left edge. */
export interface CalBox {
  id: string;
  label: string;
  sub: string;
  when: string;
  kindText: string;
  reason: string;
  top: number;
  height: number;
  state: string;
  kids: CalKid[];
}

export interface CalDay {
  day: number;
  /** Days from today, for the date chips and Back/Next. */
  offset: number;
  dow: string;
  num: number;
  isToday: boolean;
  isSelected: boolean;
  /** rem from the top of the grid to now, or -1 when this is not today. */
  nowTop: number;
  containers: CalBox[];
  blocks: CalKid[];
  /** Everything with words, in time order, for the list a large text size uses. */
  flat: CalKid[];
  /** Whether anything is planned, for the dot under a date chip. */
  busy: boolean;
}

export interface Hour {
  label: string;
  top: number;
}

export interface Chip {
  label: string;
  /** What pressing it says, as if typed. */
  say: string;
}

export interface Calendar {
  title: string;
  range: string;
  /** rem: the height of the grid. */
  height: number;
  hours: Hour[];
  /** rem to scroll so the day opens near now (or the first block). */
  scrollTo: number;
  /** The columns drawn: one on a phone, the week on a wide window. */
  days: CalDay[];
  /** The seven date chips for the week, always. */
  strip: CalDay[];
  /** Every block drawn on the days shown, containers included, to look one up by id. */
  index: CalKid[];
  focus: string;
  line: string;
  /** How far through the block in progress, 0 to 1, and what is left of it. */
  progress: number;
  left: string;
  /** The kind of thing it is (lesson, task, free, sleep...), to colour the card. */
  nowTone: string;
  nowHue: number;
  /** rem from the top of the grid to now on the days shown, or -1 when none of them is today. */
  nowRem: number;
  /** Which of the strip's seven chips is selected. */
  selIndex: number;
  /** The time now, for the marker on the grid. */
  nowText: string;
  /** "30 November" and "Monday", for the title. */
  dateText: string;
  /** The day picked, whatever the width: "Today" or "Thursday", and "3 December". */
  dayTitle: string;
  dayText: string;
  weekday: string;
  currentId: string;
  sleeping: boolean;
  note: string;
  chips: Chip[];
  tomorrowReady: boolean;
  tomorrowCount: number;
  setup: boolean;
  /** Nothing is set up and nothing is planned: the first launch. */
  empty: boolean;
}

const hourLabel = (h: number): string => {
  const x = h % 24;
  return `${x % 12 === 0 ? 12 : x % 12} ${x < 12 ? 'am' : 'pm'}`;
};

/** The planned blocks of any day: the plan ahead, or just the fixed things for a day behind or far ahead. */
export function blocksOfDay(state: State, day: number, now: number): Block[] {
  const from = at(day, state.rules.wakeMin);
  const planned = state.blocks.filter((b) => b.start >= from && b.start < from + DAY);
  const today = activeDay(now, state.rules);
  if (day >= today && planned.length > 0) return planned;
  // Past, or past the planning horizon: what is fixed, and what was done.
  const when = day < today ? at(day + 1, state.rules.wakeMin) : at(day, 0);
  return plan(day, state.rules, [], when, {
    anchors: state.anchors,
    locked: state.locked,
    extensions: state.extensions,
    cancelled: state.cancelled,
  }).blocks;
}

function toneOf(b: Block, state: State): string {
  if (b.kind === 'anchor') {
    if (b.container) return 'school';
    return state.anchors.find((a) => a.id === b.sourceId)?.type === 'other' ? 'event' : 'lesson';
  }
  if (b.kind === 'lesson') return 'lesson';
  if (b.kind === 'free') return 'free';
  if (b.kind === 'task') return 'task';
  if (b.kind === 'goal') return 'goal';
  return 'quiet';
}

function kindTextOf(b: Block, tone: string): string {
  if (b.container) return 'Timetable';
  if (tone === 'lesson') return 'Lesson';
  if (tone === 'event') return 'Event';
  if (tone === 'free') return 'Free period';
  if (tone === 'task') return 'Homework';
  if (tone === 'goal') return 'Goal';
  if (b.kind === 'rest') return 'Rest';
  return b.label.startsWith('Travel') ? 'Travel' : 'Break';
}

const range = (b: Block) => `${clock12(b.start)} to ${clock12(b.end)}`;

/** "9:45–10:45": all a narrow week column has room for. */
const brief = (b: Block) => `${clock12(b.start).replace(/ [ap]m$/, '')}–${clock12(b.end).replace(/ [ap]m$/, '')}`;

const stateOf = (b: Block, now: number): string => (b.end <= now ? 'past' : b.start <= now ? 'now' : 'later');

/** The free minutes of a free period that tasks and lessons do not already fill. */
function freeSegments(free: Block, busy: Block[]): [number, number][] {
  const out: [number, number][] = [];
  let at2 = free.start;
  for (const b of [...busy].sort((x, y) => x.start - y.start)) {
    if (b.end <= at2 || b.start >= free.end) continue;
    if (b.start - at2 >= 10) out.push([at2, b.start]);
    at2 = Math.max(at2, b.end);
  }
  if (free.end - at2 >= 10) out.push([at2, free.end]);
  return out;
}

/** One day's blocks as the grid draws them: containers holding their parts, and the loose rest. */
export function dayColumn(state: State, day: number, now: number, narrow = false): { containers: CalBox[]; blocks: CalKid[]; flat: CalKid[] } {
  const startMin = Math.floor(state.rules.wakeMin / 60) * 60;
  const origin = at(day, startMin);
  const all = blocksOfDay(state, day, now).filter((b) => b.sourceId !== 'wake' && b.sourceId !== 'sleep');

  const kidOf = (b: Block, from: number, start = b.start, end = b.end, left = 0, right = 0): CalKid => {
    const tone = toneOf(b, state);
    const parent = b.parentId === undefined ? undefined : all.find((x) => x.id === b.parentId);
    const when = `${clock12(start)} to ${clock12(end)}`;
    const long = `${when} · ${minutesText(end - start)}`;
    const height = Math.max(THIN, rem((end - start) * PER_MIN - GAP));
    return {
      id: b.id,
      kind: b.kind,
      tone,
      hue: hueOf(b.label),
      label: b.kind === 'free' ? (narrow ? 'Free' : 'Free period') : b.label,
      sub:
        b.kind === 'free'
          ? b.reason.includes('Only study') ? (narrow ? 'study only' : 'Study only') : narrow ? 'any' : 'Anything fits'
          : narrow ? brief(b) : `${range(b)} · ${minutesText(b.end - b.start)}`,
      short: clock12(start).replace(/ [ap]m$/, ''),
      long,
      when,
      kindText: kindTextOf(b, tone),
      reason: b.reason,
      // Homework planned into a free period is not "part of School": only lessons and events belong to it.
      part: parent && tone !== 'task' && tone !== 'goal' ? `Part of ${parent.label}` : '',
      order: start - at(day, 0),
      top: rem((start - from) * PER_MIN),
      abs: rem((start - origin) * PER_MIN),
      height,
      left,
      right,
      state: stateOf(b, now),
      locked: b.locked,
      showLabel: height >= ROOM_FOR_LABEL,
      showTime: height >= ROOM_FOR_TIME && b.kind !== 'buffer',
      pressable: tone !== 'quiet' && height >= TAP - 0.001,
    };
  };

  const containers: CalBox[] = [];
  const blocks: CalKid[] = [];
  const flat: CalKid[] = [];
  for (const b of all) {
    if (b.parentId !== undefined) continue;
    if (!b.container) {
      const k = kidOf(b, origin);
      // A school day with no lessons on it is still School: drawn as the same quiet field, not a block of its own.
      const own = b.kind === 'anchor' ? state.anchors.find((a) => a.id === b.sourceId) : undefined;
      if (own && own.type !== 'other' && (own.lessons ?? []).length > 0) {
        containers.push({
          id: b.id,
          label: b.label,
          sub: `${range(b)} · No lessons today`,
          when: range(b),
          kindText: 'Timetable',
          reason: b.reason,
          top: rem((b.start - origin) * PER_MIN),
          height: rem((b.end - b.start) * PER_MIN - GAP),
          state: stateOf(b, now),
          kids: [],
        });
        if (k.tone !== 'quiet') flat.push(k);
        continue;
      }
      blocks.push(k);
      if (k.tone !== 'quiet') flat.push(k);
      continue;
    }
    // A container holds its lessons and tasks, and what is still free between them.
    const inside = all.filter((x) => x.parentId === b.id);
    const busy = inside.filter((x) => x.kind !== 'free');
    const kids: CalKid[] = [];
    for (const x of inside) {
      if (x.kind !== 'free') {
        kids.push(kidOf(x, b.start, x.start, x.end, SPINE, INSET));
        continue;
      }
      for (const [from, to] of freeSegments(x, busy)) kids.push({ ...kidOf(x, b.start, from, to, SPINE, INSET), id: `${x.id}@${from - at(day, 0)}` });
    }
    kids.sort((x, y) => x.order - y.order);
    flat.push(...kids.map((k) => ({ ...k })));
    containers.push({
      id: b.id,
      label: b.label,
      sub: `${range(b)} · ${minutesText(b.end - b.start)}`,
      when: range(b),
      kindText: 'Timetable',
      reason: b.reason,
      top: rem((b.start - origin) * PER_MIN),
      height: rem((b.end - b.start) * PER_MIN - GAP),
      state: stateOf(b, now),
      kids,
    });
  }
  flat.sort((x, y) => x.order - y.order);
  return { containers, blocks, flat };
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

const weekStart = (day: number): number => day - ((weekday(day) + 6) % 7);

/**
 * `shift` is days from today for the day shown. A phone draws that one day; a wide
 * window draws its whole week (the weekend only when something is on it).
 */
export function calendar(state: State, now: number, shift: number, wide: boolean): Calendar {
  const today = activeDay(now, state.rules);
  const selected = today + shift;
  const monday = weekStart(selected);
  const wake = state.rules.wakeMin;
  const startMin = Math.floor(wake / 60) * 60;
  const endMin = Math.ceil((wake - state.rules.sleepHours * 60 + DAY) / 60) * 60;
  const height = rem(((endMin - startMin) / 60) * HOUR_REM);

  const col = (day: number): CalDay => {
    const { containers, blocks, flat } = dayColumn(state, day, now, wide);
    const n = now - at(day, startMin);
    const { d } = civilFromDays(day);
    return {
      day,
      offset: day - today,
      dow: dayName(day).slice(0, 3),
      num: d,
      isToday: day === today,
      isSelected: day === selected,
      nowTop: day === today && n >= 0 ? rem(n * PER_MIN) : -1,
      containers,
      blocks,
      flat,
      busy: flat.some((k) => k.tone !== 'free'),
    };
  };

  const strip = [0, 1, 2, 3, 4, 5, 6].map((i) => col(monday + i));
  const weekdays = strip.slice(0, 5);
  // A weekend day is drawn when something is on it, or when it is the day picked.
  const weekend = strip.slice(5).filter((c) => c.isSelected || c.flat.some((k) => k.tone !== 'free'));
  const days = wide ? [...weekdays, ...weekend] : [strip.find((c) => c.isSelected) ?? col(selected)];

  const hours: Hour[] = [];
  for (let m = startMin; m < endMin; m += 60) hours.push({ label: hourLabel(m / 60), top: rem(((m - startMin) / 60) * HOUR_REM) });

  // Open near now on today, otherwise at the first thing planned.
  const nowTop = strip.find((c) => c.isToday)?.nowTop ?? -1;
  const first = days.flatMap((c) => c.flat).filter((k) => k.tone !== 'free').sort((a, b) => a.order - b.order)[0];
  const firstTop = first ? rem((first.order - startMin) * PER_MIN) : 0;
  // A one-off (the gym at six) is not a timetable: school or work is what the planner is waiting for.
  const setup = !state.anchors.some((a) => a.type !== 'other');
  // A week opens on its earliest block, so nothing sits above the fold unseen, unless now is far below it.
  const weekOpen = wide && days.length > 1;
  const aim = weekOpen ? (nowTop >= 0 && shift === 0 && (nowTop < firstTop || nowTop - firstTop > 30) ? nowTop : firstTop) : shift === 0 && nowTop >= 0 ? nowTop : firstTop;
  const wanted = Math.max(0, aim - (weekOpen ? 1 : 2));
  // The grid opens on the edge of a block, so a short one is never half hidden at the top.
  const edges = days.flatMap((c) => [...c.containers.flatMap((x) => x.kids), ...c.blocks]).filter((k) => k.pressable).flatMap((k) => [k.abs, rem(k.abs + k.height)]);
  const snapped = edges.filter((e) => e <= wanted + 2 && e >= wanted - 4).sort((a, b) => Math.abs(a - wanted) - Math.abs(b - wanted));
  const scrollTo = setup && !first ? 0 : snapped.length > 0 ? snapped[0] : wanted;

  // What the card says is what is really happening: the most specific block under now. A task or a
  // lesson inside a free period beats the free period; a block that was just finished no longer counts.
  const live = state.blocks.filter((b) => b.start <= now && now < b.end && b.sourceId !== 'wake' && !b.container && !isDone(b));
  const cur = live.find((b) => RUNNABLE.includes(b.kind));
  const here = cur ?? live.find((b) => b.kind !== 'free') ?? live[0];
  // The next thing with a name. A free period is not one: it is the gap before it.
  const next = state.blocks
    .filter((b) => b.start > now && b.sourceId !== 'sleep' && b.sourceId !== 'wake' && !b.container && b.kind !== 'free')
    .sort((x, y) => x.start - y.start)[0];
  const sleeping = here?.sourceId === 'sleep';
  const focus = here ? (here.kind === 'free' ? 'Free period' : here.label) : 'Free';
  // A free period lasts only until the next thing begins inside it.
  const endsAt = here ? (here.kind === 'free' && next && next.start < here.end ? next.start : here.end) : 0;
  const line = here ? `Until ${clock12(endsAt)}` : next ? `Next: ${next.label} at ${clock12(next.start)}` : 'Nothing else planned';
  const span = here ? Math.max(1, endsAt - here.start) : 1;
  const progress = here ? Math.min(1, Math.max(0, (now - here.start) / span)) : 0;
  const minsLeft = here ? Math.max(0, endsAt - now) : 0;
  const left = here ? (sleeping ? `${minutesText(minsLeft)} of sleep left` : `${minutesText(minsLeft)} left`) : '';
  const nowTone = !here ? 'free' : sleeping ? 'sleep' : toneOf(here, state);
  const sel = strip.findIndex((c) => c.isSelected);

  const tomorrowStart = at(today + 1, state.rules.wakeMin);
  const tomorrowCount = state.blocks.filter(
    (b) => b.start >= tomorrowStart && b.start < tomorrowStart + DAY && ['anchor', 'lesson', 'task', 'goal'].includes(b.kind) && !b.container,
  ).length;

  const weeksOut = Math.round((monday - weekStart(today)) / 7);
  const title = wide
    ? weeksOut === 0 ? 'This week' : weeksOut === 1 ? 'Next week' : weeksOut === -1 ? 'Last week' : 'Week of'
    : shift === 0 ? 'Today' : shift === 1 ? 'Tomorrow' : shift === -1 ? 'Yesterday' : dayName(selected);
  const lastDay = strip[6].day;
  const a = civilFromDays(monday);
  const z = civilFromDays(lastDay);
  const months = MONTHS.map((m) => m.slice(0, 3));
  const rangeText = wide
    ? `${a.d} ${months[a.m - 1]} to ${z.d} ${months[z.m - 1]} ${z.y}`
    : dateLabel(selected);

  const chips: Chip[] = cur
    ? [
        { label: '+15 min', say: 'running over 15' },
        { label: '+30 min', say: 'running over 30' },
        { label: 'Done', say: 'done' },
      ]
    : [];

  const minuteOfNow = now - at(today, 0);
  const previewReady = minuteOfNow >= state.rules.checkInMin && state.approvedDay !== today;

  return {
    title,
    range: rangeText,
    height,
    hours,
    scrollTo,
    days,
    strip,
    index: days.flatMap((c) => [
      ...c.containers.map((x): CalKid => ({
        id: x.id, kind: 'anchor', tone: 'school', hue: 0, label: x.label, sub: x.sub, short: '', long: x.sub, when: x.when,
        kindText: x.kindText, reason: x.reason, part: '', order: 0, top: x.top, abs: x.top, height: x.height, left: 0, right: 0,
        state: x.state, locked: true, showLabel: true, showTime: true, pressable: true,
      })),
      ...c.flat.filter((k) => !c.containers.some((x) => x.id === k.id)),
    ]),
    focus,
    line,
    progress: rem(progress),
    left,
    nowTone,
    nowHue: hueOf(focus),
    nowRem: Math.max(-1, ...days.map((c) => c.nowTop)),
    selIndex: sel < 0 ? 0 : sel,
    nowText: clock12(now).replace(/ [ap]m$/, ''),
    dateText: wide ? `${a.d} ${months[a.m - 1]} – ${z.d} ${months[z.m - 1]}` : `${civilFromDays(selected).d} ${MONTHS[civilFromDays(selected).m - 1]}`,
    dayTitle: shift === 0 ? 'Today' : shift === 1 ? 'Tomorrow' : shift === -1 ? 'Yesterday' : dayName(selected),
    dayText: `${civilFromDays(selected).d} ${MONTHS[civilFromDays(selected).m - 1]}`,
    weekday: dayName(selected),
    currentId: cur ? cur.id : '',
    sleeping,
    note: state.notes[0] ?? '',
    chips,
    tomorrowReady: previewReady,
    tomorrowCount,
    setup,
    empty: setup && !strip.some((c) => c.busy),
  };
}
