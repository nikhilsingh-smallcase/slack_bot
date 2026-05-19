import { describe, it, expect } from 'vitest';
import { parsePayload, AnswerPayloadSchema, ErrorPayloadSchema } from '../src/backend/schema.js';

describe('schema.parsePayload', () => {
  it('parses a full success payload', () => {
    const raw = {
      status: 'ok',
      answer_text: 'DAU last week was 12,345.',
      summary: 'Up 8%.',
      assumptions: ['platform=web'],
      confidence: 'high',
      data_source: 'mixpanel',
      mixpanel_url: 'https://mixpanel.com/x',
      query_id: 'q_1',
      took_ms: 4210,
    };
    const out = parsePayload(raw);
    expect(out.kind).toBe('ok');
    if (out.kind === 'ok') {
      expect(out.payload.confidence).toBe('high');
      expect(out.payload.mixpanel_url).toBe('https://mixpanel.com/x');
    }
  });

  it('parses a minimal success payload (no optional fields, no query_id)', () => {
    const out = parsePayload({
      status: 'ok',
      answer_text: 'x',
      confidence: 'low',
      data_source: 'db',
      took_ms: 1,
    });
    expect(out.kind).toBe('ok');
    if (out.kind === 'ok') {
      expect(out.payload.query_id ?? null).toBeNull();
    }
  });

  it('parses an error payload', () => {
    const out = parsePayload({
      status: 'error',
      error_code: 'backend_timeout',
      error_message: 'timed out',
      query_id: 'q',
    });
    expect(out.kind).toBe('error');
  });

  it('coerces a loose error: status=error with answer_text instead of error_message', () => {
    const out = parsePayload({
      status: 'error',
      answer_text: 'Daily free model limit exhausted. Add credits to OpenRouter or try again tomorrow.',
      summary: 'Daily free model limit exhausted.',
      assumptions: null,
      confidence: 'low',
      data_source: 'db',
      took_ms: '2572ms',
    });
    expect(out.kind).toBe('error');
    if (out.kind === 'error') {
      expect(out.payload.error_code).toBe('backend_error');
      expect(out.payload.error_message).toContain('Daily free model limit');
    }
  });

  it('coerces a loose error: status=error with summary only', () => {
    const out = parsePayload({ status: 'error', summary: 'something broke' });
    expect(out.kind).toBe('error');
    if (out.kind === 'error') {
      expect(out.payload.error_code).toBe('backend_error');
      expect(out.payload.error_message).toBe('something broke');
    }
  });

  it('loose error keeps explicit error_code/error_message when present', () => {
    const out = parsePayload({
      status: 'error',
      error_code: 'rate_limited',
      error_message: 'try again later',
      answer_text: 'should be ignored',
    });
    expect(out.kind).toBe('error');
    if (out.kind === 'error') {
      expect(out.payload.error_code).toBe('rate_limited');
      expect(out.payload.error_message).toBe('try again later');
    }
  });

  it('falls back to answer_text when only that field is present', () => {
    const out = parsePayload({ answer_text: 'partial answer' });
    expect(out.kind).toBe('fallback');
    if (out.kind === 'fallback') expect(out.answer_text).toBe('partial answer');
  });

  it('returns parse_error when payload is unrecognizable', () => {
    const out = parsePayload({ foo: 'bar' });
    expect(out.kind).toBe('parse_error');
  });

  it('rejects invalid confidence', () => {
    const r = AnswerPayloadSchema.safeParse({
      status: 'ok',
      answer_text: 'x',
      confidence: 'super',
      data_source: 'db',
      query_id: 'q',
      took_ms: 1,
    });
    expect(r.success).toBe(false);
  });

  it('rejects invalid mixpanel_url', () => {
    const r = AnswerPayloadSchema.safeParse({
      status: 'ok',
      answer_text: 'x',
      confidence: 'high',
      data_source: 'mixpanel',
      mixpanel_url: 'not-a-url',
      query_id: 'q',
      took_ms: 1,
    });
    expect(r.success).toBe(false);
  });

  it('requires error_code on error payload', () => {
    const r = ErrorPayloadSchema.safeParse({ status: 'error', error_message: 'x' });
    expect(r.success).toBe(false);
  });

  it('parses payload with markdown field', () => {
    const md = '| a | b |\n|---|---|\n| 1 | 2 |';
    const out = parsePayload({
      status: 'ok',
      answer_text: 'x',
      confidence: 'high',
      data_source: 'db',
      markdown: md,
      took_ms: 1,
    });
    expect(out.kind).toBe('ok');
    if (out.kind === 'ok') {
      expect(out.payload.markdown).toBe(md);
    }
  });

  it('rejects markdown over 12000 chars', () => {
    const r = AnswerPayloadSchema.safeParse({
      status: 'ok',
      answer_text: 'x',
      confidence: 'high',
      data_source: 'db',
      markdown: 'x'.repeat(12001),
      took_ms: 1,
    });
    expect(r.success).toBe(false);
  });
});
