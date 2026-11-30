// What a sentence can mean. parse.ts picks one; capture.ts applies it.

import type { State } from './state.ts';
import type { AnchorType, Category, Size, Window } from './types.ts';

export interface ParseContext {
  /** The day the person is in, and the minute of it. */
  day: number;
  nowMin: number;
  /** Words that mean study: the names of their lessons and subjects. */
  subjects: string[];
  /** Days named by a header such as "monday:" earlier in the same paste. */
  carry?: number[];
  /** The paste is a timetable, so "maths mon 9-10" repeats weekly. */
  timetable?: boolean;
  /** School-like blocks already set up, so a lesson with a time but no days takes the block's days. */
  hosts?: { days: number[]; startMin: number; endMin: number; lessons: string[] }[];
}

/** A thing at a set time that repeats: a lesson, a shift, "gym every tuesday at 6". */
export interface Entry {
  type: 'entry';
  title: string;
  days: number[];
  startMin: number;
  endMin: number;
  kind: AnchorType;
  travel?: number;
  /** The sentence it came from, to quote when it is refused. */
  said: string;
  /** A guess made for the person, said back in the reply. */
  note?: string;
}

export type Setting = 'wake' | 'sleep' | 'bed' | 'relax' | 'winddown' | 'preview' | 'routine' | 'cap';

export type Intent =
  | { type: 'over'; minutes: number }
  | { type: 'done'; what: string }
  | { type: 'unfinished'; what: string }
  | { type: 'cancel'; what: string }
  | { type: 'event'; title: string; day: number; startMin: number; minutes: number; category: Category }
  | { type: 'now'; title: string; minutes: number; category: Category }
  | { type: 'task'; title: string; due: number | null; size: Size; minutes: number; category: Category; plain?: boolean }
  | { type: 'empty' }
  | Entry
  /** "travel 20 min" after a block, or "school travel 20 min". `what` is empty for "the one just said". */
  | { type: 'travel'; what: string; minutes: number }
  /** "guitar 3 hours a week", "read 20 min a day": time to find, not a fixed slot. */
  | { type: 'goal'; title: string; targetMin: number; blockMin: number; prefer: Window; category: Category; note: string }
  /** `value` is minutes, or hours for sleep; for wake, preview and bed it is a minute of the day. */
  | { type: 'setting'; key: Setting; value: number; note?: string }
  /** `on` picks which one when the same name repeats ("gym on tuesday"); `day`, `startMin` and `window` are where it goes. */
  | { type: 'move'; what: string; on?: number; day?: number; startMin?: number; endMin?: number | null; loose?: boolean; window?: Window; by?: number }
  | { type: 'rename'; what: string; to: string; on?: number }
  | { type: 'delete'; what: string; on?: number }
  /** `soft` means the sentence may just as well be a new task ("revision takes 2 hours"), so a miss falls back to that. */
  | { type: 'resize'; what: string; minutes: number; on?: number; soft?: boolean }
  | { type: 'size'; what: string; size: Size; soft?: boolean }
  | { type: 'skip'; what: string; day: number }
  | { type: 'early'; what: string; day: number; endMin: number }
  | { type: 'ask'; q: 'next' | 'free' | 'agenda' | 'isfree' | 'show'; day: number; startMin?: number; endMin?: number | null }
  /** Something it understood part of and cannot do as said: the message says what is missing. */
  | { type: 'unclear'; message: string };

/** What applying one intent did: the state after it, what to tell the person, and whether anything was done. */
export interface Applied {
  state: State;
  message: string;
  /** False when nothing was done: the message says why. */
  ok: boolean;
  /** For "show friday": days from today the screen should move to. */
  shift?: number;
  /** True when the state changed, so Undo has something to put back. Questions leave it false. */
  changed?: boolean;
  /** A group the line belongs to, so a big paste is summarised ("School with 5 lessons"). */
  group?: { id: string; title: string; lesson: boolean; created: boolean };
}
