import { z } from 'zod';

export const AnswerPayloadSchema = z.object({
  status: z.literal('ok'),
  answer_text: z.string(),
  summary: z.string().optional().nullable(),
  assumptions: z.array(z.string()).optional().nullable(),
  confidence: z.enum(['high', 'medium', 'low']),
  data_source: z.enum(['mixpanel', 'db']),
  mixpanel_url: z.string().url().optional().nullable(),
  markdown: z.string().max(12000).optional().nullable(),
  query_id: z.string().optional().nullable(),
  took_ms: z.number().nonnegative(),
});

export const ErrorPayloadSchema = z.object({
  status: z.literal('error'),
  error_code: z.string(),
  error_message: z.string(),
  query_id: z.string().optional().nullable(),
});

export const AnswerTextFallbackSchema = z.object({
  answer_text: z.string(),
});

// Tolerant: backends that emit `status:'error'` but leak success-side fields
// (answer_text/summary) instead of error_code/error_message. We treat the first
// non-empty message-bearing field as the error_message.
const LooseErrorShape = z.object({
  status: z.literal('error'),
  error_code: z.string().optional().nullable(),
  error_message: z.string().optional().nullable(),
  answer_text: z.string().optional().nullable(),
  summary: z.string().optional().nullable(),
  query_id: z.string().optional().nullable(),
});

export type AnswerPayload = z.infer<typeof AnswerPayloadSchema>;
export type ErrorPayload = z.infer<typeof ErrorPayloadSchema>;
export type AnswerTextFallback = z.infer<typeof AnswerTextFallbackSchema>;

export type ParsedPayload =
  | { kind: 'ok'; payload: AnswerPayload }
  | { kind: 'error'; payload: ErrorPayload }
  | { kind: 'fallback'; answer_text: string }
  | { kind: 'parse_error'; reason: string };

function tryLooseError(raw: unknown): ErrorPayload | null {
  const r = LooseErrorShape.safeParse(raw);
  if (!r.success) return null;
  const message =
    r.data.error_message ||
    r.data.answer_text ||
    r.data.summary ||
    'Backend returned an error.';
  return {
    status: 'error',
    error_code: r.data.error_code || 'backend_error',
    error_message: message,
    query_id: r.data.query_id ?? null,
  };
}

export function parsePayload(raw: unknown): ParsedPayload {
  const okTry = AnswerPayloadSchema.safeParse(raw);
  if (okTry.success) return { kind: 'ok', payload: okTry.data };

  const errTry = ErrorPayloadSchema.safeParse(raw);
  if (errTry.success) return { kind: 'error', payload: errTry.data };

  const loose = tryLooseError(raw);
  if (loose) return { kind: 'error', payload: loose };

  const fbTry = AnswerTextFallbackSchema.safeParse(raw);
  if (fbTry.success) return { kind: 'fallback', answer_text: fbTry.data.answer_text };

  return { kind: 'parse_error', reason: okTry.error.issues.map((i) => i.message).join('; ') };
}
