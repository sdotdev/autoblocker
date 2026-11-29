// From a State to the notifications to hand to the system. Pure: app.ts only
// executes what this returns. Off means nothing is scheduled and what was is closed.

import { alertsFor } from './alerts.ts';
import type { State } from './state.ts';

export type Buttons = 'still' | 'homework' | 'preview' | 'none';

export interface Post {
  tag: string;
  title: string;
  body: string;
  silent: boolean;
  /** Unix milliseconds. */
  at: number;
  route: string;
  buttons: Buttons;
}

export interface Reminders {
  posts: Post[];
  close: string[];
  /** Saved with the State; equal signatures mean nothing needs to be sent again. */
  sig: string;
}

const buttonsFor = (tag: string): Buttons =>
  tag.startsWith('still:') ? 'still' : tag.startsWith('homework:') ? 'homework' : tag.startsWith('preview:') ? 'preview' : 'none';

export function reminders(state: State, now: number): Reminders {
  const wanted = state.alertsOn ? alertsFor(state.blocks, state.anchors, state.rules, now) : [];
  const sig = JSON.stringify(wanted);
  if (sig === state.alertSig) return { posts: [], close: [], sig };
  const tags = new Set(wanted.map((a) => a.tag));
  return {
    posts: wanted.map((a) => ({
      tag: a.tag,
      title: a.title,
      body: a.body,
      silent: a.silent,
      // The engine counts minutes in the person's own time; the system wants UTC.
      at: (a.at - state.utcOffset) * 60000,
      route: a.route,
      buttons: buttonsFor(a.tag),
    })),
    close: state.scheduled.filter((t) => !tags.has(t)),
    sig,
  };
}
