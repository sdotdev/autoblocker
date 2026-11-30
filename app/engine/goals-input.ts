// Practice that has no fixed slot: "guitar 3 hours a week", "read 20 min a day", "run mon wed fri 30 min".
// These become goals. The planner finds the time and says why it put each block where it did.

import type { Intent, ParseContext } from './intent.ts';
import { categoryOf, nameOf, strip } from './lexicon.ts';
import type { Window } from './types.ts';
import { NUMBERS, clockIn, daysIn, durationIn, daysLabel } from './when.ts';

const up5 = (n: number) => Math.max(5, Math.round(n / 5) * 5);

const WINDOW_WORDS: [RegExp, Window][] = [
  [/\b(?:in the |every )?mornings?\b/, 'morning'],
  [/\b(?:in the )?afternoons?\b|\bafter school\b|\bafter lessons\b/, 'afternoon'],
  [/\b(?:in the |every )?evenings?\b|\bat night\b|\bafter dinner\b/, 'evening'],
];

export function parseGoal(text: string, ctx: ParseContext): Intent | null {
  if (clockIn(text, { nowMin: ctx.nowMin, onToday: false })) return null;
  const dh = daysIn(text);
  const rest = dh ? text.replace(dh.matched, ' ') : text;
  const dur = durationIn(rest);

  // "3 times a week"
  const times = new RegExp(String.raw`\b(\d+|one|two|three|four|five|six|seven|once|twice) ?(?:times?|x)? ?(?:a|per|each|every) week\b`).exec(rest);
  const timesN = times ? (times[1] === 'once' ? 1 : times[1] === 'twice' ? 2 : /^\d/.test(times[1]) ? Number(times[1]) : NUMBERS[times[1]]) : null;
  const perWeek = new RegExp(String.raw`(?:\b(?:a|per|each|every) week\b|\bweekly\b|/ ?(?:wk|week)\b)`).exec(rest);
  const perDay = /\b(?:a|per|each|every) day\b|\bdaily\b|\bevery ?day\b|\bevery (?:morning|afternoon|evening|night)\b/.exec(text) ?? (dh?.recurring && dh.days.length === 7 ? [dh.matched] : null);

  if (!dur) return null;
  const sessions = timesN ?? (dh?.recurring && !perDay ? dh.days.length : null);
  const days = perDay ? (dh && dh.days.length < 7 ? dh.days.length : 7) : null;

  let targetMin: number;
  let blockMin: number;
  let note: string;
  if (times && timesN !== null) {
    targetMin = dur.minutes * timesN;
    blockMin = dur.minutes;
    note = `${timesN} times a week, ${dur.minutes} min each`;
  } else if (perWeek) {
    targetMin = dur.minutes;
    blockMin = dur.minutes <= 60 ? dur.minutes : 30;
    note = '';
  } else if (days !== null) {
    targetMin = dur.minutes * days;
    blockMin = dur.minutes;
    note = dh && dh.days.length < 7 ? daysLabel(dh.days) : 'every day';
  } else if (sessions !== null && dh) {
    targetMin = dur.minutes * sessions;
    blockMin = dur.minutes;
    note = daysLabel(dh.days);
  } else {
    return null;
  }

  let prefer: Window | null = null;
  for (const [re, w] of WINDOW_WORDS) if (re.test(text)) prefer = w;
  const cleaned = strip(rest, dur.matched, times?.[0], perWeek?.[0], perDay?.[0])
    .replace(/\b(every|each|per|a|an|hours?|week|weekly|day|daily|times?|x|for|of|about|around|in the (?:morning|afternoon|evening)s?|mornings?|evenings?|afternoons?|after school|at night)\b/g, ' ')
    .replace(/\b(i want to|i'd like to|id like to|i need to|i should|let me|try to|aim to|goal:?)\b/g, ' ');
  const title = nameOf(cleaned);
  if (title === '') return null;
  const category = categoryOf(text, ctx.subjects);
  return {
    type: 'goal',
    title,
    targetMin: up5(targetMin),
    blockMin: Math.min(60, up5(blockMin)),
    prefer: prefer ?? (category === 'study' ? 'any' : 'evening'),
    category,
    note,
  };
}
