// Native-http mock analytics backend. Zero deps. Run via `npm run mock`.
//
// Why native http: keeps the mock self-contained and inheritance-free from the
// bot's runtime so it can never accidentally affect the real `dist/` output.

import http from 'node:http';
import { URL } from 'node:url';
import { CASES, CASE_INDEX, RANDOM_POOL, type CaseEntry, type MockResponse } from './cases.js';

const PORT = Number.parseInt(process.env.MOCK_PORT ?? '4000', 10);

function pickCase(url: URL, headers: http.IncomingHttpHeaders): CaseEntry {
  const fromQuery = url.searchParams.get('case');
  if (fromQuery && CASE_INDEX.has(fromQuery)) return CASE_INDEX.get(fromQuery) as CaseEntry;

  const headerVal = headers['x-mock-case'];
  const fromHeader = Array.isArray(headerVal) ? headerVal[0] : headerVal;
  if (fromHeader && CASE_INDEX.has(fromHeader)) return CASE_INDEX.get(fromHeader) as CaseEntry;

  const idx = Math.floor(Math.random() * RANDOM_POOL.length);
  // RANDOM_POOL is non-empty so this assertion is safe.
  return RANDOM_POOL[idx] as CaseEntry;
}

function resolveDelay(url: URL, response: MockResponse): number {
  const q = url.searchParams.get('delay');
  if (q !== null) {
    const n = Number.parseInt(q, 10);
    if (Number.isFinite(n) && n >= 0) return n;
  }
  return response.delayMs ?? 0;
}

function serializeBody(body: unknown, headers: Record<string, string>): { buf: Buffer; type: string } {
  if (typeof body === 'string') {
    const type = headers['content-type'] ?? 'text/plain; charset=utf-8';
    return { buf: Buffer.from(body, 'utf8'), type };
  }
  const type = headers['content-type'] ?? 'application/json; charset=utf-8';
  return { buf: Buffer.from(JSON.stringify(body), 'utf8'), type };
}

function readRequestBody(req: http.IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function logLine(fields: Record<string, unknown>): void {
  process.stdout.write(`${JSON.stringify({ ts: new Date().toISOString(), ...fields })}\n`);
}

function helpText(): string {
  const lines: string[] = [
    'mock analytics backend',
    '',
    'usage:',
    '  POST any-path                          -> random case (excludes slow_8s, very_slow)',
    '  POST any-path?case=<name>              -> pin a specific case',
    '  POST any-path with header X-Mock-Case  -> pin a specific case',
    '  POST any-path?delay=NNNN               -> override delay in ms',
    '',
    'point the bot at the mock by setting:',
    '  BACKEND_URL=http://localhost:4000/query',
    '  (or, to pin a case)',
    '  BACKEND_URL=http://localhost:4000/query?case=ok_full',
    '',
    'introspection:',
    '  GET /cases   -> JSON case list',
    '  GET /        -> this help',
    '',
    'cases:',
  ];
  for (const c of CASES) {
    lines.push(`  ${c.name.padEnd(22)} ${c.randomEligible ? '   ' : '[X]'} ${c.description}`);
  }
  lines.push('');
  lines.push('  [X] = excluded from random pool');
  lines.push('');
  return lines.join('\n');
}

const server = http.createServer((req, res) => {
  const startedAt = Date.now();
  const method = req.method ?? 'GET';
  const rawUrl = req.url ?? '/';
  const url = new URL(rawUrl, `http://${req.headers.host ?? 'localhost'}`);

  if (method === 'GET' && url.pathname === '/cases') {
    const body = JSON.stringify(
      CASES.map((c) => ({
        name: c.name,
        description: c.description,
        random_eligible: c.randomEligible,
      })),
    );
    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
    res.end(body);
    logLine({ method, url: rawUrl, case: null, delay_ms: 0, status: 200, body_bytes: body.length });
    return;
  }

  if (method === 'GET' && url.pathname === '/') {
    const body = helpText();
    res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' });
    res.end(body);
    logLine({ method, url: rawUrl, case: null, delay_ms: 0, status: 200, body_bytes: body.length });
    return;
  }

  if (method === 'GET') {
    const body = JSON.stringify({ ok: false, error: 'not_found' });
    res.writeHead(404, { 'content-type': 'application/json; charset=utf-8' });
    res.end(body);
    logLine({ method, url: rawUrl, case: null, delay_ms: 0, status: 404, body_bytes: body.length });
    return;
  }

  if (method !== 'POST') {
    const body = JSON.stringify({ ok: false, error: 'method_not_allowed' });
    res.writeHead(405, { 'content-type': 'application/json; charset=utf-8' });
    res.end(body);
    logLine({ method, url: rawUrl, case: null, delay_ms: 0, status: 405, body_bytes: body.length });
    return;
  }

  // POST — drain body (best effort; the contents are not inspected for case selection).
  readRequestBody(req)
    .then(() => {
      const chosen = pickCase(url, req.headers);
      const response = chosen.build();
      const delayMs = resolveDelay(url, response);
      const headers: Record<string, string> = { ...(response.headers ?? {}) };
      const { buf, type } = serializeBody(response.body, headers);
      headers['content-type'] = type;
      headers['x-mock-case'] = chosen.name;

      const send = (): void => {
        res.writeHead(response.status, headers);
        res.end(buf);
        logLine({
          method,
          url: rawUrl,
          case: chosen.name,
          delay_ms: delayMs,
          status: response.status,
          body_bytes: buf.length,
          elapsed_ms: Date.now() - startedAt,
        });
      };

      if (delayMs > 0) {
        const timer = setTimeout(send, delayMs);
        // If the client disconnects (e.g., bot's AbortController fires), cancel pending send.
        req.on('close', () => {
          if (!res.writableEnded) clearTimeout(timer);
        });
      } else {
        send();
      }
    })
    .catch((err: unknown) => {
      const msg = err instanceof Error ? err.message : 'unknown';
      const body = JSON.stringify({ ok: false, error: 'request_read_failed', detail: msg });
      res.writeHead(400, { 'content-type': 'application/json; charset=utf-8' });
      res.end(body);
      logLine({ method, url: rawUrl, case: null, delay_ms: 0, status: 400, body_bytes: body.length });
    });
});

server.listen(PORT, () => {
  const banner = [
    '',
    '  mock analytics backend',
    `  listening on http://localhost:${PORT}`,
    `  ${CASES.length} cases (${RANDOM_POOL.length} random-eligible)`,
    `  GET  /         help`,
    `  GET  /cases    case list (JSON)`,
    `  POST *         dispatch (case via ?case= or X-Mock-Case)`,
    '',
  ].join('\n');
  process.stdout.write(`${banner}\n`);
});
