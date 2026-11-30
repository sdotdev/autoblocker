// The notifications a plan calls for. Pure: it only says what to show and when.
// Check-ins are capped per day so the app is not muted, and each is one tap.

import { activeDay } from './plan.ts';
import { DAY, at, clock12, minutesText } from './time.ts';
import type { Anchor, Block, Rules } from './types.ts';

export interface Alert {
  /** One per purpose, so a newer plan replaces the older alert. */
  tag: string;
  at: number;
  title: string;
  body: string;
  /** Buttons on the alert, in order. */
  actions: string[];
  /** Where a tap goes. */
  route: string;
  silent: boolean;
}

/** At most this many check-ins ask a question in one day. */
export const CHECK_INS_PER_DAY = 4;
/** Classes this close together count as one: ask once, after the last. */
const BACK_TO_BACK = 20;

export function alertsFor(blocks: Block[], anchors: Anchor[], rules: Rules, now: number): Alert[] {
  const classIds = new Set(anchors.filter((a) => a.type === 'class').map((a) => a.id));
  const lessonIds = new Set(anchors.filter((a) => a.type === 'class').flatMap((a) => (a.lessons ?? []).map((l) => l.id)));
  const byDay = new Map<number, Block[]>();
  for (const b of blocks) {
    const day = activeDay(b.start, rules);
    byDay.set(day, [...(byDay.get(day) ?? []), b]);
  }

  const out: Alert[] = [];
  for (const [day, list] of [...byDay].sort((a, b) => a[0] - b[0])) {
    const checks: Alert[] = [];

    // After a class: "Any homework?", once for a run of back-to-back classes.
    const classes = list.filter(
      (b) => (b.kind === 'anchor' && !b.container && classIds.has(b.sourceId)) || (b.kind === 'lesson' && lessonIds.has(b.sourceId)),
    );
    classes.forEach((b, i) => {
      const next = classes[i + 1];
      if (next && next.start - b.end <= BACK_TO_BACK) return;
      checks.push({
        tag: `homework:${b.id}`,
        at: b.end,
        title: `${b.label} is over`,
        body: 'Any homework?',
        actions: ['Yes', 'No'],
        route: '/homework',
        silent: false,
      });
    });

    // At the end of a task or goal: "Still on this?", longest blocks first.
    const work = list
      .filter((b) => (b.kind === 'task' || b.kind === 'goal') && !b.locked)
      .sort((a, b) => b.end - b.start - (a.end - a.start) || a.start - b.start);
    for (const b of work.slice(0, Math.max(0, CHECK_INS_PER_DAY - checks.length))) {
      checks.push({
        tag: `still:${b.id}`,
        at: b.end,
        title: `Still on ${b.label}?`,
        body: `It was planned for ${minutesText(b.end - b.start)}.`,
        actions: ['+15', '+30', 'Done'],
        route: '/running-over',
        silent: true,
      });
    }
    out.push(...checks);

    const wind = list.find((b) => b.sourceId === 'winddown');
    if (wind) {
      out.push({
        tag: `winddown:${day}`,
        at: wind.start,
        title: 'Time to wind down',
        body: `Lights out at ${clock12(wind.end)}.`,
        actions: [],
        route: '/',
        silent: false,
      });
    }

    // The night before: tomorrow on one screen, one button.
    out.push({
      tag: `preview:${day}`,
      at: at(day, rules.checkInMin),
      title: 'Tomorrow is ready',
      body: 'One tap if it looks good.',
      actions: ['Looks good'],
      route: '/tomorrow',
      silent: false,
    });
  }
  // Phones keep only so many notifications waiting, and plans are made further ahead than that.
  return out.filter((a) => a.at > now && a.at < now + 3 * DAY).sort((a, b) => a.at - b.at || a.tag.localeCompare(b.tag));
}
