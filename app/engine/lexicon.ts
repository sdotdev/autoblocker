// Words that say what kind of thing a sentence is about, shared by every reader.

import { distance } from './match.ts';
import { titleCase } from './when.ts';
import type { AnchorType, Category, Size } from './types.ts';

export const STUDY = /\b(homework|essay|worksheet|revis\w*|study|studying|project|read|reading|exam|test|quiz|lab|assignment|coursework|report|presentation|flashcards?|notes|worksheet|problem set|past paper|coding|code|research|draft|write up)\b/;
export const PERSONAL = /\b(gym|run|running|walk|workout|swim|swimming|laundry|clean|tidy|dishes|shop|shopping|buy|call|phone|cook|dinner|lunch|breakfast|haircut|dentist|doctor|appointment|meet|friend|friends|party|game|football|guitar|piano|drums|practice|nap|film|movie|date|train|training|errand|chores?|bins|wash|mum|dad|gran)\b/;

/** Things that belong inside a school day even though they are not lessons. */
export const SCHOOLISH_BREAK = /\b(lunch|break|recess|registration|assembly|tutor|form time|homeroom|play ?time|snack)\b/;

const SUBJECTS = ['maths', 'math', 'english', 'science', 'biology', 'chemistry', 'physics', 'history', 'geography', 'art', 'music', 'drama', 'pe', 'french', 'spanish', 'german', 'latin', 'computing', 'ict', 'rs', 're', 'economics', 'business', 'psychology', 'sociology', 'politics', 'dt', 'textiles', 'literature', 'statistics', 'stats', 'calculus', 'religion', 'citizenship', 'pshe', 'technology', 'games', 'languages'];
export const SUBJECT_WORDS = new RegExp(`\\b(?:${SUBJECTS.join('|')})\\b`);

/** A name made only of school subjects ("maths", "english literature"), or one that is already a lesson. */
export const isSubject = (title: string, known: string[] = []): boolean => {
  const t = title.toLowerCase().trim();
  if (known.includes(t)) return true;
  const ws = t.split(/\s+/).filter((w) => w !== 'and' && w !== '&');
  return ws.length > 0 && ws.length <= 3 && ws.every((w) => SUBJECTS.includes(w));
};

export const FILLER = /^(oh+|um+|uh+|hey|ok(ay)?|so|well|right|actually|also|and|just|please|btw|sorry|erm)[,!\s]+/;

export const SIZE_MINUTES: Record<Size, number> = { quick: 15, medium: 30, big: 60 };

/** What a block is for: school and classes, a job, or anything else. */
export function typeOf(title: string): AnchorType {
  const t = title.toLowerCase();
  if (/\b(school|college|university|uni|class|classes|lesson|lessons|lecture|seminar|tutorial|lab|sixth form|academy)\b/.test(t) || SUBJECT_WORDS.test(t)) return 'class';
  if (/\b(work|shift|job|office|cafe|café|part[- ]?time|internship|placement)\b/.test(t)) return 'work';
  return 'other';
}

/** A block that is a whole school day, so lessons can sit inside it. */
export const isContainerName = (title: string): boolean => /\b(school|college|university|uni|sixth form|academy|campus)\b/i.test(title);

const strip = (text: string, ...parts: (string | undefined)[]): string => {
  let out = text;
  for (const p of parts) if (p) out = out.replace(p, ' ');
  return out;
};
export { strip };

/** Joining and linking words that mean nothing at the edge of a name: "School is", "Revision takes", "for". */
const EDGE = new Set(['by', 'before', 'until', 'till', 'for', 'on', 'at', 'from', 'in', 'to', 'of', 'with', 'and', 'or', 'is', 'are', 'was', 'am', 'be', 'will', 'takes', 'take', 'lasts', 'needs', 'about', 'around', 'only', 'just', 'approximately']);

