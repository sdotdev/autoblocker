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
  /** `what` is the thing said to have run over ("maths ran 20 over"); empty when it was not named. */
  | { type: 'over'; minutes: number; what?: string }
  | { type: 'done'; what: string }
  | { type: 'unfinished'; what: string }
  /** `day` is set when the sentence named today ("no school today"); otherwise the next one coming is meant. */
  | { type: 'cancel'; what: string; day?: number }
  /** `guess` says a reading made for the person ("I took 7 as 7 pm"), said back in the reply. */
  | { type: 'event'; title: string; day: number; startMin: number; minutes: number; category: Category; guess?: string }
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
  /** `byMin` shifts a fixed block by minutes ("push gym back 30 minutes"). `soft`: if nothing by that name exists, the sentence may be a new event ("put dentist at 4pm"). */
  | { type: 'move'; what: string; on?: number; day?: number; startMin?: number; endMin?: number | null; loose?: boolean; window?: Window; by?: number; byMin?: number; soft?: boolean }
  | { type: 'rename'; what: string; to: string; on?: number }
  | { type: 'delete'; what: string; on?: number }
  /** `soft` means the sentence may just as well be a new task ("revision takes 2 hours"), so a miss falls back to that. */
  | { type: 'resize'; what: string; minutes: number; on?: number; soft?: boolean }
  | { type: 'size'; what: string; size: Size; soft?: boolean }
  | { type: 'skip'; what: string; day: number }
  | { type: 'early'; what: string; day: number; endMin: number }
  | { type: 'ask'; q: 'next' | 'free' | 'agenda' | 'isfree' | 'show' | 'when'; day: number; startMin?: number; endMin?: number | null; what?: string; exact?: boolean }
  /** Greetings, "help", thanks: answered in words, nothing is added or changed. */
  | { type: 'help'; message: string }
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
