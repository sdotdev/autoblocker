// Turn a sentence into one intent. Plain rules, no model: the scheduler never
// depends on guessing, and anything this cannot read is asked about, not guessed.
//
//   "maths ran 20 over"            -> over 20
//   "I didn't finish the essay"    -> unfinished "essay"
//   "done with the worksheet"      -> done "worksheet"
//   "history was cancelled"        -> cancel "history"
//   "gym at 6"                     -> event, today 18:00
//   "dentist tomorrow 4pm for 1h"  -> event
//   "I have to do the maths worksheet by thursday" -> task, due Thursday
//   "I have to revise now"         -> now
//
// Nothing here reads a clock: the caller gives `now` and the day.

import { weekday } from './time.ts';
import type { Category, Size } from './types.ts';

export type Intent =
  | { type: 'over'; minutes: number }
  | { type: 'done'; what: string }
  | { type: 'unfinished'; what: string }
  | { type: 'cancel'; what: string }
  | { type: 'event'; title: string; day: number; startMin: number; minutes: number; category: Category }
  | { type: 'now'; title: string; minutes: number; category: Category }
  | { type: 'task'; title: string; due: number | null; size: Size; minutes: number; category: Category }
  | { type: 'empty' };

export interface ParseContext {
  /** The day the person is in, and the minute of it. */
  day: number;
  nowMin: number;
  /** Words that mean study: the names of their lessons and subjects. */
  subjects: string[];
}

const WEEKDAYS: Record<string, number> = {
  sun: 0, sunday: 0, mon: 1, monday: 1, tue: 2, tues: 2, tuesday: 2, wed: 3, weds: 3, wednesday: 3,
  thu: 4, thur: 4, thurs: 4, thursday: 4, fri: 5, friday: 5, sat: 6, saturday: 6,
};

const STUDY = /\b(homework|essay|worksheet|revis\w*|study|studying|project|read|reading|exam|test|quiz|lab|assignment|coursework|report|presentation|flashcards?|notes|worksheet|problem set|past paper|coding|code|research|draft|write up)\b/;
const PERSONAL = /\b(gym|run|running|walk|workout|swim|laundry|clean|tidy|dishes|shop|shopping|buy|call|phone|cook|dinner|lunch|breakfast|haircut|dentist|doctor|appointment|meet|friend|friends|party|game|football|guitar|piano|drums|practice|nap|film|movie|date|train|training|errand|chores?|bins|wash|mum|dad|gran)\b/;

const FILLER = /^(oh+|um+|uh+|hey|ok(ay)?|so|well|right|actually|also|and|just|please|btw|sorry|erm)[,!\s]+/;

const NUMBERS: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, ten: 10, fifteen: 15, twenty: 20, thirty: 30, forty: 40, sixty: 60 };

/** "20", "20 min", "half an hour", "an hour", "1.5h" as minutes, or null. */
function minutesIn(text: string): number | null {
  if (/\bhalf an? hour\b/.test(text)) return 30;
  if (/\ban? hour and a half\b/.test(text)) return 90;
  const m = /\b(\d+(?:\.\d+)?|an?|one|two|three|four|five|ten|fifteen|twenty|thirty|forty|sixty)\s*(h|hr|hrs|hour|hours|m|min|mins|minute|minutes)\b/.exec(text);
  if (!m) return null;
  const n = /^\d/.test(m[1]) ? Number(m[1]) : NUMBERS[m[1]];
  return /^h/.test(m[2]) ? Math.round(n * 60) : Math.round(n);
}

/** The phrase that gives a length, such as "for 15 minutes" or "2 hours". */
const DURATION = /\b(?:for )?(?:an?|\d+(?:\.\d+)?|half an?|one|two|three|four|five|ten|fifteen|twenty|thirty|forty|sixty) ?(?:h|hr|hrs|hours?|m|mins?|minutes?)\b/;

function dayWord(text: string, today: number): { day: number; matched: string } | null {
  const word = /\b(today|tonight|tomorrow|tmrw|tmw|(?:this |next |on |by |due )?(sun|sunday|mon|monday|tue|tues|tuesday|wed|weds|wednesday|thu|thur|thurs|thursday|fri|friday|sat|saturday))\b/.exec(text);
  if (word) {
    const w = word[1];
    if (w === 'today' || w === 'tonight') return { day: today, matched: word[0] };
    if (w === 'tomorrow' || w === 'tmrw' || w === 'tmw') return { day: today + 1, matched: word[0] };
    const target = WEEKDAYS[word[2]];
    let ahead = (target - weekday(today) + 7) % 7;
    if (ahead === 0) ahead = 7;
    return { day: today + ahead, matched: word[0] };
  }
  const inDays = /\bin (\d+|a|two|three|four|five) days?\b/.exec(text);
  if (inDays) return { day: today + (/^\d/.test(inDays[1]) ? Number(inDays[1]) : NUMBERS[inDays[1]]), matched: inDays[0] };
  if (/\bnext week\b/.test(text)) return { day: today + 7, matched: 'next week' };
  if (/\b(end of (the )?week|this week)\b/.test(text)) {
    const ahead = (5 - weekday(today) + 7) % 7;
    return { day: today + (ahead === 0 ? 0 : ahead), matched: 'end of week' };
  }
  return null;
}