/** A readable title from what is left after the dates, times and verbs are taken out. */
export function titleOf(text: string): string {
  const words = text
    .replace(/\b(i have to|i've got to|ive got to|i need to|i gotta|i must|i should|i want to|i have|i've|ive|i got|i'm|im|have to|need to|gotta|must|should|got to|got|to do|todo|to-do|do|finish|complete|work on|remind me to|add|put|schedule|book|arrange)\b/g, ' ')
    .replace(/\b(quick|quickly|short|tiny)\b/g, ' ')
    .replace(/\b(due|this|next|the|a|an|some|now|right now|asap|immediately|please|today|tonight|tomorrow|yesterday)\b/g, ' ')
    .replace(/[^\p{L}\p{N}' &/+-]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^my /, '')
    .split(' ')
    .filter((w) => w !== '');
  // "by", "for", "is" and the like are dropped at either end, but kept inside ("read chapter 4 for english").
  while (words.length > 0 && EDGE.has(words[0])) words.shift();
  while (words.length > 0 && EDGE.has(words[words.length - 1])) words.pop();
  const t = words.join(' ');
  return t === '' ? '' : t[0].toUpperCase() + t.slice(1);
}

/** What a sentence points at, for matching against tasks and lessons: no "my". */
export const whatOf = (text: string): string => titleOf(text).toLowerCase().replace(/\bmy\b/g, '').replace(/\s+/g, ' ').trim();

/** A name for a timetable entry: no joining words, no dangling dashes. */
export function nameOf(text: string): string {
  const t = titleOf(text.replace(/\b(?:period|lesson|session|slot) ?\d+\b/g, ' ').replace(/\b(every|each|daily|weekly|lessons?|starting|starts?|runs|repeat(?:s|ing)?)\b/g, ' '))
    .replace(/^[-&/+'\s]+|[-&/+'\s]+$/g, '')
    .replace(/\s+/g, ' ');
  return titleCase(t);
}

export const categoryOf = (text: string, subjects: string[]): Category => {
  if (STUDY.test(text) || subjects.some((s) => s !== '' && text.includes(s))) return 'study';
  if (PERSONAL.test(text)) return 'personal';
  return 'study';
};

export const sizeOf = (text: string, minutes: number | null): Size => {
  if (minutes !== null) return minutes <= 20 ? 'quick' : minutes <= 45 ? 'medium' : 'big';
  if (/\b(quick|short|small|tiny|brief|few minutes|bit of)\b/.test(text)) return 'quick';
  if (/\b(big|long|huge|major|large|project|essay|revision|revise|exam|coursework|presentation|past paper)\b/.test(text)) return 'big';
  return 'medium';
};

export const sizeFromMinutes = (m: number): Size => sizeOf('', m);

/** Whether a title is clearly for yourself (the gym, chores) and so may not use school time. */
export const isPersonal = (title: string): boolean => PERSONAL.test(title.toLowerCase()) && !STUDY.test(title.toLowerCase()) && !SCHOOLISH_BREAK.test(title.toLowerCase());

/** School subjects inside a title get their capital: "read chapter 4 for english" -> "read chapter 4 for English". */
const capSubjects = (t: string): string => t.replace(new RegExp(`\\b(?:${SUBJECTS.join('|')})\\b`, 'g'), (w) => (w === 'pe' || w === 'ict' || w === 'rs' || w === 're' || w === 'dt' || w === 'pshe' ? w.toUpperCase() : w[0].toUpperCase() + w.slice(1)));

/**
 * Put back the capitals the person typed: find the lower-case phrase in what they typed.
 * `last` takes the final occurrence, for the new name in "rename maths to Math".
 */
export function original(raw: string, lowered: string, last = false): string {
  if (lowered === '') return lowered;
  const hay = raw.toLowerCase().replace(/[’‘`]/g, "'");
  const i = last ? hay.lastIndexOf(lowered.toLowerCase()) : hay.indexOf(lowered.toLowerCase());
  const cap = (s: string) => (s === s.toLowerCase() ? s[0].toUpperCase() + s.slice(1) : s);
  if (i < 0) return cap(lowered);
  const typed = raw.slice(i, i + lowered.length);
  // All lower case as typed: keep the tidied form ("maths" -> "Maths", "pe" -> "PE"), subjects with capitals.
  return typed === typed.toLowerCase() ? capSubjects(cap(lowered)) : typed[0].toUpperCase() + typed.slice(1);
}

/** "a", "a and b", "a, b and c". */
export const andList = (xs: string[]): string => (xs.length <= 1 ? (xs[0] ?? '') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);

/** Cut a title that is far too long, at a word, with an ellipsis. */
export function clip(title: string, max = 60): string {
  if (title.length <= max) return title;
  const cut = title.slice(0, max - 1);
  const at = cut.lastIndexOf(' ');
  return `${(at > max / 2 ? cut.slice(0, at) : cut).replace(/[\s,;:-]+$/, '')}…`;
}

// ----------------------------------------------------------------- typos

const WORD_FIXES: Record<string, string> = {
  ovr: 'over', hw: 'homework', hmwk: 'homework', hmwrk: 'homework', tonite: 'tonight', '2nite': 'tonight', tonigt: 'tonight', tmoro: 'tomorrow', '2moro': 'tomorrow',
  mondy: 'monday', moday: 'monday', mnday: 'monday', sundy: 'sunday', frday: 'friday', fryday: 'friday', firday: 'friday', fridya: 'friday', fridy: 'friday',
  wensday: 'wednesday', wednsday: 'wednesday', wendsday: 'wednesday', wedensday: 'wednesday', wedsday: 'wednesday', thurday: 'thursday', thusday: 'thursday', thrusday: 'thursday', thursdy: 'thursday',
  tuesady: 'tuesday', tusday: 'tuesday', tueday: 'tuesday', teusday: 'tuesday', saterday: 'saturday', saturdy: 'saturday', satruday: 'saturday', sautrday: 'saturday',
  yesterdy: 'yesterday', tomorow: 'tomorrow', tommorow: 'tomorrow', tommorrow: 'tomorrow', tomorro: 'tomorrow', tomorrw: 'tomorrow', tmorrow: 'tomorrow', tomoz: 'tomorrow',
  homwork: 'homework', homeowrk: 'homework', homewrok: 'homework', hoemwork: 'homework', minuets: 'minutes', miniutes: 'minutes', minuts: 'minutes', didnt: "didn't", dont: "don't",
};
const FUZZY = ['wednesday', 'thursday', 'saturday', 'tuesday', 'yesterday', 'tomorrow', 'homework', 'tonight'];

/** Slips in the words the reader depends on (days, "tomorrow", "over"), mended before anything is read. */
export function fixTypos(text: string): string {
  return text.replace(/[a-z0-9']+/g, (w) => {
    const fixed = WORD_FIXES[w];
    if (fixed) return fixed;
    if (w.length < 7 || FUZZY.includes(w) || FUZZY.some((v) => w === `${v}s`)) return w;
    const near = FUZZY.filter((v) => Math.abs(v.length - w.length) <= 1 && distance(w, v) === 1);
    return near.length === 1 ? near[0] : w;
  });
}
