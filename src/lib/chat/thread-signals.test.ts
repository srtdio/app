import { describe, expect, it, vi } from 'vitest';
import type { Client } from '@srtdio/rpc';
import { markChatUnread, repliesLabel } from '@/lib/chat/thread-signals';

// 7 Dec 2026 (WhatsApp replies): chat has no threads; what is left is Mark
// unread on any message (replies included) and the "N replies" words that
// comment threads use.

describe('L11: Mark unread, one call, trace id passed explicitly', () => {
  it('calls chat_mark_unread', async () => {
    const rpc = vi.fn(async () => ({ data: null, error: null }));
    await expect(
      markChatUnread({
        client: { rpc } as unknown as Client,
        channelId: 'c',
        messageId: 'm',
        traceId: 't',
      }),
    ).resolves.toEqual({ ok: true });
    expect(rpc).toHaveBeenCalledWith('chat_mark_unread', {
      p_channel_id: 'c',
      p_message_id: 'm',
      p_trace_id: 't',
    });
  });

  it('a refusal comes back as not ok', async () => {
    const rpc = vi.fn(async () => ({ data: null, error: { message: 'not a member' } }));
    const result = await markChatUnread({
      client: { rpc } as unknown as Client,
      channelId: 'c',
      messageId: 'm',
      traceId: 't',
    });
    expect(result).toEqual({ ok: false, message: 'not a member' });
  });
});

describe('"N replies" (comment threads)', () => {
  it('1 reply / N replies', () => {
    expect(repliesLabel(1)).toBe('1 reply');
    expect(repliesLabel(4)).toBe('4 replies');
  });
});
