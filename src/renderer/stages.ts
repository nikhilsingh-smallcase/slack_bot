export const STARTER_POOL: readonly string[] = [
  '🕵️ Sniffing around the data…',
  '🪄 Conjuring numbers…',
  '📡 Pinging Mixpanel politely…',
  '☕ Pouring the answer…',
  '🤓 Double-checking the math…',
  '🔍 Peeking under the SELECT *…',
  '🧮 Counting on my fingers…',
  '🪛 Tightening the JOINs…',
  '🐢 Query is taking the scenic route…',
  '🧠 Convincing the database to talk…',
  '🗂️ Rummaging through the tables…',
  '🎯 Aiming at the right cohort…',
  '🛠️ Whittling the WHERE clause…',
  '🦉 Consulting the analytics owl…',
  '🧪 Running the numbers twice…',
  '🚀 Warming up the query engine…',
  '🪤 Catching the right rows…',
  '🧹 Sweeping rounding errors aside…',
  '🔮 Peering into the dataset…',
  '🎩 Pulling numbers out of the hat…',
  '🥁 Drumroll for your answer…',
  '🧶 Untangling the data threads…',
  '🍳 Cooking up the result…',
  '⛏️ Mining the events table…',
  '🪜 Climbing the funnel…',
  '🧭 Navigating the schema…',
  '🦊 Outfoxing the outliers…',
  '🤝 Negotiating with the query planner…',
  '📚 Skimming the data dictionary…',
  '🛸 Beaming in from Mixpanel…',
];

export const STAGE_MIN_MS = 3000;
export const STAGE_MAX_MS = 6000;
export const MAX_INTERMEDIATE_EDITS = 2;

export interface StageSchedulerOptions {
  pool?: readonly string[];
  minMs?: number;
  maxMs?: number;
  maxEdits?: number;
  onEdit: (text: string) => Promise<void> | void;
  rng?: () => number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
}

export interface StageScheduler {
  cancel: () => void;
}

function shuffle<T>(arr: readonly T[], rng: () => number): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = a[i] as T;
    a[i] = a[j] as T;
    a[j] = tmp;
  }
  return a;
}

export function startStageScheduler(opts: StageSchedulerOptions): StageScheduler {
  const pool = opts.pool ?? STARTER_POOL;
  const minMs = opts.minMs ?? STAGE_MIN_MS;
  const maxMs = opts.maxMs ?? STAGE_MAX_MS;
  const maxEdits = opts.maxEdits ?? MAX_INTERMEDIATE_EDITS;
  const rng = opts.rng ?? Math.random;
  const setTimerFn =
    opts.setTimer ?? ((fn, ms) => setTimeout(fn, ms) as unknown);
  const clearTimerFn = opts.clearTimer ?? ((h) => clearTimeout(h as ReturnType<typeof setTimeout>));

  const order = shuffle(pool, rng).slice(0, maxEdits);
  let cancelled = false;
  let handle: unknown = null;

  const runAt = (idx: number): void => {
    if (cancelled || idx >= order.length) return;
    const span = Math.max(0, maxMs - minMs);
    const delay = minMs + Math.floor(rng() * (span + 1));
    handle = setTimerFn(() => {
      if (cancelled) return;
      const text = order[idx] as string;
      Promise.resolve(opts.onEdit(text)).catch(() => {
        // Edit failures are non-fatal; the scheduler keeps going so the final edit can still land.
      });
      runAt(idx + 1);
    }, delay);
  };

  runAt(0);

  return {
    cancel: (): void => {
      cancelled = true;
      if (handle != null) clearTimerFn(handle);
    },
  };
}
