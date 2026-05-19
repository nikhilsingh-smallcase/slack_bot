import type { App } from '@slack/bolt';
import type { GenericMessageEvent } from '@slack/types';
import type { Config } from '../config.js';
import { buildThreadKey } from '../util/thread_key.js';
import { executeQuery } from './execute_query.js';
import { log } from '../util/logger.js';

export function registerDmHandler(app: App, config: Config): void {
  app.message(async ({ event, message, client, context }) => {
    try {
      // Only handle IMs.
      if (event.channel_type !== 'im') return;

      // Skip subtype messages (edits, deletes, bot messages, joins, etc.).
      if ('subtype' in message && message.subtype) return;

      const m = message as GenericMessageEvent;

      // Skip bot's own and any bot-authored messages.
      if (m.bot_id || m.user === context.botUserId) return;

      const text = (m.text ?? '').trim();
      if (!text) return;

      const team_id = context.teamId ?? m.team ?? 'unknown_team';
      const channel_id = m.channel;
      const thread_ts = m.thread_ts ?? m.ts;
      const thread_key = buildThreadKey({ team_id, channel_id, thread_ts });

      await executeQuery(
        { client, config },
        {
          question: text,
          user_id: m.user ?? 'unknown_user',
          team_id,
          channel_id,
          thread_ts,
          thread_key,
        },
      );
    } catch (err) {
      log('dm.handler_error', { err: err instanceof Error ? err.message : String(err) }, 'error');
    }
  });
}
