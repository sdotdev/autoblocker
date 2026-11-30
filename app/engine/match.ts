// Finding what a phrase points at, by title. "essay" finds "English essay"; when two things fit
// equally well it says so, rather than guessing.

const STOP = new Set(['the', 'and', 'for', 'with', 'my', 'a', 'an', 'to', 'of', 'in', 'on', 'at', 'class', 'lesson']);
export const words = (s: string): string[] => s.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 1 && !STOP.has(w));

/** Edits (insert, delete, change, swap two neighbours) between two words. */
export function distance(a: string, b: string): number {
  const d: number[][] = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 0; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  }
  return d[a.length][b.length];
}

export const collapse = (w: string): string => w.replace(/(.)\1+/g, '$1');

/**
 * Two words that name the same thing: equal, one the start of the other ("maths", "mathematics"; at least
 * three letters, so "hi" is not "history"), one with doubled letters ("gymm"), or a slip of a letter or two
 * in a longer word ("histroy", "mathss").
 */
export function same(w: string, x: string): boolean {
  if (w === x) return true;
  const [s, l] = w.length <= x.length ? [w, x] : [x, w];
  if (s.length >= 3 && l.startsWith(s)) return true;
  if (s.length >= 3 && collapse(s) === collapse(l)) return true;
  if (s.length >= 5 && l.length - s.length <= 2) return distance(s, l) <= (s.length >= 8 ? 2 : 1);
  return false;
}

/** How well a phrase names a title: shared words, or one a prefix of the other ("maths" and "mathematics"). */
export function score(what: string, title: string): number {
  const a = words(what);
  const b = words(title);
  return a.filter((w) => b.some((x) => same(w, x))).length;
}

export function best<T>(items: T[], what: string, titleOf: (x: T) => string): T | undefined {
  const ranked = items
    .map((x) => ({ x, n: score(what, titleOf(x)) }))
    .filter((r) => r.n > 0)
    .sort((p, q) => q.n - p.n || titleOf(p.x).length - titleOf(q.x).length);
  return ranked[0]?.x;
}

export type Lookup<T> = { hit: T } | { many: T[] } | { none: true };

/**
 * The one thing a phrase names. An exact name beats a name that merely contains the words, which
 * beats a partial match. If the best tier has several, they are returned so the caller can ask.
 */
export function lookup<T>(items: T[], what: string, titleOf: (x: T) => string): Lookup<T> {
  const q = words(what);
  if (q.length === 0) return { none: true };
  const ranked = items
    .map((x) => {
      const t = words(titleOf(x));
      const shared = q.filter((w) => t.some((v) => same(w, v))).length;
      const tier = shared === 0 ? 0 : shared === q.length && shared >= t.length ? 3 : shared === q.length ? 2 : 1;
      return { x, tier, shared };
    })
    .filter((r) => r.tier > 0)
    .sort((a, b) => b.tier - a.tier || b.shared - a.shared);
  if (ranked.length === 0) return { none: true };
  const top = ranked.filter((r) => r.tier === ranked[0].tier && r.shared === ranked[0].shared);
  return top.length === 1 ? { hit: top[0].x } : { many: top.map((r) => r.x) };
}
