import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

// The thread module's import graph pulls the agora-chat browser SDK.
vi.mock('agora-chat', () => ({
  default: { connection: vi.fn(), message: { create: vi.fn() } },
}));

import {
  bodyMetaOf,
  MENTION_ME_PEER,
  MENTION_ME_ROW,
  mentionClass,
  MessageBubble,
  metaIsEmpty,
  taskTitleOf,
  TASK_FROM_MESSAGE_MAX,
} from '@/components/chat/MessageThread';
import {
  ADD_TO_TASKS_LABEL,
  COPY_LINK_LABEL,
  itemsOfGroup,
  MARK_UNREAD_LABEL,
  MenuTile,
  messageMenuItems,
  QUICK_REACTIONS,
} from '@/components/chat/MessageActionMenu';
import { RepliesRow } from '@/components/chat/ThreadRail';
import { UnreadDivider } from '@/components/chat/ReadingLayer';
import { avatarShapeClass } from '@/components/ui/Avatar';
import { PresignCache } from '@/lib/asset-presign';
import type { ChatProfile } from '@/lib/chat-reads';
import type { ThreadMessage } from '@/lib/chat/thread';
import { breaksRun } from '@/lib/chat/thread';
import { chatMessageHref } from '@/lib/inbox/bell-types';

const read = (rel: string): string =>
  readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');

const cache = new PresignCache({
  endpoint: null,
  getAccessToken: () => Promise.resolve(null),
  fetcher: () => Promise.reject(new Error('unused')),
});

const PROFILES: Map<string, ChatProfile> = new Map([
  ['me', { userId: 'me', displayName: 'Shubham Gune', avatarUrl: null }],
  ['leo', { userId: 'leo', displayName: 'Leo Park', avatarUrl: null }],
]);

const CREATED_AT = '2026-11-08T10:05:00.000000+00:00';

function msg(over: Partial<ThreadMessage> = {}): ThreadMessage {
  return {
    id: 'm1',
    senderUserId: 'leo',
    body: 'Morning all.',
    createdAt: CREATED_AT,
    time: Date.parse(CREATED_AT),
    provisionalTime: false,
    mine: false,
    attachments: [],
    sharedPostIds: [],
    sharedBriefIds: [],
    reply: null,
    threadRootId: null,
    state: 'sent',
    status: 'sent',
    reactions: [],
    ...over,
  };
}

function bubbleHtml(
  message: ThreadMessage,
  opts: { head?: boolean; isGroup?: boolean } = {},
): string {
  return renderToStaticMarkup(
    MessageBubble({
      message,
      profiles: PROFILES,
      cache,
      presignEnabled: false,
      showTicks: true,
      isGroup: opts.isGroup ?? false,
      head: opts.head ?? true,
      tail: true,
      timeZone: 'UTC',
      layout: 'touch',
      viewerUserId: 'me',
    }),
  );
}

describe('L1: everyone on the left, no bubbles', () => {
  it('a peer head: square photo 36 on touch, name and clock time on line 1, no fill', () => {
    const html = bubbleHtml(msg());
    expect(html).toContain('data-sender-name');
    expect(html).toContain('Leo Park');
    expect(html).toContain('data-sender-time');
    expect(html).toContain('data-avatar-role="message"');
    expect(html).not.toContain('bg-panel-2 text-fg lit-bubble-other');
    expect(html).not.toContain('flex-row-reverse');
  });

  it('own messages look the same: own photo, own name (never "You"), left side, ticks after the time', () => {
    const html = bubbleHtml(msg({ mine: true, senderUserId: 'me', status: 'read' }));
    expect(html).toContain('Shubham Gune');
    expect(html).toContain('data-avatar-role="message"');
    expect(html).not.toContain('bg-bubble-own');
    expect(html).not.toContain('flex-row-reverse');
    expect(html).not.toContain('items-end');
  });

  it('a continuation within 5 minutes: no photo or name, the body under the first', () => {
    const html = bubbleHtml(msg(), { head: false });
    expect(html).not.toContain('data-sender-name');
    expect(html).toContain('w-9 shrink-0');
    expect(
      breaksRun(
        { mine: false, senderUserId: 'leo', time: 0 + 1 },
        { mine: false, senderUserId: 'leo', time: 4 * 60_000 },
      ),
    ).toBe(false);
  });

  it('the deleted message is one grey italic line in the same layout', () => {
    const html = bubbleHtml(msg({ deleted: true, body: '' }));
    expect(html).toContain('data-deleted');
    expect(html).toContain('italic');
    expect(html).toContain('text-fg-3');
    expect(html).not.toContain('bg-panel-2');
  });

  it('the head carries the time, so the body meta keeps only edited and the continuation state', () => {
    const meta = { time: '10:05 AM', edited: false, status: 'sending' as const };
    expect(metaIsEmpty(bodyMetaOf(meta, true))).toBe(true);
    expect(bodyMetaOf(meta, false)).toEqual({ time: '', edited: false, status: 'sending' });
  });
});