interface Clock {
  startMin: number;
  endMin: number | null;
  matched: string;
}

/** A clock time such as "6pm", "at 6", "18:00" or "4 to 5pm". Hours with no am or pm are guessed sensibly. */
function clockIn(text: string, ctx: ParseContext, onToday: boolean): Clock | null {
  const hm = (h: number, m: number, meridiem: string | undefined): number => {
    if (meridiem === 'pm') return (h % 12) * 60 + 720 + m;
    if (meridiem === 'am') return (h % 12) * 60 + m;
    if (h === 0 || h >= 13) return h * 60 + m;
    if (h === 12) return 720 + m;
    if (h >= 1 && h <= 6) return (h + 12) * 60 + m; // "gym at 6" is the evening
    const am = h * 60 + m; // 7 to 11: the morning, unless that is already past today
    return onToday && am <= ctx.nowMin ? am + 720 : am;
  };
  const range = /\b(?:from |at )?(\d{1,2})(?::(\d{2}))? ?(am|pm)? ?(?:to|-|until|till) ?(\d{1,2})(?::(\d{2}))? ?(am|pm)\b/.exec(text);
  if (range) {
    const endMer = range[6];
    const startMer = range[3] ?? (Number(range[1]) <= Number(range[4]) || Number(range[1]) === 12 ? endMer : undefined);
    return {
      startMin: hm(Number(range[1]), Number(range[2] ?? 0), startMer),
      endMin: hm(Number(range[4]), Number(range[5] ?? 0), endMer),
      matched: range[0],
    };
  }
  const withMer = /\b(?:at |from |@ ?)?(\d{1,2})(?::(\d{2}))? ?(am|pm)\b/.exec(text);
  if (withMer) return { startMin: hm(Number(withMer[1]), Number(withMer[2] ?? 0), withMer[3]), endMin: null, matched: withMer[0] };
  const colon = /\b(?:at |from |@ ?)?([01]?\d|2[0-3]):([0-5]\d)\b/.exec(text);
  if (colon) return { startMin: hm(Number(colon[1]), Number(colon[2]), undefined), endMin: null, matched: colon[0] };
  const bare = /\b(?:at|from|@) ?(\d{1,2})\b(?! ?(?:min|mins|minutes|h|hr|hrs|hours?))/.exec(text);
  if (bare && Number(bare[1]) <= 24) return { startMin: hm(Number(bare[1]), 0, undefined), endMin: null, matched: bare[0] };
  return null;
}

/** What a sentence points at, for matching against tasks and lessons: no "my". */
const whatOf = (text: string): string => titleOf(text).toLowerCase().replace(/\bmy\b/g, '').replace(/\s+/g, ' ').trim();

const strip = (text: string, ...parts: (string | undefined)[]): string => {
  let out = text;
  for (const p of parts) if (p) out = out.replace(p, ' ');
  return out;
};

