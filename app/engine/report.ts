// What a typed batch says back: one line per thing, a big paste summarised, refusals quoted.

import { isContainerName } from './lexicon.ts';
import type { Applied, Intent } from './intent.ts';
import type { State } from './state.ts';
import { daysLabel, timeSpan } from './when.ts';

export interface Item {
  said: string;
  intent: Intent;
  result?: Applied;
}

/** Entries typed as a whole timetable: School first, so the lessons after it sit inside it. */
export function containersFirst(items: Item[]): Item[] {
  const slots = items.map((x, i) => (x.intent.type === 'entry' ? i : -1)).filter((i) => i >= 0);
  const sorted = slots
    .map((i) => items[i])
    .sort((a, b) => Number(isContainerName((b.intent as { title: string }).title)) - Number(isContainerName((a.intent as { title: string }).title)));
  const out = [...items];
  slots.forEach((slot, k) => (out[slot] = sorted[k]));
  return out;
}

/** A big paste is summarised: lessons of one block become one line with a count. */
export function reportLines(items: Item[], state: State): string[] {
  const done = items.filter((x) => x.result?.ok && x.result.group);
  const groups = new Map<string, Item[]>();
  for (const x of done) groups.set(x.result!.group!.id, [...(groups.get(x.result!.group!.id) ?? []), x]);
  const folded = new Set<Item>();
  const summary = new Map<Item, string>();
  for (const [id, members] of groups) {
    const lessons = members.filter((x) => x.result!.group!.lesson);
    const created = members.find((x) => x.result!.group!.created);
    if (new Set(lessons.map((x) => (x.intent as { title: string }).title)).size < 3) continue;
    const names = [...new Set(lessons.map((x) => (x.intent as { title: string }).title))];
    const anchor = state.anchors.find((a) => a.id === id);
    const first = created ?? lessons[0];
    members.forEach((x) => folded.add(x));
    const span = anchor ? ` ${timeSpan(anchor.startMin, anchor.endMin)} ${daysLabel(anchor.days)}` : '';
    const travel = anchor && anchor.travelBefore > 0 ? ` with ${anchor.travelBefore} min travel each way and` : ' with';
    summary.set(
      first,
      created
        ? `Added ${created.result!.group!.title}${span}${travel} ${names.length} lessons: ${names.join(', ')}.`
        : `Added ${names.length} lessons inside ${members[0].result!.group!.title}: ${names.join(', ')}.`,
    );
  }
  const out: string[] = [];
  for (const x of items) {
    if (summary.has(x)) out.push(summary.get(x)!);
    else if (folded.has(x)) continue;
    else if (x.result?.ok) out.push(x.result.message);
    else out.push(items.length === 1 ? (x.result?.message ?? '') : `Skipped "${x.said.length > 40 ? `${x.said.slice(0, 39).trimEnd()}…` : x.said}": ${x.result?.message ?? ''}`);
  }
  return out;
}