describe('L2: square photos', () => {
  it('a person is a rounded square at every size', () => {
    expect(avatarShapeClass('header')).toBe('rounded-lg');
    expect(avatarShapeClass('stack')).toBe('rounded-lg');
    expect(avatarShapeClass('profile')).toBe('rounded-xl');
  });
});

describe('L3: the replies row', () => {
  it('photos, semibold ink count, the last reply time (no reply text) and the dot in one 44 target', () => {
    const html = renderToStaticMarkup(
      createElement(RepliesRow, {
        label: '2 replies',
        repliers: [{ id: 'leo', name: 'Leo Park' }],
        time: 'Today at 10:12 AM',
        unread: true,
        coarse: true,
        onOpen: () => {},
      }),
    );
    expect(html).toContain('data-replies-row');
    expect(html).toContain('data-avatar-role="stack"');
    expect(html).toContain('font-semibold');
    expect(html).toContain('data-replies-time');
    expect(html).toContain('Today at 10:12 AM');
    expect(html).not.toContain('data-replies-latest');
    expect(html).not.toContain('text-accent');
    expect(html).toContain(
      'aria-label="2 replies, last reply Today at 10:12 AM, unread. Open thread"',
    );
    expect(html).toContain('truncate');
    expect(html).toContain('data-replies-dot');
    expect(html).toContain('min-h-11');
  });

  it('read: no dot', () => {
    const html = renderToStaticMarkup(
      createElement(RepliesRow, {
        label: '1 reply',
        repliers: [],
        time: '',
        unread: false,
        coarse: false,
        onOpen: () => {},
      }),
    );
    expect(html).not.toContain('data-replies-dot');
  });
});

describe('L7: the New line', () => {
  it('a thick ink rule and an ink "New" pill', () => {
    const html = renderToStaticMarkup(createElement(UnreadDivider, { count: 3 }));
    expect(html).toContain('data-new-pill');
    expect(html).toContain('h-0.5');
    expect(html).not.toContain('3 unread</span>');
  });
});

describe('L8: a mention of me (Slack way, 13 Nov 2026)', () => {
  it('bold name in ink, no box; others bold in accent-hover', () => {
    expect(mentionClass(false, true)).toContain(MENTION_ME_PEER);
    expect(MENTION_ME_PEER).toBe('mention-me');
    expect(mentionClass(false, false)).toContain('text-accent-hover');
    expect(mentionClass(false, true)).not.toContain('outline');
    expect(mentionClass(false, true)).not.toContain('rounded');
  });

  it('a row that mentions me carries the row tint + left bar; others and my own rows do not', () => {
    const tinted = bubbleHtml(msg({ body: '@[me] can you check?', mentions: ['me'] }), {
      isGroup: true,
    });
    expect(tinted).toContain('data-mentions-me=""');
    expect(tinted).toContain('data-mention-me-tint=""');
    expect(tinted).toContain(MENTION_ME_ROW);
    const other = bubbleHtml(msg({ body: '@[leo] can you check?', mentions: ['leo'] }), {
      isGroup: true,
    });
    expect(other).not.toContain('data-mention-me-tint');
    const own = bubbleHtml(
      msg({ body: '@[me] note to self', mine: true, senderUserId: 'me', mentions: ['me'] }),
      { isGroup: true },
    );
    expect(own).not.toContain('data-mention-me-tint');
  });
});

