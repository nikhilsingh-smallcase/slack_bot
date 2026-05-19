import type { KnownBlock } from '@slack/types';
import type { ErrorPayload } from '../backend/schema.js';

export interface RenderedError {
  blocks: KnownBlock[];
  text: string;
}

export function renderError(payload: ErrorPayload, thread_key: string, last_question?: string): RenderedError {
  const codeLine = payload.query_id ? `code: \`${payload.error_code}\` · \`${payload.query_id}\`` : `code: \`${payload.error_code}\``;
  const blocks: KnownBlock[] = [
    {
      type: 'section',
      text: { type: 'mrkdwn', text: `⚠️ ${payload.error_message}` },
    },
    {
      type: 'context',
      elements: [{ type: 'mrkdwn', text: codeLine }],
    },
    {
      type: 'actions',
      block_id: 'error_actions',
      elements: [
        {
          type: 'button',
          text: { type: 'plain_text', text: 'Retry', emoji: true },
          action_id: 'retry_query',
          value: JSON.stringify({ thread_key, last_question: last_question ?? '' }),
        },
      ],
    } as KnownBlock,
  ];
  return { blocks, text: `Error: ${payload.error_message}` };
}
