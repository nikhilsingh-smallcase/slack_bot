import type { KnownBlock } from '@slack/types';
import type { AnswerPayload } from '../backend/schema.js';

export const SLACK_BLOCK_LIMIT = 50;
export const SLACK_SECTION_TEXT_LIMIT = 3000;
export const SECTION_TEXT_SOFT_LIMIT = 2800;
export const BLOCK_SOFT_LIMIT = 45;

const CONFIDENCE_EMOJI: Record<AnswerPayload['confidence'], string> = {
  high: '🟢',
  medium: '🟡',
  low: '🔴',
};

export interface RenderedAnswer {
  blocks: KnownBlock[];
  overflow: KnownBlock[];
  text: string;
}

export function renderAnswer(payload: AnswerPayload, thread_key: string): RenderedAnswer {
  const blocks: KnownBlock[] = [];

  blocks.push({
    type: 'section',
    text: {
      type: 'mrkdwn',
      text: `*${normalize(payload.answer_text)}*`,
    },
  });

  if (payload.summary && payload.summary.trim().length > 0) {
    blocks.push({
      type: 'section',
      text: {
        type: 'plain_text',
        text: payload.summary,
        emoji: true,
      },
    });
  }

  if (payload.assumptions && payload.assumptions.length > 0) {
    blocks.push({
      type: 'context',
      elements: [
        {
          type: 'mrkdwn',
          text: payload.assumptions.map((a) => `• ${normalize(a)}`).join('\n'),
        },
      ],
    });
  }

  if (payload.markdown && payload.markdown.trim().length > 0) {
    blocks.push({ type: 'markdown', text: payload.markdown });
  }

  const tookSec = (payload.took_ms / 1000).toFixed(1);
  const emoji = CONFIDENCE_EMOJI[payload.confidence];
  const footerParts = [`${emoji} ${payload.confidence}`, payload.data_source, `${tookSec}s`];
  if (payload.query_id) footerParts.push(`\`${payload.query_id}\``);
  blocks.push({
    type: 'context',
    elements: [{ type: 'mrkdwn', text: footerParts.join(' · ') }],
  });

  const actionElements: object[] = [];
  if (payload.mixpanel_url) {
    actionElements.push({
      type: 'button',
      text: { type: 'plain_text', text: 'Open in Mixpanel ↗', emoji: true },
      url: payload.mixpanel_url,
      action_id: 'open_mixpanel',
    });
  }
  actionElements.push({
    type: 'button',
    text: { type: 'plain_text', text: 'Refine', emoji: true },
    action_id: 'refine_query',
    value: thread_key,
  });

  blocks.push({
    type: 'actions',
    block_id: 'answer_actions',
    elements: actionElements as never,
  });

  const text = payload.answer_text;
  const split = splitForSlack(blocks);
  return { blocks: split.primary, overflow: split.overflow, text };
}

function splitForSlack(blocks: KnownBlock[]): { primary: KnownBlock[]; overflow: KnownBlock[] } {
  const hasOversize = blocks.some((b) => {
    if (b.type === 'markdown') return (b.text ?? '').length > SECTION_TEXT_SOFT_LIMIT;
    return (
      b.type === 'section' &&
      b.text &&
      'text' in b.text &&
      (b.text.text ?? '').length > SECTION_TEXT_SOFT_LIMIT
    );
  });
  if (!hasOversize && blocks.length <= BLOCK_SOFT_LIMIT) {
    return { primary: blocks, overflow: [] };
  }
  // Keep first 2 (headline + optional summary) on the placeholder edit; rest go in a thread reply.
  const primary = blocks.slice(0, 2);
  const overflow = blocks.slice(2);
  return { primary, overflow };
}

export function renderFallbackAnswerText(answer_text: string, thread_key: string): RenderedAnswer {
  const blocks: KnownBlock[] = [
    {
      type: 'section',
      text: { type: 'mrkdwn', text: `*${normalize(answer_text)}*` },
    },
    {
      type: 'actions',
      block_id: 'answer_actions',
      elements: [
        {
          type: 'button',
          text: { type: 'plain_text', text: 'Refine', emoji: true },
          action_id: 'refine_query',
          value: thread_key,
        },
      ],
    } as KnownBlock,
  ];
  const split = splitForSlack(blocks);
  return { blocks: split.primary, overflow: split.overflow, text: answer_text };
}

function normalize(s: string): string {
  return s.replace(/\r\n/g, '\n');
}
