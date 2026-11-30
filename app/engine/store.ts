// Saving and loading a State in SQLite on the device.
//
// The inputs are tables of their own: rules, anchors, tasks, goals. `blocks` is
// output only and can be dropped and rebuilt at any time. What the person has
// already done lives in `history`, so rebuilding the plan never loses it, and
// `meta` holds the few loose values (overruns, cancellations, counters).

import { parseClock } from './time.ts';
import { emptyState, type State } from './state.ts';
import type { Rules } from './types.ts';

type Param = string | number | null;

/** The part of a SQLite handle the store uses. Exact's `Database` fits it. */
export interface Db {
  execute(sql: string, params?: Param[]): Promise<unknown>;
  query(sql: string, params?: Param[]): Promise<{ rows: unknown[][] }>;
  transaction(commands: { sql: string; params?: Param[] }[]): Promise<unknown>;
}

export const DEFAULT_RULES: Rules = {
  wakeMin: parseClock('07:00'),
  sleepHours: 8,
  unwindMin: 30,
  windDownMin: 45,
  wakeRoutineMin: 30,
  checkInMin: parseClock('20:30'),
  dailyTaskCapMin: 120,
};

const SCHEMA = [
  'CREATE TABLE IF NOT EXISTS rules (id INTEGER PRIMARY KEY, data TEXT NOT NULL)',
  'CREATE TABLE IF NOT EXISTS anchors (id TEXT PRIMARY KEY, data TEXT NOT NULL)',
  'CREATE TABLE IF NOT EXISTS tasks (id TEXT PRIMARY KEY, due INTEGER NOT NULL, status TEXT NOT NULL, data TEXT NOT NULL)',
  'CREATE TABLE IF NOT EXISTS goals (id TEXT PRIMARY KEY, data TEXT NOT NULL)',
  'CREATE TABLE IF NOT EXISTS blocks (id TEXT PRIMARY KEY, kind TEXT NOT NULL, start INTEGER NOT NULL, data TEXT NOT NULL)',
  'CREATE TABLE IF NOT EXISTS history (id TEXT PRIMARY KEY, start INTEGER NOT NULL, data TEXT NOT NULL)',
  'CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)',
];

const TABLES = ['rules', 'anchors', 'tasks', 'goals', 'blocks', 'history', 'meta'];

export async function migrate(db: Db): Promise<void> {
  await db.transaction(SCHEMA.map((sql) => ({ sql })));
}

const rows = async (db: Db, table: string): Promise<string[]> =>
  (await db.query(`SELECT data FROM ${table}`)).rows.map((r) => String(r[0]));

export async function load(db: Db): Promise<State> {
  await migrate(db);
  const [rules, anchors, tasks, goals, blocks, history] = await Promise.all(
    ['rules', 'anchors', 'tasks', 'goals', 'blocks', 'history'].map((t) => rows(db, t)),
  );
  const meta = new Map((await db.query('SELECT key, value FROM meta')).rows.map((r) => [String(r[0]), String(r[1])]));
  const base = emptyState(rules[0] ? { ...DEFAULT_RULES, ...JSON.parse(rules[0]) } : DEFAULT_RULES);
  const json = <T>(key: string, fallback: T): T => (meta.has(key) ? (JSON.parse(meta.get(key)!) as T) : fallback);
  return {
    ...base,
    anchors: anchors.map((d) => JSON.parse(d)),
    tasks: tasks.map((d) => JSON.parse(d)),
    goals: goals.map((d) => JSON.parse(d)),
    blocks: blocks.map((d) => JSON.parse(d)),
    locked: history.map((d) => JSON.parse(d)),
    extensions: json('extensions', {}),
    cancelled: json('cancelled', []),
    notes: json('notes', []),
    approvedDay: json('approvedDay', -1),
    nextId: json('nextId', 1),
    alertsOn: json('alertsOn', false),
    utcOffset: json('utcOffset', 0),
    scheduled: json('scheduled', []),
    alertSig: json('alertSig', ''),
    undo: json('undo', ''),
  };
}

export async function save(db: Db, s: State): Promise<void> {
  await migrate(db);
  const j = (v: unknown) => JSON.stringify(v);
  const meta: Record<string, unknown> = {
    extensions: s.extensions,
    cancelled: s.cancelled,
    notes: s.notes,
    approvedDay: s.approvedDay,
    nextId: s.nextId,
    alertsOn: s.alertsOn,
    utcOffset: s.utcOffset,
    scheduled: s.scheduled,
    alertSig: s.alertSig,
    undo: s.undo,
  };
  await db.transaction([
    ...TABLES.filter((t) => t !== 'meta').map((t) => ({ sql: `DELETE FROM ${t}` })),
    { sql: `DELETE FROM meta WHERE key IN (${Object.keys(meta).map(() => '?').join(', ')})`, params: Object.keys(meta) },
    { sql: 'INSERT INTO rules (id, data) VALUES (1, ?)', params: [j(s.rules)] },
    ...s.anchors.map((a) => ({ sql: 'INSERT INTO anchors (id, data) VALUES (?, ?)', params: [a.id, j(a)] })),
    ...s.tasks.map((t) => ({
      sql: 'INSERT INTO tasks (id, due, status, data) VALUES (?, ?, ?, ?)',
      params: [t.id, t.due, t.status, j(t)],
    })),
    ...s.goals.map((g) => ({ sql: 'INSERT INTO goals (id, data) VALUES (?, ?)', params: [g.id, j(g)] })),
    ...s.blocks.map((b) => ({
      sql: 'INSERT INTO blocks (id, kind, start, data) VALUES (?, ?, ?, ?)',
      params: [b.id, b.kind, b.start, j(b)],
    })),
    ...s.locked.map((b) => ({
      sql: 'INSERT OR REPLACE INTO history (id, start, data) VALUES (?, ?, ?)',
      params: [b.id, b.start, j(b)],
    })),
    ...Object.entries(meta).map(([key, value]) => ({
      sql: 'INSERT INTO meta (key, value) VALUES (?, ?)',
      params: [key, j(value)],
    })),
  ]);
}

/** The plan is output only: drop it and the next reflow rebuilds it from the inputs. */
export async function dropPlan(db: Db): Promise<void> {
  await migrate(db);
  await db.execute('DELETE FROM blocks');
}
