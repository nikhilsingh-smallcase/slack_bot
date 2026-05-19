import type { App } from '@slack/bolt';
import type { Config } from '../config.js';
import { buildThreadKey } from '../util/thread_key.js';
import { executeQuery } from './execute_query.js';
import { log } from '../util/logger.js';

const MENTION_TAG = /<@[A-Z0-9]+>\s*/g;

export function registerMentionHandler(app: App, config: Config): void {
  app.event('app_mention', async ({ event, client, context }) => {
    try {
      const text = (event.text ?? '').replace(MENTION_TAG, '').trim();
      if (!text) {
        log('mention.empty', { user: event.user }, 'debug');
        return;
      }

      const team_id = context.teamId ?? (event as { team?: string }).team ?? 'unknown_team';
      const channel_id = event.channel;
      const thread_ts = event.thread_ts ?? event.ts;
      const thread_key = buildThreadKey({ team_id, channel_id, thread_ts });

      await executeQuery(
        { client, config },
        {
          question: text,
          user_id: event.user ?? 'unknown_user',
          team_id,
          channel_id,
          thread_ts,
          thread_key,
        },
      );
    } catch (err) {
      log('mention.handler_error', { err: err instanceof Error ? err.message : String(err) }, 'error');
    }
  });
}
