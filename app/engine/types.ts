// The engine's vocabulary. Nothing here imports the UI or storage.

/** What a block is decides how the planner may move it. */
export type Kind = 'anchor' | 'lesson' | 'free' | 'buffer' | 'task' | 'goal' | 'rest';
/** Study (homework, projects, revision) may use a free period inside school; personal things may not. */
export type Category = 'study' | 'personal';
/** What free time inside a block may be used for. */
export type Inside = 'busy' | 'study' | 'any';
export type Size = 'quick' | 'medium' | 'big';
export type AnchorType = 'class' | 'work' | 'other';
export type Window = 'morning' | 'afternoon' | 'evening' | 'any';

export interface Rules {
  wakeMin: number; // minute of day
  sleepHours: number;
  unwindMin: number; // relax after school or work
  windDownMin: number;
  wakeRoutineMin: number;
  checkInMin: number; // minute of day for the night-before preview
  dailyTaskCapMin: number; // soft cap on work that is not due soon
}

/** One lesson inside a block such as School. It follows the block's days unless it names its own. */
export interface Lesson {
  id: string;
  title: string;
  days?: number[];
  startMin: number;
  endMin: number;
}

export interface Anchor {
  id: string;
  title: string;
  days: number[]; // 0 is Sunday
  /** A one-off on this day only (days is ignored). */
  date?: number;
  /** Lessons inside this block. The time between them is a free period. */
  lessons?: Lesson[];
  /** What a free period inside may be used for. Default: busy, nothing fits inside. */
  inside?: Inside;
  startMin: number;
  endMin: number;
  travelBefore: number;
  travelAfter: number;
  type: AnchorType;
}

export interface Task {
  id: string;
  title: string;
  subject: string;
  due: number; // day
  size: Size;
  priority: 1 | 2 | 3; // 3 is most important
  category?: Category; // default study
  estMin: number; // 0 means "use the size's default"
  actualMin: number;
  status: 'todo' | 'doing' | 'done';
  /** Pushed: not planned on any day before this one. */
  notBefore?: number;
}

export interface Goal {
  id: string;
  title: string;
  targetMin: number; // per week
  blockMin: number;
  prefer: Window;
  category?: Category; // default personal
}

export interface Block {
  id: string;
  kind: Kind;
  label: string;
  start: number;
  end: number;
  sourceId: string;
  locked: boolean; // done, in progress, or an anchor: never moved
  reason: string;
  shrunk?: boolean;
  /** The block this one sits inside (a lesson, a free period or a task inside School). */
  parentId?: string;
  /** A block that holds lessons: it is drawn behind them and is not busy time itself. */
  container?: boolean;
}

export interface Context {
  anchors?: Anchor[];
  goals?: Goal[];
  /** Blocks already done or in progress. They are kept as they are. */
  locked?: Block[];
  /** Extra minutes a source ran over on a day, keyed `sourceId@day`. */
  extensions?: Record<string, number>;
  /** Anchor occurrences that did not happen, keyed `anchorId@day`. */
  cancelled?: string[];
  /** Minutes spent on each goal so far this week. */
  spent?: Record<string, number>;
  /** The plan before this change, to tell what moved. */
  previous?: Block[];
  /** Why the plan is being rebuilt, in plain words ("maths ran 30 minutes over"). */
  cause?: string;
  /** Task ids carried over from an earlier day. */
  rolled?: string[];
  /** Minutes still owed for a task carried over, replacing its estimate. */
  remaining?: Record<string, number>;
}

export interface Deferral {
  taskId: string;
  minutes: number;
  why: 'full' | 'spread';
  reason: string;
}

export interface DayPlan {
  day: number;
  blocks: Block[];
  deferred: Deferral[];
  /** Plain-words remarks the screen may show once, such as "Sleep stays put". */
  notes: string[];
}
