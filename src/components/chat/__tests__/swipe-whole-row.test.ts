// @vitest-environment jsdom
// 7 Dec 2026 (WhatsApp replies): a swipe moves the whole message, photo,
// name, text and its Seen / Read by line together; the row's tints and the
// swipe icons (pinned to the row's edges) stay put.
import { describe, expect, it } from 'vitest';
import { paintRowSwipe } from '@/components/chat/MessageBubble';
import { SWIPE_REST, type SwipeFrame } from '@/lib/chat/swipe-reply';

const frame = (over: Partial<SwipeFrame>): SwipeFrame => ({
  ...SWIPE_REST,
  dragging: true,
  ...over,
});

function rows(): (sel: string) => HTMLElement {
  const host = document.createElement('div');
  host.innerHTML =
    '<ul><li><span data-mention-me-tint></span><span data-swipe-icon></span>' +
    '<span data-swipe-delete-icon></span><span data-photo></span>' +
    '<div data-col><div data-bubble></div></div></li>' +
    '<li data-seen-line></li><li data-read-by-line></li><li data-next></li></ul>';
  return (sel) => host.querySelector(sel) as HTMLElement;
}

describe('the whole row slides', () => {
  it('right: photo, text column and the lines under it move; tints, icons and the next row stay', () => {
    const q = rows();
    paintRowSwipe(
      q('[data-bubble]'),
      q('[data-swipe-icon]'),
      q('[data-swipe-delete-icon]'),
      frame({ offset: 40, progress: 40 / 64, side: 'right' }),
      true,
    );
    for (const moved of ['[data-photo]', '[data-col]', '[data-seen-line]', '[data-read-by-line]'])
      expect(q(moved).style.transform, moved).toBe('translate3d(40px,0,0)');
    for (const still of ['[data-mention-me-tint]', '[data-bubble]', '[data-next]'])
      expect(q(still).style.transform, still).toBe('');
    expect(q('[data-swipe-icon]').style.transform).toBe('scale(0.625)');
    expect(q('[data-swipe-delete-icon]').style.transform).toBe('');
  });

  it('left (own message, Delete): the row slides left, the bin follows', () => {
    const q = rows();
    paintRowSwipe(
      q('[data-bubble]'),
      q('[data-swipe-icon]'),
      q('[data-swipe-delete-icon]'),
      frame({ offset: 64, progress: 1, armed: true, side: 'left' }),
      true,
    );
    expect(q('[data-col]').style.transform).toBe('translate3d(-64px,0,0)');
    expect(q('[data-swipe-delete-icon]').hasAttribute('data-armed')).toBe(true);
  });
});
