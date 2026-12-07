// The chat's reply tip (7 Dec 2026): each Got it hides it for that chat open;
// the third Got it or an account 3 days old retires it. Every storage read
// and write is wrapped; when storage fails it shows once per page load.
import { afterEach, describe, expect, it } from 'vitest';
import {
  HOLD_TIP_DISMISS,
  HOLD_TIP_TEXT,
  HOLD_TIP_TEXT_LAPTOP,
  TIP_MAX_AGE_DAYS,
  TIP_MAX_DISMISSALS,
  dismissHoldTip,
  holdTipKey,
  noteHoldTipShown,
  pastTipAge,
  resetHoldTip,
  shouldShowHoldTip,
  type TipStorage,
} from '@/lib/chat/thread-tip';

function memory(): TipStorage & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      data.set(key, value);
    },
  };
}

const broken: TipStorage = {
  getItem: () => {
    throw new Error('SecurityError');
  },
  setItem: () => {
    throw new Error('QuotaExceededError');
  },
};

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.parse('2026-12-07T10:00:00Z');

afterEach(() => resetHoldTip());

describe('the reply tip (7 Dec 2026)', () => {
  it('copy: the tip and its Got it', () => {
    expect(HOLD_TIP_TEXT).toBe('Tap or swipe a message to reply.');
    expect(HOLD_TIP_TEXT_LAPTOP).toBe('Click a message to reply.');
    expect(HOLD_TIP_DISMISS).toBe('Got it');
    expect(TIP_MAX_DISMISSALS).toBe(3);
    expect(TIP_MAX_AGE_DAYS).toBe(3);
  });

  it('a new key: the old thread tip flag does not hide it', () => {
    const storage = memory();
    storage.setItem('srtd:chat:holdTip:u1', '1');
    expect(holdTipKey('u1')).toBe('srtd:chat:replyTip:u1');
    expect(shouldShowHoldTip('u1', {}, storage)).toBe(true);
  });

  it('goes for good after the third Got it (stored per user)', () => {
    const storage = memory();
    dismissHoldTip('u1', storage);
    expect(shouldShowHoldTip('u1', {}, storage)).toBe(true);
    dismissHoldTip('u1', storage);
    expect(shouldShowHoldTip('u1', {}, storage)).toBe(true);
    dismissHoldTip('u1', storage);
    expect(storage.data.get(holdTipKey('u1'))).toBe('3');
    expect(shouldShowHoldTip('u1', {}, storage)).toBe(false);
    expect(shouldShowHoldTip('u2', {}, storage)).toBe(true);
  });

  it('goes for good 3 days after sign-up', () => {
    const storage = memory();
    const fresh = new Date(NOW - 2 * DAY).toISOString();
    const old = new Date(NOW - 3 * DAY).toISOString();
    expect(shouldShowHoldTip('u1', { joinedAt: fresh, nowMs: NOW }, storage)).toBe(true);
    expect(shouldShowHoldTip('u1', { joinedAt: old, nowMs: NOW }, storage)).toBe(false);
    expect(pastTipAge(null, NOW)).toBe(false);
    expect(pastTipAge('not a date', NOW)).toBe(false);
  });

  it('storage that throws: shown once per page load, never a crash', () => {
    expect(shouldShowHoldTip('u1', {}, broken)).toBe(true);
    noteHoldTipShown('u1', broken);
    expect(shouldShowHoldTip('u1', {}, broken)).toBe(false);
    expect(() => dismissHoldTip('u1', broken)).not.toThrow();
    resetHoldTip();
    expect(shouldShowHoldTip('u1', {}, broken)).toBe(true);
  });

  it('no storage at all behaves like failing storage', () => {
    expect(shouldShowHoldTip('u1', {}, null)).toBe(true);
    noteHoldTipShown('u1', null);
    expect(shouldShowHoldTip('u1', {}, null)).toBe(false);
  });

  it('no user, no tip', () => {
    expect(shouldShowHoldTip('', {}, memory())).toBe(false);
  });
});
