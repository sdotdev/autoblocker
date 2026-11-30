// Questions and navigation. They answer in plain words and change nothing.
//
//   "what's next"            what is on now and what comes after
//   "when am I free"         the open gaps, today or on a day
//   "what do I have friday"  the day's plan
//   "am I free at 4"         yes or no, and what is in the way
//   "show friday"            the same summary, and a `shift` the screen can use to go there

import { blocksOfDay } from './calendar.ts';
import type { Applied, Intent, ParseContext } from './intent.ts';
import { activeDay } from './plan.ts';
import type { State } from './state.ts';
import { at, clock12, dateLabel, dayLabel, minuteOf, minutesText, weekday } from './time.ts';
import type { Block } from './types.ts';
import { clockIn, dateIn, timeSpan } from './when.ts';

const SHOW = /^(?:show|go to|go back to|jump to|take me to|open|view|see|switch to|back to|goto)(?: me)?(?: the)?(?: day| date| calendar| view)?(?: of| for| on)? /;
const NEXT = /^(?:(?:what(?:'s| is)?|whats)(?: the)? (?:next|up next|coming up(?: next)?|on next|happening next)(?: up)?|next(?: up)?|up next|what now|what next|what should i do(?: now| next)?)$/;

export function parseAsk(text: string, ctx: ParseContext): Intent | null {
  const date = dateIn(text, ctx.day, { includeToday: true });
  const day = date?.day ?? ctx.day;

  if (NEXT.test(text)) return { type: 'ask', q: 'next', day: ctx.day };

  if (SHOW.test(text)) {
    const rest = text.replace(SHOW, '');
    if (/\bnext week\b/.test(rest)) return { type: 'ask', q: 'show', day: ctx.day + (((1 - weekday(ctx.day) + 6) % 7) + 1) };
    if (/\bthis week\b/.test(rest)) return { type: 'ask', q: 'show', day: ctx.day };
    return date ? { type: 'ask', q: 'show', day } : null;
  }
  // A day on its own: "friday", "tomorrow".
  if (date && date.matched === text.replace(/^on /, '')) return { type: 'ask', q: 'show', day };

  const clock = clockIn(text, { nowMin: ctx.nowMin, onToday: day === ctx.day });
  const isFree = /^(?:am i|are we|will i be|is there anything|do i have anything|have i got anything|am i doing anything|what am i doing)\b/.test(text);
  if (isFree && clock) return { type: 'ask', q: 'isfree', day, startMin: clock.startMin, endMin: clock.endMin };

  if (/\b(?:free|available|spare)\b/.test(text) && /^(?:when|what time|any|do i have any|how much|find|is there any|am i|have i got any|when's|whens)\b/.test(text)) {
    return { type: 'ask', q: 'free', day };
  }
  if (/^(?:what(?:'s| is)? (?:on|happening|going on|planned|up)|what do i have|what have i got|what am i doing|what(?:'s| is) (?:my|the) (?:day|plan|schedule|agenda)|whats (?:on|my day|the plan)|(?:my |the |today's |tomorrow's )?(?:day|agenda|schedule|plan)\b|do i have (?:anything|school|plans))/.test(text)) {
    return { type: 'ask', q: 'agenda', day };
  }
  return null;
}

// ----------------------------------------------------------------- answers

const range = (b: { start: number; end: number }) => timeSpan(minuteOf(b.start), minuteOf(b.end));
const cap = (s: string) => s[0].toUpperCase() + s.slice(1);

/** What may be shown to the person as a thing on the day: not wake, sleep, travel or the frames around lessons. */
const listed = (b: Block): boolean =>
  b.kind === 'anchor' || b.kind === 'task' || b.kind === 'goal';

/** Time nothing else may use: not a free period, and not a school block that lets other things in. */
function busy(state: State, b: Block): boolean {
  if (b.kind === 'free') return false;
  if (b.container) return (state.anchors.find((a) => a.id === b.sourceId)?.inside ?? 'busy') === 'busy';
  return true;
}

/** Time that is not open for everything: busy, or a school free period that only study may use. */
function closed(state: State, b: Block): boolean {
  if (b.kind === 'free') return false;
  if (b.container) return (state.anchors.find((a) => a.id === b.sourceId)?.inside ?? 'busy') !== 'any';
  return true;
}

interface Gap {
  start: number;
  end: number;
}

function subtract(from: number, to: number, taken: { start: number; end: number }[], least: number): Gap[] {
  const out: Gap[] = [];
  let cursor = from;
  for (const b of [...taken].sort((x, y) => x.start - y.start)) {
    if (b.end <= cursor) continue;
    if (b.start >= to) break;
    if (b.start - cursor >= least) out.push({ start: cursor, end: b.start });
    cursor = Math.max(cursor, b.end);
  }
  if (to - cursor >= least) out.push({ start: cursor, end: to });
  return out;
}

function gapsOf(state: State, day: number, now: number): { open: Gap[]; periods: { gap: Gap; study: boolean; school: string }[] } {
  const blocks = blocksOfDay(state, day, now);
  const wake = at(day, state.rules.wakeMin);
  const lights = wake + 1440 - state.rules.sleepHours * 60;
  const from = day === activeDay(now, state.rules) ? Math.max(wake, now) : wake;
  const open = subtract(from, lights, blocks.filter((b) => closed(state, b)), 15);
  const periods: { gap: Gap; study: boolean; school: string }[] = [];
  for (const f of blocks.filter((b) => b.kind === 'free' && b.end > from)) {
    const parent = blocks.find((b) => b.id === f.parentId);
    const anchor = state.anchors.find((a) => a.id === parent?.sourceId);
    if (anchor?.inside === 'any') continue;
    const kids = blocks.filter((b) => b.parentId === parent?.id && b.kind !== 'free' && b.start < f.end && b.end > f.start);
    for (const g of subtract(Math.max(f.start, from), f.end, kids, 10)) {
      periods.push({ gap: g, study: (anchor?.inside ?? 'busy') === 'study', school: parent?.label ?? 'School' });
    }
  }
  return { open, periods };
}

const dayName = (day: number, now: number, state: State): string => dayLabel(day, activeDay(now, state.rules));

function free(state: State, day: number, now: number): string {
  const when = dayName(day, now, state);
  const { open, periods } = gapsOf(state, day, now);
  const lines: string[] = [];
  if (open.length > 0) lines.push(`Free ${when}: ${open.map((g) => `${range(g)} (${minutesText(g.end - g.start)})`).join(', ')}.`);
  for (const p of periods) {
    lines.push(`${range(p.gap)} is a free period in ${p.school}${p.study ? ', for study only' : ', for anything'}.`);
  }
  if (lines.length === 0) {
    return day < activeDay(now, state.rules) ? `That day is over.` : `Nothing is free ${when}: everything is planned. Sleep stays protected.`;
  }
  return lines.join('\n');
}

function agenda(state: State, day: number, now: number, short = false): string {
  const blocks = blocksOfDay(state, day, now).filter(listed);
  const when = dayName(day, now, state);
  if (blocks.length === 0) return `Nothing is planned ${when}.`;
  const all = blocksOfDay(state, day, now);
  const parts = blocks.map((b) => {
    if (b.container) {
      const lessons = all.filter((x) => x.parentId === b.id && x.kind === 'lesson');
      const n = lessons.length;
      return `${b.label} ${range(b)}${n > 0 ? ` (${n} ${n === 1 ? 'lesson' : 'lessons'})` : ''}`;
    }
    const free = b.parentId && b.kind !== 'anchor' ? ' in a free period' : '';
    return `${b.label} ${range(b)}${free}`;
  });
  if (short) return parts.join('; ') + '.';
  return `${cap(when)}:\n${parts.join('\n')}`;
}

/** The one thing happening at a moment, or the free period it falls in. */
function around(state: State, now: number): { current?: Block; period?: Block } {
  const day = activeDay(now, state.rules);
  const blocks = blocksOfDay(state, day, now);
  const current = blocks.find((b) => b.start <= now && now < b.end && listed(b) && !b.container) ?? blocks.find((b) => b.kind === 'lesson' && b.start <= now && now < b.end);
  const period = blocks.find((b) => b.kind === 'free' && b.start <= now && now < b.end);
  return { current, period };
}

function next(state: State, now: number): string {
  const today = activeDay(now, state.rules);
  const { current, period } = around(state, now);
  const lines: string[] = [];
  if (current) lines.push(`Now: ${current.label} until ${clock12(current.end)}.`);
  else if (period) lines.push(`Now: a free period in School until ${clock12(period.end)}.`);
  const later = (day: number) =>
    blocksOfDay(state, day, now)
      .filter((b) => (b.kind === 'lesson' || (listed(b) && !b.container)) && b.start > now)
      .sort((a, b) => a.start - b.start)[0];
  const n = later(today);
  if (n) lines.push(`Next: ${n.label} at ${clock12(n.start)}, in ${minutesText(n.start - now)}.`);
  else {
    const t = later(today + 1);
    lines.push(
      t
        ? `Nothing else today. Tomorrow starts with ${t.label} at ${clock12(t.start)}.`
        : lines.length === 0
          ? 'Nothing is planned. You are free.'
          : 'Nothing else is planned today.',
    );
  }
  return lines.join('\n');
}

function isFree(state: State, i: Extract<Intent, { type: 'ask' }>, now: number): string {
  const day = i.day;
  const from = at(day, i.startMin ?? 0);
  const to = i.endMin !== null && i.endMin !== undefined ? at(day, i.endMin) : from + 15;
  const when = `${i.endMin != null ? timeSpan(i.startMin ?? 0, i.endMin) : clock12(from)} ${dayName(day, now, state)}`;
  const blocks = blocksOfDay(state, day, now);
  if (to <= now && day === activeDay(now, state.rules)) return `${clock12(from)} has already passed.`;
  if (i.startMin !== undefined && i.startMin < state.rules.wakeMin) return `No. That is sleep time: you are up at ${clock12(state.rules.wakeMin)}.`;
  const hits = blocks.filter((b) => b.start < to && b.end > from && busy(state, b));
  const hard = hits.find((b) => b.kind !== 'task' && b.kind !== 'goal');
  if (hard) {
    // Walk forward past whatever follows it to find when the person is really free again.
    let t = hard.end;
    const holds = (): Block | undefined => blocks.find((b) => b.start <= t && b.end > t && busy(state, b) && b.kind !== 'task' && b.kind !== 'goal');
    for (let again = holds(); again; again = holds()) t = again.end;
    const what = hard.sourceId === 'sleep' ? 'That is sleep time' : `You have ${hard.label}`;
    return `No. ${what}, ${range(hard)}. You are free again from ${clock12(t)}.`;
  }
  const soft = hits[0];
  if (soft) return `Mostly. ${soft.label} is planned ${range(soft)}, but it can move if you want that time.`;
  const period = blocks.find((b) => b.kind === 'free' && b.start < to && b.end > from);
  if (period) {
    const study = (state.anchors.find((a) => a.id === blocks.find((b) => b.id === period.parentId)?.sourceId)?.inside ?? 'busy') === 'study';
    return `That is a free period inside school${study ? ', so only study fits' : ', so anything fits'}.`;
  }
  const upcoming = blocks.filter((b) => b.start >= to && busy(state, b)).sort((a, b) => a.start - b.start)[0];
  return `Yes, you are free at ${when}${upcoming ? `, until ${clock12(upcoming.start)} (${upcoming.label})` : ''}.`;
}

export function answer(s: State, i: Extract<Intent, { type: 'ask' }>, now: number): Applied {
  const today = activeDay(now, s.rules);
  const done = (message: string, shift?: number): Applied => ({ state: s, ok: true, message, ...(shift === undefined ? {} : { shift }) });
  switch (i.q) {
    case 'next':
      return done(next(s, now));
    case 'free':
      return done(free(s, i.day, now));
    case 'agenda':
      return done(agenda(s, i.day, now));
    case 'isfree':
      return done(isFree(s, i, now));
    case 'show':
      return done(`Showing ${dateLabel(i.day)}${i.day === today ? ' (today)' : ''}. ${agenda(s, i.day, now, true)}`, i.day - today);
  }
}
