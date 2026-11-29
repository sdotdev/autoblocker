import { Database } from 'bun:sqlite';
import { describe, expect, test } from 'bun:test';
import { ENGLISH, GUITAR, MATHS, MON, RULES, TUE, at } from './fixtures.ts';
import { DEFAULT_RULES, dropPlan, load, save, type Db } from './store.ts';
import { addHomework, emptyState, finish, reflow, runOver } from './state.ts';

/** Bun's SQLite behind the same small interface Exact's storage fills. */
function memory(): Db {
  const sqlite = new Database(':memory:');
  const asNumbers = (rows: unknown[][]) => rows;
  return {
    async execute(sql, params = []) {
      sqlite.query(sql).run(...params);
    },
    async query(sql, params = []) {
      return { rows: asNumbers(sqlite.query(sql).values(...params) as unknown[][]) };
    },
    async transaction(commands) {
      sqlite.exec('BEGIN');
      try {
        for (const c of commands) sqlite.query(c.sql).run(...(c.params ?? []));
        sqlite.exec('COMMIT');
      } catch (e) {
        sqlite.exec('ROLLBACK');
        throw e;
      }
    },
  };
}

const T = (day: number, hhmm: string) => at(day, Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3)));

describe('store', () => {
  test('a fresh database loads the defaults', async () => {
    const s = await load(memory());
    expect(s.rules).toEqual(DEFAULT_RULES);
    expect(s.tasks).toEqual([]);
    expect(s.nextId).toBe(1);
  });

  test('a saved state loads back the same', async () => {
    const db = memory();
    let s = { ...emptyState(RULES), anchors: [MATHS, ENGLISH], goals: [GUITAR] };
    s = addHomework(s, { title: 'Worksheet', subject: 'Maths', due: TUE, size: 'medium' }, T(MON, '08:00'));
    s = runOver(s, T(MON, '09:30'), 30);
    await save(db, s);
    const back = await load(db);
    expect(back).toEqual(s);
  });

  test('saving twice does not duplicate anything', async () => {
    const db = memory();
    let s = { ...emptyState(RULES), anchors: [MATHS] };
    s = addHomework(s, { title: 'Essay', subject: '', due: TUE, size: 'big' }, T(MON, '08:00'));
    await save(db, s);
    await save(db, s);
    expect((await load(db)).tasks).toHaveLength(1);
  });

  test('throwing the plan away loses nothing: it rebuilds from the inputs, history intact', async () => {
    const db = memory();
    let s = { ...emptyState(RULES), anchors: [MATHS, ENGLISH] };
    s = addHomework(s, { title: 'Worksheet', subject: 'Maths', due: TUE, size: 'medium' }, T(MON, '08:00'));
    const ws = s.blocks.find((b) => b.label === 'Worksheet')!;
    s = finish(s, ws.id, ws.end);
    await save(db, s);
    await dropPlan(db);
    const loaded = await load(db);
    expect(loaded.blocks).toEqual([]);
    const rebuilt = reflow(loaded, T(MON, '17:00'));
    expect(rebuilt.blocks.find((b) => b.label === 'Worksheet')!.locked).toBe(true);
    expect(rebuilt.tasks.find((t) => t.title === 'Worksheet')!.status).toBe('done');
  });
});
