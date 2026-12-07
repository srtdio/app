import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  THREAD_FILL_MAX,
  THREAD_FILL_UNKNOWN,
  threadFillCount,
} from '@/components/chat/ThreadView';

// CLAUDE.md "Thread view": a comment thread opens with the keyboard down on
// touch (only an explicit Reply focuses the box), a laptop keeps the cursor in
// the box, and placeholders hold the edge. Chat has no threads (7 Dec 2026,
// WhatsApp replies): Reply quotes, a tap opens the sheet.

const read = (path: string): string =>
  readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8');

const chat = read('../components/chat/MessageThread.tsx');
// Post / brief comments plus their thread layer (lifted, shared with Plan comment threads).
const comments =
  read('../components/comments/Comments.tsx') +
  read('../components/comments/CommentThreadLayer.tsx');

/** The arguments of every `name(` call in src, split at top-level commas. */
function callArgs(src: string, name: string): string[][] {
  const out: string[][] = [];
  let from = 0;
  for (;;) {
    const at = src.indexOf(`${name}(`, from);
    if (at < 0) return out;
    from = at + name.length + 1;
    // A longer identifier ending in the name (reopenThread) is another function.
    if (/[\w$]/.test(src[at - 1] ?? '')) continue;
    const args: string[] = [];
    let depth = 0;
    let current = '';
    for (let i = from; i < src.length; i += 1) {
      const ch = src[i] ?? '';
      if (ch === ')' && depth === 0) break;
      if (ch === '(' || ch === '[' || ch === '{') depth += 1;
      if (ch === ')' || ch === ']' || ch === '}') depth -= 1;
      if (ch === ',' && depth === 0) {
        args.push(current.trim());
        current = '';
      } else {
        current += ch;
      }
    }
    if (current.trim() !== '') args.push(current.trim());
    out.push(args);
  }
}

describe('chat replies, WhatsApp way (7 Dec 2026): no chat thread to open', () => {
  it('chat never opens a thread view', () => {
    expect(callArgs(chat, 'openThread')).toEqual([]);
    expect(chat).not.toContain('ThreadViewFrame');
    expect(chat).not.toContain('openAtTop');
  });

  it('Reply (sheet tile, swipe right) quotes the message above the box', () => {
    expect(chat).toContain(
      'const handleReply = (message: ThreadMessage): void => startReply(message);',
    );
    expect(chat).toContain('onReply={handleReply}');
    expect(chat).toContain('onReply: () => latest.current.onSwipeReply(latest.current.message),');
    expect(chat).toContain('if (menu) props.onReply(menu.message);');
    expect(chat).toContain('{...(replyDraft !== null ? { reply: replyDraft } : {})}');
    // The send replies to the quoted message.
    expect(chat).toContain('const rooted = reply;');
  });

  it('a plain tap opens the long-press sheet', () => {
    expect(chat).toContain(
      'onTapOpen={selecting || props.message.deleted === true ? undefined : () => open(bubbleRect())}',
    );
  });

  it('the shared scroller class is unchanged', () => {
    expect(chat).toContain("'flex flex-1 flex-col overflow-y-auto overflow-x-hidden py-2',");
  });
});

describe('comment thread: focus on open and bottom anchor', () => {
  const calls = callArgs(comments, 'openThread');

  it('only swipe right (the explicit Reply) passes focus true', () => {
    const focus = calls.map((args) => args[1]);
    expect(calls.length).toBeGreaterThanOrEqual(5);
    const allowed = new Set<string | undefined>(['false', '!coarsePointer', 'true']);
    expect(focus.filter((f) => !allowed.has(f))).toEqual([]);
    expect(focus.filter((f) => f === 'true')).toHaveLength(1);
    expect(comments).toContain(
      'onReply: canOpen ? () => openThread(message.id, true) : undefined,',
    );
    expect(comments).toContain(
      'onOpen: canOpen ? () => openThread(message.id, !coarsePointer) : undefined,',
    );
    expect(comments).toContain('onReply={wiring.onReply ?? wiring.onOpen}');
    expect(comments).toContain('onTapOpen={wiring.onOpen}');
  });

  it('the thread composer: laptop focus on mount, Reply focus only when asked', () => {
    expect(comments).toMatch(/focusOnMount=\{!coarsePointer\}\s*focusForReply=\{thread\.focus\}/);
  });

  it('the scroller opens at the first message, its list top aligned, the arrow over it', () => {
    expect(comments).toContain(
      'className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain"',
    );
    // 13 Nov 2026: 12 under the top bar (the root row has no top step of its own).
    expect(comments).toContain('<ul className="flex shrink-0 flex-col pb-3 pt-3">');
    expect(comments).not.toContain('mt-auto');
    expect(comments).toContain('data-thread-open-top=""');
    expect(comments).toContain('if (!landing) scrollRef.current?.scrollTo({ top: 0 });');
    expect(comments).toContain('<LatestButton');
  });

  it("a thread's rows say their day, as chat's threads do", () => {
    expect(comments).toContain("timeLabel={place.threadPlace !== undefined ? 'day' : undefined}");
    expect(read('../components/chat/ThreadCommentRow.tsx')).toContain(
      'timeLabel={props.timeLabel}',
    );
  });
});

describe('placeholders hold the bottom edge', () => {
  it('the known replies still to land, at most 6; 3 when unknown', () => {
    expect(THREAD_FILL_UNKNOWN).toBe(3);
    expect(THREAD_FILL_MAX).toBe(6);
    expect(threadFillCount(null)).toBe(3);
    expect(threadFillCount(undefined)).toBe(3);
    expect(threadFillCount(0)).toBe(0);
    expect(threadFillCount(1)).toBe(1);
    expect(threadFillCount(4)).toBe(4);
    expect(threadFillCount(40)).toBe(6);
    expect(threadFillCount(-2)).toBe(0);
  });
});
