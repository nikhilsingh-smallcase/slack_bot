export interface ThreadKeyInput {
  team_id: string;
  channel_id: string;
  thread_ts: string;
}

export function buildThreadKey({ team_id, channel_id, thread_ts }: ThreadKeyInput): string {
  return `${team_id}|${channel_id}|${thread_ts}`;
}

export function parseThreadKey(key: string): ThreadKeyInput | null {
  const parts = key.split('|');
  if (parts.length !== 3) return null;
  const [team_id, channel_id, thread_ts] = parts;
  if (!team_id || !channel_id || !thread_ts) return null;
  return { team_id, channel_id, thread_ts };
}
