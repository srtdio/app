import { beforeEach, describe, expect, it } from 'vitest';
import {
  dismissThreadTip,
  noteThreadTipShown,
  resetThreadTip,
  threadTipVisible,
} from '@/lib/catch-up/tip';

function store() {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
  };
}

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.parse('2026-12-07T10:00:00Z');

describe('catch-up reply tip (7 Dec 2026: 3 Got its or 3 days)', () => {
  beforeEach(() => resetThreadTip());

  it('goes for good after the third Got it, per user', () => {
    const s = store();
    expect(threadTipVisible('u1', {}, s)).toBe(true);
    dismissThreadTip('u1', s);
    dismissThreadTip('u1', s);
    expect(threadTipVisible('u1', {}, s)).toBe(true);
    dismissThreadTip('u1', s);
    expect(threadTipVisible('u1', {}, s)).toBe(false);
    resetThreadTip();
    expect(threadTipVisible('u1', {}, s)).toBe(false);
    expect(threadTipVisible('u2', {}, s)).toBe(true);
  });

  it('goes for good 3 days after sign-up', () => {
    const s = store();
    const old = new Date(NOW - 3 * DAY).toISOString();
    expect(threadTipVisible('u1', { joinedAt: old, nowMs: NOW }, s)).toBe(false);
  });

  it('a failing storage shows it once per page load', () => {
    const broken = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
    };
    expect(threadTipVisible('u1', {}, broken)).toBe(true);
    noteThreadTipShown('u1', broken);
    expect(threadTipVisible('u1', {}, broken)).toBe(false);
    expect(threadTipVisible('', {}, store())).toBe(false);
  });
});
