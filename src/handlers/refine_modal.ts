import type { App } from '@slack/bolt';
import type { Config } from '../config.js';
import { executeQuery } from './execute_query.js';
import { parseThreadKey } from '../util/thread_key.js';
import { threads } from '../state/threads.js';
import { log } from '../util/logger.js';

const REFINE_MODAL_CALLBACK_ID = 'refine_modal_submit';
const REFINE_INPUT_BLOCK_ID = 'refine_input_block';
const REFINE_INPUT_ACTION_ID = 'refine_input_action';

interface RefinePrivateMeta {
  thread_key: string;
  channel_id: string;
  thread_ts: string;
  original_query_id: string;
}

export function registerRefineModal(app: App, config: Config): void {
  app.action('refine_query', async ({ ack, body, client }) => {
    await ack();
    try {
      if (body.type !== 'block_actions') return;
      const action = body.actions[0];
      if (!action || action.type !== 'button') return;

      const thread_key = action.value ?? '';
      const parsed = parseThreadKey(thread_key);
      if (!parsed) {
        log('refine.bad_thread_key', { thread_key }, 'warn');
        return;
      }

      const state = threads.get(thread_key);
      const prefill = state?.last_question ?? '';
      const channel_id = body.channel?.id ?? parsed.channel_id;
      const thread_ts = parsed.thread_ts;

      const meta: RefinePrivateMeta = {
        thread_key,
        channel_id,
        thread_ts,
        original_query_id: state?.last_query_id ?? '',
      };

      await client.views.open({
        trigger_id: body.trigger_id,
        view: {
          type: 'modal',
          callback_id: REFINE_MODAL_CALLBACK_ID,
          private_metadata: JSON.stringify(meta),
          title: { type: 'plain_text', text: 'Refine question' },
          submit: { type: 'plain_text', text: 'Submit' },
          close: { type: 'plain_text', text: 'Cancel' },
          blocks: [
            {
              type: 'input',
              block_id: REFINE_INPUT_BLOCK_ID,
              label: { type: 'plain_text', text: 'Question' },
              element: {
                type: 'plain_text_input',
                action_id: REFINE_INPUT_ACTION_ID,
                initial_value: prefill,
                multiline: false,
              },
            },
          ],
        },
      });
    } catch (err) {
      log('refine.open_error', { err: err instanceof Error ? err.message : String(err) }, 'error');
    }
  });

  app.view(REFINE_MODAL_CALLBACK_ID, async ({ ack, body, view, client }) => {
    await ack();
    try {
      const meta = JSON.parse(view.private_metadata || '{}') as Partial<RefinePrivateMeta>;
      if (!meta.thread_key || !meta.channel_id || !meta.thread_ts) {
        log('refine.bad_meta', { meta }, 'warn');
        return;
      }

      const valueState = view.state.values[REFINE_INPUT_BLOCK_ID]?.[REFINE_INPUT_ACTION_ID];
      const question = (valueState?.value ?? '').trim();
      if (!question) {
        log('refine.empty_question', { thread_key: meta.thread_key }, 'debug');
        return;
      }

      const parsed = parseThreadKey(meta.thread_key);
      if (!parsed) return;

      await executeQuery(
        { client, config },
        {
          question,
          user_id: body.user.id,
          team_id: parsed.team_id,
          channel_id: meta.channel_id,
          thread_ts: meta.thread_ts,
          thread_key: meta.thread_key,
        },
      );
    } catch (err) {
      log('refine.submit_error', { err: err instanceof Error ? err.message : String(err) }, 'error');
    }
  });
}
