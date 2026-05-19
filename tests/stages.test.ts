import { describe, it, expect, vi } from 'vitest';
import {
  startStageScheduler,
  STAGE_MIN_MS,
  STAGE_MAX_MS,
  MAX_INTERMEDIATE_EDITS,
} from '../src/renderer/stages.js';

interface FakeTimer {
  id: number;
  fn: () => void;
  ms: number;
  cancelled: boolean;
}

function fakeTimers() {
  let next = 1;
  const timers = new Map<number, FakeTimer>();
  const set = (fn: () => void, ms: number): number => {
    const id = next++;
    timers.set(id, { id, fn, ms, cancelled: false });
    return id;
  };
  const clear = (handle: unknown): void => {
    const id = handle as number;
    const t = timers.get(id);
    if (t) t.cancelled = true;
  };
  const tickAll = (): void => {
    let progressed = true;
    while (progressed) {
      progressed = false;
      for (const t of [...timers.values()]) {
        if (!t.cancelled) {
          timers.delete(t.id);
          t.fn();
          progressed = true;
          break;
        }
      }
    }
  };
  return { set, clear, timers, tickAll };
}

describe('stages.startStageScheduler', () => {
  it('emits at most MAX_INTERMEDIATE_EDITS edits', () => {
    const ft = fakeTimers();
    const edits: string[] = [];
    startStageScheduler({
      onEdit: (t) => {
        edits.push(t);
      },
      rng: () => 0.5,
      setTimer: ft.set,
      clearTimer: ft.clear,
    });
    ft.tickAll();
    expect(edits.length).toBeLessThanOrEqual(MAX_INTERMEDIATE_EDITS);
    expect(edits.length).toBe(MAX_INTERMEDIATE_EDITS);
  });

  it('cancel() halts further edits', () => {
    const ft = fakeTimers();
    const edits: string[] = [];
    const sched = startStageScheduler({
      onEdit: (t) => {
        edits.push(t);
      },
      rng: () => 0.5,
      setTimer: ft.set,
      clearTimer: ft.clear,
    });
    sched.cancel();
    ft.tickAll();
    expect(edits).toHaveLength(0);
  });

  it('respects jitter range [STAGE_MIN_MS, STAGE_MAX_MS]', () => {
    const setSpy = vi.fn((fn: () => void, ms: number) => {
      void fn;
      return ms;
    });
    startStageScheduler({
      onEdit: () => {},
      rng: () => 0.7,
      setTimer: setSpy,
      clearTimer: () => {},
    });
    expect(setSpy).toHaveBeenCalledOnce();
    const delay = setSpy.mock.calls[0]?.[1] ?? 0;
    expect(delay).toBeGreaterThanOrEqual(STAGE_MIN_MS);
    expect(delay).toBeLessThanOrEqual(STAGE_MAX_MS);
  });

  it('uses messages from the starter pool', () => {
    const ft = fakeTimers();
    const edits: string[] = [];
    startStageScheduler({
      pool: ['A', 'B', 'C'],
      maxEdits: 2,
      onEdit: (t) => {
        edits.push(t);
      },
      rng: () => 0.1,
      setTimer: ft.set,
      clearTimer: ft.clear,
    });
    ft.tickAll();
    edits.forEach((e) => expect(['A', 'B', 'C']).toContain(e));
  });
});
