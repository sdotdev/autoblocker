// Reading days, dates, clock times and lengths out of a sentence. Plain rules, no
// model and no clock: the caller says what day it is and what minute.
//
//   "mon-fri", "weekdays", "tues/thurs", "mwf", "every day"  -> a set of weekdays
//   "tomorrow", "next monday", "in 3 days", "the 5th", "dec 5" -> one day
//   "8:30-3:30", "9-10", "4-9pm", "noon", "half past 3"       -> minutes of the day
//   "20 min", "an hour and a half", "1h30"                    -> minutes

import { civilFromDays, daysFromCivil, weekday } from './time.ts';

/** Lower case, plain quotes and dashes, one space between words. */
const HOUR_WORDS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12 };
const HW = Object.keys(HOUR_WORDS).join('|');
/** "gym at six thirty" -> "gym at 6:30", "half past six" -> "half past 6": spelled-out hours after a time word. */
function numberWords(t: string): string {
  const w = (x: string) => String(HOUR_WORDS[x]);
  return t
    .replace(new RegExp(`\\b(quarter|half|ten|twenty|five) (past|to) (${HW})\\b`, 'g'), (_m, a, b, c) => `${a} ${b} ${w(c)}`)
    .replace(
      new RegExp(`(^|\\s)(at|from|@|until|till) ?(${HW})(?: (thirty|fifteen|forty-? ?five))?\\b(?! (?:min|mins|minutes?|hours?|hrs?|days?|weeks?|more|other|point|times?|thing|of|a|an|the|person|by|each)\\b)`, 'g'),
      (_m, sp, pre, h, mm) => `${sp}${pre} ${w(h)}${mm ? (mm === 'thirty' ? ':30' : mm === 'fifteen' ? ':15' : ':45') : ''}`,
    )
    .replace(new RegExp(`(\\d(?: ?[ap]m)?) (to|until|till|-) (${HW})\\b(?! (?:min|mins|minutes?|hours?|hrs?|days?|weeks?|more|other|point|times?|thing|of|a|an|the|person|by|each)\\b)`, 'g'), (_m, a, b, c) => `${a} ${b} ${w(c)}`);
}

