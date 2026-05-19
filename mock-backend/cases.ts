// Case registry for the mock analytics backend.
//
// Each case returns a complete HTTP response specification that the dispatcher
// in server.ts will serialize. The cases are designed so the bot's parsePayload
// (see src/backend/schema.ts) resolves each one into a predictable branch
// (ok | error | fallback | parse_error), exercising every render path.

export interface MockResponse {
  status: number;
  headers?: Record<string, string>;
  // `body` is serialized as JSON unless it is a string, in which case the raw
  // string is written verbatim. This lets cases produce intentionally malformed
  // bodies (empty, HTML, etc.) that exercise the parse_error path.
  body: unknown;
  delayMs?: number;
}

export interface CaseEntry {
  name: string;
  description: string;
  randomEligible: boolean;
  build: () => MockResponse;
}

// Random-ish 6-char query id with `q_` prefix to mimic the real backend.
function qid(): string {
  const alphabet = '0123456789abcdef';
  let s = 'q_';
  for (let i = 0; i < 6; i++) {
    s += alphabet[Math.floor(Math.random() * alphabet.length)];
  }
  return s;
}

function took(): number {
  // 400 to 8000 ms — typical analytics query duration.
  return 400 + Math.floor(Math.random() * 7600);
}

const FULL_ASSUMPTIONS = [
  'Last week = Mon 2026-05-12 to Sun 2026-05-18',
  'platform = web',
  'Excluded internal/test users',
  'Timezone = Asia/Kolkata',
];

const MANY_ASSUMPTIONS = [
  'Last week = Mon 2026-05-12 to Sun 2026-05-18',
  'platform = web',
  'Excluded internal/test users',
  'Timezone = Asia/Kolkata',
  'Only counted unique users by mp_distinct_id',
  'Sessions defined as 30-min activity windows',
  'Bounced sessions (< 5s) included in DAU',
  'Bot traffic filtered via UA heuristics',
  'Soft-deleted accounts excluded',
  'Beta cohort treated as part of general population',
  'iOS + Android grouped under "mobile" where noted',
  'Currency normalized to USD at daily fx rate',
  'Refunded transactions removed before computing conversion',
  'Checkout funnel anchored on `checkout_started` event',
  'Stale events (> 24h late) included in last-week window',
];

const MIXPANEL_URL = 'https://mixpanel.com/project/123/view/abc';

function okFullBody(): Record<string, unknown> {
  return {
    status: 'ok',
    answer_text: 'DAU was 12,345 last week.',
    summary:
      'Daily active users averaged 12,345 across Mon 2026-05-12 to Sun 2026-05-18, up 4.1% week-over-week. Mobile drove most of the gain; web held flat. MAU stood at 487,201.',
    assumptions: FULL_ASSUMPTIONS,
    confidence: 'high',
    data_source: 'mixpanel',
    mixpanel_url: MIXPANEL_URL,
    query_id: qid(),
    took_ms: took(),
  };
}

function repeat(text: string, minLen: number): string {
  // Build a paragraph that comfortably exceeds the section-text soft limit
  // (2800 chars) so the renderer's split-path is triggered.
  let out = '';
  while (out.length < minLen) {
    out += `${text} `;
  }
  return out.trim();
}

const LONG_FRAGMENT =
  'DAU climbed steadily through the week — Monday opened at 11,820, Tuesday hit 12,104, Wednesday peaked at 12,890 driven by the homepage refresh, Thursday dipped to 12,302 after the partial outage, Friday recovered to 12,610, and the weekend tapered to 11,940 / 11,780 as expected.';

const MARKDOWN_TABLE = [
  '### Top 3 countries by DAU',
  '',
  '| Country | DAU   | %   |',
  '|---------|-------|-----|',
  '| IN      | 8,432 | 68% |',
  '| US      | 2,109 | 17% |',
  '| UK      | 1,231 | 10% |',
].join('\n');

const MARKDOWN_RICH = [
  '### Weekly highlights',
  '',
  '- **Signups** up 12% week-over-week',
  '- *Activation* held flat at 41%',
  '- Top funnel drop: `checkout_started → payment_initiated`',
  '',
  '```sql',
  'SELECT country, count(distinct user_id) AS dau',
  'FROM events',
  "WHERE event = 'app_open' AND ts >= now() - interval '7 day'",
  'GROUP BY country',
  'ORDER BY dau DESC',
  'LIMIT 3;',
  '```',
].join('\n');

