export interface Turn {
  q: string;
  a: string;
  query_id: string;
  ts: number;
}

export interface ThreadState {
  turns: Turn[];
  last_question: string;
  last_query_id: string;
  updated_at: number;
}

const MAX_TURNS = 5;
const TTL_MS = 60 * 60 * 1000; // 1h
const SWEEP_INTERVAL_MS = 5 * 60 * 1000; // 5min

export class ThreadStore {
  private readonly map = new Map<string, ThreadState>();
  private sweepTimer: ReturnType<typeof setInterval> | null = null;
  private readonly ttlMs: number;
  private readonly maxTurns: number;

  constructor(opts: { ttlMs?: number; maxTurns?: number } = {}) {
    this.ttlMs = opts.ttlMs ?? TTL_MS;
    this.maxTurns = opts.maxTurns ?? MAX_TURNS;
  }

  startSweep(intervalMs: number = SWEEP_INTERVAL_MS): void {
    if (this.sweepTimer) return;
    this.sweepTimer = setInterval(() => this.sweep(), intervalMs);
    // Don't block process exit on the sweep timer.
    if (typeof this.sweepTimer.unref === 'function') this.sweepTimer.unref();
  }

  stopSweep(): void {
    if (this.sweepTimer) {
      clearInterval(this.sweepTimer);
      this.sweepTimer = null;
    }
  }

  get(key: string, now: number = Date.now()): ThreadState | undefined {
    const s = this.map.get(key);
    if (!s) return undefined;
    if (now - s.updated_at > this.ttlMs) {
      this.map.delete(key);
      return undefined;
    }
    return s;
  }

  appendTurn(key: string, turn: Turn, now: number = Date.now()): ThreadState {
    const existing = this.get(key, now);
    const turns = existing ? [...existing.turns, turn] : [turn];
    const trimmed = turns.length > this.maxTurns ? turns.slice(turns.length - this.maxTurns) : turns;
    const next: ThreadState = {
      turns: trimmed,
      last_question: turn.q,
      last_query_id: turn.query_id,
      updated_at: now,
    };
    this.map.set(key, next);
    return next;
  }

  setLastQuestion(key: string, q: string, query_id: string, now: number = Date.now()): void {
    const existing = this.get(key, now);
    if (existing) {
      existing.last_question = q;
      existing.last_query_id = query_id;
      existing.updated_at = now;
      this.map.set(key, existing);
      return;
    }
    this.map.set(key, {
      turns: [],
      last_question: q,
      last_query_id: query_id,
      updated_at: now,
    });
  }

  sweep(now: number = Date.now()): number {
    let evicted = 0;
    for (const [k, v] of this.map.entries()) {
      if (now - v.updated_at > this.ttlMs) {
        this.map.delete(k);
        evicted++;
      }
    }
    return evicted;
  }

  size(): number {
    return this.map.size;
  }
}

export const threads = new ThreadStore();