/** A readable title from what is left after the dates, times and verbs are taken out. */
function titleOf(text: string): string {
  const t = text
    .replace(/\b(i have to|i've got to|ive got to|i need to|i gotta|i must|i should|i want to|i have|i've|ive|i got|i'm|im|have to|need to|gotta|must|should|got to|got|to do|todo|to-do|do|finish|complete|work on|remind me to|add|put|schedule)\b/g, ' ')
    .replace(/\b(quick|quickly|short|tiny)\b/g, ' ')
    .replace(/\b(by|due|before|until|till|for|on|at|from|in|this|next|the|a|an|some|now|right now|asap|immediately|please|today|tonight|tomorrow)\b/g, ' ')
    .replace(/[^\p{L}\p{N}' &/+-]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^my /, '');
  return t === '' ? '' : t[0].toUpperCase() + t.slice(1);
}

const categoryOf = (text: string, subjects: string[]): Category => {
  if (STUDY.test(text) || subjects.some((s) => s !== '' && text.includes(s))) return 'study';
  if (PERSONAL.test(text)) return 'personal';
  return 'study';
};

const sizeOf = (text: string, minutes: number | null): Size => {
  if (minutes !== null) return minutes <= 20 ? 'quick' : minutes <= 45 ? 'medium' : 'big';
  if (/\b(quick|short|small|tiny|brief|few minutes|bit of)\b/.test(text)) return 'quick';
  if (/\b(big|long|huge|major|large|project|essay|revision|revise|exam|coursework|presentation|past paper)\b/.test(text)) return 'big';
  return 'medium';
};

const SIZE_MINUTES: Record<Size, number> = { quick: 15, medium: 30, big: 60 };

export function parse(input: string, ctx: ParseContext): Intent {
  let text = input.toLowerCase().replace(/[’‘]/g, "'").replace(/\s+/g, ' ').trim();
  for (let i = 0; i < 3; i++) text = text.replace(FILLER, '');
  text = text.replace(/[.!?]+$/g, '').trim();
  if (text === '') return { type: 'empty' };

  // Cancelled: "maths was cancelled", "cancel history", "no maths today".
  const cancelled = /^(.+?) (?:was|is|got|has been|been) (?:cancel(?:l?ed)|called off)\b/.exec(text) ?? /^(?:cancel(?:l?ed)?|skip(?:ped)?|drop(?:ped)?) (.+)$/.exec(text) ?? /^no (.+?) (?:today|tomorrow|this \w+)$/.exec(text);
  if (cancelled) return { type: 'cancel', what: whatOf(cancelled[1]) };

  // Did not finish: "didn't finish the essay", "didn't get to the worksheet", "ran out of time for maths".
  const unfinished = /\b(?:didn'?t|did not|haven'?t|have not|hasn'?t|couldn'?t|could not|wasn'?t able to|failed to|never) (?:get to |manage to |have time (?:to|for) |finish |do |complete |get round to |get around to )?(?:finish(?:ing)? |doing |do |complete |completing )?(.*)$/.exec(text) ?? /\bran out of time(?: for| to| on)?(.*)$/.exec(text) ?? /^(.+?) (?:isn'?t|is not|wasn'?t|not) (?:finished|done|complete)\b/.exec(text);
  if (unfinished && !/\b(?:over|late)\b/.test(unfinished[1] ?? '')) {
    return { type: 'unfinished', what: whatOf(unfinished[1] ?? '') };
  }

  // Running over: "running over", "maths ran 20 over", "need 15 more minutes", "taking longer".
  const over = /\b(?:running|ran|run|runs|going|went|am|im|i'm|it's|its|we're|were)(?: a bit| a little| quite| way)?(?: \d+(?: ?(?:min|mins|minutes?))?)? (?:over|late|behind)\b|\boverr[au]n\w*|\bneed (?:another |an extra |some )?(?:\d+|an?|few|couple of)? ?(?:more|extra|another)\b|\btaking (?:longer|ages)\b|\bstill (?:on|working|doing|at)\b|\b\d+ ?(?:min|mins|minutes?) (?:over|longer|more|late)\b|(?:^|\s)(?:\+|plus )\d+\b/.test(text);
  if (over) {
    const plus = /(?:\+|plus )(\d+)/.exec(text);
    const bare = /\b(\d{1,3})\b/.exec(text);
    const m = plus ? Number(plus[1]) : (minutesIn(text) ?? (bare ? Number(bare[1]) : 15));
    return { type: 'over', minutes: Math.min(120, Math.max(5, m)) };
  }

  // Done: "done", "finished the worksheet", "did the essay".
  const done = /^(?:i'?m |i am |i'?ve |ive |just |all )?(?:done|finished|completed|did)(?: with| the| my)? ?(.*)$/.exec(text);
  if (done && !/\b(?:to|by|due|before)\b/.test(done[1] ?? '')) {
    return { type: 'done', what: whatOf(done[1] ?? '') };
  }

  const hasDue = /\b(?:by|due|before|deadline|until|for) (?:the )?(?:today|tonight|tomorrow|tmrw|tmw|mon|tue|wed|thu|fri|sat|sun|next|end|this|in \d)/.test(text) || /\bdue\b/.test(text);
  const dayHit = dayWord(text, ctx.day);
  const day = dayHit?.day ?? ctx.day;
  const clock = clockIn(text, ctx, day === ctx.day);
  const minutes = minutesIn(strip(text, clock?.matched));

  // Do this now: it starts at this minute and everything else moves around it.
  if (/\b(?:right now|now|straight away|immediately|asap)\b/.test(text) && !clock) {
    const title = titleOf(strip(text, dayHit?.matched, DURATION.exec(text)?.[0]));
    const category = categoryOf(text, ctx.subjects);
    return { type: 'now', title: title || 'Something that came up', minutes: minutes ?? SIZE_MINUTES[sizeOf(text, null)], category };
  }

  // Something at a fixed time: "gym at 6", "dentist tomorrow 4pm for 1h", "4 to 5pm project".
  if (clock && !hasDue) {
    const length = clock.endMin !== null ? clock.endMin - clock.startMin : (minutes ?? 60);
    const title = titleOf(strip(text, clock.matched, dayHit?.matched, DURATION.exec(strip(text, clock.matched))?.[0]));
    return {
      type: 'event',
      title: title || 'Something at a set time',
      day,
      startMin: clock.startMin,
      minutes: length > 0 ? length : 60,
      category: categoryOf(text, ctx.subjects),
    };
  }

  // Otherwise it is something to do. With no due day it is for tomorrow.
  const title = titleOf(strip(text, hasDue ? dayHit?.matched : undefined, DURATION.exec(text)?.[0]));
  const size = sizeOf(text, minutes);
  return {
    type: 'task',
    title: title || input.trim(),
    due: hasDue || dayHit ? day : null,
    size,
    minutes: minutes ?? SIZE_MINUTES[size],
    category: categoryOf(text, ctx.subjects),
  };
}