function longMarkdown(): string {
  // GFM table padded to ~2900 chars to trip SECTION_TEXT_SOFT_LIMIT in splitForSlack.
  const header = '| Day | DAU | New users | Sessions | Notes |\n|-----|-----|-----------|----------|-------|\n';
  const row =
    '| 2026-05-12 | 12,104 | 482 | 18,221 | homepage refresh shipped Tuesday morning, lifted engagement materially |\n';
  let out = '### Daily breakdown\n\n' + header;
  while (out.length < 2900) out += row;
  return out;
}

export const CASES: CaseEntry[] = [
  {
    name: 'ok_full',
    description: 'Success with every field populated, high confidence, Mixpanel button.',
    randomEligible: true,
    build: () => ({ status: 200, body: okFullBody() }),
  },
  {
    name: 'ok_minimal',
    description: 'Success with only required fields — no summary, no assumptions, no Mixpanel button.',
    randomEligible: true,
    build: () => ({
      status: 200,
      body: {
        status: 'ok',
        answer_text: 'Checkout conversion was 3.8% last week.',
        confidence: 'high',
        data_source: 'mixpanel',
        query_id: qid(),
        took_ms: took(),
      },
    }),
  },
  {
    name: 'ok_no_summary',
    description: 'Success without summary section.',
    randomEligible: true,
    build: () => ({
      status: 200,
      body: { ...okFullBody(), summary: null },
    }),
  },
  {
    name: 'ok_no_assumptions',
    description: 'Success without assumptions context block.',
    randomEligible: true,
    build: () => ({
      status: 200,
      body: { ...okFullBody(), assumptions: [] },
    }),
  },
  {
    name: 'ok_no_mixpanel',
    description: 'Success without Mixpanel button (mixpanel_url omitted).',
    randomEligible: true,
    build: () => {
      const body = okFullBody();
      delete (body as Record<string, unknown>).mixpanel_url;
      return { status: 200, body };
    },
  },
  {
    name: 'ok_conf_medium',
    description: 'Success with medium confidence (yellow emoji footer).',
    randomEligible: true,
    build: () => ({
      status: 200,
      body: { ...okFullBody(), confidence: 'medium' },
    }),
  },
  {
    name: 'ok_conf_low',
    description: 'Success with low confidence (red emoji footer).',
    randomEligible: true,
    build: () => ({
      status: 200,
      body: { ...okFullBody(), confidence: 'low' },
    }),
  },
  {
    name: 'ok_source_db',
    description: 'Success with data_source = db (footer shows db).',
    randomEligible: true,
    build: () => ({
      status: 200,
      body: { ...okFullBody(), data_source: 'db' },
    }),
  },
  {
    name: 'ok_many_assumptions',
    description: 'Success with 15 assumptions in a single context block.',
    randomEligible: true,
    build: () => ({
      status: 200,
      body: { ...okFullBody(), assumptions: MANY_ASSUMPTIONS },
    }),
  },
  {
    name: 'ok_long_answer',
    description: 'Success with answer_text > 2800 chars to trigger split rendering.',
    randomEligible: true,
    build: () => ({
      status: 200,
      body: { ...okFullBody(), answer_text: repeat(LONG_FRAGMENT, 3000) },
    }),
  },
  {
    name: 'ok_long_summary',
    description: 'Success with summary > 2800 chars to trigger split rendering.',
    randomEligible: true,
    build: () => ({
      status: 200,
      body: { ...okFullBody(), summary: repeat(LONG_FRAGMENT, 3200) },
    }),
  },
  {
    name: 'ok_with_markdown',
    description: 'Success with a small GFM markdown table rendered via Slack markdown block.',
    randomEligible: true,
    build: () => ({
      status: 200,
      body: { ...okFullBody(), markdown: MARKDOWN_TABLE },
    }),
  },
  {
    name: 'ok_markdown_rich',
    description: 'Minimal success with rich markdown (heading, list, fenced code, inline emphasis).',
    randomEligible: true,
    build: () => ({
      status: 200,
      body: {
        status: 'ok',
        answer_text: 'Here is your weekly snapshot.',
        confidence: 'medium',
        data_source: 'mixpanel',
        markdown: MARKDOWN_RICH,
        query_id: qid(),
        took_ms: took(),
      },
    }),
  },
  {
    name: 'ok_markdown_long',
    description: 'Success with markdown ~2900 chars to trigger the new markdown split path.',
    randomEligible: true,
    build: () => ({
      status: 200,
      body: { ...okFullBody(), markdown: longMarkdown() },
    }),
  },
  {
    name: 'err_timeout',
    description: 'Error with backend_timeout code (server-side, not the client AbortController path).',
    randomEligible: true,
    build: () => ({
      status: 200,
      body: {
        status: 'error',
        error_code: 'backend_timeout',
        error_message: 'Upstream warehouse query exceeded 30s budget.',
        query_id: qid(),
      },
    }),
  },
  {
    name: 'err_ambiguous',
    description: 'Error indicating the question is ambiguous and needs refinement.',
    randomEligible: true,
    build: () => ({
      status: 200,
      body: {
        status: 'error',
        error_code: 'ambiguous_question',
        error_message:
          'Could not resolve "last week" against multiple plausible windows. Try specifying a date range.',
        query_id: qid(),
      },
    }),
  },
  {
    name: 'err_internal',
    description: 'Generic internal error envelope.',
    randomEligible: true,
    build: () => ({
      status: 200,
      body: {
        status: 'error',
        error_code: 'internal',
        error_message: 'Something went wrong on our end.',
        query_id: qid(),
      },
    }),
  },
  {
    name: 'err_no_query_id',
    description: 'Error envelope without a query_id (renderer should omit the query_id chip).',
    randomEligible: true,
    build: () => ({
      status: 200,
      body: {
        status: 'error',
        error_code: 'internal',
        error_message: 'No query_id was assigned because the request failed before planning.',
      },
    }),
  },
  {
    name: 'err_loose',
    description: 'Loose error: status=error but message lives in answer_text/summary, took_ms is a string. Bot coerces to ErrorPayload via LooseErrorShape.',
    randomEligible: true,
    build: () => ({
      status: 200,
      body: {
        status: 'error',
        answer_text: 'Daily free model limit exhausted. Add credits to OpenRouter or try again tomorrow.',
        summary: 'Daily free model limit exhausted. Add credits to OpenRouter or try again tomorrow.',
        assumptions: null,
        confidence: 'low',
        data_source: 'db',
        took_ms: '2572ms',
      },
    }),
  },
  {
    name: 'fallback',
    description: 'Payload with only answer_text — renders fallback blocks (headline + Refine).',
    randomEligible: true,
    build: () => ({
      status: 200,
      body: {
        answer_text: 'MAU was 487,201 last month.',
      },
    }),
  },
  {
    name: 'garbage',
    description: 'Totally unexpected JSON shape — triggers parse_error.',
    randomEligible: true,
    build: () => ({
      status: 200,
      body: { totally: 'unexpected', shape: 42 },
    }),
  },
  {
    name: 'bad_url',
    description:
      'mixpanel_url is not a valid URL → AnswerPayloadSchema fails → falls through to AnswerTextFallbackSchema (fallback branch).',
    randomEligible: true,
    build: () => ({
      status: 200,
      body: {
        status: 'ok',
        answer_text: 'DAU was 12,345 last week.',
        confidence: 'high',
        data_source: 'mixpanel',
        mixpanel_url: 'not-a-url',
        query_id: qid(),
        took_ms: took(),
      },
    }),
  },
  {
    name: 'empty',
    description: 'HTTP 200 with empty body — triggers client.ts empty-body parse_error branch.',
    randomEligible: true,
    // Raw empty string body (no JSON serialization).
    build: () => ({ status: 200, body: '' }),
  },
  {
    name: 'html',
    description: 'Non-JSON (HTML) body — triggers parse_error via res.json() failure.',
    randomEligible: true,
    build: () => ({
      status: 200,
      headers: { 'content-type': 'text/html; charset=utf-8' },
      body: '<html><body>oops</body></html>',
    }),
  },
  {
    name: 'http_500',
    description:
      'HTTP 500 with a valid ErrorPayload body — bot still reads body and resolves to error branch.',
    randomEligible: true,
    build: () => ({
      status: 500,
      body: {
        status: 'error',
        error_code: 'internal',
        error_message: 'Backend crashed while planning the query.',
        query_id: qid(),
      },
    }),
  },
  {
    name: 'slow_2s',
    description: 'ok_full shape, delayed 2s — exercises one intermediate stage edit.',
    randomEligible: true,
    build: () => ({ status: 200, body: okFullBody(), delayMs: 2000 }),
  },
  {
    name: 'slow_8s',
    description: 'ok_full shape, delayed 8s — exercises two intermediate stage edits.',
    randomEligible: false,
    build: () => ({ status: 200, body: okFullBody(), delayMs: 8000 }),
  },
  {
    name: 'very_slow',
    description:
      'ok_full shape, delayed 65s — exceeds default BACKEND_TIMEOUT_MS so the client synthesizes a backend_timeout error envelope.',
    randomEligible: false,
    build: () => ({ status: 200, body: okFullBody(), delayMs: 65000 }),
  },
];

export const CASE_INDEX: Map<string, CaseEntry> = new Map(CASES.map((c) => [c.name, c]));
export const RANDOM_POOL: CaseEntry[] = CASES.filter((c) => c.randomEligible);
