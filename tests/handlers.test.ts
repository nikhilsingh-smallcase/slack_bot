import { describe, it, expect, vi, beforeEach } from 'vitest';
import { executeQuery } from '../src/handlers/execute_query.js';
import { threads } from '../src/state/threads.js';
import type { Config } from '../src/config.js';

const baseConfig: Config = {
  SLACK_BOT_TOKEN: 'xoxb-test',
  SLACK_APP_TOKEN: 'xapp-test',
  SLACK_SIGNING_SECRET: 'sec',
  BACKEND_URL: 'http://backend.test/query',
  BACKEND_TIMEOUT_MS: 60000,
  HEALTH_PORT: 0,
  NODE_ENV: 'test',
  LOG_LEVEL: 'error',
};

type SlackArg = Record<string, unknown>;

function makeClient() {
  return {
    chat: {
      postMessage: vi.fn(async (_arg: SlackArg) => ({ ts: '1700000000.000100' })),
      update: vi.fn(async (_arg: SlackArg) => ({ ok: true })),
    },
  };
}

const okPayload = {
  status: 'ok',
  answer_text: 'DAU = 12345',
  summary: 'Up 8%',
  assumptions: ['platform=web'],
  confidence: 'high',
  data_source: 'mixpanel',
  mixpanel_url: 'https://mixpanel.com/x',
  query_id: 'q_1',
  took_ms: 100,
};

beforeEach(() => {
  for (const k of ['T1|C1|111.111', 'T1|C1|222.222', 'T1|C1|333.333']) {
    // ensure clean state between tests
    threads.sweep(Number.MAX_SAFE_INTEGER);
    void k;
  }
});

describe('executeQuery', () => {
  it('happy path: posts placeholder, calls backend, edits with rendered blocks, appends turn', async () => {
    const client = makeClient();
    const fetchMock = vi.fn(
      async () =>
        new Response(JSON.stringify(okPayload), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
    );
    vi.stubGlobal('fetch', fetchMock);

    await executeQuery(
      { client: client as never, config: baseConfig },
      {
        question: 'how many DAU last week',
        user_id: 'U1',
        team_id: 'T1',
        channel_id: 'C1',
        thread_ts: '111.111',
        thread_key: 'T1|C1|111.111',
      },
    );

    expect(client.chat.postMessage).toHaveBeenCalledOnce();
    expect(client.chat.postMessage.mock.calls[0]?.[0]).toMatchObject({
      channel: 'C1',
      thread_ts: '111.111',
      text: '🤔 Thinking…',
    });

    expect(client.chat.update).toHaveBeenCalledOnce();
    const updateArg = client.chat.update.mock.calls[0]?.[0];
    const blocks = (updateArg?.blocks ?? []) as unknown[];
    expect(Array.isArray(blocks)).toBe(true);
    expect(blocks.length).toBe(5);

    const state = threads.get('T1|C1|111.111');
    expect(state?.turns).toHaveLength(1);
    expect(state?.turns[0]?.query_id).toBe('q_1');

    vi.unstubAllGlobals();
  });

  it('error path: renders error blocks with Retry button and stores last_question', async () => {
    const client = makeClient();
    const fetchMock = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            status: 'error',
            error_code: 'backend_timeout',
            error_message: 'timed out',
            query_id: 'q_err',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
    );
    vi.stubGlobal('fetch', fetchMock);

    await executeQuery(
      { client: client as never, config: baseConfig },
      {
        question: 'q for error',
        user_id: 'U1',
        team_id: 'T1',
        channel_id: 'C1',
        thread_ts: '222.222',
        thread_key: 'T1|C1|222.222',
      },
    );

    const updateArg = client.chat.update.mock.calls[0]?.[0];
    const blocks = (updateArg?.blocks ?? []) as { type: string; elements?: { action_id?: string }[] }[];
    const actions = blocks[blocks.length - 1];
    expect(actions?.elements?.[0]?.action_id).toBe('retry_query');

    const state = threads.get('T1|C1|222.222');
    expect(state?.last_question).toBe('q for error');

    vi.unstubAllGlobals();
  });

  it('fallback path: parse_error -> render error template with parse_error code', async () => {
    const client = makeClient();
    const fetchMock = vi.fn(
      async () =>
        new Response(JSON.stringify({ totally: 'unexpected' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
    );
    vi.stubGlobal('fetch', fetchMock);

    await executeQuery(
      { client: client as never, config: baseConfig },
      {
        question: 'q for parse error',
        user_id: 'U1',
        team_id: 'T1',
        channel_id: 'C1',
        thread_ts: '333.333',
        thread_key: 'T1|C1|333.333',
      },
    );

    const updateArg = client.chat.update.mock.calls[0]?.[0];
    const blocks = (updateArg?.blocks ?? []) as { elements?: { text?: string }[] }[];
    // The context block (index 1) should contain `parse_error`.
    const ctxText = blocks[1]?.elements?.[0]?.text ?? '';
    expect(ctxText).toContain('parse_error');

    vi.unstubAllGlobals();
  });

  it('fallback path: answer_text-only payload renders fallback blocks', async () => {
    const client = makeClient();
    const fetchMock = vi.fn(
      async () =>
        new Response(JSON.stringify({ answer_text: 'just text' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
    );
    vi.stubGlobal('fetch', fetchMock);

    await executeQuery(
      { client: client as never, config: baseConfig },
      {
        question: 'q for fallback',
        user_id: 'U1',
        team_id: 'T1',
        channel_id: 'C1',
        thread_ts: '444.444',
        thread_key: 'T1|C1|444.444',
      },
    );

    const updateArg = client.chat.update.mock.calls[0]?.[0];
    expect(updateArg?.text).toBe('just text');
    expect((updateArg?.blocks as unknown[]) ?? []).toHaveLength(2);

    vi.unstubAllGlobals();
  });
});
