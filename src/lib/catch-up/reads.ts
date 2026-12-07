// Catch up's chat card reads: only what the current and the next card need, one
// batched read per kind, never one per card and never a full table. Chat
// cards: the entries' messages by id IN, each chat's newest messages (replies
// included, 7 Dec 2026) and its unread run, the quoted messages not held yet
// (by id IN) and the senders' names (the shared name registry, one read).
// Non-chat cards paint from what Activity already holds
// (title, Activity line, comment or plan note text), so they read nothing.
// Every read is best-effort: a failure leaves the card on what it holds.

import type { Client } from '@srtdio/rpc';
import type { ActivityItem } from '@/components/pages/activity/data';
import { loadMessagesByIds } from '@/lib/chat/history';
import type { ChatMessageRow } from '@/lib/chat/thread';
import { personAvatar, personName, resolvePeople } from '@/lib/people-names';
import { parseMentions, stripFormat } from '@srtdio/comments';
import { mentionNamesIn, resolveMentionPreview } from '@/lib/chat/mentions';
import { logger } from '@/lib/logger';
import { chatPointOf } from '@/lib/catch-up/writes';
import { parseAttachmentMeta, type MessageAttachment } from '@/lib/chat/attachments';

/** One message as a catch-up card draws it (the chat's work layout). */
export interface CatchUpMessage {
  id: string;
  senderId: string | null;
  senderName: string;
  senderAvatarUrl: string | null;
  createdAt: string;
  /** The text, mentions resolved to @names. */
  text: string;
  /** Its photos and files (16 Nov 2026); absent when it has none. */
  files?: MessageAttachment[];
  /** A reply (7 Dec 2026, WhatsApp): the quoted message's sender and first line. */
  quote?: { author: string; text: string };
}

/** A chat card's body. */
export interface CatchUpChatContent {
  /** The chat's messages, replies included, oldest first. */
  messages: CatchUpMessage[];
  /** The "New" line sits before this message (the first unread one). */
  firstNewId: string | null;
  /** The newest message the card read (the chat's read cursor moves to it). */
  latestReplyId: string | null;
  /** Older messages exist above (scroll up loads them). */
  hasOlder: boolean;
}

/** Most messages a card reads before its first unread one. */
export const CATCH_UP_REPLIES = 20;

const REPLY_COLUMNS =
  'id, channel_id, sender_user_id, body, created_at, deleted_at, reply_to_message_id, attachment_asset_ids, attachment_meta';

/** Most unread messages a card reads from its first unread one (body.ts CATCH_UP_UNREAD_MAX). */
const UNREAD_MAX = 200;

type ReplyRow = Pick<
  ChatMessageRow,
  | 'id'
  | 'channel_id'
  | 'sender_user_id'
  | 'body'
  | 'created_at'
  | 'deleted_at'
  | 'reply_to_message_id'
  | 'attachment_asset_ids'
  | 'attachment_meta'
>;

/**
 * The chat bodies of `items` (the current and next cards), keyed by entry id.
 * Non-chat entries are skipped. 7 Dec 2026 (WhatsApp replies): every message
 * of the chat, replies included, each reply with its quote. Two waves at
 * most: the messages (the entries' own by id, each chat's newest page and its
 * unread run) and then the quoted messages not yet held plus the names, all
 * batched.
 */