describe('L9: quick reactions', () => {
  it('👍 ✅ ❤️ 😂 🙏 👏', () => {
    expect([...QUICK_REACTIONS]).toEqual(['👍', '✅', '❤️', '😂', '🙏', '👏']);
  });

  it('✅ never means approval: no approve path reads the reaction', () => {
    expect(read('../../../lib/chat/thread-signals.ts')).not.toContain('✅');
  });
});

describe('L10: the long-press sheet', () => {
  const base = {
    canCopy: true,
    onReply: () => {},
    onCopy: () => {},
    canForward: true,
    canAddToTasks: true,
    canMarkUnread: true,
    canCopyLink: true,
    canDelete: true,
  };

  it('three tiles, then Mark unread; Copy link, Copy text; Delete last on the same page', () => {
    const items = messageMenuItems(base);
    expect(itemsOfGroup(items, 'tile').map((i) => i.label)).toEqual([
      'Reply',
      'Forward',
      ADD_TO_TASKS_LABEL,
    ]);
    expect(itemsOfGroup(items, 'row').map((i) => i.label)).toEqual([MARK_UNREAD_LABEL]);
    expect(itemsOfGroup(items, 'tools').map((i) => i.label)).toEqual([
      COPY_LINK_LABEL,
      'Copy text',
    ]);
    expect(itemsOfGroup(items, 'danger').map((i) => i.key)).toEqual(['delete']);
  });

  it('a tile is a big card target with the icon over the label', () => {
    const item = messageMenuItems(base)[0];
    if (item === undefined) throw new Error('no item');
    const html = renderToStaticMarkup(createElement(MenuTile, { item, onRun: () => {} }));
    expect(html).toContain('data-menu-tile');
    expect(html).toContain('min-h-18');
  });

  it('the phone sheet has a grab handle and no title; the laptop draws tiles as rows', () => {
    const src = read('../MessageActionMenu.tsx');
    expect(src).toContain('title="Message actions" handle');
    expect(src).toContain(
      'tiles.map((item) => <MenuRow key={item.key} item={item} onRun={run} />)',
    );
  });
});

describe('L12: Add to Tasks', () => {
  it('the text (first 280, capped by the table), else the file name', () => {
    expect(taskTitleOf({ body: 'Fix the *hook*', attachments: [] })).toBe('Fix the hook');
    expect(taskTitleOf({ body: 'x'.repeat(400), attachments: [] })).toHaveLength(
      TASK_FROM_MESSAGE_MAX,
    );
    expect(
      taskTitleOf({
        body: '',
        attachments: [
          { assetId: 'a', name: 'brief.pdf', mime: 'application/pdf', size: 1 } as never,
        ],
      }),
    ).toBe('brief.pdf');
  });
});

describe('L13: Copy link', () => {
  it('the open-chat-at-message route', () => {
    expect(chatMessageHref('c1', 'm1')).toBe('/chat?channel=c1&message=m1');
  });

  it('a jump lands on its message in the chat (7 Dec 2026: every reply is in the chat)', () => {
    const src = read('../MessageThread.tsx');
    expect(src).toContain('const mainJump = jumpRequest;');
    expect(src).not.toContain('openThread(');
  });
});

describe('L11 / L14 wiring (7 Dec 2026, WhatsApp replies)', () => {
  it('Reply (sheet, swipe right, right-click) quotes the message above the box', () => {
    const src = read('../MessageThread.tsx') + read('../MessageBubble.tsx');
    expect(src).toContain(
      'const handleReply = (message: ThreadMessage): void => startReply(message);',
    );
    expect(src).toContain('const onSwipeReply = useStableCallback(props.onReply);');
  });

  it('Mark unread on any message (replies too) moves the chat cursor', () => {
    const src = read('../MessageThread.tsx');
    expect(src).toContain('void markChatUnread({');
    expect(src).not.toContain('markThreadUnread');
  });
});
