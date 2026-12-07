// The chat's reply tip (7 Dec 2026, WhatsApp replies): "Tap or swipe a
// message to reply." above the composer ("Click a message to reply." on a
// laptop). The tip rule every Sorted tip follows: each Got it hides it for that
// chat open; it goes for good after the third Got it, or once the account is
// 3 days old, whichever comes first. Per device: the Got it count lives in
// localStorage (a new key, so people who dismissed the old thread tip see this
// one too); every read and write is in a try/catch. When storage throws
// (private mode, quota, blocked), the tip is shown once per page load instead.

/** The slice of Web Storage the tip uses (localStorage, or a test fake). */
export interface TipStorage {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
}

export const HOLD_TIP_TEXT = 'Tap or swipe a message to reply.';
/** The laptop wording: a mouse clicks. */
export const HOLD_TIP_TEXT_LAPTOP = 'Click a message to reply.';
export const HOLD_TIP_DISMISS = 'Got it';
/** Got its after which a tip goes for good. */
export const TIP_MAX_DISMISSALS = 3;
/** An account this old (days since sign-up) sees no tips. */
export const TIP_MAX_AGE_DAYS = 3;
const DAY_MS = 24 * 60 * 60 * 1000;

/** The per-user Got it counter key. Pure. */
export function holdTipKey(userId: string): string {
  return `srtd:chat:replyTip:${userId}`;
}

// Users the tip was shown to while storage failed (the once-per-load fallback).
const shownWithoutStorage = new Set<string>();

function defaultStorage(): TipStorage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
}

/** A stored Got it count: a number, 0 when none, null when storage failed. */
export function readTipCount(storage: TipStorage | null, key: string): number | null {
  if (storage === null) return null;
  try {
    const n = Number(storage.getItem(key) ?? 0);
    return Number.isFinite(n) ? n : 0;
  } catch {
    return null;
  }
}

/** One more Got it (best effort). */
export function addTipDismissal(storage: TipStorage | null, key: string): void {
  if (storage === null) return;
  try {
    storage.setItem(key, String((readTipCount(storage, key) ?? 0) + 1));
  } catch {
    // Storage refused: the caller hides the tip for this open anyway.
  }
}

/** Whether an account (its sign-up time) is past the tip age. Unknown: not past. Pure. */
export function pastTipAge(joinedAt: string | null | undefined, nowMs: number): boolean {
  if (joinedAt === null || joinedAt === undefined) return false;
  const at = Date.parse(joinedAt);
  return !Number.isNaN(at) && nowMs - at >= TIP_MAX_AGE_DAYS * DAY_MS;
}

/** Whether the chat's reply tip shows for this user now. */
export function shouldShowHoldTip(
  userId: string,
  input: { joinedAt?: string | null; nowMs?: number } = {},
  storage: TipStorage | null = defaultStorage(),
): boolean {
  if (userId === '' || pastTipAge(input.joinedAt, input.nowMs ?? Date.now())) return false;
  const count = readTipCount(storage, holdTipKey(userId));
  if (count === null) return !shownWithoutStorage.has(userId);
  return count < TIP_MAX_DISMISSALS;
}

/** The tip painted while storage fails: not again this load. */
export function noteHoldTipShown(
  userId: string,
  storage: TipStorage | null = defaultStorage(),
): void {
  if (readTipCount(storage, holdTipKey(userId)) === null) shownWithoutStorage.add(userId);
}

/** Got it: hidden for this open; the third one retires the tip. */
export function dismissHoldTip(
  userId: string,
  storage: TipStorage | null = defaultStorage(),
): void {
  addTipDismissal(storage, holdTipKey(userId));
}

/** Test seam: forget the in-memory flags. */
export function resetHoldTip(): void {
  shownWithoutStorage.clear();
}
