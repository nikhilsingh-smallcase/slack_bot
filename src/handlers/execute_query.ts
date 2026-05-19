import type { WebClient } from '@slack/web-api';
import type { Config } from '../config.js';
import { postQuery } from '../backend/client.js';
import { renderAnswer, renderFallbackAnswerText } from '../renderer/blocks.js';
import { renderError } from '../renderer/error.js';
import { startStageScheduler } from '../renderer/stages.js';
import { threads } from '../state/threads.js';
import { log } from '../util/logger.js';
import type { QueryHistoryItem } from '../backend/types.js';

export interface ExecuteQueryDeps {
  client: WebClient;
  config: Config;
}

export interface ExecuteQueryArgs {
  question: string;
  user_id: string;
  team_id: string;
  channel_id: string;
  thread_ts: string; // thread root for the bot's placeholder + final message
  thread_key: string;
}

export async function executeQuery(deps: ExecuteQueryDeps, args: ExecuteQueryArgs): Promise<void> {
  const { client, config } = deps;
  const { question, user_id, channel_id, thread_ts, thread_key } = args;

  log('query.start', { user_id, thread_key, question_len: question.length });

  // 1. Post placeholder.
  const placeholder = await client.chat.postMessage({
    channel: channel_id,
    thread_ts,
    text: '🤔 Thinking…',
  });

  const placeholderTs = placeholder.ts;
  if (!placeholderTs) {
    log('query.placeholder_failed', { user_id, thread_key }, 'error');
    return;
  }

  // 2. Start jittered stage scheduler.
  const scheduler = startStageScheduler({
    onEdit: async (text) => {
      try {
        await client.chat.update({ channel: channel_id, ts: placeholderTs, text });
      } catch (err) {
        log('stage.edit_failed', { err: errMsg(err), thread_key }, 'warn');
      }
    },
  });

  // 3. Load history.
  const existing = threads.get(thread_key);
  const history: QueryHistoryItem[] = existing
    ? existing.turns.map((t) => ({ q: t.q, a: t.a }))
    : [];

  // 4. Call backend.
  const result = await postQuery(
    { question, user_id, thread_id: thread_key, history },
    { backendUrl: config.BACKEND_URL, timeoutMs: config.BACKEND_TIMEOUT_MS },
  );

  scheduler.cancel();

  // 5. Render + edit placeholder.
  try {
    if (result.parsed.kind === 'ok') {
      const rendered = renderAnswer(result.parsed.payload, thread_key);
      await client.chat.update({
        channel: channel_id,
        ts: placeholderTs,
        text: rendered.text,
        blocks: rendered.blocks,
      });
      if (rendered.overflow.length > 0) {
        await client.chat.postMessage({
          channel: channel_id,
          thread_ts,
          text: rendered.text,
          blocks: rendered.overflow,
        });
      }
      threads.appendTurn(thread_key, {
        q: question,
        a: result.parsed.payload.answer_text,
        query_id: result.parsed.payload.query_id ?? 'unknown',
        ts: Date.now(),
      });
      log('query.ok', {
        user_id,
        thread_key,
        query_id: result.parsed.payload.query_id ?? undefined,
        took_ms: result.parsed.payload.took_ms,
        answer_len: result.parsed.payload.answer_text.length,
      });
      return;
    }

    if (result.parsed.kind === 'fallback') {
      const rendered = renderFallbackAnswerText(result.parsed.answer_text, thread_key);
      await client.chat.update({
        channel: channel_id,
        ts: placeholderTs,
        text: rendered.text,
        blocks: rendered.blocks,
      });
      if (rendered.overflow.length > 0) {
        await client.chat.postMessage({
          channel: channel_id,
          thread_ts,
          text: rendered.text,
          blocks: rendered.overflow,
        });
      }
      threads.appendTurn(thread_key, {
        q: question,
        a: result.parsed.answer_text,
        query_id: 'fallback',
        ts: Date.now(),
      });
      log('query.fallback', { user_id, thread_key, answer_len: result.parsed.answer_text.length });
      return;
    }

    if (result.parsed.kind === 'error') {
      const rendered = renderError(result.parsed.payload, thread_key, question);
      await client.chat.update({
        channel: channel_id,
        ts: placeholderTs,
        text: rendered.text,
        blocks: rendered.blocks,
      });
      threads.setLastQuestion(thread_key, question, result.parsed.payload.query_id ?? 'unknown');
      log(
        'query.error',
        {
          user_id,
          thread_key,
          error_code: result.parsed.payload.error_code,
          error_message: result.parsed.payload.error_message,
        },
        'warn',
      );
      return;
    }

    // parse_error
    const rendered = renderError(
      {
        status: 'error',
        error_code: 'parse_error',
        error_message: 'Backend returned an unexpected response.',
      },
      thread_key,
      question,
    );
    await client.chat.update({
      channel: channel_id,
      ts: placeholderTs,
      text: rendered.text,
      blocks: rendered.blocks,
    });
    threads.setLastQuestion(thread_key, question, 'unknown');
    log('query.parse_error', { user_id, thread_key, reason: result.parsed.reason, raw: result.raw }, 'error');
  } catch (err) {
    log('query.render_failed', { err: errMsg(err), thread_key }, 'error');
  }
}

function errMsg(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}