export async function readCatchUpChat(
  client: Client,
  workspaceId: string,
  items: readonly ActivityItem[],
  /** By entry id: where its card's unread messages start (16 Nov 2026); absent: newest page only. */
  since: ReadonlyMap<string, string> = new Map(),
): Promise<Map<string, CatchUpChatContent>> {
  const out = new Map<string, CatchUpChatContent>();
  const points = items.flatMap((item) => {
    const point = chatPointOf(item);
    return point !== null ? [{ item, point }] : [];
  });
  if (points.length === 0) return out;
  const messageIds = [...new Set(points.map(({ point }) => point.messageId))];
  const channels = [...new Set(points.map(({ point }) => point.channelId))];
  // Every message from a card's first unread one (16 Nov 2026), one read per
  // card (<= 2), beside the page below: the New line is always drawn, so 50
  // new messages open with it on top, never mid-way.
  const unreadReads = points.flatMap(({ item, point }) => {
    const from = since.get(item.id);
    if (from === undefined) return [];
    return [
      client
        .from('chat_messages')
        .select(REPLY_COLUMNS)
        .eq('channel_id', point.channelId)
        .is('deleted_at', null)
        .gte('created_at', from)
        .order('created_at', { ascending: true })
        .limit(UNREAD_MAX),
    ];
  });
  const [byId, mains, ...unread] = await Promise.all([
    loadMessagesByIds(client, messageIds),
    // Each chat's newest messages, so earlier ones fill the card.
    client
      .from('chat_messages')
      .select(REPLY_COLUMNS)
      .in('channel_id', channels)
      .is('deleted_at', null)
      .order('created_at', { ascending: false })
      .limit(CATCH_UP_REPLIES * channels.length),
    ...unreadReads,
  ]);
  const rows = new Map<string, ReplyRow>();
  if (byId.ok) for (const r of byId.data) rows.set(r.id, r);
  else logger.warn('catch-up: messages read failed', { error: byId.error.message });
  const byChannel = new Map<string, ReplyRow[]>();
  const add = (r: ReplyRow): void => {
    rows.set(r.id, r);
    byChannel.set(r.channel_id, [...(byChannel.get(r.channel_id) ?? []), r]);
  };
  const newest = new Map<string, number>();
  if (mains.error === null) {
    for (const r of (mains.data ?? []) as ReplyRow[]) {
      const n = newest.get(r.channel_id) ?? 0;
      if (n >= CATCH_UP_REPLIES) continue;
      newest.set(r.channel_id, n + 1);
      add(r);
    }
  } else {
    logger.warn('catch-up: chat read failed', { error: mains.error.message });
  }
  for (const res of unread) {
    if (res.error !== null) {
      logger.warn('catch-up: unread read failed', { error: res.error.message });
      continue;
    }
    for (const r of (res.data ?? []) as ReplyRow[]) if (!rows.has(r.id)) add(r);
  }
  // The quoted messages not held yet: one IN read, beside the names.
  const quotedMissing = [
    ...new Set(
      [...rows.values()].flatMap((r) =>
        r.reply_to_message_id !== null && !rows.has(r.reply_to_message_id)
          ? [r.reply_to_message_id]
          : [],
      ),
    ),
  ];
  const senders = [
    ...new Set(
      [...rows.values()].flatMap((r) => [
        ...(r.sender_user_id !== null ? [r.sender_user_id] : []),
        ...parseMentions(r.body ?? ''),
      ]),
    ),
  ];
  const [quoted] = await Promise.all([
    quotedMissing.length > 0 ? loadMessagesByIds(client, quotedMissing) : null,
    resolvePeople(client, workspaceId, senders),
  ]);
  const quotes = new Map<string, Pick<ChatMessageRow, 'sender_user_id' | 'body'>>(rows);
  if (quoted !== null && quoted.ok) for (const r of quoted.data) quotes.set(r.id, r);
  if (quoted !== null && quoted.ok) {
    await resolvePeople(
      client,
      workspaceId,
      quoted.data.flatMap((r) => (r.sender_user_id !== null ? [r.sender_user_id] : [])),
    );
  }
  const names = mentionNamesIn(workspaceId);
  const nameOf = (id: string | null): string =>
    (id !== null ? personName(workspaceId, id) : null) ?? 'Member';
  const toMessage = (r: ReplyRow): CatchUpMessage => {
    const q = r.reply_to_message_id !== null ? quotes.get(r.reply_to_message_id) : undefined;
    return {
      id: r.id,
      senderId: r.sender_user_id,
      senderName: nameOf(r.sender_user_id),
      senderAvatarUrl:
        r.sender_user_id !== null ? personAvatar(workspaceId, r.sender_user_id) : null,
      createdAt: r.created_at,
      text: stripFormat(resolveMentionPreview(r.body ?? '', names)),
      ...(q !== undefined
        ? {
            quote: {
              author: nameOf(q.sender_user_id),
              text: stripFormat(resolveMentionPreview(q.body ?? '', names)),
            },
          }
        : {}),
      ...(r.attachment_asset_ids != null && r.attachment_asset_ids.length > 0
        ? { files: parseAttachmentMeta(r.attachment_meta, r.attachment_asset_ids) }
        : {}),
    };
  };
  for (const { item, point } of points) {
    const target = rows.get(point.messageId);
    const recent = [...(byChannel.get(point.channelId) ?? [])];
    if (target !== undefined && !recent.some((r) => r.id === target.id)) recent.push(target);
    recent.sort((a, b) => (a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : 0));
    out.set(item.id, {
      messages: recent.map(toMessage),
      firstNewId: target !== undefined ? target.id : null,
      latestReplyId: recent[recent.length - 1]?.id ?? null,
      hasOlder: (newest.get(point.channelId) ?? 0) >= CATCH_UP_REPLIES,
    });
  }
  return out;
}
