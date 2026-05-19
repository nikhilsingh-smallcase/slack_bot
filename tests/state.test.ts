import { describe, it, expect } from 'vitest';
import { ThreadStore } from '../src/state/threads.js';

describe('ThreadStore', () => {
  it('appendTurn stores and updates last_question/last_query_id', () => {
    const s = new ThreadStore();
    s.appendTurn('k', { q: 'q1', a: 'a1', query_id: 'q_1', ts: 1 });
    const st = s.get('k');
    expect(st?.turns).toHaveLength(1);
    expect(st?.last_question).toBe('q1');
    expect(st?.last_query_id).toBe('q_1');
  });

  it('caps turns at 5 and drops oldest', () => {
    const s = new ThreadStore({ maxTurns: 5 });
    for (let i = 0; i < 7; i++) {
      s.appendTurn('k', { q: `q${i}`, a: `a${i}`, query_id: `id${i}`, ts: i });
    }
    const st = s.get('k');
    expect(st?.turns).toHaveLength(5);
    expect(st?.turns[0]?.q).toBe('q2');
    expect(st?.turns[4]?.q).toBe('q6');
  });

  it('expires entries past TTL on read (lazy eviction)', () => {
    const s = new ThreadStore({ ttlMs: 1000 });
    s.appendTurn('k', { q: 'q', a: 'a', query_id: 'id', ts: 0 }, 0);
    expect(s.get('k', 500)).toBeDefined();
    expect(s.get('k', 2000)).toBeUndefined();
    expect(s.size()).toBe(0);
  });

  it('sweep removes expired entries', () => {
    const s = new ThreadStore({ ttlMs: 1000 });
    s.appendTurn('a', { q: 'q', a: 'a', query_id: 'id', ts: 0 }, 0);
    s.appendTurn('b', { q: 'q', a: 'a', query_id: 'id', ts: 0 }, 500);
    const evicted = s.sweep(2000);
    expect(evicted).toBe(2);
    expect(s.size()).toBe(0);
  });

  it('setLastQuestion creates entry when none exists', () => {
    const s = new ThreadStore();
    s.setLastQuestion('k', 'q', 'id');
    const st = s.get('k');
    expect(st?.last_question).toBe('q');
    expect(st?.turns).toHaveLength(0);
  });
});
