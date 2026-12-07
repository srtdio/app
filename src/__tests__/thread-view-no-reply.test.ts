import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// CLAUDE.md: "Thread view (comment threads only): no reply gesture or Reply
// action inside a thread." The swipe core can refuse a way at lock (`takes`)
// and the sheet can drop Reply (canReply false). Chat has no thread view since
// 7 Dec 2026, so every chat row takes both. The left swipe (Delete) stays.

const read = (path: string): string =>
  readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8');

const thread = read('../components/chat/MessageThread.tsx');
const menu = read('../components/chat/MessageActionMenu.tsx');
const swipe = read('../lib/chat/swipe-reply.ts');

describe('thread view: no reply gesture or Reply action', () => {
  it('the swipe core can refuse a way at lock (no movement)', () => {
    expect(swipe).toMatch(/takes\?: \(side: SwipeSide\) => boolean/);
    expect(swipe).toMatch(/!takes\(side\)/);
  });

  it('chat has no thread view (7 Dec 2026): every chat row takes the right swipe and Reply', () => {
    expect(thread).not.toContain('replyBlocked');
    expect(thread).toMatch(/^\s*canReply$/m);
    expect(menu).toMatch(/if \(props\.canReply !== false\)/);
  });

  it('the left swipe (Delete) stays on every row', () => {
    expect(thread).toMatch(/direction: 'both'/);
    expect(thread).toMatch(/onLeft: \(\) => latest\.current\.onSwipeDelete/);
  });
});