export const norm = (s: string): string =>
  numberWords(s.toLowerCase().replace(/[’‘`]/g, "'").replace(/[–—−]/g, '-').replace(/\s+/g, ' ').trim());

const ACRONYMS: Record<string, string> = { pe: 'PE', re: 'RE', rs: 'RS', ict: 'ICT', cs: 'CS', dt: 'DT', pshe: 'PSHE', it: 'IT' };

/** "maths" -> "Maths", "pe" -> "PE". Only the first letter of each word is touched when it is all lower case. */
export function titleCase(s: string): string {
  const t = s.trim();
  if (t === '') return t;
  if (ACRONYMS[t.toLowerCase()]) return ACRONYMS[t.toLowerCase()];
  return t[0].toUpperCase() + t.slice(1);
}

// ---------------------------------------------------------------- weekdays

const FIRST3 = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
export const DAY_TOK = String.raw`(?:sun(?:day)?|mon(?:day)?|tue(?:sday|s)?|wed(?:nesday|s)?|thu(?:rsday|rs?)?|fri(?:day)?|sat(?:urday)?)s?`;
const DAY_RE = new RegExp(`^${DAY_TOK}$`);
export const isDayWord = (w: string): boolean => DAY_RE.test(w);
export const dayIndex = (tok: string): number => FIRST3.indexOf(tok.slice(0, 3));

const SEP = String.raw`(?:\s*[-,/&+]\s*|\s+(?:and|to|through|thru|until|till)\s+|\s+)`;
export const DAY_RUN = String.raw`${DAY_TOK}(?:${SEP}${DAY_TOK})*`;
const RUN = new RegExp(String.raw`\b(?:(every|each|on|this|next|by|due|before|until|till|from|after) )?(${DAY_RUN})\b`);
const PLURAL = /^(?:mon|tues?|wed(?:nes)?|thu(?:rs)?|fri|sat(?:ur)?|sun)days$/;
const ALL = [0, 1, 2, 3, 4, 5, 6];

export interface DaysHit {
  days: number[];
  /** The words to take out of the sentence, "every tuesday" whole. */
  matched: string;
  /** Said as a repeat: "every", a list or range, "weekdays", "mondays", "daily". */
  recurring: boolean;
  /** A word right before a lone weekday that makes it one date: on, this, next, by, due. */
  prefix: string;
}

/** A set of weekdays: "mon-fri", "tue thu", "weekdays", "every day", "mwf", "tues/thurs". */
export function daysIn(text: string): DaysHit | null {
  const word = /\b(?:every |each |on )?(weekdays?|week days|school days|work days|workdays)\b/.exec(text);
  if (word) return { days: [1, 2, 3, 4, 5], matched: word[0], recurring: true, prefix: '' };
  const ends = /\b(?:every |each |on |at )?(?:the )?(weekends)\b|\bevery weekend\b/.exec(text);
  if (ends) return { days: [0, 6], matched: ends[0], recurring: true, prefix: '' };
  const daily = /\b(every ?day|each day|daily|all week|every night|7 days a week|seven days a week)\b/.exec(text);
  if (daily) return { days: ALL, matched: daily[0], recurring: true, prefix: '' };
  const short = /\b(mwf|tth|mtwtf)\b/.exec(text);
  if (short) return { days: { mwf: [1, 3, 5], tth: [2, 4], mtwtf: [1, 2, 3, 4, 5] }[short[1]]!, matched: short[0], recurring: true, prefix: '' };

  const m = RUN.exec(text);
  if (!m) return null;
  const toks = [...m[2].matchAll(new RegExp(DAY_TOK, 'g'))];
  const days = new Set<number>();
  let range = false;
  toks.forEach((t, i) => {
    const d = dayIndex(t[0]);
    if (i > 0) {
      const gap = m[2].slice(toks[i - 1].index! + toks[i - 1][0].length, t.index!);
      if (/^(?:\s*-\s*|\s+(?:to|through|thru|until|till)\s+)$/.test(gap)) {
        range = true;
        for (let x = (dayIndex(toks[i - 1][0]) + 1) % 7; x !== d; x = (x + 1) % 7) days.add(x);
      }
    }
    days.add(d);
  });
  const lone = toks.length === 1;
  const every = m[1] === 'every' || m[1] === 'each';
  const plural = lone && PLURAL.test(toks[0][0]);
  const prefix = lone && !every && m[1] ? m[1] : '';
  return {
    days: [...days].sort((a, b) => a - b),
    matched: m[0],
    recurring: every || plural || !lone || range,
    prefix,
  };
}

const SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** "Mon-Fri", "Mon, Wed", "every day", "Sat, Sun". */
export function daysLabel(days: number[]): string {
  const set = [...new Set(days)].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7));
  if (set.length === 7) return 'every day';
  const runs: number[][] = [];
  for (const d of set) {
    const last = runs[runs.length - 1];
    if (last && (last[last.length - 1] + 1) % 7 === d) last.push(d);
    else runs.push([d]);
  }
  return runs.map((r) => (r.length >= 3 ? `${SHORT[r[0]]}-${SHORT[r[r.length - 1]]}` : r.map((d) => SHORT[d]).join(', '))).join(', ');
}

// ------------------------------------------------------------------- dates

const MONTH_NAMES = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const MONTH = String.raw`(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)`;
const monthOf = (w: string): number => MONTH_NAMES.findIndex((n) => n.startsWith(w.slice(0, 3))) + 1;
const NOT_TIME = String.raw`(?! ?(?:am|pm|:|min|mins|minutes?|h\b|hrs?\b|hours?))`;

export const NUMBERS: Record<string, number> = {
  a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  fifteen: 15, twenty: 20, thirty: 30, forty: 40, sixty: 60, ninety: 90,
};

export interface DateHit {
  day: number;
  matched: string;
}

const valid = (y: number, m: number, d: number): number | null => {
  const day = daysFromCivil(y, m, d);
  const back = civilFromDays(day);
  return back.m === m && back.d === d ? day : null;
};

/**
 * One day: today, tomorrow, a weekday (the next one coming), "in 3 days", "the 5th", "dec 5".
 * A weekday means the next one after today unless `includeToday` is set (for "show friday").
 */
export function dateIn(text: string, today: number, o: { includeToday?: boolean } = {}): DateHit | null {
  const now = civilFromDays(today);

  const md = new RegExp(String.raw`\b(?:(?:on|by|due|before|until) )?(?:the )?${MONTH}\.? (\d{1,2})(?:st|nd|rd|th)?\b${NOT_TIME}`).exec(text);
  const dm = new RegExp(String.raw`\b(?:(?:on|by|due|before|until) )?(?:the )?(\d{1,2})(?:st|nd|rd|th)?(?: of)? ${MONTH}\b`).exec(text);
  const named = md ? { m: monthOf(md[1]), d: Number(md[2]), hit: md[0] } : dm ? { m: monthOf(dm[2]), d: Number(dm[1]), hit: dm[0] } : null;
  if (named) {
    const here = valid(now.y, named.m, named.d);
    const day = here !== null && here >= today ? here : valid(now.y + 1, named.m, named.d);
    if (day !== null) return { day, matched: named.hit };
  }

  const dom = /\b(?:(?:on|by|due|before|until) )?(?:the )?(\d{1,2})(?:st|nd|rd|th)\b|\bon the (\d{1,2})\b(?! ?(?:am|pm|:))/.exec(text);
  if (dom) {
    const n = Number(dom[1] ?? dom[2]);
    for (let k = 0; k < 14; k++) {
      const y = now.y + Math.floor((now.m - 1 + k) / 12);
      const m = ((now.m - 1 + k) % 12) + 1;
      const day = valid(y, m, n);
      if (day !== null && day >= today) return { day, matched: dom[0] };
    }
  }

  // "5/12" is the 5th of December (day first), "5/12/2026" too; not "1/2 hour".
  const slash = /\b(?:(?:on|by|due|before|until) )?(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b(?! ?(?:am|pm|:|min|mins|minutes?|h\b|hrs?\b|hours?|pages?|of\b))/.exec(text);
  if (slash) {
    const d = Number(slash[1]);
    const m = Number(slash[2]);
    const yy = slash[3] === undefined ? null : Number(slash[3]) < 100 ? 2000 + Number(slash[3]) : Number(slash[3]);
    if (m >= 1 && m <= 12) {
      const here = valid(yy ?? now.y, m, d);
      const day = yy !== null ? here : here !== null && here >= today ? here : valid(now.y + 1, m, d);
      if (day !== null) return { day, matched: slash[0] };
    }
  }

  const rel = /\b(day after tomorrow|yesterday|today|tonight|tomorrow|tmrw|tmw|2moro)\b/.exec(text);
  const wd = new RegExp(String.raw`\b(?:(this|next|on|by|due|before|until|till) )?(${DAY_TOK})\b`).exec(text);
  const inN = /\bin (\d+|a|an|one|two|three|four|five|six|seven) (day|days|week|weeks)\b/.exec(text);
  const hits = [rel && { at: rel.index, kind: 'rel' }, wd && { at: wd.index, kind: 'wd' }, inN && { at: inN.index, kind: 'in' }]
    .filter((x): x is { at: number; kind: string } => !!x)
    .sort((a, b) => a.at - b.at);
  const first = hits[0]?.kind;
  if (first === 'rel' && rel) {
    const w = rel[1];
    if (w === 'day after tomorrow') return { day: today + 2, matched: w };
    if (w === 'yesterday') return { day: today - 1, matched: rel[0] };
    return { day: w === 'today' || w === 'tonight' ? today : today + 1, matched: rel[0] };
  }
  if (first === 'wd' && wd) {
    let ahead = (dayIndex(wd[2]) - weekday(today) + 7) % 7;
    if (ahead === 0 && (!o.includeToday || wd[1] === 'next')) ahead = 7;
    return { day: today + ahead, matched: wd[0] };
  }
  if (first === 'in' && inN) {
    const n = /^\d/.test(inN[1]) ? Number(inN[1]) : NUMBERS[inN[1]];
    return { day: today + n * (inN[2].startsWith('week') ? 7 : 1), matched: inN[0] };
  }
  if (/\bnext week\b/.test(text)) return { day: today + 7, matched: 'next week' };
  const eow = /\b(end of (?:the )?week|this week)\b/.exec(text);
  if (eow) return { day: today + ((5 - weekday(today) + 7) % 7), matched: eow[0] };
  return null;
}

// ------------------------------------------------------------------ clocks

/** One time as typed, before am and pm are decided. */
interface Atom {
  h: number;
  m: number;
  mer?: 'am' | 'pm';
  /** Said so plainly that nothing is guessed: noon, 18:00, 08:30. */
  fixed?: number;
  midnight?: boolean;
  /** Typed with a colon, am, pm, a word or o'clock, not as a bare number. */
  strong: boolean;
}

const WORD_FRACTION = String.raw`(?:quarter|half|ten|twenty|five) (?:past|to) \d{1,2}`;
const STRONG = String.raw`(?:noon|midday|midnight|${WORD_FRACTION}|\d{1,2}:\d{2} ?(?:am|pm)?(?![a-z\d])|\d{1,2}\.\d{2} ?(?:am|pm)(?![a-z])|\d{3,4} ?(?:am|pm)(?![a-z])|\d{1,2} ?(?:am|pm)(?![a-z])|\d{1,2} ?o'?clock)`;
const WEAK = String.raw`(?<![\d:.])\d{1,2}(?![\d:.]| ?(?:min|mins|minutes?|h\b|hrs?\b|hours?|%))`;
/** After "at" or "from" only: "at 530" and "at 1530" are times too. */
const PACKED = String.raw`(?<![\d:.])\d{3,4}(?![\d:.]| ?(?:min|mins|minutes?|h\b|hrs?\b|hours?|%|st|nd|rd|th))`;
const RANGE_WORD = String.raw`(?: ?- ?| ?(?:to|until|till|til|through) ?)`;

function atom(s: string): Atom | null {
  s = s.trim();
  if (s === 'noon' || s === 'midday') return { h: 12, m: 0, fixed: 720, strong: true };
  if (s === 'midnight') return { h: 0, m: 0, fixed: 0, midnight: true, strong: true };
  const w = new RegExp(`^(quarter|half|ten|twenty|five) (past|to) (\\d{1,2})$`).exec(s);
  if (w) {
    const mins = { quarter: 15, half: 30, ten: 10, twenty: 20, five: 5 }[w[1] as 'quarter'];
    let h = Number(w[3]);
    if (w[2] === 'to') return { h: h === 1 ? 12 : h - 1, m: 60 - mins, strong: true };
    return { h, m: mins, strong: true };
  }
  // "530pm" is 5:30 pm, "1530" is 15:30, "0830" is 8:30.
  const packed = /^(\d{1,2})(\d{2})(?: ?(am|pm))?$/.exec(s);
  if (packed && !/[:.]/.test(s)) s = `${packed[1]}:${packed[2]}${packed[3] ? ' ' + packed[3] : ''}`;
  const n = /^(\d{1,2})(?:[:.](\d{2}))?(?: ?(am|pm))?(?: ?o'?clock)?$/.exec(s);
  if (!n) return null;
  const h = Number(n[1]);
  const m = Number(n[2] ?? 0);
  const mer = n[3] as 'am' | 'pm' | undefined;
  if (m > 59 || h > 24 || (h === 24 && m > 0) || (mer && (h < 1 || h > 12))) return null;
  if (h === 24) return { h: 0, m: 0, fixed: 0, midnight: true, strong: true };
  const strong = n[2] !== undefined || mer !== undefined || /clock/.test(s);
  if (!mer && (h === 0 || h >= 13)) return { h, m, fixed: h * 60 + m, strong };
  if (!mer && /^0\d/.test(s)) return { h, m, fixed: h * 60 + m, strong }; // "08:30" is 24 hour
  return { h, m, mer, strong };
}

export interface Clock {
  startMin: number;
  endMin: number | null;
  matched: string;
  /** The start had no am or pm, so an edit may choose the one nearest the old time. */
  loose: boolean;
}

/** Things that happen in the evening: a bare 7 to 11 beside one of these means pm. */
const EVENING = /\b(gym|dinner|supper|clubs?|part(?:y|ies)|films?|movies?|cinema|concert|rehearsals?|training|football|rugby|netball|basketball|hockey|cricket|tennis|band|drinks|games?|tv|telly|bowling|scouts|cadets|guitar|piano|drums|violin|singing|practice|tonight|evening|night|after (?:school|dinner|tea|work)|friends?|hang ?out|calls?|phone|facetime|bed|bedtime)\b/;
/** Study words: evening work for a single time ("revise at 8"), but not read into a timetable range. */
const EVENING_STUDY = /\b(homework|revis\w*|study|studying|essay|reading|read|worksheet|coursework|project|assignment|flashcards?|past paper)\b/;
/** Whether the words around a bare hour already say morning or evening, so nothing needs saying back. */
export const timeHint = (text: string): 'evening' | 'morning' | null => (MORNING.test(text) ? 'morning' : EVENING.test(text) || EVENING_STUDY.test(text) ? 'evening' : null);
const MORNING = /\b(breakfast|wake|commute|bus|registration|assembly|paper round|morning|early|before (?:school|work)|alarm)\b/;

/**
 * The minutes a single time means when am or pm was not typed. The rule is the same everywhere:
 * 12 is noon; 1 to 6 is the afternoon or evening (5 and 6 are morning beside "breakfast" or "wake");
 * 7 to 11 is the morning, unless the sentence is about something in the evening (gym, dinner, a party,
 * "tonight", homework) and then it is pm. With nothing to go on, a time that is today and whose morning has
 * already gone means the evening ("meet sam at 9" at 10:45 am).
 */
function guess(a: Atom, o: { nowMin: number; onToday: boolean; text?: string; study?: boolean }): number {
  if (a.fixed !== undefined) return a.fixed;
  if (a.mer === 'pm') return (a.h % 12) * 60 + 720 + a.m;
  if (a.mer === 'am') return (a.h % 12) * 60 + a.m;
  if (a.h === 12) return 720 + a.m;
  const t = o.text ?? '';
  const morning = MORNING.test(t);
  const evening = EVENING.test(t) || (o.study !== false && EVENING_STUDY.test(t));
  if (a.h >= 1 && a.h <= 6) return ((morning && !evening && a.h >= 5 ? a.h : a.h + 12) * 60) + a.m;
  if (evening && !morning) return (a.h + 12) * 60 + a.m;
  // Nothing says which: the morning, unless it is today and the morning is already gone.
  const am = a.h * 60 + a.m;
  return o.onToday && !morning && am <= o.nowMin ? am + 720 : am;
}

/** Every reading of a time that has no am or pm: the morning one and the afternoon one. */
function candidates(a: Atom): number[] {
  if (a.fixed !== undefined) return [a.midnight ? 1440 : a.fixed];
  if (a.mer === 'pm') return [(a.h % 12) * 60 + 720 + a.m];
  if (a.mer === 'am') return [(a.h % 12) * 60 + a.m];
  return [(a.h % 12) * 60 + a.m, (a.h % 12) * 60 + 720 + a.m];
}

/** A range such as "8:30-3:30": the start by the usual guess, the end the first time after it. */
function resolveRange(a: Atom, b: Atom, o: { nowMin: number; onToday: boolean; text?: string; study?: boolean }): [number, number] {
  let start: number;
  if (a.mer === undefined && a.fixed === undefined && b.mer !== undefined) {
    // "4-9pm": the start is whichever reading makes the shortest stretch to the end.
    const end = candidates(b)[0];
    const ways = candidates(a).filter((s) => s < end);
    start = ways.length > 0 ? Math.max(...ways) : guess(a, o);
    return [start, end];
  }
  start = guess(a, { ...o, onToday: false });
  const after = candidates(b).filter((e) => e > start);
  const end = after.length > 0 ? Math.min(...after) : 24 * 60 - 1;
  return [start, end];
}

/**
 * A clock time or a range. A bare number is only a time after "at", "from" or "@",
 * or in a range when `bare` says the sentence is about days (a timetable).
 */
export function clockIn(text: string, o: { nowMin: number; onToday: boolean; bare?: boolean }): Clock | null {
  const rangeStrong = new RegExp(`\\b(?:(?:from|at|@) ?)?((?:${STRONG})|${WEAK})${RANGE_WORD}((?:${STRONG})|${WEAK})(?![\\d:])`, 'g');
  for (const r of text.matchAll(rangeStrong)) {
    const a = atom(r[1]);
    const b = atom(r[2]);
    if (!a || !b) continue;
    const prefixed = /^(?:from|at|@)/.test(r[0]);
    if (!(a.strong || b.strong || prefixed || o.bare)) continue;
    const [startMin, endMin] = resolveRange(a, b, { ...o, text: o.bare ? '' : text, study: false });
    return { startMin, endMin: endMin > startMin ? endMin : 24 * 60 - 1, matched: r[0], loose: false };
  }
  const single = new RegExp(`\\b(?:(at|from|@) ?)?(${STRONG})`).exec(text) ?? new RegExp(String.raw`(?:^|\s)(?:(at|from) ?|@ ?)(${PACKED}|\d{1,2}\.\d{2}(?![\d.]| ?(?:min|mins|minutes?|h\b|hrs?\b|hours?))|${WEAK})`).exec(text);
  if (single) {
    const a = atom(single[2]);
    if (!a) return null;
    const startMin = guess(a, { ...o, text });
    return { startMin, endMin: null, matched: single[0].trim(), loose: a.fixed === undefined && a.mer === undefined && a.h >= 1 && a.h <= 12 };
  }
  return null;
}

/** Whether a sentence names a time of any kind, for deciding if it is about something at a set time. */
export const hasClock = (text: string, bare = false): boolean => clockIn(text, { nowMin: 0, onToday: false, bare }) !== null;

/** The choice nearest `near` among a loose time's two readings ("move gym to 7" while gym is at 6 pm). */
export function nearest(startMin: number, near: number): number {
  const am = startMin % 720;
  return Math.abs(am - near) <= Math.abs(am + 720 - near) ? am : am + 720;
}

// --------------------------------------------------------------- durations

export interface Length {
  minutes: number;
  matched: string;
}

const NUM = String.raw`(?:\d+(?:\.\d+)?|an?|one|two|three|four|five|six|seven|eight|nine|ten|fifteen|twenty|thirty|forty|sixty|ninety)`;
const HOUR_U = String.raw`(?:h|hr|hrs|hours?)`;
const MIN_U = String.raw`(?:m|mins?|minutes?)`;
const num = (s: string): number => (/^\d/.test(s) ? Number(s) : NUMBERS[s]);

/** A length: "20 min", "for 2 hours", "half an hour", "an hour and a half", "1h30". */
export function durationIn(text: string): Length | null {
  let m = /\b(?:for )?an? hour and a half\b/.exec(text);
  if (m) return { minutes: 90, matched: m[0] };
  m = /\b(?:for )?(?:half an? hour|half[- ]hour)\b/.exec(text);
  if (m) return { minutes: 30, matched: m[0] };
  m = /\b(?:for )?(?:a quarter of an hour|quarter[- ]hour)\b/.exec(text);
  if (m) return { minutes: 15, matched: m[0] };
  m = new RegExp(String.raw`\b(?:for )?(\d+) ?${HOUR_U} ?(?:and )?(\d+)(?: ?${MIN_U})?(?![\d:])\b`).exec(text);
  if (m) return { minutes: Number(m[1]) * 60 + Number(m[2]), matched: m[0] };
  m = new RegExp(String.raw`\b(?:for )?(${NUM}) ?(${HOUR_U}|${MIN_U})\b`).exec(text);
  if (m) {
    const n = num(m[1]);
    return { minutes: Math.round(new RegExp(`^${HOUR_U}$`).test(m[2]) ? n * 60 : n), matched: m[0] };
  }
  return null;
}

const hm = (m: number): string => {
  const h = Math.floor(m / 60) % 24;
  return `${h % 12 === 0 ? 12 : h % 12}:${String(m % 60).padStart(2, '0')}`;
};
const mer = (m: number): string => (Math.floor(m / 60) % 24 < 12 ? 'am' : 'pm');

/** "8:30-9:30 am" when both are in the same half of the day, else "8:30 am-3:30 pm". */
export function timeSpan(start: number, end: number): string {
  return mer(start) === mer(end) ? `${hm(start)}-${hm(end)} ${mer(end)}` : `${hm(start)} ${mer(start)}-${hm(end)} ${mer(end)}`;
}

// ------------------------------------------------------------- bad times

/**
 * A time that was written like one but cannot be one: "at 25", "6:99pm", "13pm". Null when nothing is
 * written like a time or every time in it is fine. Lengths ("at 25 minutes") and dates are left alone.
 */
export function badClock(text: string): string | null {
  const re = /(?:^|\s)((?:(?:at|from|@) ?)?)(\d{1,4})(?:([:.])(\d{1,2}))?(?: ?(am|pm))?(?![\d:.\/%]|-\d| ?(?:min|mins|minutes?|h\b|hrs?\b|hours?|st\b|nd\b|rd\b|th\b|days?|weeks?|pages?|x\b|times\b|to \d+ ?(?:min|hours?|hrs?)))/g;
  for (const m of text.matchAll(re)) {
    const prefix = m[1] !== '';
    const colon = m[3] !== undefined;
    const mer = m[5];
    // A bare number is only a time after at, from or @, or when it has a colon with am/pm, or am/pm.
    if (!(prefix || mer || (colon && m[3] === ':'))) continue;
    const raw = m[0].trim().replace(/^(?:at|from|@) ?/, '');
    if (atom(raw) === null) return m[0].trim();
  }
  return null;
}

// ------------------------------------------------------- saying a guess back

export const clock12Plain = (m: number): string => `${Math.floor(m / 60) % 12 === 0 ? 12 : Math.floor(m / 60) % 12}:${String(m % 60).padStart(2, '0')} ${m < 720 ? 'am' : 'pm'}`;

/** "7" meant 7 pm or 7 am: said back, so a wrong guess is easy to fix. Only for 7 to 11, where either could be meant. */
export function guessNote(clock: Clock, text: string): string | undefined {
  if (!clock.loose || clock.endMin !== null || timeHint(text) !== null) return undefined;
  const h = Math.floor((clock.startMin % 720) / 60);
  if (h < 7 || h > 11) return undefined;
  const typed = clock.matched.replace(/^(?:at|from|@) ?/, '');
  const pm = clock.startMin >= 720;
  return `I read ${typed} as ${clock12Plain(clock.startMin)}. Say "${typed}${pm ? 'am' : 'pm'}" if you meant the ${pm ? 'morning' : 'evening'}.`;
}

