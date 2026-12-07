// Catch up's reply tip (7 Dec 2026): the rule every Sorted tip follows (lib/
// chat/thread-tip.ts): each Got it hides it for that catch-up open; it goes
// for good after the third Got it, or once the account is 3 days old. Per
// user in localStorage; a failing storage falls back to once per page load.

import {
  addTipDismissal,
  pastTipAge,
  readTipCount,
  TIP_MAX_DISMISSALS,
  type TipStorage,
} from '@/lib/chat/thread-tip';

/** Chat cards (7 Dec 2026): a tap or swipe quotes the message, as in the chat. */
export const THREAD_TIP_TEXT = 'Tap or swipe a message to reply.';
export const THREAD_TIP_TEXT_LAPTOP = 'Click a message to reply.';
export const COMMENT_TIP_TEXT = 'Tap a comment to reply to it.';
export const COMMENT_TIP_TEXT_LAPTOP = 'Click a comment to reply to it.';

/** A card's words family: chat cards say message, every other card says comment. Pure. */
export function wordsFamily(kind: string): 'chat' | 'comment' {
  return kind === 'chat-main' ? 'chat' : 'comment';
}

/** The tip's text by family and width. Pure. */
export function tipText(family: 'chat' | 'comment', laptop: boolean): string {
  if (family === 'chat') return laptop ? THREAD_TIP_TEXT_LAPTOP : THREAD_TIP_TEXT;
  return laptop ? COMMENT_TIP_TEXT_LAPTOP : COMMENT_TIP_TEXT;
}

const shownWithoutStorage = new Set<string>();
const keyOf = (userId: string): string => `srtd:catchUp:replyTip:${userId}`;

function local(): TipStorage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/** Whether the tip may show on this catch-up open. */
export function threadTipVisible(
  userId: string,
  input: { joinedAt?: string | null; nowMs?: number } = {},
  storage = local(),
): boolean {
  if (userId === '' || pastTipAge(input.joinedAt, input.nowMs ?? Date.now())) return false;
  const count = readTipCount(storage, keyOf(userId));
  if (count === null) return !shownWithoutStorage.has(userId);
  return count < TIP_MAX_DISMISSALS;
}

/** It showed while storage fails: not again this load. */
export function noteThreadTipShown(userId: string, storage = local()): void {
  if (readTipCount(storage, keyOf(userId)) === null) shownWithoutStorage.add(userId);
}

/** Got it: hidden for this open; the third one retires the tip. */
export function dismissThreadTip(userId: string, storage = local()): void {
  addTipDismissal(storage, keyOf(userId));
}

/** Test seam. */
export const resetThreadTip = (): void => shownWithoutStorage.clear();
