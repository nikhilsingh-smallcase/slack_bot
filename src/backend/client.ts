import type { QueryRequest } from './types.js';
import { parsePayload, type ParsedPayload } from './schema.js';
import { log } from '../util/logger.js';

export interface PostQueryOptions {
  backendUrl: string;
  timeoutMs: number;
}

export interface PostQueryResult {
  parsed: ParsedPayload;
  raw: unknown;
  http_status: number;
  took_ms: number;
}

export async function postQuery(req: QueryRequest, opts: PostQueryOptions): Promise<PostQueryResult> {
  const start = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs);

  try {
    const res = await fetch(opts.backendUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(req),
      signal: controller.signal,
    });

    const took_ms = Date.now() - start;
    let raw: unknown = null;
    try {
      raw = await res.json();
    } catch {
      raw = null;
    }

    log('backend.response', {
      http_status: res.status,
      took_ms,
      user_id: req.user_id,
      thread_id: req.thread_id,
    });

    if (raw === null) {
      return {
        parsed: { kind: 'parse_error', reason: 'empty or non-JSON response' },
        raw,
        http_status: res.status,
        took_ms,
      };
    }

    const parsed = parsePayload(raw);
    if (parsed.kind === 'parse_error') {
      log('backend.parse_error', { raw, http_status: res.status, reason: parsed.reason }, 'warn');
    }
    return { parsed, raw, http_status: res.status, took_ms };
  } catch (err) {
    const took_ms = Date.now() - start;
    const isAbort = err instanceof Error && err.name === 'AbortError';
    const error_code = isAbort ? 'backend_timeout' : 'network_error';
    const error_message = isAbort
      ? `Backend timed out after ${opts.timeoutMs}ms.`
      : err instanceof Error
        ? err.message
        : 'Unknown network error.';
    log('backend.error', { error_code, error_message, took_ms }, 'error');
    return {
      parsed: { kind: 'error', payload: { status: 'error', error_code, error_message } },
      raw: null,
      http_status: 0,
      took_ms,
    };
  } finally {
    clearTimeout(timer);
  }
}
