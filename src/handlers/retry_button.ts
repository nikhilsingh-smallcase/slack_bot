import type { App } from '@slack/bolt';
import type { Config } from '../config.js';
import { executeQuery } from './execute_query.js';
import { parseThreadKey } from '../util/thread_key.js';
import { threads } from '../state/threads.js';
import { log } from '../util/logger.js';

interface RetryButtonValue {
  thread_key: string;
  last_question: string;
}

export function registerRetryButton(app: App, config: Config): void {
  app.action('retry_query', async ({ ack, body, client }) => {
    await ack();
    try {
      if (body.type !== 'block_actions') return;
      const action = body.actions[0];
      if (!action || action.type !== 'button') return;

      let payload: RetryButtonValue;
      try {
        payload = JSON.parse(action.value ?? '{}') as RetryButtonValue;
      } catch {
        log('retry.bad_value', { value: action.value }, 'warn');
        return;
      }

      const parsed = parseThreadKey(payload.thread_key);
      if (!parsed) {
        log('retry.bad_thread_key', { thread_key: payload.thread_key }, 'warn');
        return;
      }

      const state = threads.get(payload.thread_key);
      const question = (state?.last_question ?? payload.last_question ?? '').trim();
      if (!question) {
        log('retry.no_question', { thread_key: payload.thread_key }, 'warn');
        return;
      }

      const channel_id = body.channel?.id ?? parsed.channel_id;
      await executeQuery(
        { client, config },
        {
          question,
          user_id: body.user.id,
          team_id: parsed.team_id,
          channel_id,
          thread_ts: parsed.thread_ts,
          thread_key: payload.thread_key,
        },
      );
    } catch (err) {
      log('retry.handler_error', { err: err instanceof Error ? err.message : String(err) }, 'error');
    }
  });
}
