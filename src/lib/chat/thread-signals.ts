// Chat read signals (7 Dec 2026: chat replies are WhatsApp quotes, so chat has
// no threads and no thread read points any more): the Mark unread proc's
// client wrapper, and the "N replies" words that comment threads (posts,
// briefs, Plan, Bank) still use. Framework-free, unit-tested without a DOM.

import type { Client } from '@srtdio/rpc';
import type { Database } from '@srtdio/schemas';

type Functions = Database['public']['Functions'];

/** A void proc outcome; the message is the raw error for logging. */
export type ThreadWriteResult = { ok: true } | { ok: false; message: string };

/** L11 Mark unread: my chat cursor moves to just before `messageId`; my counter is recomputed. */
export async function markChatUnread(params: {
  client: Client;
  channelId: string;
  messageId: string;
  traceId: string;
}): Promise<ThreadWriteResult> {
  const fn = 'chat_mark_unread';
  const args: Functions[typeof fn]['Args'] = {
    p_channel_id: params.channelId,
    p_message_id: params.messageId,
    p_trace_id: params.traceId,
  };
  try {
    const { error } = await params.client.rpc(fn, args);
    if (error) return { ok: false, message: error.message };
    return { ok: true };
  } catch (error) {
    return { ok: false, message: String(error) };
  }
}

/** "1 reply" / "N replies". Pure. */
export function repliesLabel(count: number): string {
  return count === 1 ? '1 reply' : `${count} replies`;
}
